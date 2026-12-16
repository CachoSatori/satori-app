// @vitest-environment happy-dom
// (16-dic, mig 272) Caja → Pendientes: un pendiente generado por la factura electrónica de un servicio se ve y se paga igual
// que cualquier transferencia pendiente; además dice que vino de la FE y cuándo vence. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { CashMovement } from '../../shared/types/database'

const api = vi.hoisted(() => ({ updateMovementStatus: vi.fn(async () => {}), updateCashMovement: vi.fn(), sendPagoProveedorEmail: vi.fn() }))
vi.mock('../../shared/api/cash', () => api)
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => vi.fn(async () => ({ ok: true })) }))
vi.mock('../../shared/utils', async (orig) => ({ ...(await orig<typeof import('../../shared/utils')>()), todayCR: () => '2026-12-20' }))

import CashPendientes from './CashPendientes'

const mov = (over: Partial<CashMovement>): CashMovement => ({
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
  it('el de dólares sale en la columna $; se paga con el mismo «✓ Pagado» (solo estado)', async () => {
    pintar()
    expect(screen.getAllByText(/250,50|250\.50/).length).toBeGreaterThan(0)
    const fila = screen.getByText(/Vence en 41 días/).closest('tr')!
    fireEvent.click(fila.querySelector('button')!)
    await waitFor(() => expect(api.updateMovementStatus).toHaveBeenCalledWith('fe1', 'aprobado'))
    expect(api.updateCashMovement).not.toHaveBeenCalled()
  })
})
