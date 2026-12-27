// @vitest-environment happy-dom
//
// 22-dic: el pozo de propinas de «Resumen», «Semana» y «Reporte Mensual» (y lo que se comparte) es el total del turno, con la
// propina electrónica de cada salonero. Montos ficticios: casi toda la propina es electrónica.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { ReactElement } from 'react'

type Fila = Record<string, unknown>
const H = vi.hoisted(() => ({ tablas: {} as Record<string, Array<Record<string, unknown>>>, falla: '' }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'p1', role: 'owner' } }) }))
vi.mock('../../shared/api/tips', () => ({ getActiveEmployees: async () => [{ id: 'e1', full_name: 'Persona Ficticia' }] }))
vi.mock('../../shared/api/supabase', () => ({ supabase: { from: (t: string) => {
  let filas = [...(H.tablas[t] ?? [])], uno = false
  const filtro = (f: (x: Fila) => boolean) => { filas = filas.filter(f); return q }
  const q: Record<string, unknown> = {
    select: () => q, order: () => q, range: () => q, limit: (n: number) => { filas = filas.slice(0, n); return q }, maybeSingle: () => { uno = true; return q },
    eq: (c: string, v: unknown) => filtro(x => x[c] === v), neq: (c: string, v: unknown) => filtro(x => x[c] !== v), in: (c: string, v: unknown[]) => filtro(x => v.includes(x[c])),
    gte: (c: string, v: string) => filtro(x => String(x[c]) >= v), lte: (c: string, v: string) => filtro(x => String(x[c]) <= v), lt: (c: string, v: string) => filtro(x => String(x[c]) < v),
    like: (c: string, v: string) => filtro(x => String(x[c] ?? '').includes(v.replaceAll('%', ''))),
    then: (ok: (v: unknown) => unknown) => Promise.resolve(H.falla === t ? { data: null, error: { message: 'falló' } } : { data: uno ? filas[0] ?? null : filas, count: filas.length, error: null }).then(ok),
  }
  return q
} } }))
const DIA = { fileName: 'pos', uploadedAt: 'x', saloneros: { X: { pax: 4, total: 1000, com: 0, beb: 0, iCom: 0, iBeb: 0, iva: 0, serv: 0, promPax: 0, promPlato: 0, promBebida: 0, ratioCB: 0, ratioU: 0, bebPax: 0, prods: [] } } }
vi.mock('../ventas/ventasFuente', async orig => ({ ...(await orig<object>()), cargarHistEager: async () => ({}),
  ventasDelRango: async (desde: string, hasta: string) => ({ dias: Object.fromEntries(['2026-12-14', '2026-12-21', '2026-12-22'].filter(f => f >= desde && f <= hasta).map(f => [f, DIA])), pm: {} }) }))

import ResumenDiario from './ResumenDiario'
import ResumenSemanal from './ResumenSemanal'
import ReporteMensual from './ReporteMensual'
import { fi } from '../../shared/utils'

/** Un turno: `total` es lo que se reparte; en las columnas de la sesión hay solo 2.000 (efectivo y barra). */
const turno = (id: string, session_date: string, total: number | null): Fila => ({ id, session_date, status: total === null ? 'open' : 'closed', created_at: session_date,
  pool_total_crc: total, pool_efectivo_crc: 1_000, pool_efectivo_usd: 0, pool_barra_crc: 500, pool_barra_electronico_crc: 500, exchange_rate: 500 })
const pago = (session_id: string, employee_id: string, payout_crc: number, tip = 0): Fila => ({ session_id, employee_id, payout_crc, covered_role: null, tip_amount_crc: tip, tip_amount_usd: 0, employees: { role: 'salonero' } })
const share = vi.fn<(d: { text: string }) => Promise<void>>(async () => {})
const montar = (x: ReactElement) => render(<MemoryRouter>{x}</MemoryRouter>)
const compartido = async () => { fireEvent.click(screen.getByText(/Compartir/)); await waitFor(() => expect(share).toHaveBeenCalled()); return share.mock.calls[0][0].text }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-23T05:30:00Z'))   // 23:30 CR del martes 22-dic
  share.mockClear(); vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share }))
  H.falla = ''
  H.tablas = {
    tip_sessions: [turno('a', '2026-12-22', 60_000), turno('b', '2026-12-22', 90_000), turno('c', '2026-12-14', 40_000)],
    tip_entries: [pago('a', 'e1', 35_000), pago('a', 'e2', 25_000), pago('b', 'e1', 50_000), pago('b', 'e3', 40_000), pago('c', 'e1', 40_000)],
  }
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('el pozo de propinas en los resúmenes', () => {
  it('Resumen del día: los dos turnos, y el pozo cerrado es lo distribuido; igual al compartir', async () => {
    montar(<ResumenDiario />)
    expect(await screen.findByText('Pool del día · 2 turnos')).toBeTruthy()
    const kpi = (r: string) => screen.getByText(r).parentElement!.textContent
    expect([kpi('Pool total'), kpi('Distribuido'), kpi('Empleados')]).toEqual([`Pool total${fi(150_000)}`, `Distribuido${fi(150_000)}`, 'Empleados3'])
    expect(await compartido()).toContain(`Propinas: *${fi(150_000)}* (3 emps) ✅ cerrado`)
  })
  it('con un turno abierto: lo electrónico ya cargado entra, y dice «Abierto»', async () => {
    H.tablas.tip_sessions[1] = turno('b', '2026-12-22', null)
    H.tablas.tip_entries = [pago('a', 'e1', 60_000), pago('b', 'e1', 0, 30_000), pago('b', 'e3', 0, 8_000)]
    montar(<ResumenDiario />)
    expect((await screen.findByText('Pool total')).parentElement!.textContent).toBe(`Pool total${fi(100_000)}`)
    expect(screen.getByText('● Abierto')).toBeTruthy()
  })
  it.each(['tip_sessions', 'tip_entries'])('si no se puede leer %s lo dice: ni «Sin turno» ni un pozo a medias', async t => {
    H.falla = t
    montar(<ResumenDiario />)
    expect(await screen.findByText('No se pudieron leer las propinas')).toBeTruthy()
    expect(screen.queryByText('Pool total')).toBeNull()
    expect(await compartido()).toContain('Propinas: no se pudieron leer')
  })
  it('turno abierto con propina de alguien cuyo rol no se ve (contador, dado de baja): lo dice, no muestra otro número', async () => {
    H.tablas.tip_sessions[1] = turno('b', '2026-12-22', null)
    H.tablas.tip_entries = [pago('b', 'e1', 0, 30_000), { ...pago('b', 'e9', 0, 9_000), employees: null }]
    montar(<ResumenDiario />)
    expect(await screen.findByText('No se pudieron leer las propinas')).toBeTruthy()
    expect(screen.getByText('Sin comprobar')).toBeTruthy()
  })
  it('Semana: el total de los turnos cerrados, en pantalla y al compartir', async () => {
    montar(<ResumenSemanal />)
    expect((await screen.findByText('Propinas pagadas')).parentElement!.textContent).toContain(fi(150_000))
    expect(await compartido()).toContain(`Propinas: *${fi(150_000)}*`)
  })
  it('Reporte Mensual: total y quincenas, en pantalla y al compartir', async () => {
    montar(<ReporteMensual />)
    await waitFor(() => expect(screen.getByText('Pool total').parentElement!.textContent).toContain(fi(190_000)))
    const texto = await compartido()
    expect(texto).toContain(`Pool total: ${fi(190_000)}  ·  3 turnos`)
    expect(texto).toContain(`Q1: ${fi(40_000)}  ·  Q2: ${fi(150_000)}`)
  })
})
