// @vitest-environment happy-dom
//
// Compras F2 (mig 207) en Caja → Pendientes: quien paga ve el estado del cruce de la factura electrónica en cada
// pendiente (spec §9) y la sugerencia «este pago cubre N facturas» (§5.3). SOLO señal: el botón «✓ Pagado» sigue
// haciendo exactamente lo mismo (pagar no depende del cruce) y sin rol de gerencia no se pide nada. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { CashMovement, CashSession } from '../../shared/types/database'
import type { ComprobanteCruce, Conciliacion, RecepcionCruce } from '../../shared/fe/cruce'

const H = vi.hoisted(() => ({ conc: null as unknown, exactas: null as unknown, app: new Set<string>(), soltadas: new Map<string, unknown>(), errorUnir: null as string | null }))
const api = vi.hoisted(() => ({ updateMovementStatus: vi.fn(async () => {}), updateCashMovement: vi.fn(), sendPagoProveedorEmail: vi.fn() }))
const cruce = vi.hoisted(() => ({
  getCruceAlDia: vi.fn(async () => (H.conc ? { ok: true, data: { conc: H.conc, exactas: H.exactas, app: H.app, soltadas: H.soltadas, errorUnir: H.errorUnir } } : { ok: false, error: 'x' })),
  deshacerPagoGrupo: vi.fn(async () => ({ ok: true, data: { resultado: 'deshecho' } })),
  confirmarPagoGrupo: vi.fn(async () => ({ ok: true, data: { resultado: 'confirmado' } })),
  confirmarPagoExacto: vi.fn(async () => ({ ok: true, data: { resultado: 'confirmado' } })),
}))
vi.mock('../../shared/api/cash', () => api)
vi.mock('../../shared/api/feCruce', () => cruce)
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => vi.fn(async () => ({ ok: true })) }))

import CashPendientes from './CashPendientes'

const mov = (over: Partial<CashMovement>): CashMovement => ({
  id: 'm', session_id: null, status: 'pendiente', amount_crc: 1000, amount_usd: 0, created_at: '2026-11-25T18:00:00Z',
  description: '', subcategory: '', shift: null, supplier_name: 'Proveedor de prueba 1', employee_name: null,
  supplier_id: 'sup-1', location_id: 'local-a', ...over,
} as unknown as CashMovement)
const rec = (o: Partial<RecepcionCruce>): RecepcionCruce => ({
  document_id: 'd', indice: 0, movimiento: null, location_id: 'local-a', supplier_id: 'sup-1', proveedor: 'Proveedor de prueba 1',
  cedula: null, numero: null, clave_fin: null, fecha: '2026-11-25', total: 1000, moneda: 'CRC', pago_estado: 'pendiente',
  comprobante_id: null, estado: 'falta_fe', dias: 2, dias_limite: 15, historicas_posibles: 0, historica: null, clave_ignorada: false, clave_parecida: null, exacta_de: null, proveedor_leido: null, cedula_base: o.cedula ?? null, cedula_leida_distinta: false, ...o,
})
const fe = (o: Partial<ComprobanteCruce> & { id: string }): ComprobanteCruce => ({
  clave_fin: null, consecutivo: null, tipo: 'factura', location_id: 'local-a', location_original: 'local-a', clase: 'normal',
  emisor_cedula: null, emisor_nombre: null, supplier_id: 'sup-7', fecha_emision: '2026-11-20', moneda: 'CRC', total: 0, esperado: 0,
  margen: 100, estado: 'espera_recepcion', motivo: null, metodo: null, document_id: null, indice: null, total_recepcion: null,
  diferencia: null, hacienda: null, notas: [], factura_id: null, vence: null, candidatos: [], pago_movimiento: null,
  pago_estado: null, pago_via: null, pagada_con_nc_posterior: false, servicio: false, 
  nc_efecto: null, nc_vinculo: null, nc_origen: null, factura_ref: null, saldo_a_favor: 0, ...o,
})

const movs = [
  mov({ id: 'm1', description: 'Factura 1', amount_crc: 10000 }),
  mov({ id: 'm2', description: 'Factura 2', amount_crc: 25000, supplier_name: 'Proveedor de prueba 2', supplier_id: 'sup-2' }),
  mov({ id: 'm3', description: 'Pago semanal', amount_crc: 25000, supplier_name: 'Proveedor de prueba 7', supplier_id: 'sup-7' }),
]
const C: Conciliacion = {
  hoy: '2026-11-28', rol: 'manager', avisos_locales: [], cruce_exacta_auto: false,
  comprobantes: [
    fe({ id: 'c2', supplier_id: 'sup-2', estado: 'montos_distintos', esperado: 25900, total_recepcion: 25000 }),
    fe({ id: 'c29', esperado: 10000, fecha_emision: '2026-11-18' }), fe({ id: 'c30', esperado: 15000, fecha_emision: '2026-11-20' }),
  ],
  recepciones: [
    rec({ document_id: 'd1', movimiento: 'm1', estado: 'conciliada', comprobante_id: 'c1' }),
    rec({ document_id: 'd2', movimiento: 'm2', estado: 'montos_distintos', comprobante_id: 'c2', total: 25000, supplier_id: 'sup-2' }),
  ],
}
const pintar = (rol?: string) => render(
  <CashPendientes movements={movs} sessions={[]} suppliers={[]} credits={[]} applications={[]} onRefresh={vi.fn()} rol={rol} />)

beforeEach(() => { H.conc = C; H.exactas = null; H.app = new Set(); H.soltadas = new Map(); H.errorUnir = null; window.confirm = vi.fn(() => true) })
afterEach(() => { vi.clearAllMocks() })

describe('CashPendientes — estado del cruce de la FE en cada pendiente (mig 207)', () => {
  it('manager (quien paga): conciliada, montos distintos con las dos cifras, y la sugerencia de pago agrupado', async () => {
    pintar('manager')
    expect(await screen.findByText('✓ Conciliada')).toBeTruthy()
    expect(screen.getByText('⚠ Montos distintos: FE ₡25.900 · foto ₡25.000 — revisar antes de pagar')).toBeTruthy()
    expect(screen.getByText(/Este pago cubre 2 facturas electrónicas \(suma ₡25\.000\)/)).toBeTruthy()
    expect(cruce.getCruceAlDia).toHaveBeenCalledTimes(1)
  })
  it('«Confirmar» solo une el pago con sus facturas (no paga) y vuelve a leer el cruce', async () => {
    pintar('contador')
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar' }))
    await waitFor(() => expect(cruce.confirmarPagoGrupo).toHaveBeenCalledWith('m3', ['c29', 'c30']))
    expect(api.updateMovementStatus).not.toHaveBeenCalled()
    expect(api.updateCashMovement).not.toHaveBeenCalled()
    await waitFor(() => expect(cruce.getCruceAlDia).toHaveBeenCalledTimes(2))
  })
  it('pagar sigue igual aunque el cruce diga «montos distintos» (la señal no bloquea ni cambia el pago)', async () => {
    pintar('manager')
    await screen.findByText(/Montos distintos/)
    const fila = screen.getByText('Factura 2').closest('tr')!
    fireEvent.click(fila.querySelector('button')!)   // «✓ Pagado» de esa fila
    await waitFor(() => expect(api.updateMovementStatus).toHaveBeenCalledWith('m2', 'aprobado'))
    expect(cruce.confirmarPagoGrupo).not.toHaveBeenCalled()
  })
  it('sin rol, o cajero: no se pide nada y no aparece ninguna señal (la pantalla queda como antes)', async () => {
    const { unmount } = pintar(undefined)
    await screen.findByText('Factura 1')
    expect(screen.queryByText('✓ Conciliada')).toBeNull()
    unmount()
    pintar('cajero')
    await screen.findByText('Factura 1')
    expect(cruce.getCruceAlDia).not.toHaveBeenCalled()
    expect(document.querySelector('[data-senal-cruce]')).toBeNull()
  })
  it('si la base no responde (antes de la 207, sin red): sin señal, sin error en pantalla', async () => {
    H.conc = null
    pintar('owner')
    await waitFor(() => expect(cruce.getCruceAlDia).toHaveBeenCalled())
    expect(document.querySelector('[data-senal-cruce]')).toBeNull()
    expect(screen.getByText('Factura 1')).toBeTruthy()
  })
})

describe('CashPendientes — pago de varias facturas: la fecha del pago es la de la lista (la del turno)', () => {
  // registrado el 26-nov a las 00:30 CR, en el turno del 25; c30 es del 26
  const pintarTurno = (fechaFe: string) => {
    H.conc = { ...C, comprobantes: [fe({ id: 'c29', esperado: 10000 }), fe({ id: 'c30', esperado: 15000, fecha_emision: fechaFe })] }   // m1 trae «✓ Conciliada»: avisa que el cruce ya se pintó
    const m = mov({ id: 'm3', description: 'Pago semanal', amount_crc: 25000, supplier_id: 'sup-7', session_id: 's1', created_at: '2026-11-26T06:30:00Z' })
    const s = { id: 's1', session_date: '2026-11-25', shift_type: 'Día' } as unknown as CashSession
    render(<CashPendientes movements={[movs[0], m]} sessions={[s]} suppliers={[]} credits={[]} applications={[]} onRefresh={vi.fn()} rol="manager" />)
  }
  it('factura del día del turno: propone', async () => {
    pintarTurno('2026-11-25')
    expect(await screen.findByText(/Este pago cubre 2 facturas/)).toBeTruthy()
  })
  it('factura posterior al día del turno: no propone', async () => {
    pintarTurno('2026-11-26')
    await screen.findByText('✓ Conciliada')
    expect(document.querySelector('[data-sugerencia-grupo]')).toBeNull()
  })
})

describe('CashPendientes — pareja exacta 1 a 1 (mig 264)', () => {
  // m3 (₡25.000) tiene su FE exacta c31 (₡24.999,62, del 8/12); con 15 FE libres más del proveedor, las combinaciones no cuentan
  const muchas = Array.from({ length: 15 }, (_, i) => fe({ id: `x${i}`, esperado: 1000 + i, fecha_emision: '2026-12-01' }))
  const conExacta = (): Conciliacion => ({ ...C, comprobantes: [...C.comprobantes, ...muchas, fe({ id: 'c31', esperado: 24999.62, fecha_emision: '2026-12-08' })] })
  const par = { movimiento: 'm3', comprobante: 'c31', moneda: 'CRC', monto: 25000, esperado: 24999.62, dias: 1, fecha_pago: '2026-12-07', fecha_fe: '2026-12-08',
                tipo: 'exacta' as const, n_pagos: 1 }
  it('la pareja exacta gana sobre las combinaciones y se confirma con un toque (no paga)', async () => {
    H.conc = conExacta()
    H.exactas = new Map([['m3', par]])
    pintar('manager')
    expect(await screen.findByText(/Calza con su factura electrónica \(₡25\.000, del 8\/12\)/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }))
    await waitFor(() => expect(cruce.confirmarPagoExacto).toHaveBeenCalledWith('m3'))
    expect(cruce.confirmarPagoGrupo).not.toHaveBeenCalled()
    expect(api.updateMovementStatus).not.toHaveBeenCalled()
    // P2: UNA llamada por carga
    await waitFor(() => expect(cruce.getCruceAlDia).toHaveBeenCalledTimes(2))
  })
  it('empate: «Hay dos pagos iguales para esta factura» y sin botón Confirmar', async () => {
    H.conc = conExacta()
    H.exactas = new Map([['m3', { ...par, tipo: 'empate' as const, n_pagos: 2 }]])
    pintar('manager')
    expect(await screen.findByText('Hay dos pagos iguales para esta factura: revisá si uno está repetido.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Confirmar' })).toBeNull()
    expect(screen.queryByText(/Calza con su factura/)).toBeNull()
  })
  it('sin las parejas (solo se pudo leer el cruce) y con muchas facturas libres: no dice nada', async () => {
    H.conc = conExacta()
    pintar('manager')
    await screen.findByText('✓ Conciliada')
    expect(document.querySelector('[data-sugerencia-grupo]')).toBeNull()
    expect(screen.queryByText(/combinaciones/)).toBeNull()
  })
})

describe('CashPendientes — las exactas se unen solas (mig 300)', () => {
  const unida = (): Conciliacion => ({ ...C, comprobantes: [...C.comprobantes, fe({ id: 'c31', esperado: 25000, pago_via: 'grupo', pago_movimiento: 'm3' })] })
  const otro = { fecha: '2026-12-08', monto: 25000, moneda: 'CRC', pagado: true }
  const base = { movimiento: 'm3', comprobante: 'c31', moneda: 'CRC', monto: 25000, esperado: 25000, dias: 1, fecha_pago: '2026-12-07', fecha_fe: '2026-12-08', n_pagos: 2, otro }
  it('«✓ Cubre 1 factura electrónica», dice que la unió la app y no hay «Confirmar»', async () => {
    H.conc = unida(); H.app = new Set(['m3'])
    pintar('manager')
    const s = (await screen.findByText(/✓ Cubre 1 factura electrónica \(₡25\.000\)/)).closest('[data-senal-cruce]')!
    expect(s.textContent).toContain('la unió la app')
    expect(screen.queryByRole('button', { name: 'Confirmar' })).toBeNull()
  })
  it('la que confirmó una persona no dice que la unió la app', async () => {
    H.conc = unida()
    pintar('manager')
    expect((await screen.findByText(/✓ Cubre 1 factura/)).textContent).not.toContain('la app')
    expect(screen.queryByRole('button', { name: 'No es esta factura' })).toBeNull()
  })
  it('«No es esta factura» la separa (pregunta antes), no toca el pago y vuelve a leer', async () => {
    H.conc = unida(); H.app = new Set(['m3'])
    pintar('contador')
    vi.mocked(window.confirm).mockReturnValueOnce(false)
    fireEvent.click(await screen.findByRole('button', { name: 'No es esta factura' }))
    expect(cruce.deshacerPagoGrupo).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'No es esta factura' }))
    await waitFor(() => expect(cruce.deshacerPagoGrupo).toHaveBeenCalledWith('m3', expect.any(String)))
    await waitFor(() => expect(cruce.getCruceAlDia).toHaveBeenCalledTimes(2))
    expect(api.updateMovementStatus).not.toHaveBeenCalled()
  })
  it('pago repetido: el segundo avisa que ya hay otro unido', async () => {
    H.conc = { ...C, comprobantes: [fe({ id: 'c31', esperado: 25000, pago_via: 'grupo', pago_movimiento: 'm9' })] }
    H.exactas = new Map([['m3', { ...base, tipo: 'ya_unida' as const }]])
    pintar('manager')
    expect(await screen.findByText('Ya hay otro pago (₡25.000, del 8/12, ya pagado) unido a la factura electrónica que calza con este: revisá si está repetido.')).toBeTruthy()
  })
  it('pago repetido: el que ya está unido también avisa, sin perder el ✓', async () => {
    H.conc = unida(); H.app = new Set(['m3'])
    H.exactas = new Map([['m3', { ...base, tipo: 'unida_con_otro' as const }]])
    pintar('manager')
    expect(await screen.findByText('Hay otro pago por lo mismo, sin factura (₡25.000, del 8/12, ya pagado): revisá si está repetido.')).toBeTruthy()
    expect(screen.getByText(/✓ Cubre 1 factura/)).toBeTruthy()
  })
  it('la que soltó la app dice por qué, con los dos montos', async () => {
    H.soltadas = new Map([['m3', { movimiento: 'm3', comprobante: 'c31', motivo: 'monto_distinto', moneda: 'CRC', monto: 25000, esperado: 20000, pagado: false }]])
    pintar('manager')
    expect(await screen.findByText(/La app soltó este pago de su factura electrónica: el pago es de ₡25\.000 y la factura ahora es de ₡20\.000\. Revisalo antes de pagar\./)).toBeTruthy()
  })
  it('si la app no pudo unir, lo dice en una línea y el resto sigue', async () => {
    const { unmount } = pintar('manager')
    await screen.findByText('✓ Conciliada')
    expect(document.querySelector('[data-error-unir]')).toBeNull()
    unmount()
    H.errorUnir = '55P03'
    pintar('manager')
    expect(await screen.findByText(/La app no pudo unir sola los pagos con su factura \(55P03\)/)).toBeTruthy()
    expect(screen.getByText('✓ Conciliada')).toBeTruthy()
  })
  it('rechazar un pago vuelve a leer el cruce (su factura queda libre)', async () => {
    pintar('manager')
    await screen.findByText('✓ Conciliada')
    fireEvent.click(screen.getAllByTitle(/Rechazar \(requiere/)[0])
    await waitFor(() => expect(api.updateMovementStatus).toHaveBeenCalledWith(expect.any(String), 'rechazado'))
    await waitFor(() => expect(cruce.getCruceAlDia).toHaveBeenCalledTimes(2))
  })
})
