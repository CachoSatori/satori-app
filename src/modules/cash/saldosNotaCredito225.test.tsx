// @vitest-environment happy-dom
//
// Mig 225 (ítem 40, D-40-2): el saldo a favor de una nota de crédito electrónica, pasado a Caja desde «🔗 Cruce de
// compras», se ve en Caja → Pendientes del proveedor y se resta con «💳 Aplicar crédito» de siempre. D-B4: solo en su
// local. Un saldo cerrado (ya lo descontaron, devolvió, deshecho) vale 0. Lo ven todos los roles de Caja (el cajero
// también: es lo que se le debe menos lo que el proveedor nos debe). Datos ficticios.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { CashMovement, Supplier, SupplierCredit } from '../../shared/types/database'

const { applySpy } = vi.hoisted(() => ({ applySpy: vi.fn<(p: Record<string, unknown>) => Promise<string>>(async () => 'a-id') }))
vi.mock('../../shared/api/cash', () => ({
  createSupplierCredit: vi.fn(), applySupplierCredit: applySpy,
  updateMovementStatus: vi.fn(async () => {}), updateCashMovement: vi.fn(), sendPagoProveedorEmail: vi.fn(),
}))
vi.mock('../../shared/api/feCruce', () => ({
  getConciliacion: vi.fn(async () => ({ ok: false, error: 'x' })), confirmarPagoGrupo: vi.fn(),
}))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => vi.fn(async () => ({ ok: true })) }))

import CashPendientes from './CashPendientes'
import { AplicarCreditoModal } from './CreditoModals'
import { creditoDelLocal, saldoCredito } from './supplierCredits'

const supplier = { id: 'S', name: 'Proveedor de prueba 225', whatsapp: null, notificar_pago: 'no' } as unknown as Supplier
const credito = (o: Partial<SupplierCredit> = {}): SupplierCredit => ({
  id: 'C', supplier_id: 'S', origin: 'nota_credito', amount_crc: 4000, amount_usd: 0, currency: 'CRC',
  fecha_origen: '2026-11-23', motivo: 'Nota de crédito electrónica llegada después del pago', referencia: 'NC …0000000101',
  source_movement_id: null, document_id: null, created_by: null, created_at: '2026-11-25T12:00:00Z', client_op_id: null,
  location_id: 'local-a', fe_nota_id: 'n1', fe_factura_id: 'f1', fe_origen: 'nc_posterior', cerrado_en: null, cerrado_motivo: null, ...o,
})
const mov = (o: Partial<CashMovement> & { location_id?: string }): CashMovement => ({
  id: 'm', session_id: null, status: 'pendiente', amount_crc: 6000, amount_usd: 0, created_at: '2026-11-26T18:00:00Z',
  description: 'Factura de prueba', subcategory: '', shift: null, supplier_name: 'Proveedor de prueba 225', employee_name: null,
  supplier_id: 'S', location_id: 'local-a', ...o,
} as unknown as CashMovement)

afterEach(() => vi.clearAllMocks())

describe('225 · helpers del saldo', () => {
  it('un crédito cerrado vale 0 (aunque no tenga nada aplicado)', () => {
    expect(saldoCredito(credito(), [])).toBe(4000)
    expect(saldoCredito(credito({ cerrado_en: '2026-11-28T12:00:00Z', cerrado_motivo: 'descontado' }), [])).toBe(0)
  })
  it('D-B4: con local, solo en ese local; sin local (cargado a mano antes de la 225), en cualquiera', () => {
    expect(creditoDelLocal(credito(), 'local-a')).toBe(true)
    expect(creditoDelLocal(credito(), 'local-b')).toBe(false)
    expect(creditoDelLocal(credito({ location_id: null }), 'local-b')).toBe(true)
  })
})

describe('225 · Caja → Pendientes (D-40-2)', () => {
  const pintar = (credits: SupplierCredit[], movs: CashMovement[] = [mov({ id: 'p1' })], rol?: string) => render(
    <CashPendientes movements={movs} sessions={[]} suppliers={[supplier]} credits={credits} applications={[]} onRefresh={vi.fn()} rol={rol} />)

  for (const rol of ['cajero', 'manager', 'owner', 'contador']) {
    it(`${rol}: el saldo de la nota se ve en el proveedor, con «se resta al aplicarlo»`, () => {
      const { container, unmount } = pintar([credito()], [mov({ id: 'p1' })], rol)
      expect(screen.getByText(/crédito disponible ₡4\.000/)).toBeTruthy()
      expect(container.querySelector('[data-saldo-nc]')?.textContent).toContain('nota de crédito ₡4.000')
      expect(screen.getByRole('button', { name: /Aplicar crédito \(₡4\.000\)/ })).toBeTruthy()
      unmount()
    })
  }
  it('ronda 3 (345): un saldo «a revisar» vale 0, no suma ni ofrece «Aplicar crédito»', () => {
    expect(saldoCredito(credito({ revisar_en: '2026-11-29T12:00:00Z', revisar_motivo: 'pago_borrado' }), [])).toBe(0)
    pintar([credito({ revisar_en: '2026-11-29T12:00:00Z', revisar_motivo: 'pago_cambio' })])
    expect(screen.queryByText(/crédito disponible/)).toBeNull()
    expect(screen.queryByRole('button', { name: /Aplicar crédito/ })).toBeNull()
  })
  it('un saldo cerrado no suma ni ofrece «Aplicar crédito»', () => {
    pintar([credito({ cerrado_en: '2026-11-28T12:00:00Z', cerrado_motivo: 'descontado' })])
    expect(screen.queryByText(/crédito disponible/)).toBeNull()
    expect(screen.queryByRole('button', { name: /Aplicar crédito/ })).toBeNull()
  })
  it('D-B4: un saldo de otro local no se cuenta en los pendientes de este local', () => {
    pintar([credito({ location_id: 'local-b' })])
    expect(screen.queryByText(/crédito disponible/)).toBeNull()
  })
  it('un crédito cargado a mano (sin local) se ve como siempre y sin la marca de nota', () => {
    const { container } = pintar([credito({ origin: 'sobrepago', location_id: null, fe_nota_id: null, fe_factura_id: null, fe_origen: null })])
    expect(screen.getByText(/crédito disponible ₡4\.000/)).toBeTruthy()
    expect(container.querySelector('[data-saldo-nc]')).toBeNull()
  })
})

describe('225 · «Aplicar crédito» reparte solo entre los pendientes de su local (D-B4)', () => {
  const abrir = (c: SupplierCredit, pendientes: CashMovement[]) => render(
    <AplicarCreditoModal supplier={supplier} credits={[c]} applications={[]} pendientes={pendientes}
      fechaMovimiento={m => m.created_at.slice(0, 10)} onDone={vi.fn()} onClose={vi.fn()} />)

  it('con pendientes en los dos locales, lista y llena solo los del local del saldo', async () => {
    abrir(credito({ location_id: 'local-b', amount_crc: 1000 }), [
      mov({ id: 'pa', description: 'Factura local A', location_id: 'local-a', created_at: '2026-11-20T18:00:00Z' }),
      mov({ id: 'pb', description: 'Factura local B', location_id: 'local-b', amount_crc: 3000 }),
    ])
    expect(screen.queryByText(/Factura local A/)).toBeNull()
    expect(screen.getByText(/Factura local B/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Aplicar \(₡1\.000\)/ }))
    await vi.waitFor(() => expect(applySpy).toHaveBeenCalledTimes(1))
    expect(applySpy.mock.calls[0][0]).toMatchObject({ credit_id: 'C', movement_id: 'pb', amount: 1000 })
  })
  it('sin pendientes de su local: lo dice y no aplica nada', () => {
    abrir(credito({ location_id: 'local-b' }), [mov({ id: 'pa', location_id: 'local-a' })])
    expect(screen.getByText(/es de otro local/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Aplicar/ })).toBeNull()
  })
})
