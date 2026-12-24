// @vitest-environment happy-dom
// (24-dic) Movimientos y Resumen reciben las mismas filas: las del local de esta Caja, con lo que espera en la cola del aparato
// (sin señal; todavía sin local). Datos ficticios.
import { it, expect, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'owner', full_name: 'Prueba' } }) }))
vi.mock('../../shared/hooks/useRealtimeRefetch', () => ({ useRealtimeRefetch: () => {} }))
const mov = (id: string, o = {}) => ({ id, session_id: null, movement_type: 'ingreso', amount_crc: 1, status: 'aprobado', created_at: '2026-08-10T18:00:00Z', ...o })
vi.mock('../../shared/api/cash', () => ({
  getOpenCashSession: async () => null,
  getCashSessions: async () => [{ id: 's-st', session_date: '2026-08-10', location_id: 'santa-teresa' }, { id: 's-otro', session_date: '2026-08-10', location_id: 'otro-local' }],
  getAllCashMovements: async () => [mov('en-cola', { _pending: true }), mov('del-local', { location_id: 'santa-teresa' }), mov('de-otro', { location_id: 'otro-local' })],
  getSuppliers: async () => [], getSupplierCredits: async () => [], getCreditApplications: async () => [], getCierresDia: async () => [],
  getCashMovementById: async () => null,
}))
vi.mock('../../shared/api/jornadasConVentas', () => ({ getJornadasConVentas: async () => [] }))
const Filas = ({ movements, sessions }: { movements: { id: string }[]; sessions: { id: string }[] }) =>
  <p data-testid="filas">{[...movements, ...sessions].map(x => x.id).join(' ')}</p>
vi.mock('./CashMovimientos', () => ({ default: Filas }))
vi.mock('./CashResumen', () => ({ default: Filas }))
import CashModule from './CashModule'

it.each(['movimientos', 'resumen'])('«%s» recibe las filas del local de la Caja y las que esperan señal', async vista => {
  render(<MemoryRouter initialEntries={[`/caja?vista=${vista}`]}><CashModule /></MemoryRouter>)
  expect((await screen.findByTestId('filas')).textContent).toBe('en-cola del-local s-st')
  cleanup()
})
