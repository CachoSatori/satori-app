// @vitest-environment happy-dom
// Mínimos para calificar en Mi Rendimiento → Competencias (dueño, 28-dic). Datos ficticios.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { Comp, DiasMap } from '../../shared/types/ventas'
import type { Employee } from '../../shared/types/database'

const H = vi.hoisted(() => ({ profile: null as unknown, comp: null as unknown }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: H.profile }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/rendimientoEquipo', () => ({
  getEquipoAgregado: () => Promise.resolve(null), getMiCompetencia: () => Promise.resolve(H.comp),
}))
import MiRendimiento from './MiRendimiento'

const s = (prods: [string, number, number][]) => ({ pax: 1, total: 1, com: 0, beb: 1, iCom: 0, iBeb: 1, iva: 0, serv: 0, prods }) as never
const dias = (ana: [string, number, number][], otros = {}): DiasMap => ({
  '2027-01-03': { fileName: '', uploadedAt: '', saloneros: { ANA: s([]) } },
  '2027-01-05': { fileName: '', uploadedAt: '', saloneros: { ANA: s(ana), ...otros } },
})
const comp = (x: Partial<Comp> = {}): Comp => ({
  id: 'c1', nombre: 'Copa', tipo: 'semanal', inicio: '2027-01-04', fin: '2027-01-10', premio: 'P',
  prods: [{ name: 'BOTELLA A', pts: 18 }], parts: ['ANA', 'BETO'], minPuntos: 30, minUnidades: 3, nombreUnidad: 'sake', ...x,
})
const base = (x = {}) => ({ participa: true, motivo: null, de: 5, posicion: 1, mis_puntos: 36, lider_nombre: 'ANA', lider_puntos: 36, mediana_puntos: 9, sin_resolver: 0, ...x })

const ver = async (c: Comp, d: DiasMap, rol = 'salonero') => {
  H.profile = { id: 'u1', role: rol, full_name: 'ANA' }
  render(<MemoryRouter initialEntries={['/mi-rendimiento?tab=competencias']}>
    <MiRendimiento dias={d} pm={{}} comps={[c]} employee={{ id: 'e1', full_name: 'ANA', role: rol, pos_name: 'ANA' } as unknown as Employee} attendance={[]} noLink={false} />
  </MemoryRouter>)
  if (!screen.queryByText('Copa')) fireEvent.click(screen.getByText('🏆 Competencias'))
  await act(async () => { await new Promise(r => setTimeout(r, 0)) })
  return document.body.textContent ?? ''
}
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2027-01-07T05:30:00Z')) })
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('salonero', () => {
  it('le falta 1 sake; del líder que llega en puntos no se afirma nada', async () => {
    H.comp = base()
    const t = await ver(comp(), dias([['BOTELLA A', 2, 0]]))
    expect(t).toContain('36 puntos · te falta 1 sake para calificar')
    expect(t).not.toContain('todavía no califica')
  })
  it('ya califica; el líder al que le faltan puntos sale marcado; justo en el mínimo, no', async () => {
    H.comp = base({ mis_puntos: 54, lider_nombre: 'BETO', lider_puntos: 29 })
    const d = dias([['BOTELLA A', 3, 0]])
    let t = await ver(comp(), d)
    expect(t).toContain('54 puntos · ya calificás')
    expect(t).toContain('BETOtodavía no califica')
    cleanup(); H.comp = base({ mis_puntos: 54, lider_nombre: 'BETO', lider_puntos: 30 })
    t = await ver(comp(), d)
    expect(t).not.toContain('no califica')
    cleanup(); H.comp = base({ mis_puntos: 54, lider_nombre: 'BETO', lider_puntos: 0 })
    t = await ver(comp({ minPuntos: null }), d)   // sin mínimo de puntos, los puntos del líder no dicen nada
    expect(t).not.toContain('no califica')
  })
  it('terminada: a quien va primero no se le dice que ganó ni se le pone medalla', async () => {
    H.comp = base({ mis_puntos: 54, lider_puntos: 54 })
    const t = await ver(comp({ fin: '2027-01-05' }), dias([['BOTELLA A', 3, 0]]))
    expect(t).toContain('54 puntos · calificaste')
    expect(t).toContain('El resultado lo confirma gerencia')
    expect(t).not.toMatch(/ganaste|Ganó|🥇/i)
  })
  it('si las ventas no se leyeron o no coinciden con la base, no dice «te falta»', async () => {
    H.comp = base()
    expect(await ver(comp(), dias([]))).toContain('No pudimos confirmar tus ventas')
    expect(document.body.textContent).not.toContain('te falta')
  })
  it('próxima: solo la regla', async () => {
    H.comp = { participa: false, motivo: 'sin_dias' }
    const t = await ver(comp({ inicio: '2027-01-11', fin: '2027-01-17' }), dias([]))
    expect(t).toContain('Para calificar: al menos 30 puntos y 3 sakes')
    expect(t).not.toMatch(/te falta|No pudimos/)
  })
  it('sin mínimos: nada nuevo, ni terminada', async () => {
    H.comp = base()
    const t = await ver(comp({ minPuntos: undefined, minUnidades: undefined, fin: '2027-01-05' }), dias([['BOTELLA A', 2, 0]]))
    expect(t).not.toMatch(/calific|gerencia|sake/)
    expect(t).toContain('🥇')
  })
})

describe('con lo que agrega la 313', () => {
  const D = dias([['BOTELLA A', 3, 0]])
  it('el líder con puntos de sobra pero sin unidades sale marcado; si califica o no se sabe, no', async () => {
    const caso = async (lider_califica: boolean | null, lider_puntos = 90) => {
      H.comp = base({ mis_puntos: 54, lider_nombre: 'BETO', lider_puntos, lider_califica })
      const t = await ver(comp(), D); cleanup(); return t.includes('BETOtodavía no califica')
    }
    expect(await caso(false)).toBe(true)
    expect(await caso(true)).toBe(false)
    expect(await caso(null, 0)).toBe(false)
  })
  it.each([
    [{ resultado: 'ganador', ganador_nombre: 'CARO' }, 'Ganó CARO.'],
    [{ resultado: 'empate', ganador_nombre: null }, 'Empate entre los que calificaron: lo define gerencia.'],
    [{ resultado: 'nadie', ganador_nombre: null }, 'Nadie calificó: no hay premio.'],
  ])('terminada %j → %s', async (x, texto) => {
    H.comp = base({ mis_puntos: 54, lider_califica: true, ...x })
    const t = await ver(comp({ fin: '2027-01-05' }), D)
    expect(t).toContain(texto)
    expect(t).toContain('El resultado lo confirma gerencia.')
  })
  it('sin saberse el resultado, no se afirma ninguno', async () => {
    H.comp = base({ mis_puntos: 54, lider_califica: true, resultado: null, ganador_nombre: null })
    expect(await ver(comp({ fin: '2027-01-05' }), D)).not.toMatch(/Ganó|Empate|Nadie/)
  })
})

it('manager: ve las unidades y si califica cada uno, y al líder que no califica', async () => {
  const t = await ver(comp({ prods: [{ name: 'BOTELLA A', pts: 18 }, { name: 'SHOT A', pts: 1 }] }),
    dias([['SHOT A', 31, 0]], { BETO: s([['BOTELLA A', 2, 0]]) }), 'manager')
  expect(t).toContain('31 puntos · ya calificás')
  expect(t).toContain('BETOtodavía no califica36 pts')
  expect(t).toContain('2 sakes · todavía no califica')
  expect(t).toContain('31 sakes · califica')
})
