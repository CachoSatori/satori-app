// (14-dic) Posible pago repetido: regla de la pantalla (misma que la 266 en la base). Datos ficticios.
import { describe, it, expect, vi, afterEach } from 'vitest'
import type { CashMovement, CashSession } from '../../shared/types/database'
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
import { pagosIguales, diaCRDe, mismoMonto, idsConRepetido, type ParRepetido } from './pagoRepetido'

const mov = (over: Partial<CashMovement>): CashMovement => ({
  id: 'm', session_id: 's1', created_by: 'u1', movement_type: 'egreso_mercaderia', amount_crc: 125000, amount_usd: 0,
  currency: 'CRC', exchange_rate: 500, description: 'Ref 1', subcategory: '', supplier_id: 'p1', supplier_name: 'Proveedor de prueba',
  employee_name: null, method: 'Transferencia', shift: '', caja_origen: 'Banco', status: 'aprobado', approved_by: null,
  approved_at: null, account_id: null, created_at: '2026-12-14T16:00:00Z', updated_at: '2026-12-14T16:00:00Z', ...over,
} as CashMovement)
const sesiones = [{ id: 's1', session_date: '2026-12-14' }, { id: 's0', session_date: '2026-12-13' }] as CashSession[]
const nuevo = { supplier_id: 'p1', crc: 125000, usd: 0, dia: '2026-12-14' }

afterEach(() => vi.useRealTimers())

describe('pagosIguales', () => {
  it('el caso real: mismo proveedor, monto y día → aviso', () => {
    expect(pagosIguales(nuevo, [mov({ id: 'a' })], sesiones).map(m => m.id)).toEqual(['a'])
  })
  it('₡1 de diferencia avisa; ₡2 no', () => {
    expect(pagosIguales(nuevo, [mov({ id: 'a', amount_crc: 125001 })], sesiones)).toHaveLength(1)
    expect(pagosIguales(nuevo, [mov({ id: 'a', amount_crc: 125002 })], sesiones)).toHaveLength(0)
  })
  it('$ exacto: $100 vs $100,50 no avisa; $100 vs $100 sí', () => {
    const n = { ...nuevo, crc: 0, usd: 100 }
    expect(pagosIguales(n, [mov({ id: 'a', amount_crc: 0, amount_usd: 100.5 })], sesiones)).toHaveLength(0)
    expect(pagosIguales(n, [mov({ id: 'a', amount_crc: 0, amount_usd: 100 })], sesiones)).toHaveLength(1)
  })
  it('otro proveedor, rechazado o ingreso no cuentan', () => {
    expect(pagosIguales(nuevo, [mov({ id: 'a', supplier_id: 'p2' }), mov({ id: 'b', status: 'rechazado' }),
      mov({ id: 'c', movement_type: 'ingreso' })], sesiones)).toHaveLength(0)
  })
  it('el día es el del TURNO (regla 11), no el del registro', () => {
    // registrado hoy pero en el turno de ayer → no es de hoy
    expect(pagosIguales(nuevo, [mov({ id: 'a', session_id: 's0' })], sesiones)).toHaveLength(0)
  })
  it('sin turno: día CR del registro (23:30 CR = 05:30 UTC del día siguiente)', () => {
    const noche = mov({ id: 'a', session_id: null, created_at: '2026-12-15T05:30:00Z' })   // 14-dic 23:30 CR
    expect(diaCRDe(noche, sesiones)).toBe('2026-12-14')
    expect(pagosIguales(nuevo, [noche], sesiones)).toHaveLength(1)
  })
  it('no se cuenta dos veces el mismo movimiento ni el excluido', () => {
    expect(pagosIguales(nuevo, [mov({ id: 'a' }), mov({ id: 'a' })], sesiones)).toHaveLength(1)
    expect(pagosIguales(nuevo, [mov({ id: 'a' })], sesiones, new Set(['a']))).toHaveLength(0)
  })
  it('sin proveedor o sin monto no avisa', () => {
    expect(pagosIguales({ ...nuevo, supplier_id: '' }, [mov({ id: 'a' })], sesiones)).toHaveLength(0)
    expect(pagosIguales({ ...nuevo, crc: 0 }, [mov({ id: 'a', amount_crc: 0 })], sesiones)).toHaveLength(0)
  })
})

describe('mismoMonto e idsConRepetido', () => {
  it('centavos de $ sin coma flotante', () => { expect(mismoMonto(0, 0.1 + 0.2, 0, 0.3)).toBe(true) })
  it('ids de los dos pagos de cada par', () => {
    const p = { mov_a: 'x', mov_b: 'y' } as ParRepetido
    expect([...idsConRepetido([p])].sort()).toEqual(['x', 'y'])
  })
})
