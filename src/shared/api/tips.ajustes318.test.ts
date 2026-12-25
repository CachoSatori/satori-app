// Mig 318 · «Propinas por pagar» descuenta lo ya ajustado de un turno. Datos ficticios.
import { beforeEach, expect, it, vi } from 'vitest'
const H = vi.hoisted(() => ({ ajustes: { data: null as unknown, error: null as unknown }, rpc: [] as unknown[] }))
vi.mock('./supabase', () => {
  const filas = [{ id: 't', session_date: '2026-12-20', shift_type: 'PM', exchange_rate: 500, pool_barra_electronico_crc: 10000, tip_entries: [{ payout_crc: 0, tip_amount_crc: 35000, tip_amount_usd: 0 }] }]
  const q: Record<string, unknown> = { order: async () => ({ data: filas, error: null }) }
  for (const k of ['select', 'gte', 'eq']) q[k] = () => q
  return { supabase: { from: () => q, rpc: async (...a: unknown[]) => { H.rpc.push(a); return H.ajustes } } }
})
import { getTipPayoutsSince } from './tips'
const total = async () => (await getTipPayoutsSince('2026-11-25')).map(p => p.total_electronico_crc)
beforeEach(() => { H.rpc = []; H.ajustes = { data: {}, error: null } })

it('sin ajustes: 45.000, como siempre; con 5.000 ya ajustados: 40.000', async () => {
  expect(await total()).toEqual([45000])
  H.ajustes = { data: { t: 5000 }, error: null }
  expect(await total()).toEqual([40000])
  expect(H.rpc[0]).toEqual(['propina_ajustes_desde', { p_desde: '2026-11-25' }])
})
it('base sin la 318: como siempre. Otro error: no muestra un monto que podría pagar dos veces', async () => {
  H.ajustes = { data: null, error: { code: 'PGRST202', message: 'x' } }
  expect(await total()).toEqual([45000])
  H.ajustes = { data: null, error: { code: '42501', message: 'No autorizado.' } }
  await expect(total()).rejects.toThrow('No autorizado.')
})
