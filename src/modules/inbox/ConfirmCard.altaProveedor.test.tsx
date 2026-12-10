// @vitest-environment happy-dom
// Proveedores PR 3: en la Bandeja, un proveedor que no existe ya no se crea solo al confirmar con el nombre leído.
// Confirmar avisa; «+ Nuevo proveedor» abre el alta compartida con la cédula de la foto precargada y manda el documento
// (la base corrige la cédula con la FE enlazada). Un proveedor que ya existe se paga igual que siempre. Datos ficticios.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import type { DocumentRow, DocExtract } from '../../shared/api/documents'
import type { Supplier } from '../../shared/types/database'

const m = vi.hoisted(() => ({
  createCash: vi.fn(async (x: Record<string, unknown>) => ({ ...x, id: 'mov-2' })),
  buscar: vi.fn(async (): Promise<unknown[]> => []),
  alta: vi.fn(async (p: { nombre: string }): Promise<unknown> => ({ accion: 'creado', supplier_id: 'nuevo-1', nombre: p.nombre })),
}))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/documents', async (orig) => {
  const actual = await orig<typeof import('../../shared/api/documents')>()
  return { ...actual, signedUrl: async () => null, setDocEstado: vi.fn(async () => undefined), insertInboxMovement: vi.fn() }
})
vi.mock('../../shared/api/cash', () => ({
  getSuppliers: vi.fn(), getAllCashMovements: vi.fn(), updateMovementStatus: vi.fn(),
  getOpenCashSession: async () => ({ id: 's1', shift_type: 'PM' }), createCashMovement: m.createCash,
}))
vi.mock('../../shared/api/proveedores', () => ({
  buscarProveedor: m.buscar, altaProveedor: m.alta,
  getProveedor: async (id: string) => ({ id, name: 'Nuevo Ficticio', is_active: true }),
}))
vi.mock('../../shared/api/finance', () => ({ getFinanceAccounts: async () => [] }))
vi.mock('../../shared/api/exchangeRate', () => ({ getCurrentRate: async () => 600 }))
vi.mock('../../shared/api/inventoryIngest', () => ({ listDocsNeedingInventory: async () => [] }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'cajero' } }) }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => async () => ({ ok: true }) }))

import { ConfirmCard } from './InboxModule'

// Clave ficticia: 506 · 131126 · emisor 003101000009 · consecutivo · situación · seguridad (50 dígitos).
const CLAVE = `506131126003101000009${'0'.repeat(18)}42` + `1${'2'.repeat(8)}`
const leido = (extra: Partial<DocExtract> = {}): DocExtract => ({
  tipo: 'factura', proveedor: 'Nuevo Ficticio', clave_fe: CLAVE, proveedor_cedula: '3101000009', fecha: '2026-11-13',
  fecha_origen: 'clave', moneda: 'CRC', metodo_pago: null, banco: null, referencia: null, subtotal: null, total: 1000,
  items: [], cuenta_qb_sugerida: null, confianza: 0.9, ...extra,
} as DocExtract)
const doc = (raw: DocExtract): DocumentRow => ({ id: 'd1', image_path: 'docs/f.jpg', sha256: 'x', clave_fe: raw.clave_fe, tipo: raw.tipo,
  raw_json: raw, estado: 'nuevo', linked_movement_id: null, created_by: 'u1', created_at: '2026-11-13T20:00:00Z' })
function abrir(raw: DocExtract, suppliers: Supplier[] = []) {
  const onDone = vi.fn()
  render(<ConfirmCard doc={doc(raw)} accounts={[]} suppliers={suppliers} pendientes={[]} tc={600} createdBy="u1" role="cajero"
    onClose={vi.fn()} onDone={onDone} onDiscard={vi.fn()} />)
  return { onDone, confirmar: () => fireEvent.click(screen.getByRole('button', { name: /^✓ Confirmar/ })) }
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-14T05:30:00Z')); m.createCash.mockClear(); m.alta.mockClear(); m.buscar.mockClear() })
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('Bandeja · alta de proveedor con cédula (Proveedores PR 3)', () => {
  it('nombre leído que no existe: Confirmar avisa y no crea nada (ni proveedor ni movimiento)', async () => {
    const { confirmar, onDone } = abrir(leido())
    expect(screen.getByText(/«Nuevo Ficticio» no es proveedor todavía/)).toBeTruthy()
    confirmar()
    expect((await screen.findByText(/Ese proveedor no existe todavía/))).toBeTruthy()
    expect(m.createCash).not.toHaveBeenCalled()
    expect(m.alta).not.toHaveBeenCalled()
    expect(onDone).not.toHaveBeenCalled()
  })

  it('«+ Nuevo proveedor» llega con la cédula de la foto, manda el documento y el pago queda con ese proveedor', async () => {
    const { confirmar, onDone } = abrir(leido())
    fireEvent.click(screen.getByRole('button', { name: '+ Nuevo proveedor' }))
    expect((screen.getByLabelText('Cédula o nombre') as HTMLInputElement).value).toBe('3101000009')
    await waitFor(() => expect(m.buscar).toHaveBeenCalledWith('3101000009'))
    fireEvent.click(await screen.findByRole('button', { name: 'Seguir con esta cédula' }))
    expect((screen.getByLabelText('Nombre del proveedor') as HTMLInputElement).value).toBe('Nuevo Ficticio')
    fireEvent.click(screen.getByRole('button', { name: 'Crear proveedor' }))
    await waitFor(() => expect(m.alta).toHaveBeenCalledWith(expect.objectContaining({ cedula: '3101000009', emiteFe: 'si', documentoId: 'd1' })))
    await waitFor(() => expect(screen.getByText(/Proveedor existente: Nuevo Ficticio/)).toBeTruthy())
    confirmar()
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(m.createCash.mock.calls[0][0]).toMatchObject({ supplier_id: 'nuevo-1' })
  })

  it('proveedor que ya existe: se paga como siempre, sin pasar por el alta', async () => {
    const { confirmar, onDone } = abrir(leido(), [{ id: 'p1', name: 'Nuevo Ficticio', is_active: true } as unknown as Supplier])
    expect(screen.queryByRole('button', { name: '+ Nuevo proveedor' })).toBeNull()
    confirmar()
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(m.createCash.mock.calls[0][0]).toMatchObject({ supplier_id: 'p1' })
    expect(m.alta).not.toHaveBeenCalled()
  })
})
