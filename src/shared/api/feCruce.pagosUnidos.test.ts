// 27-dic · getPagosConFacturas: lee el monto del pago y lo que cubre, de a 50, y si algo falla devuelve null (nunca un mapa a medias).
import { afterEach, describe, expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({ falla: '' as string, pedidos: [] as [string, number][], vigente: [] as unknown[] }))
vi.mock('./supabase', () => ({ supabase: { from: (tabla: string) => {
  const q = {
    select: () => q,
    eq: (c: string, v: unknown) => { H.vigente.push([c, v]); return q },
    in: async (_: string, ids: string[]) => {
      H.pedidos.push([tabla, ids.length])
      if (H.falla === tabla) return { data: null, error: { message: 'x' } }
      return { data: tabla === 'cash_movements' ? ids.map(id => ({ id, amount_crc: '1500.00', amount_usd: null }))
        : ids.flatMap(id => [{ cash_movement_id: id, comprobante_id: `${id}-a` }, { cash_movement_id: id, comprobante_id: `${id}-b` }]), error: null }
    },
  }
  return q
} } }))
import { getPagosConFacturas } from './feCruce'

afterEach(() => { H.falla = ''; H.pedidos = []; H.vigente = [] })
describe('getPagosConFacturas', () => {
  it('monto y facturas vigentes de cada pago; sin repetir pagos y de a 50', async () => {
    const m = await getPagosConFacturas([...Array.from({ length: 60 }, (_, i) => `m${i}`), 'm0'])
    expect(m?.size).toBe(60)
    expect(m?.get('m0')).toEqual({ crc: 1500, usd: null, comprobantes: ['m0-a', 'm0-b'] })
    expect(H.pedidos.map(p => p[1])).toEqual([50, 50, 10, 10])
    expect(H.vigente).toEqual([['vigente', true], ['vigente', true]])
  })
  it.each(['cash_movements', 'fe_pago_grupos'])('si falla %s: null', async tabla => {
    H.falla = tabla
    expect(await getPagosConFacturas(['m1'])).toBeNull()
  })
})
