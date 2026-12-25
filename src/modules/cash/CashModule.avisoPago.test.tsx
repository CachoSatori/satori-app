// @vitest-environment happy-dom
// (mig 317) Con el CashModule REAL: por qué no se cambió un pago tiene que seguir a la vista después de releer. Releer borra el
// error de arriba y el spinner desmonta la pestaña (visto en Chrome: el aviso no llegaba a verse).
import { it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const h = vi.hoisted(() => ({ lecturas: 0 }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'manager', full_name: 'Prueba' } }) }))
vi.mock('../../shared/hooks/useRealtimeRefetch', () => ({ useRealtimeRefetch: () => {} }))
vi.mock('../../shared/api/jornadasConVentas', () => ({ getJornadasConVentas: async () => [] }))
vi.mock('./AvisoDescuentosSeguro', () => ({ default: () => null }))
vi.mock('../../shared/api/cash', async orig => ({
  ...(await orig<typeof import('../../shared/api/cash')>()),
  getOpenCashSession: async () => null, getCashSessions: async () => [], getSuppliers: async () => [], getSupplierCredits: async () => [],
  getCreditApplications: async () => [], getCierresDia: async () => [],
  getAllCashMovements: async () => { await new Promise(r => setTimeout(r, 25)); h.lecturas++; return [] },   // tarda: aparece el spinner
}))
function pantalla(nombre: string) {   // «function»: vi.mock sube arriba de todo
  return { default: (p: { onAvisoFijo: (m: string, sobra?: string) => void; onRefresh: () => void }) =>
    <button onClick={() => { p.onAvisoFijo('El pago ya figura pagado. Borrá el que sobra.', 'nuevo-1'); p.onRefresh() }}>{nombre}</button> }
}
vi.mock('./CashTurno', () => pantalla('caja diaria'))
vi.mock('./CashCierre', () => pantalla('cierre'))

import CashModule from './CashModule'
import './CashTurno'
import './CashCierre'

afterEach(cleanup)

it.each([['turno', 'caja diaria'], ['cierre', 'cierre']])('desde %s: el aviso sigue después de releer y se va solo con «Cerrar»', async (vista, nombre) => {
  render(<MemoryRouter initialEntries={[`/caja?vista=${vista}`]}><CashModule /></MemoryRouter>)
  const b = await screen.findByRole('button', { name: nombre })
  const antes = h.lecturas
  fireEvent.click(b)
  await waitFor(() => { expect(h.lecturas).toBeGreaterThan(antes); expect(screen.getByRole('button', { name: nombre })).toBeTruthy() })
  expect((await screen.findByRole('dialog', { name: 'Pago a proveedor' })).textContent).toContain('El pago ya figura pagado. Borrá el que sobra.')
  expect(screen.getByRole('button', { name: 'Rechazar el pago nuevo' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})
