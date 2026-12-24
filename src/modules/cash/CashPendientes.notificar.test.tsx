// @vitest-environment happy-dom
//
// mig 047 — al pagar un pendiente, el comprobante por email va SOLO a los proveedores con
// notificar_pago='email' + email cargado. Notificar=No → sin email. (E11) La confirmación sale
// SIEMPRE, una sola. La plata se paga igual (fire-and-forget); el email nunca la bloquea ni la revierte.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within, waitFor, fireEvent } from '@testing-library/react'
import type { CashMovement, Supplier } from '../../shared/types/database'

const api = vi.hoisted(() => ({
  resolverPendiente:      vi.fn(async () => ({ estado: 'hecho' as const })),
  sendPagoProveedorEmail: vi.fn<(ids: string[]) => Promise<void>>(async () => {}),
}))
vi.mock('../../shared/api/cash', async () => ({ ...api, revisarPendientes: (await import('./basePendientes.testutil')).revisarIgual }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => vi.fn(async () => ({ ok: true })) }))

import CashPendientes from './CashPendientes'
import { enBase } from './basePendientes.testutil'
const { resolverPendiente, sendPagoProveedorEmail } = api

const mov = (over: Partial<CashMovement>): CashMovement => enBase({
  id: 'm', session_id: null, status: 'pendiente', amount_crc: 10000, amount_usd: 0,
  created_at: '2026-07-15T18:00:00Z', description: '', subcategory: '', shift: null,
  method: 'Transferencia', caja_origen: 'Banco', supplier_id: null, supplier_name: null, employee_name: null,
  ...over,
} as unknown as CashMovement)

const sup = (over: Partial<Supplier>): Supplier => ({
  id: 's', name: 'S', category: null, contact: null, moneda: 'CRC', ciclo_pago: 'Semanal',
  metodo_pago: 'Transferencia', cuenta_iban: '', aliases: null, is_active: true,
  email: null, whatsapp: null, notificar_pago: 'no', created_at: '', updated_at: '',
  ...over,
})

const provA = mov({ id: 'a1', supplier_id: 'A', supplier_name: 'Alfa', description: 'Fact A', amount_crc: 50000 })
const provB = mov({ id: 'b1', supplier_id: 'B', supplier_name: 'Beta', description: 'Fact B', amount_crc: 30000 })
const provA2 = mov({ id: 'a2', supplier_id: 'A', supplier_name: 'Alfa', description: 'Fact A2', amount_crc: 20000, created_at: '2026-07-16T18:00:00Z' })
const provC = mov({ id: 'c1', supplier_id: 'C', supplier_name: 'Gama', description: 'Fact C', amount_crc: 10000 })
const suppliers = [
  sup({ id: 'A', name: 'Alfa', email: 'alfa@ejemplo.test', notificar_pago: 'email' }),  // recibe email
  sup({ id: 'B', name: 'Beta', notificar_pago: 'no' }),                          // no
  sup({ id: 'C', name: 'Gama', email: 'gama@ejemplo.test', notificar_pago: 'email' }),  // recibe email
]

const pagarFila = (texto: string) => {
  const fila = screen.getAllByText(texto).map(el => el.closest('tr')).find(Boolean)!
  fireEvent.click(within(fila).getByText('✓ Pagado'))
}

const dialogo = () => screen.findByRole('dialog', { name: 'Confirmar pago' })
const confirmarModal = async () => fireEvent.click(await screen.findByRole('button', { name: 'Sí, marcar pagado' }))
beforeEach(() => { vi.clearAllMocks(); window.confirm = vi.fn(() => true) })

describe('CashPendientes · notificación de pago al proveedor (mig 047)', () => {
  it('Notificar=Email → confirma anunciando el envío y dispara el email SOLO a ese proveedor', async () => {
    render(<CashPendientes movements={[provA, provB]} sessions={[]} suppliers={suppliers} credits={[]} applications={[]} onRefresh={vi.fn()} />)
    pagarFila('Fact A')
    expect((await dialogo()).textContent).toContain('alfa@ejemplo.test')
    expect(resolverPendiente).not.toHaveBeenCalled()
    await confirmarModal()
    await waitFor(() => expect(resolverPendiente).toHaveBeenCalledWith('a1', { status: 'aprobado' }, 'v-a1'))
    expect(window.confirm).not.toHaveBeenCalled()          // una sola confirmación
    expect(sendPagoProveedorEmail).toHaveBeenCalledTimes(1)
    expect(sendPagoProveedorEmail).toHaveBeenCalledWith(['a1'])   // «✓ Pagado» de una sola = lista de 1
  })

  it('Notificar=No → también confirma, sin anunciar correo y sin email', async () => {
    render(<CashPendientes movements={[provA, provB]} sessions={[]} suppliers={suppliers} credits={[]} applications={[]} onRefresh={vi.fn()} />)
    pagarFila('Fact B')
    expect((await dialogo()).textContent).not.toContain('📧')
    await confirmarModal()
    await waitFor(() => expect(resolverPendiente).toHaveBeenCalledWith('b1', { status: 'aprobado' }, 'v-b1'))
    expect(sendPagoProveedorEmail).not.toHaveBeenCalled()
  })

  it('si el usuario cancela, NO paga ni notifica', async () => {
    render(<CashPendientes movements={[provA, provB]} sessions={[]} suppliers={suppliers} credits={[]} applications={[]} onRefresh={vi.fn()} />)
    pagarFila('Fact A')
    fireEvent.click(within(await dialogo()).getByRole('button', { name: 'Cancelar' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(resolverPendiente).not.toHaveBeenCalled()
    expect(sendPagoProveedorEmail).not.toHaveBeenCalled()
  })

  // (19-nov, dueño) UN correo por pago: una sola llamada por proveedor con TODAS sus facturas pagadas en esa acción.
  it('«Marcar todos pagados» con 2 facturas del mismo proveedor → UNA llamada con los 2 ids', async () => {
    render(<CashPendientes movements={[provA, provA2]} sessions={[]} suppliers={suppliers} credits={[]} applications={[]} onRefresh={vi.fn()} />)
    fireEvent.click(screen.getByText('✓ Marcar todos pagados'))
    const msg = (await dialogo()).textContent!
    await confirmarModal()
    await waitFor(() => expect(sendPagoProveedorEmail).toHaveBeenCalledTimes(1))
    expect(resolverPendiente).toHaveBeenCalledTimes(2)
    expect(vi.mocked(sendPagoProveedorEmail).mock.calls[0][0]).toEqual(expect.arrayContaining(['a1', 'a2']))
    expect(vi.mocked(sendPagoProveedorEmail).mock.calls[0][0]).toHaveLength(2)
    // El confirm anuncia UN comprobante para ese proveedor, con la cantidad de facturas.
    expect(msg.match(/📧/g)).toHaveLength(1)
    expect(msg).toContain('Se enviará un comprobante a: Alfa (alfa@ejemplo.test) · 2 facturas')
  })

  it('«Pagar seleccionados» → UNA llamada solo con las facturas elegidas de ese proveedor', async () => {
    render(<CashPendientes movements={[provA, provA2, provC, provB]} sessions={[]} suppliers={suppliers} credits={[]} applications={[]} onRefresh={vi.fn()} />)
    const fila = screen.getAllByText('Fact A2').map(el => el.closest('tr')).find(Boolean)!
    fireEvent.click(within(fila).getByRole('checkbox'))
    fireEvent.click(screen.getByText(/✓ Pagar seleccionados/))
    await confirmarModal()
    await waitFor(() => expect(sendPagoProveedorEmail).toHaveBeenCalledTimes(1))
    expect(sendPagoProveedorEmail).toHaveBeenCalledWith(['a2'])
    expect(resolverPendiente).toHaveBeenCalledTimes(1)
  })
})
