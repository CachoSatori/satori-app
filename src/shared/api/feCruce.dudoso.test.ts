// E15a: cuándo hay que releer antes de dar por fallada una confirmación. Respuestas ficticias.
import { expect, it, vi } from 'vitest'
const rpc = vi.hoisted(() => vi.fn())
vi.mock('./supabase', () => ({ supabase: { rpc } }))
import { confirmarPagoExacto } from './feCruce'

it.each([
  ['red cortada (sin código)', { message: 'TypeError: Failed to fetch', code: '' }, true],
  ['la base dice que ya se unió, cambió…', { message: 'Ese pago ya no tiene…', code: '22023' }, true],
  ['sin permiso', { message: 'x', code: '42501' }, undefined],
  ['la base cortó por tiempo (deshizo todo)', { message: 'x', code: '57014' }, undefined],
])('%s', async (_que, error, dudoso) => {
  rpc.mockResolvedValue({ data: null, error })
  expect(await confirmarPagoExacto('m1')).toMatchObject({ ok: false })
  expect((await confirmarPagoExacto('m1') as { dudoso?: boolean }).dudoso).toBe(dudoso)
})
it('la llamada revienta', async () => {
  rpc.mockRejectedValue(new Error('x'))
  expect(await confirmarPagoExacto('m1')).toMatchObject({ ok: false, dudoso: true })
})
