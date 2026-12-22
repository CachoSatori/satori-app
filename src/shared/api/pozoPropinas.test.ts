// `leerPozos`: qué pide a la base, y que nunca calla un error. Montos ficticios.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({ pedidos: [] as string[][], respuesta: { data: null, error: null } as { data: unknown; error: { message: string } | null } }))
vi.mock('./supabase', () => ({ supabase: { from: () => ({ select: () => ({ in: async (_c: string, ids: string[]) => { H.pedidos.push(ids); return H.respuesta } }) }) } }))
import { leerPozos } from './pozoPropinas'
import type { TurnoPozo } from '../utils/pozoPropinas'

const turno = (id: string, total: number | null): TurnoPozo => ({ id, status: total === null ? 'open' : 'closed', pool_total_crc: total,
  pool_efectivo_crc: 1_000, pool_efectivo_usd: 0, pool_barra_crc: 0, pool_barra_electronico_crc: 0, exchange_rate: 500 })
const entrada = (role: string | null) => ({ session_id: 'b', covered_role: null, tip_amount_crc: 30_000, tip_amount_usd: 0, employees: role && { role } })
beforeEach(() => { H.pedidos = []; H.respuesta = { data: [entrada('salonero')], error: null } })

describe('leerPozos', () => {
  it('pide las entradas solo de los turnos abiertos; con todos cerrados, nada', async () => {
    expect([...await leerPozos([turno('a', 50_000), turno('b', null)])]).toEqual([['a', 50_000], ['b', 31_000]])
    expect(H.pedidos).toEqual([['b']])
    await leerPozos([turno('a', 50_000)])
    expect(H.pedidos).toHaveLength(1)
  })
  it('si la lectura falla, rechaza: no devuelve un pozo sin las propinas de cada persona', async () => {
    H.respuesta = { data: null, error: { message: 'falló' } }
    await expect(leerPozos([turno('b', null)])).rejects.toThrow('falló')
  })
  it('si no se ve el rol de alguien con propina, rechaza', async () => {
    H.respuesta = { data: [entrada('salonero'), entrada(null)], error: null }
    await expect(leerPozos([turno('b', null)])).rejects.toThrow(/no se puede leer/)
  })
})
