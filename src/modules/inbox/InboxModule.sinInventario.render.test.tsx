// @vitest-environment happy-dom
// (7-dic, hallazgo 366 de Grok, D-G24-8 (a), decisión del dueño) La Bandeja ya NO muestra el bloque «📦 Inventario
// pendiente» ni el texto «se procesa en Inventario → Revisión», para ningún rol. Render real de InboxModule con 3
// facturas ficticias en «procesado», con ítems y sin movimiento de inventario (lo que antes llenaba el bloque).
// Datos e ids ficticios.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const H = vi.hoisted(() => {
  const factura = (n: number) => ({
    id: `doc-ficticio-${n}`, image_path: `docs/ficticia-${n}.jpg`, sha256: null, clave_fe: null, tipo: 'factura',
    estado: 'procesado', linked_movement_id: `mov-ficticio-${n}`, created_by: 'u-ficticio', created_at: '2026-12-01T15:00:00Z',
    raw_json: { tipo: 'factura', proveedor: `Proveedor Ficticio ${n}`, fecha: '2026-12-01', total: 1000,
                items: [{ descripcion: 'Artículo ficticio', cantidad: 1, precio_unitario: 1000, total: 1000 }] },
  })
  return {
    role: 'owner',
    pendientesInv: vi.fn(async () => [factura(1), factura(2), factura(3)]),
  }
})
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/documents', async (orig) => {
  const actual = await orig<typeof import('../../shared/api/documents')>()
  return { ...actual, listInbox: async () => [], signedUrl: async () => null }
})
vi.mock('../../shared/api/movimientosLivianos', () => ({ getMovimientosPendientes: async () => [] }))
vi.mock('../../shared/api/cash', () => ({
  getSuppliers: async () => [], updateMovementStatus: vi.fn(), upsertSupplier: vi.fn(),
  getOpenCashSession: async () => null, createCashMovement: vi.fn(),
}))
vi.mock('../../shared/api/finance', () => ({ getFinanceAccounts: async () => [] }))
vi.mock('../../shared/api/exchangeRate', () => ({ getCurrentRate: async () => 600 }))
vi.mock('../../shared/api/inventoryIngest', () => ({ listDocsNeedingInventory: H.pendientesInv }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u-ficticio', role: H.role } }) }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => async () => ({ ok: true }) }))

import InboxModule from './InboxModule'

afterEach(() => { cleanup(); H.pendientesInv.mockClear() })

describe('Bandeja · sin «Inventario pendiente» (hallazgo 366)', () => {
  it.each(['owner', 'manager', 'contador', 'cajero'])('%s: 3 facturas procesadas sin movimiento → no aparece el bloque', async (role) => {
    H.role = role
    render(<MemoryRouter><InboxModule /></MemoryRouter>)
    await screen.findByText('SACAR FOTO DE LA FACTURA')   // ya cargó (la carga termina antes de pintar esto)
    const texto = document.body.textContent ?? ''
    expect(texto.match(/Inventario pendiente/g) ?? []).toHaveLength(0)
    expect(texto.match(/Inventario → Revisión/g) ?? []).toHaveLength(0)
    expect(texto).not.toContain('Proveedor Ficticio')
    expect(H.pendientesInv).not.toHaveBeenCalled()
    expect(screen.getByText(/Bandeja vacía/)).toBeTruthy()   // sin documentos nuevos, la Bandeja dice que está vacía
  })
})
