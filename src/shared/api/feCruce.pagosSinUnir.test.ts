// 28-dic · getPagosSinUnir: pagos a un proveedor sin unir a ninguna factura; si algo falla o viene cortado, null (nunca «no hubo pagos»).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({ falla: '', filas: [] as unknown[], grupos: [] as unknown[], desde: '' }))
vi.mock('./supabase', () => ({ supabase: { from: (t: string) => {
  const r = () => H.falla === t ? { data: null, error: { message: 'x' } } : { data: t === 'cash_movements' ? H.filas : H.grupos, error: null }
  const q: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => Promise.resolve(r()).then(ok) }
  for (const k of ['select', 'in', 'order', 'limit']) q[k] = () => q
  q.eq = (c: string, v: unknown) => { H.grupos = H.grupos.filter(x => (x as Record<string, unknown>)[c] === v); return q }
  q.gte = (_: string, v: string) => { H.desde = v; return q }
  return q
} } }))
import { getPagosSinUnir } from './feCruce'
const m = (id: string, o = {}) => ({ id, supplier_id: 's', location_id: 'l', status: 'aprobado', created_at: '2026-12-02T05:30:00Z', currency: 'CRC', amount_crc: '1500.00', amount_usd: null, ...o })
beforeEach(() => { H.falla = ''; H.filas = [m('a'), m('b'), m('c'), m('d', { status: 'pendiente' })]; H.grupos = [{ cash_movement_id: 'b', vigente: true }] })

describe('getPagosSinUnir', () => {
  it('saca los unidos por grupo y por su foto; el día es el de Costa Rica', async () => {
    expect(await getPagosSinUnir(['s'], '2026-11-03', new Set(['c']))).toEqual([
      { supplier_id: 's', location_id: 'l', fecha: '2026-12-01', estado: 'aprobado', moneda: 'CRC', monto: 1500 }, { supplier_id: 's', location_id: 'l', fecha: '2026-12-01', estado: 'pendiente', moneda: 'CRC', monto: 1500 }])
    expect(H.desde).toBe('2026-11-03T06:00:00Z')
  })
  it('un pago de un grupo soltado (ya no vigente) vuelve a contar como sin unir', async () => {
    H.filas = [m('b')]; H.grupos = [{ cash_movement_id: 'b', vigente: false }]
    expect(await getPagosSinUnir(['s'], '2026-11-03', new Set())).toHaveLength(1)
  })
  it('un pago en dólares cuenta una vez, en dólares, aunque traiga sus colones; el signo no importa', async () => {
    H.filas = [m('u', { currency: 'USD', amount_usd: -50, amount_crc: -25000 }), m('v', { amount_usd: 20, amount_crc: 0 })]
    expect(await getPagosSinUnir(['s'], '2026-11-03', new Set())).toMatchObject([{ moneda: 'USD', monto: 50 }, { moneda: 'USD', monto: 20 }])
  })
  it.each(['cash_movements', 'fe_pago_grupos'])('si falla %s: null', async t => { H.falla = t; expect(await getPagosSinUnir(['s'], '2026-11-03', new Set())).toBeNull() })
  it('si vino cortado por el tope: null', async () => { H.filas = Array.from({ length: 1000 }, (_, i) => m(`x${i}`)); expect(await getPagosSinUnir(['s'], '2026-11-03', new Set())).toBeNull() })
})
