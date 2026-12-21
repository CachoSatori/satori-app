// @vitest-environment happy-dom
// Recetario PR 4 · sin señal, el jefe con usuario llega a «Por revisar» (lo guardado); sin puesto, no. Ids ficticios.
import { beforeEach, describe, expect, it, vi } from 'vitest'
const H = vi.hoisted(() => ({ misLocales: vi.fn(), jefeFichas: vi.fn() }))
vi.mock('../../../shared/api/invConteo', () => ({ misLocales: H.misLocales }))
vi.mock('../../../shared/api/recetarioJefe', () => ({ jefeFichas: H.jefeFichas }))
import { buscarPuestosJefe } from './puestosJefe'

beforeEach(() => { localStorage.clear() })
describe('puestos del jefe con usuario', () => {
  it('sin señal usa los de la última vez, y solo los de ese usuario', async () => {
    H.misLocales.mockResolvedValue({ ok: true, data: [{ id: 'l1', nombre: 'Local' }] })
    H.jefeFichas.mockImplementation(async (_l: unknown, area: string) => (area === 'cocina' ? { ok: true, data: { fichas: [] } } : { ok: false, code: '42501', error: 'no' }))
    const P = [{ local: 'l1', nombreLocal: 'Local', area: 'cocina' }]
    expect(await buscarPuestosJefe('u1')).toEqual(P)
    H.jefeFichas.mockResolvedValue({ ok: false, red: true, error: 'Sin señal.' })
    expect(await buscarPuestosJefe('u1')).toEqual(P)
    H.misLocales.mockResolvedValue({ ok: false, code: undefined, error: 'Sin señal.' })
    expect(await buscarPuestosJefe('u1')).toEqual(P)
    expect(await buscarPuestosJefe('u2')).toEqual([])
  })
})
