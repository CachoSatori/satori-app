// @vitest-environment happy-dom
// (24-dic) Resumen diario: «Ingresos», «Egresos» y «Saldo» = Movimientos con Desde y Hasta en ese día (las dos pantallas reales),
// en pantalla y al compartir; y si el cierre cuadró. La base simulada filtra de verdad. Montos inventados.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { CashMovement, CashSession } from '../../shared/types/database'
import { desdeBase, type Base, type Fila } from '../../test/baseSimulada.testutil'

const H = vi.hoisted(() => ({ base: { tablas: {}, falla: () => false } as Base, ops: [] as unknown[], demora: null as Promise<void> | null }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'p1', role: 'owner' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: { from: (t: string) => desdeBase(H.base)(t) } }))
vi.mock('../../shared/offline/outbox', async orig => ({ ...(await orig<object>()), pendingOps: async () => H.ops }))
vi.mock('../ventas/ventasFuente', async orig => ({ ...(await orig<object>()), ventasDelRango: async (d: string) => { if (d === '2026-12-21') await H.demora; return { dias: {}, pm: {} } } }))
vi.mock('../../shared/api/finance', () => ({ getFinanceAccounts: async () => [] }))
vi.mock('../../shared/api/documents', () => ({ listDocsForMovements: async () => [] }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => async () => ({ ok: true }) }))
vi.mock('../cash/deletionNote', () => ({ useDeletionNote: () => async () => 'n' }))
vi.mock('../../shared/FacturaVerify', () => ({ default: () => null }))
vi.mock('../../shared/FacturaThumbs', () => ({ default: () => null }))
vi.mock('../../shared/api/facturas', () => ({ movementAttachments: () => [] }))

import ResumenDiario from './ResumenDiario'
import CashMovimientos from '../cash/CashMovimientos'
import { filasDelLocal, LOCAL_CAJA } from '../cash/fechaPendiente'
import { aplicarReemplazos, claveReemplazos, leerTodosLosReemplazos } from '../cash/reemplazoPago'
import { fi, fd } from '../../shared/utils'

const LOC = { location_id: 'santa-teresa' }
const turno = (id: string, session_date: string, status = 'closed'): Fila => ({ id, session_date, status, cajero_name: `Persona ${id}`, created_at: `${session_date}T17:00:00Z`, ...LOC })
const mov = (id: string, amount_crc: number, o: Fila = {}): Fila => ({ id, session_id: null, movement_type: 'egreso_mercaderia', amount_crc, amount_usd: 0, status: 'aprobado',
  description: id, subcategory: '', method: 'Efectivo', shift: '', caja_origen: 'Caja Fuerte', created_at: '2026-12-21T18:00:00Z', ...LOC, ...o })
const venta = (id: string, dia: string, crc: number, created_at: string, amount_usd = 0) =>
  mov(id, crc, { movement_type: 'ingreso', subcategory: 'Ventas cierre', description: `Ventas efectivo Noche ${dia}`, created_at, amount_usd })
const cierre = (session_date: string, diferencia_crc: number | null, o: Fila = {}): Fila => ({ session_date, tipo: 'completo', diferencia_crc, ajuste_tipo: '', ...LOC, ...o })

const share = vi.fn<(d: { text: string }) => Promise<void>>(async () => {})
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-23T05:30:00Z'))   // 23:30 CR del martes 22-dic
  share.mockClear(); vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share }))
  localStorage.clear(); vi.spyOn(console, 'error').mockImplementation(() => {})
  Object.assign(H, { ops: [], demora: null }); H.base.falla = () => false
  H.base.tablas = {
    cash_sessions: [turno('t20', '2026-12-20'), turno('t21', '2026-12-21'), turno('t22', '2026-12-22', 'open')],
    cash_movements: [
      venta('v21', '2026-12-21', 200_000, '2026-12-22T05:10:00Z', 60),             // sellada a las 23:10 del 21
      venta('v20', '2026-12-20', 90_000, '2026-12-21T06:20:00Z'),                  // la del 20, sellada a las 00:20 del 21
      mov('del-turno', 30_000.4, { session_id: 't21' }), mov('pendiente', 5_000, { session_id: 't21', status: 'pendiente' }),
      mov('rechazado', 7_777, { session_id: 't21', status: 'rechazado' }),
      mov('de-madrugada', 1_500, { session_id: 't21', created_at: '2026-12-22T07:00:00Z' }),   // registrado el 22, del turno del 21
      mov('del-turno-20', 4_400, { session_id: 't20', created_at: '2026-12-21T15:00:00Z' }),   // registrado el 21, del turno del 20
      mov('justo-antes', 111, { created_at: '2026-12-21T05:59:59Z' }), mov('primer-segundo', 222, { created_at: '2026-12-21T06:00:00Z' }),
      mov('ultimo-segundo', 333, { created_at: '2026-12-22T05:59:59Z' }), mov('del-22', 444, { created_at: '2026-12-22T06:00:00Z' }),
      mov('retiro', 100_000, { movement_type: 'traspaso', subcategory: 'Caja Fuerte → Banco' }), mov('apertura', 50_000, { movement_type: 'ingreso', subcategory: 'Apertura pozo' }),
      mov('socios', 0, { movement_type: 'egreso_socios', amount_usd: 10 }), mov('otro-local', 9_999, { location_id: 'otro' }),
      mov('del-22-turno', 2_000, { session_id: 't22', created_at: '2026-12-22T18:00:00Z' }),
    ],
    cash_cierres_dia: [cierre('2026-12-20', -1_200, { ajuste_tipo: 'Faltante' }), cierre('2026-12-21', 80)],
  }
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const caja = () => screen.getByTestId('tarjeta-caja')
const cuadro = () => screen.getByTestId('cierre-cuadro').textContent
const kpi = (n: string) => screen.getByText(n).parentElement!.querySelector('.resumen-kpi-val')!.textContent
async function abrir(fecha: string) {
  render(<MemoryRouter><ResumenDiario /></MemoryRouter>)
  await screen.findByTestId('tarjeta-caja')
  if (fecha === '2026-12-22') return
  fireEvent.change(document.querySelector('input[type=date]')!, { target: { value: fecha } })
  await waitFor(() => expect(screen.queryByText('Cargando…')).toBeNull())
}
async function compartido() { fireEvent.click(screen.getByText(/Compartir/)); await waitFor(() => expect(share).toHaveBeenCalled()); return share.mock.calls[0][0].text }
/** Las tarjetas de Movimientos para ese día, con las filas que le da CashModule. */
function enMovimientos(fecha: string, cola: Fila[] = []) {
  const filas = filasDelLocal(aplicarReemplazos([...cola, ...H.base.tablas.cash_movements] as { id: string }[], leerTodosLosReemplazos()), LOCAL_CAJA)
  render(<CashMovimientos movements={filas as unknown as CashMovement[]} sessions={H.base.tablas.cash_sessions as unknown as CashSession[]} onRefresh={vi.fn()} />)
  fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: fecha } }); fireEvent.change(screen.getByLabelText('Desde'), { target: { value: fecha } })
  const valor = (l: string) => screen.getByText(l).parentElement!.querySelector('.cd-saldo-val')!.textContent
  const r = [valor('Ingresos (período)'), valor('Egresos (período)'), document.querySelector('.cd-tbl-footer td.r')!.textContent!.replace('+', '')]
  cleanup()
  return r
}
const enResumen = async (fecha: string) => { await abrir(fecha); const r = [kpi('Ingresos'), kpi('Egresos'), kpi('Saldo')]; cleanup(); return r }

describe('Resumen diario = Movimientos de ese día', () => {
  it('al colón: ventas del cierre sin turno, turno de otro día, medianoche, pendientes, rechazados, traspaso, apertura y otro local', async () => {
    expect(await enResumen('2026-12-21')).toEqual([fi(290_000), fi(37_055.4), fi(252_944.6)])
    for (const f of ['2026-12-20', '2026-12-21', '2026-12-22']) expect(await enResumen(f)).toEqual(enMovimientos(f))
  })
  it('lo que este aparato no subió y un cambio de pago sin terminar cuentan igual que en Movimientos', async () => {
    const nuevo = mov('en-cola', 12_000, { location_id: undefined }), deOtro = mov('en-cola-20', 6_000, { session_id: 't20' })
    H.base.tablas.cash_movements.push(mov('viejo', 50_000, { session_id: 't21' }), mov('reemplazo', 45_000, { session_id: 't22', created_at: '2026-12-22T19:00:00Z' }))
    localStorage.setItem(claveReemplazos('t21'), JSON.stringify([{ viejo: 'viejo', nuevo: 'reemplazo', at: Date.now() }]))
    expect(leerTodosLosReemplazos()).toHaveLength(1)
    const antes = await enResumen('2026-12-21')
    H.ops = [nuevo, deOtro].map(payload => ({ client_op_id: 'x', table: 'cash_movements', op: 'insert', payload, created_at: 'x' }))
    const ahora = await enResumen('2026-12-21')
    expect(ahora).toEqual(enMovimientos('2026-12-21', [nuevo, deOtro]))
    expect([antes[1], ahora[1]]).toEqual([fi(37_055.4), fi(49_055.4)])
  })
  it('los dólares van aparte, sin convertir, también al compartir', async () => {
    await abrir('2026-12-21')
    expect(caja().textContent).toContain(`${fd(60)} aparte`); expect(caja().textContent).toContain(`${fd(10)} aparte`); expect(caja().textContent).toContain(`${fd(50)} aparte`)
    const t = await compartido()
    expect(t).toContain(`🏦 Caja: +${fi(290_000)} / -${fi(37_055.4)} ✅ cerrado\n   Saldo: *${fi(252_944.6)}*\n   _Sin las ventas con tarjeta y con los pagos pendientes ya restados._\n   Dólares aparte: +${fd(60)} / -${fd(10)}`)
    expect(t).toContain('🔒 Cierre de caja: *Cuadró*')
  })
})

describe('el cierre', () => {
  it('se fue «Diferencia ventas vs caja» y dice si cuadró', async () => {
    await abrir('2026-12-21')
    expect(cuadro()).toBe('Cierre de cajaCuadró'); expect(screen.queryByText(/Diferencia/)).toBeNull(); cleanup()
    await abrir('2026-12-20')
    expect(cuadro()).toBe('Cierre de cajaFaltaron ₡1.200')
  })
  it('sellado después de medianoche: lo dicen el día del cierre y el día donde cuentan sus ventas', async () => {
    await abrir('2026-12-20')
    expect(caja().textContent).toContain('Las ventas del cierre de este día cuentan el 21/12/2026, cuando se selló.')
    expect(await compartido()).toContain('Las ventas del cierre de este día cuentan el 21/12/2026, cuando se selló.'); cleanup()
    await abrir('2026-12-21')
    expect(caja().textContent).toContain('Incluye las ventas del cierre del 20/12/2026, sellado el 21/12/2026.')
    expect(caja().textContent).not.toContain('cuando se selló')
  })
  it('hoy con el turno abierto y sin cierre, y con solo el mediodía: nunca «Cuadró»', async () => {
    await abrir('2026-12-22')
    expect(caja().textContent).toContain('● Abierto'); expect(caja().textContent).toContain('Las ventas de hoy entran al hacer el Cierre del día.')
    expect(cuadro()).toBe('Cierre de cajasin cierre'); expect(await compartido()).toContain('🔒 Cierre de caja: *sin cierre*'); cleanup()
    H.base.tablas.cash_cierres_dia.push(cierre('2026-12-22', 0, { tipo: 'parcial_mediodia' }))
    await abrir('2026-12-22')
    expect(cuadro()).toBe('Cierre de cajafalta cerrar la noche')
  })
  it('un día viejo sin cierre lo dice; un día sin nada no muestra ₡0', async () => {
    H.base.tablas.cash_cierres_dia = []
    await abrir('2026-12-21')
    expect(caja().textContent).toContain('Este día no tiene Cierre del día.'); cleanup()
    await abrir('2026-12-15')
    expect(caja().textContent).toContain('Sin turno ni movimientos de Caja este día'); expect(caja().textContent).not.toContain('₡')
    expect(screen.queryByText('Cuadre del día')).toBeNull()
  })
})

describe('«Cuadre del día»', () => {
  it('el cierre va solo y primero; las propinas no parecen una resta que termina en «Cuadró»', async () => {
    H.base.tablas.tip_sessions = [{ id: 'p', session_date: '2026-12-21', status: 'closed', pool_total_crc: 9_000, pool_efectivo_crc: 0, pool_efectivo_usd: 0, pool_barra_crc: 0, pool_barra_electronico_crc: 0, exchange_rate: 500 }]
    H.base.tablas.tip_entries = [{ session_id: 'p', employee_id: 'e1', payout_crc: 9_000 }]
    await abrir('2026-12-21')
    expect(document.querySelector('.resumen-reconcile')!.textContent).toBe(
      `Cuadre del díaCierre de cajaCuadróOtros números del día (no son una resta)Ingresos de Caja (sin tarjeta)${fi(290_000)}Propinas distribuidas${fi(9_000)}`)
  })
})

describe('si no se puede leer', () => {
  it.each(['cash_sessions', 'cash_movements'])('%s: lo dice, sin ₡0 ni «Sin turno», en pantalla y al compartir', async t => {
    H.base.tablas.tip_sessions = []
    H.base.falla = x => x === t
    await abrir('2026-12-21')
    expect(caja().textContent).toContain('No se pudo leer la Caja de este día'); expect(caja().textContent).toContain('Sin comprobar')
    expect(caja().textContent).not.toMatch(/₡|Sin turno/)
    expect(screen.queryByText('Ingresos de Caja (sin tarjeta)')).toBeNull()
    expect(cuadro()).toBe(t === 'cash_movements' ? 'Cierre de cajano se pudo leer' : 'Cierre de cajaCuadró')
    if (t === 'cash_sessions') expect(await compartido()).toContain('🏦 Caja: no se pudo leer\n🔒 Cierre de caja: *Cuadró*')
  })
  it('el cierre: «no se pudo leer», y los números siguen', async () => {
    H.base.falla = x => x === 'cash_cierres_dia'
    await abrir('2026-12-21')
    expect([cuadro(), kpi('Ingresos')]).toEqual(['Cierre de cajano se pudo leer', fi(290_000)])
    expect(caja().textContent).not.toContain('Este día no tiene Cierre')
  })
  it('si llegan tantas filas que pudo venir cortado, no suma a medias', async () => {
    H.base.tablas.cash_movements = Array.from({ length: 501 }, (_, i) => mov(`m${i}`, 10))
    await abrir('2026-12-21')
    expect(caja().textContent).toContain('No se pudo leer la Caja de este día')
  })
  it('al pasar rápido de día, la respuesta vieja que llega tarde no pisa la del día elegido', async () => {
    let soltar = () => {}
    H.demora = new Promise<void>(r => { soltar = r })
    render(<MemoryRouter><ResumenDiario /></MemoryRouter>)
    await screen.findByTestId('tarjeta-caja')
    const fecha = document.querySelector('input[type=date]')!
    fireEvent.change(fecha, { target: { value: '2026-12-21' } }); fireEvent.change(fecha, { target: { value: '2026-12-20' } })
    await waitFor(() => expect(cuadro()).toBe('Cierre de cajaFaltaron ₡1.200'))
    soltar(); await new Promise(r => setTimeout(r, 20))
    expect(cuadro()).toBe('Cierre de cajaFaltaron ₡1.200')
  })
})
