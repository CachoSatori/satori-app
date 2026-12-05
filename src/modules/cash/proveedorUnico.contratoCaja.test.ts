// Mig 231 (proveedor único, SPEC-flujo-compras-stock C-5) — contrato de pendientes de Caja: la salida es IDÉNTICA con
// los proveedores como vienen hoy y con las columnas nuevas (cedula, cedula_tipo, razon_social, cedula_origen) que
// `getSuppliers` (select '*') va a traer después de la 231. Caja no las lee ni las manda: el alta y la edición de un
// proveedor desde Caja no incluyen la cédula (la carga el dueño desde Inventario). Fixture ficticio.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { computeSupplierStatus } from './proveedoresStatus'
import { maxAplicable, saldoCredito, saldoResidual } from './supplierCredits'
import { payloadProveedor } from '../../shared/utils/proveedorDatosPago'
import type { CashMovement, CreditApplication, Supplier, SupplierCredit } from '../../shared/types/database'

const HOY = '2026-12-05'
const base = (id: string, over: Partial<Supplier> = {}): Supplier => ({
  id, name: `Proveedor ficticio ${id}`, category: null, contact: null, moneda: 'CRC', ciclo_pago: 'Semanal', metodo_pago: 'Efectivo',
  cuenta_iban: '', aliases: null, is_active: true, email: null, whatsapp: null, notificar_pago: 'no',
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', ...over,
})
const CON_CEDULA: Record<string, Partial<Supplier>> = {
  s1: { cedula: '310100023101', cedula_tipo: '02', razon_social: 'Razón social ficticia Uno', cedula_origen: 'vinculo' },
  s2: { cedula: '310100023102', cedula_tipo: '02', razon_social: 'Razón social ficticia Dos', cedula_origen: 'fe_alta' },
  s3: { cedula: null, cedula_tipo: null, razon_social: null, cedula_origen: null },
}
const HOY_SUPS = ['s1', 's2', 's3'].map(id => base(id))
const DESPUES_SUPS = ['s1', 's2', 's3'].map(id => base(id, CON_CEDULA[id]))

const mov = (id: string, sup: string | null, status: string, monto: number, dia: string): CashMovement => ({
  id, supplier_id: sup, status, movement_type: 'egreso_mercaderia', amount_crc: monto, amount_usd: 0,
  created_at: `${dia}T15:00:00Z`, location_id: 'local-ficticio',
} as unknown as CashMovement)
const MOVS = [
  mov('m1', 's1', 'pendiente', 12000, '2026-12-01'), mov('m2', 's1', 'aprobado', 3000, '2026-11-20'),
  mov('m3', 's2', 'pendiente', 4500, '2026-12-02'), mov('m4', 's3', 'pendiente', 800, '2026-12-03'),
  mov('m5', null, 'pendiente', 650, '2026-12-04'),
]
const CREDITOS = [{ id: 'c1', supplier_id: 's1', origin: 'sobrepago', amount_crc: 500, amount_usd: 0, currency: 'CRC',
                    created_at: '2026-11-25T00:00:00Z' }] as unknown as SupplierCredit[]
const APLIC = [{ id: 'a1', credit_id: 'c1', applied_to_movement_id: 'm1', amount_applied: 200, reversed: false }] as unknown as CreditApplication[]

// sin el objeto del proveedor (que sí cambia: trae las columnas nuevas), todo lo que Caja calcula y muestra
const estado = (sups: Supplier[]) => sups.map(s => {
  const { s: _s, ...resto } = computeSupplierStatus(s, MOVS, HOY, APLIC, CREDITOS)
  void _s
  return { id: s.id, name: s.name, email: s.email, notificar_pago: s.notificar_pago, ciclo_pago: s.ciclo_pago, ...resto }
})

describe('231 · contrato de pendientes de Caja', () => {
  it('estado por proveedor (deuda por residual, pagado, agenda, saldo a favor) idéntico con y sin las columnas nuevas', () => {
    expect(estado(DESPUES_SUPS)).toEqual(estado(HOY_SUPS))
    // y no es trivial: s1 debe 12 000 − 200 aplicados y tiene 300 de saldo
    expect(estado(HOY_SUPS)[0]).toMatchObject({ pendingCRC: 11800, saldoDisponible: 300, totalPaid: 3000 })
  })
  it('residual, saldo del crédito y máximo aplicable no dependen del proveedor', () => {
    expect(saldoResidual(MOVS[0], APLIC)).toBe(11800)
    expect(saldoCredito(CREDITOS[0], APLIC)).toBe(300)
    expect(maxAplicable(CREDITOS[0], MOVS[0], APLIC)).toBe(300)
  })
  it('alta y edición de un proveedor desde Caja no mandan la cédula aunque el objeto la traiga', () => {
    const conCedula = { ...DESPUES_SUPS[0], email: '', whatsapp: '' } as unknown as Parameters<typeof payloadProveedor>[0]
    for (const p of [payloadProveedor({ ...conCedula, id: undefined }), payloadProveedor({ ...conCedula, id: 's1' })]) {
      for (const k of ['cedula', 'cedula_tipo', 'razon_social', 'cedula_origen']) expect(p).not.toHaveProperty(k)
    }
  })
  it('ningún archivo de Caja lee ni escribe las columnas nuevas', () => {
    const dir = path.resolve(__dirname)
    const fuentes = fs.readdirSync(dir).filter(f => /\.(ts|tsx)$/.test(f) && !/\.test\./.test(f))
    const usan = fuentes.filter(f => /\b(cedula_tipo|razon_social|cedula_origen)\b|\.cedula\b/.test(fs.readFileSync(path.join(dir, f), 'utf8')))
    expect(usan).toEqual([])
  })
})
