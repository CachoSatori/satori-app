// `cargarLecturaDeRangos(…, { nombres: false })`: Pulso no pide los nombres de los saloneros (no los muestra). Ventas
// sigue pidiéndolos como siempre (sin opciones). Base simulada, datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const rpc = vi.fn()
vi.mock('../../shared/api/supabase', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }))
const getSaloneroNombres = vi.fn()
vi.mock('../../shared/api/posNdf', async (orig) => ({
  ...(await orig<typeof import('../../shared/api/posNdf')>()),
  getSaloneroNombres: (local: string) => getSaloneroNombres(local),
}))

import { cargarLecturaDeRangos, limpiarCacheResumen } from './resumenV2Datos'

const R = [{ desde: '2026-11-17', hasta: '2026-11-17' }]

beforeEach(() => {
  limpiarCacheResumen(); rpc.mockReset(); getSaloneroNombres.mockReset()
  getSaloneroNombres.mockResolvedValue({ '026': 'Ana Ficticia' })
  rpc.mockImplementation(async (fn: string) => fn === 'pos_ventas_internas' ? { data: [], error: null }
    : { data: { dias: [['2026-11-17', 1_000_000, 0, 0, 0, 2, 1]], facturas: [], lotes: [] }, error: null })
})

describe('cargarLecturaDeRangos · nombres de saloneros', () => {
  it('por defecto (Ventas) los pide', async () => {
    const l = await cargarLecturaDeRangos('santa-teresa', R)
    expect(getSaloneroNombres).toHaveBeenCalledTimes(1)
    expect(l.nombres).toEqual({ '026': 'Ana Ficticia' })
  })
  it('con { nombres: false } (Pulso) no los pide y la lectura sale sin nombres', async () => {
    const l = await cargarLecturaDeRangos('santa-teresa', R, { nombres: false })
    expect(getSaloneroNombres).not.toHaveBeenCalled()
    expect(l.nombres).toEqual({})
  })
})
