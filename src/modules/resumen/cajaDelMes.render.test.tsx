// @vitest-environment happy-dom
// (27-dic) Un mes de Caja da la misma plata en las tres pantallas reales: Movimientos (Desde y Hasta del mes), Caja → Resumen y
// Reporte mensual, en pantalla y al compartir, con los mismos avisos. La base simulada filtra, pagina y corta callada. Montos inventados.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { CashMovement, CashSession, CreditApplication } from '../../shared/types/database'
import { desdeBase, type Base, type Fila } from '../../test/baseSimulada.testutil'

const H = vi.hoisted(() => ({ base: { tablas: {}, falla: () => false } as Base, ops: [] as unknown[] }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'p1', role: 'owner' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: { from: (t: string) => desdeBase(H.base)(t) } }))
vi.mock('../../shared/offline/outbox', async orig => ({ ...(await orig<object>()), pendingOps: async () => H.ops }))
vi.mock('../../shared/api/tips', () => ({ getActiveEmployees: async () => [] }))
vi.mock('../ventas/ventasFuente', async orig => ({ ...(await orig<object>()), cargarHistEager: async () => ({}), ventasDelRango: async () => ({ dias: {}, pm: {} }) }))
vi.mock('../../shared/api/finance', () => ({ getFinanceAccounts: async () => [] }))
vi.mock('../../shared/api/documents', () => ({ listDocsForMovements: async () => [] }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => async () => ({ ok: true }) }))
vi.mock('../cash/deletionNote', () => ({ useDeletionNote: () => async () => 'n' }))
vi.mock('../../shared/FacturaVerify', () => ({ default: () => null }))
vi.mock('../../shared/FacturaThumbs', () => ({ default: () => null }))
vi.mock('../../shared/api/facturas', () => ({ movementAttachments: () => [] }))

import ReporteMensual from './ReporteMensual'
import { leerCajaDelMes } from './cajaDelMes'
import CashMovimientos from '../cash/CashMovimientos'
import CashResumen from '../cash/CashResumen'
import { filasDelLocal, LOCAL_CAJA } from '../cash/fechaPendiente'
import { aplicarReemplazos, claveReemplazos, leerTodosLosReemplazos } from '../cash/reemplazoPago'
import { fi, fd } from '../../shared/utils'

const LOC = { location_id: 'santa-teresa' }
const turno = (id: string, session_date: string, o: Fila = {}): Fila => ({ id, session_date, status: 'closed', shift_type: 'Día', cajero_name: 'Persona', created_at: `${session_date}T17:00:00Z`, ...LOC, ...o })
const mov = (id: string, amount_crc: number, o: Fila = {}): Fila => ({ id, session_id: null, movement_type: 'egreso_mercaderia', amount_crc, amount_usd: 0, status: 'aprobado',
  description: id, subcategory: '', method: 'Efectivo', shift: '', caja_origen: 'Caja Fuerte', created_at: '2026-07-15T18:00:00Z', ...LOC, ...o })
const venta = (id: string, dia: string, crc: number, created_at: string, amount_usd = 0) =>
  mov(id, crc, { movement_type: 'ingreso', subcategory: 'Ventas cierre', description: `Ventas efectivo Noche ${dia}`, created_at, amount_usd })
/** Lo que pasa el mes de 1.000 filas. */
const muchas = () => Array.from({ length: 1_250 }, (_, i) => mov(`n${String(i).padStart(4, '0')}`, 100 + i % 7, { subcategory: `Categoría ${i % 5}`, session_id: i % 3 ? 'l10' : null }))
const MESES = ['2026-06', '2026-07', '2026-08']

const share = vi.fn<(d: { text: string }) => Promise<void>>(async () => {})
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-08-21T05:30:00Z'))   // 23:30 CR del 20-ago
  share.mockClear(); vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share }))
  localStorage.clear(); vi.spyOn(console, 'error').mockImplementation(() => {})
  H.ops = []; H.base.falla = () => false; H.base.maxRows = 400   // el servidor corta callado antes que la página pedida
  H.base.tablas = {
    cash_sessions: [turno('j30', '2026-06-30'), turno('l10', '2026-07-10'), turno('l31', '2026-07-31'), turno('a5', '2026-08-05'), turno('ajeno', '2026-07-31', { location_id: 'otro' })],
    credit_applications: [{ id: 'k1', applied_to_movement_id: 'del-turno', amount_applied: 6_000, reversed: false },
      { id: 'k2', applied_to_movement_id: 'del-turno', amount_applied: 999, reversed: true }, { id: 'k3', applied_to_movement_id: 'rechazado', amount_applied: 500, reversed: false }],
    cash_movements: [
      venta('v29-jun', '2026-06-29', 210_000, '2026-07-06T19:15:00Z'),              // sellado días después, en otro mes
      venta('v10', '2026-07-10', 500_000, '2026-07-11T03:00:00Z', 75),
      venta('v31', '2026-07-31', 80_000, '2026-08-01T07:16:00Z'),                   // 01:16 del 1-ago: cuenta en agosto
      venta('v30', '2026-07-30', 60_000, '2026-08-01T05:20:00Z'),                   // 23:20 del 31-jul: cuenta en julio
      mov('apertura', 700_000, { movement_type: 'ingreso', subcategory: 'Apertura pozo', description: 'Apertura 2026-07-22' }),
      mov('apertura-vieja', 33_000, { movement_type: 'ingreso', subcategory: 'Ajuste apertura' }),
      mov('del-turno', 40_000.4, { session_id: 'l10', subcategory: 'Pescado' }), mov('pendiente', 7_000, { session_id: 'l10', status: 'pendiente' }),
      mov('rechazado', 900, { session_id: 'l10', status: 'rechazado' }), mov('ingreso-rechazado', 1_100, { movement_type: 'ingreso', status: 'rechazado' }),
      mov('retiro', 300_000, { movement_type: 'traspaso', subcategory: 'Caja Fuerte → Banco' }),
      mov('turno-31', 1_500, { session_id: 'l31', created_at: '2026-08-01T07:00:00Z' }),       // registrado en agosto, del turno del 31-jul
      mov('turno-30-jun', 4_400, { session_id: 'j30', created_at: '2026-07-01T07:00:00Z' }),   // registrado en julio, del turno del 30-jun
      mov('socios', 0, { movement_type: 'egreso_socios', amount_usd: 20 }), mov('otro-local', 9_999, { location_id: 'otro' }),
      mov('turno-ajeno', 2_222, { session_id: 'ajeno', created_at: '2026-08-02T18:00:00Z' }),
      mov('gasto-ago', 3_000, { session_id: 'a5', created_at: '2026-08-05T18:00:00Z' }),
    ],
  }
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

/** Las filas que CashModule les da a Movimientos y a Resumen. */
const deCaja = (cola: Fila[]) => ({
  movements: filasDelLocal(aplicarReemplazos([...cola, ...H.base.tablas.cash_movements] as { id: string }[], leerTodosLosReemplazos()), LOCAL_CAJA) as unknown as CashMovement[],
  sessions: filasDelLocal(H.base.tablas.cash_sessions, LOCAL_CAJA) as unknown as CashSession[],
})
const tarjeta = (l: string) => screen.getByText(l).parentElement!.querySelector('.cd-saldo-val')!.textContent!
function enMovimientos(ym: string, cola: Fila[] = []) {
  render(<CashMovimientos {...deCaja(cola)} onRefresh={vi.fn()} />)
  fireEvent.change(screen.getByLabelText('Desde'), { target: { value: `${ym}-01` } })
  fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5), 0)).toISOString().slice(0, 10) } })
  const r = [tarjeta('Ingresos (período)'), tarjeta('Egresos (período)'), document.querySelector('.cd-tbl-footer td.r')!.textContent!]
  cleanup()
  return r
}
function enResumen(ym: string, cola: Fila[] = []) {
  render(<CashResumen {...deCaja(cola)} applications={H.base.tablas.credit_applications as unknown as CreditApplication[]} />)
  fireEvent.change(screen.getByRole('combobox'), { target: { value: ym } })
  const plata = [tarjeta('Total Ingresos'), tarjeta('Total Egresos'), tarjeta('Resultado')]
  const avisos = ['que-es-resultado', 'cierre-corrido', 'ventas-sin-propinas'].flatMap(t => screen.queryAllByTestId(t).map(e => e.textContent!))
  const dolares = ['Total Ingresos', 'Total Egresos', 'Resultado'].map(l => /\$.*aparte/.exec(screen.getByText(l).parentElement!.textContent!)?.[0] ?? '')
  cleanup()
  return { plata, avisos, dolares }
}
async function abrirReporte(ym: string) {
  render(<MemoryRouter><ReporteMensual /></MemoryRouter>)
  fireEvent.change(screen.getByRole('combobox'), { target: { value: ym } })
  await waitFor(() => expect(document.body.textContent).not.toContain('Cargando'))
}
const celda = (l: string) => [...screen.getByText(l).parentElement!.children].map(e => e.textContent!)
const notas = () => [...screen.getByTestId('notas-caja').querySelectorAll('p')].map(p => p.textContent!)
async function enReporte(ym: string) {
  await abrirReporte(ym)
  const c = ['Ingresos', 'Egresos', 'Resultado'].map(celda), n = notas()
  cleanup()
  return { plata: c.map(x => x[1]), dolares: c.map(x => /\$.*aparte/.exec(x[2] ?? '')?.[0] ?? ''), notas: n }
}

describe('Reporte mensual = Caja → Resumen = Movimientos', () => {
  it('al colón, mes a mes, con más de 1.000 filas y el servidor cortando de a 400', async () => {
    H.base.tablas.cash_movements.push(...muchas())
    const extra = Array.from({ length: 1_250 }, (_, i) => 100 + i % 7).reduce((a, b) => a + b, 0)
    const julio = await enReporte('2026-07')
    expect(julio.plata).toEqual([fi(770_000), fi(48_500.4 + extra), `+${fi(721_499.6 - extra)}`])
    for (const ym of MESES) {
      const r = await enReporte(ym), c = enResumen(ym)
      expect([ym, r.plata]).toEqual([ym, c.plata]); expect([ym, r.plata]).toEqual([ym, enMovimientos(ym)])
      expect([ym, r.dolares]).toEqual([ym, c.dolares])
      expect(c.avisos.length).toBeGreaterThan(1)
      expect([ym, r.notas.slice(-c.avisos.length)]).toEqual([ym, c.avisos])
    }
  }, 60_000)   // dibuja Movimientos entero

  it('dice lo que no suma, lo pendiente y el saldo a favor; los dólares aparte; también al compartir', async () => {
    await abrirReporte('2026-07')
    const n = notas().join('\n')
    expect(n).toContain(`Apertura de caja ${fi(733_000)}`); expect(n).toContain(`Traspaso · Caja Fuerte → Banco ${fi(300_000)}`); expect(n).toContain(`Rechazados ${fi(2_000)}`)
    expect(n).toContain(`Pagos pendientes, ya sumados en los egresos y los ingresos: ${fi(7_000)} (1).`)
    expect(n).toContain(`${fi(6_000)} se cubrió con saldo a favor`)
    expect(n).toMatch(/El cierre del 31\/07\/2026 se selló en Ago 2026/); expect(n).toMatch(/se restan dos veces/)
    expect(celda('Ingresos')).toEqual(['Ingresos', fi(770_000), `${fd(75)} aparte`]); expect(celda('Resultado')[2]).toBe(`+${fd(55)} aparte`)
    fireEvent.click(screen.getByText(/Compartir/)); await waitFor(() => expect(share).toHaveBeenCalled())
    const t = share.mock.calls[0][0].text
    expect(t).toContain(`  Ingresos: ${fi(770_000)}\n  Egresos: ${celda('Egresos')[1]}\n  Resultado: ${celda('Resultado')[1]}\n  Dólares aparte: +${fd(75)} / -${fd(20)}`)
    for (const x of notas()) expect(t).toContain(x)
  })

  it('lo que este aparato no subió y un cambio de pago sin terminar cuentan igual', async () => {
    H.base.tablas.cash_movements.push(mov('viejo', 50_000, { session_id: 'l10' }), mov('reemplazo', 45_000, { session_id: 'l10' }))
    localStorage.setItem(claveReemplazos('l10'), JSON.stringify([{ viejo: 'viejo', nuevo: 'reemplazo', at: Date.now() }]))
    const antes = await enReporte('2026-07')
    const cola = mov('en-cola', 12_000, { location_id: undefined })
    H.ops = [{ client_op_id: 'x', table: 'cash_movements', op: 'insert', payload: cola, created_at: 'x' }]
    const ahora = await enReporte('2026-07')
    expect(ahora.plata).toEqual(enMovimientos('2026-07', [cola])); expect(ahora.plata).toEqual(enResumen('2026-07', [cola]).plata)
    expect(ahora.plata[1]).not.toBe(antes.plata[1])
  })
})

describe('nunca un total parcial', () => {
  it.each(['cash_movements', 'cash_sessions', 'credit_applications'])('si falla %s, lo dice y no muestra plata de Caja', async tabla => {
    H.base.falla = t => t === tabla
    await abrirReporte('2026-07')
    expect(screen.getByRole('alert').textContent).toContain('No se pudieron leer los movimientos de caja.')
    expect(screen.queryByText('Resultado')).toBeNull()
    expect(screen.getByText<HTMLButtonElement>(/Compartir/).disabled).toBe(true)
  })
  it('si una página de más adelante viene vacía, o la base no dice cuántas hay, rechaza', async () => {
    H.base.maxRows = 0
    await expect(leerCajaDelMes('2026-07')).rejects.toThrow(/incompleta/)
    H.base.maxRows = 400; H.base.sinTotal = true
    await expect(leerCajaDelMes('2026-07')).rejects.toThrow(/incompleta/)
    H.base.sinTotal = false
  })
})
