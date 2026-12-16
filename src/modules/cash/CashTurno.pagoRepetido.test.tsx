// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor, within } from '@testing-library/react'
import type { CashSession, Supplier, CashMovement } from '../../shared/types/database'

// (14-dic) Aviso de posible pago repetido en el modal del pago (confirmPago): mismo proveedor, monto y día del turno.
// Harness de CashTurno.editAuth.test.tsx. Datos ficticios.
// (harness:) EDITAR un pago YA guardado = reemplazo (delete_movement_cascade + re-crear) → requiere la MISMA
// autorización de gerencia que el borrado. Antes este camino llamaba la cascada SIN credenciales y
// la RPC (mig 044) rechazaba al cajero con "No autorizado" sin haberle pedido nada. Invariantes:
//   1. Autorizado (modal ok con credenciales) → el borrado-reemplazo viaja CON las credenciales
//      (la RPC las re-valida server-side y audita al autorizante) y el pago se re-crea.
//   2. Rechazado/cancelado → NO se borra ni se re-crea nada (la edición no se guarda).
// Harness espejo de CashTurno.mercaderia.test.tsx.

const { createCashMovementSpy, deleteCashMovementSpy, requireManagerSpy } = vi.hoisted(() => ({
  createCashMovementSpy: vi.fn(async (m: Record<string, unknown>) => ({ ...m, id: 'mov-nuevo', _pending: false })),
  deleteCashMovementSpy: vi.fn(async () => undefined),
  requireManagerSpy: vi.fn(async () => ({ ok: true as boolean, managerEmail: undefined as string | undefined, managerPassword: undefined as string | undefined })),
}))

vi.mock('../../shared/api/cash', () => ({
  // Mig 200 todavía no está en la base (prod antes del pase): el aparato sigue por el camino de siempre (#361).
  reemplazarPagoEnBase: vi.fn(async () => { throw Object.assign(new Error('Could not find the function public.reemplazar_pago_caja'), { code: 'PGRST202', caer: true }) }),
  createCashMovement: createCashMovementSpy,
  createCashSession: vi.fn(),
  closeCashSession: vi.fn(),
  deleteCashMovement: deleteCashMovementSpy,
  // Mig 241: el reemplazo termina por terminarReemplazoPago; delega en el borrado falso.
  terminarReemplazoPago: (v: string, _n: string, nota: string, e?: string, pw?: string) => (deleteCashMovementSpy as unknown as (...a: unknown[]) => Promise<void>)(v, nota, e, pw),
  getPreviousCierre: vi.fn(async () => null),
  discardCashSession: vi.fn(),
  upsertSupplier: vi.fn(),
  updateMiddayCheck: vi.fn(),
}))
vi.mock('../../shared/hooks/useAuth', () => ({
  useAuth: () => ({ profile: { id: 'u1', role: 'cajero', full_name: 'Caja Test' } }),
}))
vi.mock('../../shared/api/tips', () => ({
  getActiveEmployees: vi.fn(async () => []),
  getTipPayoutsSince: vi.fn(async () => []),
}))
vi.mock('../../shared/api/exchangeRate', () => ({ getCurrentRate: vi.fn(async () => 500) }))
vi.mock('../../shared/api/facturas', () => ({
  uploadFacturaPhoto: vi.fn(async () => 'factura/path.jpg'),
  movementAttachments: vi.fn(() => []),
}))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => requireManagerSpy }))
vi.mock('./deletionNote', () => ({ useDeletionNote: () => vi.fn(async () => 'nota') }))
vi.mock('../../shared/FacturaThumbs', () => ({ default: () => null }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
const { confirmarSpy } = vi.hoisted(() => ({ confirmarSpy: vi.fn(async () => true) }))
vi.mock('./pagoRepetido', async (orig) => ({ ...(await orig<typeof import('./pagoRepetido')>()), confirmarPagoRepetido: confirmarSpy }))

import CashTurno from './CashTurno'

const session = { id: 's1', cajero_name: 'Caja Test', shift_type: 'AM', session_date: '2026-07-01',
  initial_suppliers_crc: 0, initial_cash_usd: 0 } as unknown as CashSession
const supplier = { id: 'sup-1', name: 'Pescaderia Test', is_active: true } as unknown as Supplier
const pagoA = { id: 'mov-A', session_id: 's1', created_by: 'u1', movement_type: 'egreso_mercaderia', status: 'aprobado',
  caja_origen: 'Caja Proveedores', method: 'Efectivo', supplier_id: 'sup-1', supplier_name: 'Pescaderia Test',
  amount_crc: 15000, amount_usd: 0, description: 'pago A', created_at: '2026-07-01T16:00:00Z' } as unknown as CashMovement
// B: otro pago del mismo proveedor, mismo turno, ₡20.000, cargado por otra persona (no se lista con ✏️ acá)
const pagoB = { ...pagoA, id: 'mov-B', created_by: 'u2', amount_crc: 20000, description: 'Ref ficticia 88',
  caja_origen: 'Banco', method: 'Transferencia', created_at: '2026-07-01T15:05:00Z' } as unknown as CashMovement

const renderTurno = (sessions: CashSession[] = [session]) => render(
  <CashTurno openSession={session} suppliers={[supplier]} sessions={sessions} sessionMovements={[pagoA]} allMovements={[pagoB]}
    onSessionOpen={vi.fn()} onSessionClose={vi.fn()} onMovAdded={vi.fn()} onError={vi.fn()} onRefresh={vi.fn()} />)
const editarA = async (monto: string) => {
  fireEvent.click(screen.getByTitle('Editar'))
  fireEvent.change(screen.getByLabelText('Monto ₡ del pago'), { target: { value: monto } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '✓ Guardar cambios' })) })
}

describe('CashTurno · modal del pago · posible pago repetido', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_SUPABASE_URL', 'http://localhost:54321')
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test-anon-key')
    createCashMovementSpy.mockReset(); createCashMovementSpy.mockImplementation(async (m: Record<string, unknown>) => ({ ...m, id: 'mov-nuevo', _pending: false }))
    deleteCashMovementSpy.mockClear(); confirmarSpy.mockClear()
    requireManagerSpy.mockReset(); requireManagerSpy.mockResolvedValue({ ok: true, managerEmail: 'boss@ejemplo.test', managerPassword: 'x' })
  })

  it('mismo proveedor, monto y día: sale el aviso DENTRO del modal y no pide autorización ni crea', async () => {
    renderTurno(); await editarA('20000')
    const aviso = screen.getByRole('alertdialog', { name: '¿Es repetido?' })
    expect(aviso.closest('.cd-modal')).not.toBeNull()
    expect(aviso.textContent).toMatch(/09:05 · ref\. «Ref ficticia 88» · cargado por otra persona/)
    expect(requireManagerSpy).not.toHaveBeenCalled()
    expect(createCashMovementSpy).not.toHaveBeenCalled()
  })

  it('«Cancelar»: no crea ni borra nada', async () => {
    renderTurno(); await editarA('20000')
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancelar' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(createCashMovementSpy).not.toHaveBeenCalled()
    expect(deleteCashMovementSpy).not.toHaveBeenCalled()
    expect(confirmarSpy).not.toHaveBeenCalled()
  })

  it('«Sí, es otro pago»: crea UNA sola vez y marca con el id nuevo contra el igual', async () => {
    renderTurno(); await editarA('20000')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sí, es otro pago' })) })
    await waitFor(() => expect(confirmarSpy).toHaveBeenCalledWith('mov-nuevo', ['mov-B'], expect.any(String)))
    expect(createCashMovementSpy).toHaveBeenCalledTimes(1)
    expect(createCashMovementSpy.mock.calls[0][0]).toMatchObject({ supplier_id: 'sup-1', amount_crc: 20000 })
    expect(confirmarSpy).toHaveBeenCalledTimes(1)
  })

  it('si falla el guardado: el pago anterior queda (no se borra) y no hay marca', async () => {
    createCashMovementSpy.mockRejectedValue(new Error('sin conexión'))
    renderTurno(); await editarA('20000')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sí, es otro pago' })) })
    await waitFor(() => expect(createCashMovementSpy).toHaveBeenCalled())
    expect(deleteCashMovementSpy).not.toHaveBeenCalled()
    expect(confirmarSpy).not.toHaveBeenCalled()
  })

  // (16-dic, menor de #548) A y B ya son un par (mismo proveedor, monto y día). Cambiar SOLO la referencia de A no cambia
  // proveedor ni monto: no se vuelve a preguntar (el par ya está en Pendientes) y el cambio sigue con su autorización.
  it('editar solo la referencia de un pago que ya tiene par: sin aviso, pide autorización y guarda, sin marca', async () => {
    const bIgual = { ...pagoB, amount_crc: 15000 } as unknown as CashMovement
    render(
      <CashTurno openSession={session} suppliers={[supplier]} sessions={[session]} sessionMovements={[pagoA]} allMovements={[bIgual]}
        onSessionOpen={vi.fn()} onSessionClose={vi.fn()} onMovAdded={vi.fn()} onError={vi.fn()} onRefresh={vi.fn()} />)
    fireEvent.click(screen.getByTitle('Editar'))
    expect((screen.getByLabelText('Monto ₡ del pago') as HTMLInputElement).value).toBe('15000')
    fireEvent.change(screen.getByPlaceholderText('Nº factura, descripción del pago...'), { target: { value: 'Ref ficticia nueva' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '✓ Guardar cambios' })) })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(requireManagerSpy).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(createCashMovementSpy).toHaveBeenCalledTimes(1))
    expect(createCashMovementSpy.mock.calls[0][0]).toMatchObject({ supplier_id: 'sup-1', amount_crc: 15000 })
    expect(confirmarSpy).not.toHaveBeenCalled()
  })

  it('monto distinto (₡2): sin aviso, sigue el cambio de siempre y sin marca', async () => {
    renderTurno(); await editarA('20002')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await waitFor(() => expect(createCashMovementSpy).toHaveBeenCalledTimes(1))
    expect(confirmarSpy).not.toHaveBeenCalled()
  })
})
