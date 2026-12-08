// Mig 240, ronda 2 del #492 (M1): getVisitasSocio manda el cursor compuesto a la base (p_antes y p_antes_id, el string
// de la hora tal cual vino) y, en la primera página, ninguno de los dos.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('./supabase', () => ({ supabase: { rpc } }))

import { getVisitasSocio } from './club'

beforeEach(() => { rpc.mockReset(); rpc.mockResolvedValue({ data: [], error: null }) })

describe('getVisitasSocio', () => {
  it('primera página: sin cursor, 20 por página', async () => {
    await getVisitasSocio('m1')
    expect(rpc).toHaveBeenCalledWith('club_socio_visitas', { p_miembro: 'm1', p_limite: 20, p_antes: null, p_antes_id: null })
  })
  it('página siguiente: (registrada_en tal cual, id) de la última fila', async () => {
    await getVisitasSocio('m1', '2026-01-10T12:00:00.123456-06:00', 'v9')
    expect(rpc).toHaveBeenCalledWith('club_socio_visitas',
      { p_miembro: 'm1', p_limite: 20, p_antes: '2026-01-10T12:00:00.123456-06:00', p_antes_id: 'v9' })
  })
  it('null de la base = lista vacía', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    expect(await getVisitasSocio('m1')).toEqual([])
  })
})
