// @vitest-environment happy-dom
// (16-dic, mig 272) Caja → Pendientes: un pendiente generado por la factura electrónica de un servicio se ve y se paga igual
// que cualquier transferencia pendiente; además dice que vino de la FE y cuándo vence. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { CashMovement } from '../../shared/types/database'

const api = vi.hoisted(() => ({ resolverPendiente: vi.fn(async () => ({ estado: 'hecho' as const })), sendPagoProveedorEmail: vi.fn() }))
vi.mock('../../shared/api/cash', async () => ({ ...api, revisarPendientes: (await import('./basePendientes.testutil')).revisarIgual }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => vi.fn(async () => ({ ok: true })) }))
vi.mock('../../shared/utils', async (orig) => ({ ...(await orig<typeof import('../../shared/utils')>()), todayCR: () => '2026-12-20' }))
const mano = vi.hoisted(() => ({ leer: vi.fn(async () => ({ cubiertas: new Map(), sinPago: [] as unknown[] })) }))
vi.mock('./pendienteFe', async (orig) => ({ ...(await orig<typeof import('./pendienteFe')>()), leerFeServicios: mano.leer }))

import CashPendientes from './CashPendientes'
import { enBase } from './basePendientes.testutil'

const mov = (over: Partial<CashMovement>): CashMovement => enBase({
  id: 'm', session_id: null, status: 'pendiente', amount_crc: 0, amount_usd: 0, created_at: '2026-12-16T18:00:00Z',
  description: '', subcategory: 'Proveedor mercadería', shift: '', supplier_name: 'Servicio de prueba', employee_name: '',
  supplier_id: 'sup-1', location_id: 'local-a', method: 'Transferencia', caja_origen: 'Banco', ...over,
} as unknown as CashMovement)

const movs = [
  mov({ id: 'fe1', amount_usd: 250.5, description: 'Servicio de prueba · FE 00100001010000000123 · dic 2026 · vence 2027-01-30 · fact 2026-12-01' }),
  mov({ id: 'fe2', amount_crc: 18000, description: 'Servicio de prueba · FE 00100001010000000124 · nov 2026 · vence 2026-12-15 · fact 2026-11-15' }),
  mov({ id: 'mano', amount_crc: 5000, description: 'Cargado a mano · fact 2026-12-10', supplier_id: 'sup-2', supplier_name: 'Otro de prueba' }),
]
const pintar = () => render(
  <CashPendientes movements={movs} sessions={[]} suppliers={[]} credits={[]} applications={[]} onRefresh={vi.fn()} rol="cajero" />)

beforeEach(() => { window.confirm = vi.fn(() => true) })
afterEach(() => { vi.clearAllMocks() })

describe('CashPendientes — pendientes generados por la FE (mig 272)', () => {
  it('dice que vino de la FE y cuándo vence; la vencida se marca', () => {
    const { container } = pintar()
    expect(screen.getByText(/Desde la factura electrónica · Vence en 41 días \(2027-01-30\)/)).toBeTruthy()
    expect(screen.getByText(/Desde la factura electrónica · Vencida hace 5 días \(2026-12-15\)/)).toBeTruthy()
    expect(container.querySelectorAll('[data-pendiente-fe]')).toHaveLength(2)
    expect(container.querySelector('[data-pendiente-fe="vencida"]')).toBeTruthy()
  })
  it('en el celular: el vencimiento y el «⚠ REVISAR» van junto a la fecha', () => {
    const extra = mov({ id: 'rv', amount_crc: 9000, supplier_id: 'sup-3', supplier_name: 'Internet de prueba',
      description: '⚠ REVISAR: llegó una nota de crédito (1, CRC 9000): no pagar sin revisar · Internet de prueba · FE 9 · dic 2026 · vence 2026-12-31 · fact 2026-12-01' })
    const { container } = render(
      <CashPendientes movements={[...movs, extra]} sessions={[]} suppliers={[]} credits={[]} applications={[]} onRefresh={vi.fn()} rol="cajero" />)
    const fechas = [...container.querySelectorAll('[data-fe-fecha]')].map(e => e.textContent)
    expect(fechas).toEqual(expect.arrayContaining(['Vence 30/01', 'Vencida 15/12', '⚠ REVISAR']))
    expect(fechas).toHaveLength(3)   // el pago a mano no lleva
  })
  it('un pago cargado a mano que ya cubre la FE de un servicio lo dice en su fila', async () => {
    mano.leer.mockResolvedValueOnce({ cubiertas: new Map([['mano', { consecutivo: '00100001010000000555', vence: '2026-12-31' }]]), sinPago: [] })
    pintar()
    expect(await screen.findByText(/Este pago ya cubre la factura electrónica FE 00100001010000000555 \(vence 2026-12-31\): no se creó otro pendiente/)).toBeTruthy()
  })
  it('aviso arriba: facturas de servicios que quedaron sin pago (se borró su pago)', async () => {
    mano.leer.mockResolvedValueOnce({ cubiertas: new Map(), sinPago: [{ comprobante_id: 'c9', supplier_id: 'sup-1', consecutivo: '00100001010000000777',
      vence: '2027-01-10', motivo: 'se borró en Caja el pago cargado a mano que cubría esta factura' }] })
    render(<CashPendientes movements={movs} sessions={[]} suppliers={[{ id: 'sup-1', name: 'Servicio de prueba' } as never]} credits={[]} applications={[]} onRefresh={vi.fn()} rol="cajero" />)
    const r = await screen.findByRole('region', { name: 'Facturas de servicios sin pago' })
    expect(r.textContent).toMatch(/⚠ Facturas de servicios sin pago \(1\)/)
    expect(r.textContent).toMatch(/Servicio de prueba · FE 00100001010000000777 · vence 2027-01-10 — se borró en Caja el pago cargado a mano/)
  })
  it('(289) el «⚠ REVISAR» del rechazo de Hacienda o de la reclasificación se lee entero en la fila', () => {
    const rech = mov({ id: 'rh', amount_crc: 7000, supplier_id: 'sup-4', supplier_name: 'Agua de prueba',
      description: '⚠ REVISAR: Hacienda rechazó esta factura. No pagar sin confirmar. · Agua de prueba · FE 11 · dic 2026 · vence 2026-12-31 · fact 2026-12-01' })
    const recl = mov({ id: 'rc', amount_crc: 6000, supplier_id: 'sup-5', supplier_name: 'Luz de prueba',
      description: '⚠ REVISAR: esta factura se pasó a otra empresa. · Luz de prueba · FE 12 · dic 2026 · vence 2026-12-31 · fact 2026-12-01' })
    const { container } = render(
      <CashPendientes movements={[...movs, rech, recl]} sessions={[]} suppliers={[]} credits={[]} applications={[]} onRefresh={vi.fn()} rol="cajero" />)
    expect(screen.getByText(/⚠ REVISAR: Hacienda rechazó esta factura\. No pagar sin confirmar\./)).toBeTruthy()
    expect(screen.getByText(/⚠ REVISAR: esta factura se pasó a otra empresa\./)).toBeTruthy()
    expect([...container.querySelectorAll('[data-fe-fecha]')].filter(e => e.textContent === '⚠ REVISAR')).toHaveLength(2)
    expect(screen.getAllByText(/revisar antes de pagar/)).toHaveLength(2)
  })
  it('(289) aviso arriba: la nota de débito de un servicio sale como «Nota de débito», no como FE', async () => {
    mano.leer.mockResolvedValueOnce({ cubiertas: new Map(), sinPago: [{ comprobante_id: 'n9', supplier_id: 'sup-1', consecutivo: '00100001020000000888',
      vence: null, motivo: 'nota de débito de un servicio, CRC 2500: no tiene pendiente en Caja; si hay que pagarla, cargala a mano', nd: true }] })
    render(<CashPendientes movements={movs} sessions={[]} suppliers={[{ id: 'sup-1', name: 'Servicio de prueba' } as never]} credits={[]} applications={[]} onRefresh={vi.fn()} rol="cajero" />)
    const r = await screen.findByRole('region', { name: 'Facturas de servicios sin pago' })
    expect(r.textContent).toMatch(/Servicio de prueba · Nota de débito 00100001020000000888 — nota de débito de un servicio/)
    expect(r.textContent).not.toMatch(/· FE 00100001020000000888/)
  })
  it('el de dólares sale en la columna $; se paga con el mismo «✓ Pagado» (solo estado)', async () => {
    pintar()
    expect(screen.getAllByText(/250,50|250\.50/).length).toBeGreaterThan(0)
    const fila = screen.getByText(/Vence en 41 días/).closest('tr')!
    fireEvent.click([...fila.querySelectorAll('button')].find(b => b.textContent === '✓ Pagado')!)
    fireEvent.click(await screen.findByRole('button', { name: 'Sí, marcar pagado' }))
    await waitFor(() => expect(api.resolverPendiente).toHaveBeenCalledWith('fe1', { status: 'aprobado' }, 'v-fe1'))
  })
})
