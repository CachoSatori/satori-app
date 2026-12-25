// @vitest-environment happy-dom
// (E11, regla en Movimientos) Con el CashModule REAL: al cambiar un estado se relee la lista con spinner, y eso desmonta
// Movimientos. Lo que se encontró tiene que seguir a la vista después (visto en Chrome: el aviso no llegaba a verse).
import { it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const h = vi.hoisted(() => ({ lecturas: 0, status: 'pendiente' }))
const fila = () => ({ id: 'm1', session_id: null, status: h.status, amount_crc: 5000, amount_usd: 0, created_at: new Date().toISOString(),
  description: 'Factura 1', subcategory: '', shift: '', supplier_name: 'Proveedor de prueba', supplier_id: 'A', employee_name: '',
  method: 'Efectivo', caja_origen: 'Caja Fuerte', movement_type: 'egreso_mercaderia' })
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'manager', full_name: 'Prueba' } }) }))
vi.mock('../../shared/hooks/useRealtimeRefetch', () => ({ useRealtimeRefetch: () => {} }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => async () => ({ ok: true }) }))
vi.mock('./deletionNote', () => ({ useDeletionNote: () => async () => 'nota' }))
vi.mock('../../shared/api/jornadasConVentas', () => ({ getJornadasConVentas: async () => [] }))
vi.mock('../../shared/api/finance', () => ({ getFinanceAccounts: async () => [] }))
vi.mock('../../shared/api/documents', () => ({ listDocsForMovements: async () => [] }))
vi.mock('../../shared/api/facturas', () => ({ movementAttachments: (): string[] => [] }))
vi.mock('../../shared/FacturaThumbs', () => ({ default: () => null }))
vi.mock('./CashTurno', () => ({ default: () => null }))
vi.mock('../../shared/FacturaVerify', () => ({ default: () => null }))
vi.mock('../../shared/api/cash', async orig => ({
  ...(await orig<typeof import('../../shared/api/cash')>()),
  getOpenCashSession: async () => null, getCashSessions: async () => [], getSuppliers: async () => [], getSupplierCredits: async () => [],
  getCreditApplications: async () => [], getCierresDia: async () => [],
  // Tarda como la red: con promesas instantáneas el spinner no llega a aparecer y no se vería el desmontaje.
  getAllCashMovements: async () => { await new Promise(r => setTimeout(r, 25)); h.lecturas++; return [fila()] },
  cambiarEstadoVisto: async () => { h.status = 'rechazado'; return { estado: 'ya_resuelto', quedo: 'rechazado', avisado: false } },
}))

import CashModule from './CashModule'
import './CashMovimientos'   // CashModule la carga con lazy()

afterEach(cleanup)

it('el aviso sobrevive al refresco y la lista ya muestra lo de ahora; «Cerrar» lo quita', async () => {
  render(<MemoryRouter initialEntries={['/caja?vista=movimientos']}><CashModule /></MemoryRouter>)
  const celda = await screen.findByDisplayValue('Factura 1')
  const antes = h.lecturas
  const estado = () => within(screen.getByDisplayValue('Factura 1').closest('tr')!).getAllByRole('combobox')
    .find(s => within(s).queryByRole('option', { name: 'Pendiente' })) as HTMLSelectElement
  fireEvent.change(estado(), { target: { value: 'Pagado' } })
  await waitFor(() => { expect(h.lecturas).toBeGreaterThan(antes); expect(screen.getByDisplayValue('Factura 1')).not.toBe(celda) })
  expect(estado().value).toBe('Rechazado')
  expect(screen.getByRole('dialog', { name: 'Cambio de estado' }).textContent).toContain('Se veía pendiente, pero ahora figura rechazado. No se pagó.')
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})
