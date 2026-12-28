// (24-dic) Envío a mano del comprobante: qué se le pide a la función y cómo se lee lo que contesta. Datos ficticios.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const fn = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { functions: { invoke: fn.invoke } } }))
import { enviarComprobanteAMano } from './cash'

beforeEach(() => { fn.invoke.mockClear() })
const http = (status: number) => async () => ({ data: null, error: { context: new Response('{}', { status }) } })

describe('enviarComprobanteAMano', () => {
  it('manda el id y la marca; sin marca, el mismo pedido que el automático', async () => {
    fn.invoke.mockResolvedValue({ data: { ok: true }, error: null })
    expect(await enviarComprobanteAMano('m1', { reenvio: 'uuid-1' })).toBe('salio')
    expect(fn.invoke).toHaveBeenLastCalledWith('pago-notificar', { body: { movimiento_ids: ['m1'], reenvio: 'uuid-1' } })
    await enviarComprobanteAMano('m1')
    expect(fn.invoke).toHaveBeenLastCalledWith('pago-notificar', { body: { movimiento_ids: ['m1'] } })
  })
  it.each([
    ['ya había salido', async () => ({ data: { ok: true, ya_enviado: true }, error: null }), 'salio'],
    ['rechazo claro', async () => ({ data: { ok: false, rechazado: true }, error: null }), 'rechazado'],
    ['sin confirmar', async () => ({ data: { ok: false, sin_confirmar: true }, error: null }), 'duda'],
    ['no se leyó la fecha', async () => ({ data: { ok: false, error: 'x' }, error: null }), 'fallo'],
    ['403', http(403), 'fallo'],
    ['504 del camino', http(504), 'duda'],
    ['respuesta vacía', async () => ({ data: null, error: null }), 'duda'],
    ['sin red', async () => { throw new Error('Failed to fetch') }, 'duda'],
  ])('%s', async (_n, r, esperado) => {
    fn.invoke.mockImplementation(r)
    expect(await enviarComprobanteAMano('m1')).toBe(esperado)
  })
})
