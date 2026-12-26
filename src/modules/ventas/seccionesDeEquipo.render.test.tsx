// @vitest-environment happy-dom
//
// ICP, Cajas y canales y Por línea: qué se ve mientras se lee, cuando una lectura llega tarde y cuando se cae solo una parte.
// Las lecturas quedan esperando hasta que la prueba las suelta. Datos ficticios; reloj de noche en CR.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useEffect, type ReactElement } from 'react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import type { CajeroDay, DiasMap, SaloneroDay } from '../../shared/types/ventas'

type R = { desde: string; hasta: string }
const st = vi.hoisted(() => ({
  lineas: (async () => ({})) as (l: string, r: { desde: string; hasta: string }) => Promise<object>,
  lentes: (async () => ({})) as (r: { desde: string; hasta: string }, l: string) => Promise<object>,
  propinas: (() => []) as (d: string, h: string) => object[],
  pedidas: [] as [string, string][], locales: [] as { id: string; nombre: string }[],
}))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u-1', role: 'owner' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/admin', () => ({ getAllEmployees: async () => [{ id: 'e-1', full_name: 'ANA', role: 'salonero', is_active: true, profile_id: null, pos_name: 'ANA', pos_login: null }] }))
vi.mock('./equipoPropinas', () => ({ getPropinasRango: async (d: string, h: string) => { st.pedidas.push([d, h]); return st.propinas(d, h) } }))
vi.mock('./lineasPeriodo', async real => ({ ...await real<object>(), cargarLineasPeriodo: (l: string, r: R) => st.lineas(l, r) }))
vi.mock('./saloneroLentesDatos', () => ({ getLentesDesdePos: (r: R, l: string) => st.lentes(r, l) }))
vi.mock('./resumenV2Datos', async real => ({ ...await real<object>(), getLocalesVentas: async () => st.locales }))

import { calcularLentes } from './saloneroLentes'
import VentasCajeros from './VentasCajeros'
import VentasICP from './VentasICP'
import VentasSaloneroLineas from './VentasSaloneroLineas'

/** Todos los días de un rango con la misma venta: `ventaDe` dice cuánto, para reconocer de qué rango (y local) es lo que se ve. */
const dias = (r: R, venta: number): DiasMap => {
  const out: DiasMap = {}
  for (let d = Date.parse(r.desde); d <= Date.parse(r.hasta); d += 86_400_000) {
    out[new Date(d).toISOString().slice(0, 10)] = { fileName: 'x', uploadedAt: 'x', saloneros: {
      ANA: { pax: 4, total: venta, com: 0, beb: 0, iCom: 0, iBeb: 0, iva: 0, serv: 0, promPax: 0, promPlato: 0, promBebida: 0, ratioCB: 0, ratioU: 0, bebPax: 0, prods: [] } as SaloneroDay,
      'Cajero turno mañana': { esCajero: true, total: venta, salon: 0, delivery: venta, iva: 0, serv: 0, ordenes: 1, ticketProm: venta, prods: [] } as CajeroDay,
    } }
  }
  return out
}
const lente = (venta: number) => ({ lentes: { ...calcularLentes([], []), netaDiaCrc: venta }, nombres: {}, tickets: 3 })
const turno = (session_date: string, crc = 1_000) => ({ session_date, shift_type: 'PM', employee_id: 'e-1', hours_worked: 6, points: 1, payout_crc: 0, tip_amount_crc: crc, tip_amount_usd: 0, exchange_rate: 500 })
const diasEntre = (d: string, h: string) => Object.keys(dias({ desde: d, hasta: h }, 0))
const texto = () => document.body.textContent!.replace(/\s/g, ' ')
const respirar = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise(r => setTimeout(r, 0)) })

let ir: (u: string) => void = () => {}
function Ir() { const n = useNavigate(); useEffect(() => { ir = u => { void n(u) } }, [n]); return null }
const url = (q: string) => `/ventas?tab=equipo&${q}`
const abrir = async (ui: ReactElement, q: string) => { render(<MemoryRouter initialEntries={[url(q)]}>{ui}<Ir /></MemoryRouter>); await respirar() }
const cambiar = async (q: string) => { act(() => ir(url(q))); await respirar() }

const OCT = 'p=mes&d=2026-10-10&c=anterior', SEP = 'p=mes&d=2026-09-10&c=anterior'
const esBase = (r: R, periodo: string) => !r.desde.startsWith(periodo)

/** Lo leído de cada rango, frenado hasta soltarlo. */
interface Espera { r: R; ok: () => void; mal: () => void }
let espera: Espera[] = []
const frenar = (ventaDe: (r: R) => number) => {
  const de = <T,>(r: R, v: T) => new Promise<T>((ok, mal) => espera.push({ r, ok: () => ok(v), mal: () => mal(new Error('canceling statement: texto de la base')) }))
  st.lineas = (_, r) => de(r, { dias: dias(r, ventaDe(r)), pm: {} })
  st.lentes = r => de(r, lente(ventaDe(r)))
}
const soltar = async (cual: (r: R) => boolean, como: 'ok' | 'mal' = 'ok') => {
  const suyas = espera.filter(e => cual(e.r))
  expect(suyas.length).toBeGreaterThan(0)
  espera = espera.filter(e => !suyas.includes(e))
  suyas.forEach(e => e[como]())
  await respirar()
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-19T05:30:00Z'))
  espera = []; st.pedidas = []; st.locales = [{ id: 'santa-teresa', nombre: 'Local A' }, { id: 'nosara', nombre: 'Local B' }]
  st.propinas = (d, h) => diasEntre(d, h).map(f => turno(f))
})
afterEach(() => { cleanup(); vi.useRealTimers() })

/** La venta por día del rango: 1.000 en octubre, 2.000 en septiembre, 500 en agosto. */
const VENTA: Record<string, number> = { '2026-10': 1_000, '2026-09': 2_000, '2026-08': 500 }
const ventaDe = (r: R) => VENTA[r.desde.slice(0, 7)] ?? 10
const PANTALLAS: [string, ReactElement, Record<'oct' | 'sep', RegExp>][] = [
  ['ICP', <VentasICP />, { oct: /₡31.000 vendido/, sep: /₡60.000 vendido/ }],
  ['Cajas y canales', <VentasCajeros />, { oct: /Total cajeros₡31.000/, sep: /Total cajeros₡60.000/ }],
  ['Por línea', <VentasSaloneroLineas />, { oct: /Neta del período₡1.000/, sep: /Neta del período₡2.000/ }],
]

describe.each(PANTALLAS)('%s', (_, ui, dice) => {
  it('al cambiar de período no se sigue viendo lo del anterior: dice que está leyendo', async () => {
    frenar(ventaDe)
    await abrir(ui, OCT)
    await soltar(r => !esBase(r, '2026-10'))
    expect(texto()).toMatch(dice.oct)
    await cambiar(SEP)
    expect(texto()).not.toMatch(dice.oct)
    expect(texto()).toContain('Leyendo el PoS')
  })

  it('lo que llega tarde, de un período que ya no se mira, no se muestra', async () => {
    frenar(ventaDe)
    await abrir(ui, OCT)
    const [tarde] = espera.filter(e => e.r.desde === '2026-10-01')
    espera = []
    await cambiar(SEP)
    await soltar(r => r.desde === '2026-09-01')
    expect(texto()).toMatch(dice.sep)
    tarde.ok()
    await respirar()
    expect(texto()).toMatch(dice.sep)
    expect(texto()).not.toMatch(dice.oct)
  })

  it('si se cae solo la comparación: «no se pudo leer» y «Reintentar», que relee eso y nada más; no «sin comparación»', async () => {
    frenar(ventaDe)
    await abrir(ui, OCT)
    await soltar(r => r.desde === '2026-10-01')
    await soltar(r => r.desde === '2026-09-01', 'mal')
    const bases = () => [...document.querySelectorAll('[data-base]')].map(b => b.textContent!)
    expect(bases().length).toBeGreaterThan(0)
    for (const b of bases()) expect(b).toMatch(/^no se pudo leer mes anterior \(1–30 sept?\)/)
    expect(texto()).toMatch(dice.oct)                              // el período sigue a la vista
    expect(texto()).not.toMatch(/sin comparación|canceling/)
    expect(screen.getAllByRole('button', { name: 'Reintentar' })).toHaveLength(1)
    espera = []
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await respirar()
    expect(espera.map(e => e.r.desde)).toEqual(['2026-09-01'])
    await soltar(() => true)
    for (const b of bases()) expect(b).toMatch(/^(▲|▼|=|0)/)
    expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull()
  })

  it('al cambiar de local tampoco se sigue viendo lo del otro mientras se lee', async () => {
    frenar(ventaDe)
    await abrir(ui, OCT)
    await soltar(r => r.desde === '2026-10-01')
    expect(texto()).toMatch(dice.oct)
    await cambiar(`${OCT}&local=nosara`)
    expect(texto()).not.toMatch(dice.oct)
    expect(texto()).toContain('Leyendo el PoS')
  })
})

it('Cajas y canales · la lente leída para un período no queda a la vista en otro', async () => {
  st.lineas = async (_, r) => ({ dias: dias(r, ventaDe(r)), pm: {} })
  st.lentes = async () => lente(1_000)
  await abrir(<VentasCajeros />, OCT)
  fireEvent.click(screen.getByRole('button', { name: 'Leer lente por línea' }))
  await respirar()
  expect(texto()).toContain('Lente A')
  await cambiar(SEP)
  expect(texto()).toMatch(/Total cajeros₡60.000/)
  expect(texto()).not.toContain('Lente A')
  expect(screen.getByRole('button', { name: 'Leer lente por línea' })).toBeTruthy()
})

describe('ICP', () => {
  const faltan = () => [...document.querySelectorAll('.est-aviso')].map(a => a.textContent!)
  beforeEach(() => { st.lineas = async (_, r) => ({ dias: dias(r, ventaDe(r)), pm: {} }) })

  it('avisa cuando a la BASE le faltan turnos, con cuántos días y de qué fechas; al período no le falta ninguno', async () => {
    st.propinas = (d, h) => diasEntre(d, h).filter(f => !(f >= '2026-09-01' && f <= '2026-09-10')).map(f => turno(f))
    await abrir(<VentasICP />, OCT)
    expect(faltan()).toEqual([expect.stringMatching(/^Faltan propinas en la comparación\. En 10 de 30 días con ventas de mes anterior \(1–30 sept?\) no hay un turno de propinas cerrado: ese ICP sale más bajo que el real\.$/)])
  })
  it('sin ningún turno en la base, dice por qué no hay comparación', async () => {
    st.propinas = (d, h) => diasEntre(d, h).filter(f => f >= '2026-10-01').map(f => turno(f))
    await abrir(<VentasICP />, OCT)
    expect(faltan()).toEqual([expect.stringMatching(/no hay turnos de propinas cerrados: no se puede comparar\.$/)])
    expect(document.querySelector('[data-base]')!.textContent).toMatch(/^sin comparación/)
  })
  it('con la base completa no avisa nada', async () => {
    await abrir(<VentasICP />, OCT)
    expect(faltan()).toEqual([])
  })

  it('con dos bases distintas, cada una muestra su propio ICP', async () => {
    // Misma venta por día en las tres; la propina, el doble en septiembre y la mitad en octubre de 2025.
    st.lineas = async (_, r) => ({ dias: dias(r, 10_000), pm: {} })
    st.propinas = (d, h) => diasEntre(d, h).map(f => turno(f, f.startsWith('2026-09') ? 2_000 : f.startsWith('2025') ? 500 : 1_000))
    await abrir(<VentasICP />, 'p=mes&d=2026-10-10&c=ambos')
    const bases = [...document.querySelectorAll('[data-base]')].map(b => b.textContent!)
    expect(bases).toHaveLength(2)
    expect(bases[0]).toMatch(/^▼ −10,0 pts vs mes anterior .*: 20[.,]0/)
    expect(bases[1]).toMatch(/^▲ \+5,0 pts vs .*2025.*: 5[.,]0/)
  })

  it('si se cae la tendencia, lo dice y el resto sigue', async () => {
    st.lineas = async (_, r) => { if (r.hasta === '2026-11-18') throw new Error('caída'); return { dias: dias(r, ventaDe(r)), pm: {} } }
    await abrir(<VentasICP />, OCT)
    expect(texto()).toContain('No se pudo leer la tendencia.')
    expect(texto()).toMatch(/₡31.000 vendido/)
  })

  it('un período de más de un año pide las propinas por tramos seguidos, sin saltos ni repetidos', async () => {
    await abrir(<VentasICP />, 'p=rango&desde=2024-02-01&hasta=2026-10-31&c=anterior')
    const suyas = st.pedidas.filter(([d]) => d >= '2024-02-01').sort()
    const tramos: [string, string][] = []
    for (let d = '2024-02-01'; ;) { const t = suyas.find(x => x[0] === d)!; tramos.push(t); if (t[1] === '2026-10-31') break; d = new Date(Date.parse(t[1]) + 86_400_000).toISOString().slice(0, 10) }
    expect(tramos).toHaveLength(3)
    for (const [d, h] of tramos) expect((Date.parse(h) - Date.parse(d)) / 86_400_000).toBeLessThan(366)
  })

  it('las barras de la tendencia no salen planas: cada una con su alto, y una caja con alto definido donde contarlo', async () => {
    // Venta igual todos los meses y propina que crece: el ICP de cada mes es distinto.
    st.lineas = async (_, r) => ({ dias: dias(r, 10_000), pm: {} })
    st.propinas = (d, h) => diasEntre(d, h).map(f => turno(f, Number(f.slice(5, 7)) * 100))
    await abrir(<VentasICP />, OCT)
    for (const cual of ['restaurante', 'salonero']) {
      const caja = document.querySelector<HTMLElement>(`[data-barras="${cual}"]`)!
      expect(caja.style.height, cual).toMatch(/^\d+px$/)
      const barras = [...caja.querySelectorAll<HTMLElement>('div')].filter(d => d.style.transition.startsWith('height'))
      expect(barras, cual).toHaveLength(6)
      const altos = barras.map(b => parseFloat(b.style.height))
      expect([...altos].sort((a, b) => a - b), cual).toEqual(altos)
      expect(new Set(altos).size, cual).toBe(6)
      for (const b of barras) {
        // Un alto en % sobre una caja sin alto propio se dibuja en 0: era el error.
        const hueco = b.parentElement!, columna = hueco.parentElement!
        expect(b.style.height).toMatch(/%$/)
        expect(hueco.style.flex, cual).toMatch(/^1/)
        expect([columna.style.height, columna.style.flexDirection, columna.parentElement === caja], cual).toEqual(['100%', 'column', true])
      }
    }
  })
})
