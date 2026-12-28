// @vitest-environment happy-dom
// Mínimos para calificar en «Ventas → Competencias» (dueño, 28-dic). Datos ficticios.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Comp, DiasMap } from '../../shared/types/ventas'
import { teclearNumero } from '../cash/teclearNumero.testutil'
import { imitarInputNumeroDeChrome } from '../tips/inputNumeroComoChrome.testutil'

const H = vi.hoisted(() => ({ saveComp: vi.fn<(c: unknown, r: string) => Promise<void>>(async () => {}) }))
vi.mock('../../shared/api/ventas', () => ({ saveComp: H.saveComp, deleteComp: vi.fn() }))
import VentasCompetencias from './VentasCompetencias'

let sacar: () => void
beforeAll(() => { sacar = imitarInputNumeroDeChrome() })
afterAll(() => sacar())
beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-01-07T05:30:00Z'))   // 6-ene 23:30 CR
})
afterEach(() => { cleanup(); vi.useRealTimers() })

const s = (prods: [string, number, number][]) => ({ pax: 0, total: 0, com: 0, beb: 0, iCom: 0, iBeb: 0, iva: 0, serv: 0, prods }) as never
const DIAS: DiasMap = {
  '2026-12-01': { fileName: '', uploadedAt: '', saloneros: { ANA: s([]), BETO: s([]), CARO: s([]) } },
  '2027-01-05': { fileName: '', uploadedAt: '', saloneros: {
    ANA: s([['BOTELLA A', 2, 0]]), BETO: s([['BOTELLA A', 1, 0], ['SHOT A', 15, 0]]), CARO: s([['SHOT A', 4, 0]]) } },
}
const comp = (x: Partial<Comp> = {}): Comp => ({
  id: 'c1', nombre: 'Copa', tipo: 'semanal', inicio: '2027-01-04', fin: '2027-01-10', premio: 'P',
  prods: [{ name: 'BOTELLA A', pts: 18 }, { name: 'SHOT A', pts: 1 }], parts: ['ANA', 'BETO', 'CARO'], ...x,
})
const MIN = { minPuntos: 30, minUnidades: 3, nombreUnidad: 'sake' }
const ver = (c: Comp, dias = DIAS) => render(<VentasCompetencias dias={dias} pm={{}} comps={[c]} onRefresh={() => {}} role="owner" />)
const filas = () => [...document.querySelectorAll('.vt-comp-rank-row')].map(e => e.textContent)

describe('ranking de gerencia', () => {
  it('en curso: mismo orden por puntos, unidades y si califica al lado de cada nombre; sin ganador', () => {
    ver(comp(MIN))
    fireEvent.click(screen.getByText('▼ Ver ranking'))
    expect(filas()).toEqual([
      '1ANAtodavía no califica2 sakes · le falta 1 sake36 pts',
      '2BETO✓ califica16 sakes33 pts',
      '3CAROtodavía no califica4 sakes · le faltan 26 puntos4 pts',
    ])
    expect(document.body.textContent).toContain('Para calificar: al menos 30 puntos y 3 sakes')
    expect(screen.queryByText(/Ganó|Empate|Nadie/)).toBeNull()
  })
  it('sin mínimos: igual que antes, también terminada', () => {
    ver(comp({ fin: '2027-01-05' }))
    fireEvent.click(screen.getByText('▼ Ver ranking'))
    expect(filas()).toEqual(['1ANA36 pts', '2BETO33 pts', '3CARO4 pts'])
    expect(document.body.textContent).not.toMatch(/califi|Ganó|sake/)
    expect(screen.queryByRole('status')).toBeNull()
  })
  it('terminada: gana el que califica aunque no sea el primero; empate y nadie', () => {
    const fin = '2027-01-05'
    ver(comp({ ...MIN, fin }))
    expect(screen.getByRole('status').textContent).toBe('Ganó BETO · 33 puntos y 16 sakes')
    cleanup()
    ver(comp({ ...MIN, fin, minUnidades: 2, prods: [{ name: 'BOTELLA A', pts: 18 }, { name: 'SHOT A', pts: 1.2 }] }))
    expect(screen.getByRole('status').textContent).toBe('Empate · lo define gerenciaANA: 36 puntos y 2 sakesBETO: 36 puntos y 16 sakes')
    cleanup()
    ver(comp({ ...MIN, fin, minPuntos: 100 }))
    expect(screen.getByRole('status').textContent).toBe('Nadie calificó: no hay premio')
  })
  it('terminada con la historia a medio leer: no anuncia un resultado falso', () => {
    ver(comp({ ...MIN, fin: '2027-01-05' }), { '2027-01-05': DIAS['2027-01-05'] })
    expect(screen.getByRole('status').textContent).toContain('Todavía no están leídas')
    expect(document.body.textContent).not.toMatch(/Ganó|Nadie calificó/)
  })
})

describe('«+ Nueva»', () => {
  const cuadro = (n: string) => screen.getByRole('spinbutton', { name: n }) as HTMLInputElement
  const crear = () => screen.getByRole('button', { name: /Crear competencia/ }) as HTMLButtonElement
  const abrir = () => {
    render(<VentasCompetencias dias={DIAS} pm={{}} comps={[]} onRefresh={() => {}} role="owner" />)
    fireEvent.click(screen.getByText('+ Nueva'))
    fireEvent.change(screen.getByPlaceholderText(/Batalla/), { target: { value: 'Copa' } })
  }
  const guardada = () => H.saveComp.mock.calls[0][0] as Comp

  it('guarda los tres datos y antes muestra cómo se va a leer', async () => {
    abrir()
    teclearNumero(cuadro('Mínimo de puntos'), '30')
    teclearNumero(cuadro('Mínimo de productos vendidos'), '3')
    fireEvent.change(screen.getByLabelText('Cómo se llama lo que se vende'), { target: { value: ' sake ' } })
    expect(document.body.textContent).toContain('Para calificar: al menos 30 puntos y 3 sakes')
    fireEvent.click(crear())
    await waitFor(() => expect(H.saveComp).toHaveBeenCalled())
    expect(guardada()).toMatchObject({ minPuntos: 30, minUnidades: 3, nombreUnidad: 'sake' })
  })
  it('vacíos: el JSON no lleva campos nuevos', async () => {
    abrir()
    fireEvent.click(crear())
    await waitFor(() => expect(H.saveComp).toHaveBeenCalled())
    expect(Object.keys(guardada()).sort()).toEqual(['fin', 'id', 'inicio', 'nombre', 'parts', 'premio', 'prods', 'tipo'])
  })
  it.each(['0', '2.5', '-1', '3-'])('«%s» en un mínimo: aviso con el cuadro, botón apagado', texto => {
    abrir()
    for (const n of ['Mínimo de puntos', 'Mínimo de productos vendidos']) {
      teclearNumero(cuadro(n), texto)
      expect(screen.getByRole('alert').textContent).toContain(`«${n}»`)
      expect(crear().disabled).toBe(true)
      teclearNumero(cuadro(n), '')
      expect(crear().disabled).toBe(false)
    }
  })
})
