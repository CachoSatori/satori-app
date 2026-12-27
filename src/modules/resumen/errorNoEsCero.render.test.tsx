// @vitest-environment happy-dom
//
// 22-dic: en «Semana» y «Reporte Mensual», lo que no se pudo leer se dice y se reintenta: nunca se ve como cero ni se
// comparte. La base simulada responde como Supabase: el error viene en `{ data: null, error }`, no como excepción. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { ReactElement } from 'react'

const H = vi.hoisted(() => ({ falla: new Set<string>(), frenos: {} as Record<string, Promise<void>>, histLecturas: 0 }))
const error = { message: 'fallo simulado' }
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'p1', role: 'owner' } }) }))
vi.mock('../../shared/api/tips', () => ({ getActiveEmployees: async () => { if (H.falla.has('employees')) throw new Error('x'); return [{ id: 'e1', full_name: 'Persona Ficticia' }] } }))
vi.mock('../../shared/api/supabase', () => {
  const turno = (id: string, session_date: string, status = 'closed') => ({ id, session_date, status, pool_total_crc: 60_000, pool_efectivo_crc: 0, pool_efectivo_usd: 0, pool_barra_crc: 0, pool_barra_electronico_crc: 0, exchange_rate: 500 })
  const filas: Record<string, unknown[]> = {
    tip_sessions: [turno('a', '2026-12-22')], tip_entries: [{ session_id: 'a', employee_id: 'e1', payout_crc: 60_000 }],
    cash_movements: [{ id: 'm', session_id: null, location_id: 'santa-teresa', movement_type: 'ingreso', amount_crc: 70_000, subcategory: '', status: 'aprobado', created_at: '2026-12-22T20:00:00Z' }],
  }
  return { supabase: { from: (t: string) => {
    const q: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => Promise.resolve(H.falla.has(t) ? { data: null, error } : { data: filas[t] ?? [], count: filas[t]?.length ?? 0, error: null }).then(ok) }
    for (const m of ['select', 'eq', 'in', 'gte', 'lte', 'lt', 'like', 'order', 'range']) q[m] = () => q
    return q
  } } }
})
const dia = (total: number) => ({ fileName: 'pos', uploadedAt: 'x', saloneros: { X: { pax: 4, total, com: 0, beb: 0, iCom: 0, iBeb: 0, iva: 0, serv: 0, promPax: 0, promPlato: 0, promBebida: 0, ratioCB: 0, ratioU: 0, bebPax: 0, prods: [] } } })
const VENTAS: Record<string, number> = { '2026-11-10': 111_000, '2026-12-14': 40_000, '2026-12-22': 50_000 }
vi.mock('../ventas/ventasFuente', async orig => ({ ...(await orig<object>()),
  cargarHistEager: async () => { H.histLecturas++; if (H.falla.has('ventas_hist')) throw new Error('x'); return {} },
  ventasDelRango: async (desde: string, hasta: string) => {
    await H.frenos[hasta]
    if (H.falla.has('pos') || H.falla.has(`pos ${desde}`)) throw new Error('x')
    return { dias: Object.fromEntries(Object.entries(VENTAS).filter(([f]) => f >= desde && f <= hasta).map(([f, n]) => [f, dia(n)])), pm: {} }
  } }))

import ResumenSemanal from './ResumenSemanal'
import ReporteMensual from './ReporteMensual'
import { fi } from '../../shared/utils'

const montar = (x: ReactElement) => render(<MemoryRouter>{x}</MemoryRouter>)
const boton = (t: RegExp) => screen.queryByRole<HTMLButtonElement>('button', { name: t })
const texto = () => document.body.textContent!
const share = vi.fn(async () => {})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-23T05:30:00Z'))   // 23:30 CR del 22-dic
  vi.spyOn(console, 'error').mockImplementation(() => {})
  share.mockClear(); vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share }))
  H.falla.clear(); H.frenos = {}; H.histLecturas = 0
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('Semana', () => {
  it.each([
    ['los turnos cerrados', 'tip_sessions', 'las propinas'], ['las ventas del PoS', 'pos', 'las ventas'], ['solo las de la semana anterior', 'pos 2026-12-14', 'las ventas'],
  ])('si no se leen %s: lo dice, sin números ni «Compartir»; «Reintentar» vuelve a leer', async (_q, falla, que) => {
    H.falla.add(falla)
    montar(<ResumenSemanal />)
    expect((await screen.findByRole('alert')).textContent).toContain(`No se pudieron leer ${que}.`)
    expect(texto()).not.toMatch(/₡/)
    expect(boton(/Compartir/)).toBeNull()
    H.falla.clear()
    fireEvent.click(boton(/Reintentar/)!)
    expect((await screen.findByText('Propinas pagadas')).parentElement!.textContent).toContain(fi(60_000))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(boton(/Compartir/)).not.toBeNull()
  })
})

describe('Reporte Mensual', () => {
  const listo = () => waitFor(() => expect(texto()).not.toContain('Cargando'))
  it.each([
    ['tip_sessions', 'las propinas', 'Pool total'], ['tip_entries', 'las propinas', 'Pool total'], ['employees', 'las propinas', 'Pool total'],
    ['cash_movements', 'los movimientos de caja', 'Resultado'], ['cash_sessions', 'los movimientos de caja', 'Resultado'],
    ['credit_applications', 'los movimientos de caja', 'Resultado'], ['pos', 'las ventas', 'Venta neta'], ['ventas_hist', 'las ventas', 'Venta neta'],
  ])('si falla %s: esa sección lo dice, las otras siguen y no se comparte ni se imprime', async (falla, que, cifra) => {
    H.falla.add(falla)
    montar(<ReporteMensual />)
    expect((await screen.findByRole('alert')).textContent).toContain(`No se pudieron leer ${que}.`)
    expect(screen.queryByText(cifra)).toBeNull()
    expect(['Pool total', 'Resultado', 'Venta neta'].filter(c => screen.queryByText(c))).toHaveLength(2)
    expect([boton(/Compartir/)!.disabled, boton(/Imprimir/)!.disabled]).toEqual([true, true])
    H.falla.clear()
    fireEvent.click(boton(/Reintentar/)!)
    await screen.findByText(cifra)
    expect([boton(/Compartir/)!.disabled, boton(/Imprimir/)!.disabled]).toEqual([false, false])
  })
  it('al cambiar de mes y fallar, no quedan los números del mes anterior con el nombre del nuevo', async () => {
    montar(<ReporteMensual />)
    await screen.findByText('Venta neta'); expect(texto()).toContain(fi(90_000))
    H.falla.add('pos')
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '2026-11' } })
    await screen.findByRole('alert')
    expect(texto()).not.toContain(fi(90_000))
    expect(boton(/Compartir/)!.disabled).toBe(true)
  })
  it('un mes que termina de leerse tarde no pisa al elegido después; el histórico se lee una sola vez', async () => {
    let soltar = () => {}
    H.frenos['2026-12-31'] = new Promise<void>(ok => { soltar = ok })
    montar(<ReporteMensual />)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '2026-11' } })
    await listo(); expect(screen.getByText('Venta neta').parentElement!.textContent).toContain(fi(111_000))
    await act(async () => { soltar(); await new Promise(r => setTimeout(r, 20)) })
    expect(screen.getByText('Venta neta').parentElement!.textContent).toContain(fi(111_000))
    const antes = H.histLecturas
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '2026-10' } })
    await listo(); expect(H.histLecturas).toBe(antes)
  })
})
