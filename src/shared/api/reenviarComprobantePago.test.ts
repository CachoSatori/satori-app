// (24-dic) «Reenviar» del comprobante: va marcado con el pedido de la persona y nunca se da por enviado sin confirmación.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const fn = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { functions: { invoke: fn.invoke } } }))
import { reenviarComprobantePago } from './cash'

beforeEach(() => { fn.invoke.mockClear() })

describe('reenviarComprobantePago', () => {
  it('manda el id y el pedido; true solo si la función contestó ok', async () => {
    fn.invoke.mockResolvedValue({ data: { ok: true }, error: null })
    expect(await reenviarComprobantePago('m1', 'uuid-1')).toBe(true)
    expect(fn.invoke).toHaveBeenCalledWith('pago-notificar', { body: { movimiento_ids: ['m1'], reenvio: 'uuid-1' } })
  })
  it.each([
    ['la función dijo que no', async () => ({ data: { ok: false }, error: null })],
    ['error', async () => ({ data: null, error: { message: 'x' } })],
    ['sin red', async () => { throw new Error('Failed to fetch') }],
  ])('%s → false, sin lanzar', async (_n, r) => {
    fn.invoke.mockImplementation(r)
    expect(await reenviarComprobantePago('m1', 'uuid-1')).toBe(false)
  })
})
