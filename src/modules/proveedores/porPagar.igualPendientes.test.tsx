// @vitest-environment happy-dom
//
// (PR 5, ronda 2 — hallazgo 1 del verificador) «Por pagar» de /proveedores = Caja → «Pendientes», al colón, con un saldo
// a favor aplicado en parte a una factura pendiente. Las dos pantallas se pintan con el MISMO fixture y se comparan.
// Mutación: `totalPorPagar` sumando `amount_crc` crudo → caen las dos (el módulo daría ₡30 000 + ₡8 000 y Caja ₡25 655).
// Datos ficticios.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import type { CashMovement, CreditApplication, Supplier, SupplierCredit } from '../../shared/types/database'

vi.mock('../../shared/api/cash', () => ({
  updateMovementStatus: vi.fn(), updateCashMovement: vi.fn(), sendPagoProveedorEmail: vi.fn(),
  createSupplierCredit: vi.fn(), applySupplierCredit: vi.fn(),
}))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => vi.fn(async () => ({ ok: true })) }))

import CashPendientes from '../cash/CashPendientes'
import { fi } from '../cash/cashUtils'
import { recortarParaRol, totalPorPagar } from './datosProveedores'

const proveedor = {
  id: 'P', name: 'Proveedor de prueba', category: null, contact: null, moneda: 'CRC', ciclo_pago: 'Semanal',
  metodo_pago: 'Transferencia', cuenta_iban: '', aliases: null, is_active: true, email: null, whatsapp: null,
  notificar_pago: 'no', created_at: '', updated_at: '',
} as unknown as Supplier
const mov = (o: Partial<CashMovement>): CashMovement => ({
  id: 'm', session_id: null, status: 'pendiente', amount_crc: 30000, amount_usd: 0, created_at: '2026-11-12T15:00:00Z',
  description: 'Compra', subcategory: 'Compra', shift: null, method: 'Transferencia', caja_origen: 'Banco',
  supplier_id: 'P', supplier_name: 'Proveedor de prueba', employee_name: null, location_id: 'local-a', ...o,
} as unknown as CashMovement)
const credito = {
  id: 'C', supplier_id: 'P', origin: 'sobrepago', amount_crc: 20000, amount_usd: 0, currency: 'CRC', fecha_origen: '2026-11-01',
  motivo: null, referencia: null, source_movement_id: null, document_id: null, created_by: null, created_at: '', client_op_id: null,
} as SupplierCredit
const ap = (id: string, mov: string, monto: number, reversed = false): CreditApplication => ({
  id, credit_id: 'C', applied_to_movement_id: mov, amount_applied: monto, currency: 'CRC', applied_at: '', applied_by: null,
  client_op_id: null, reversed,
})

// f1: ₡30 000 con ₡12 345 aplicados (y una aplicación reversada de ₡999 que no cuenta). f2: ₡8 000 sin aplicar.
const movimientos = [mov({ id: 'f1' }), mov({ id: 'f2', amount_crc: 8000, created_at: '2026-11-13T15:00:00Z' })]
const aplicaciones = [ap('a1', 'f1', 12345), ap('a2', 'f1', 999, true)]

afterEach(() => cleanup())

describe('«Por pagar» del módulo = Caja → «Pendientes» con saldo a favor parcial', () => {
  for (const rol of ['owner', 'contador', 'manager', 'cajero']) {
    it(`${rol}: el mismo total, al colón`, () => {
      const { container } = render(<CashPendientes movements={movimientos} sessions={[]} suppliers={[proveedor]}
        credits={[credito]} applications={aplicaciones} onRefresh={vi.fn()} />)
      const enCaja = container.querySelector('.cd-saldo-val')!.textContent

      const datos = recortarParaRol({ rol, locales: ['local-a'], proveedores: [proveedor], pagos: movimientos,
        aplicaciones, creditos: [credito] })
      const enModulo = totalPorPagar(datos, 'P')

      expect(enModulo).toBe(30000 - 12345 + 8000)
      expect(fi(enModulo)).toBe(enCaja)
    })
  }
})
