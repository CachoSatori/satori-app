// 28-dic (#707) · getAppleActivo decide si los textos del manager nombran Apple Wallet: cuenta el local del miembro, no otro.
import { it, expect, vi } from 'vitest'
const H = vi.hoisted(() => ({ from: vi.fn(), select: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { rpc: vi.fn(), from: H.from } }))
import { getAppleActivo } from './club'

it('mira solo el local del miembro; sin local, alguno; un error de la base se informa', async () => {
  H.from.mockReturnValue({ select: H.select })
  H.select.mockResolvedValue({ data: [{ location_id: 'local-a', wallet_apple_activo: false }, { location_id: 'local-b', wallet_apple_activo: true }], error: null })
  expect([await getAppleActivo('local-a'), await getAppleActivo('local-b'), await getAppleActivo('local-c'), await getAppleActivo(null)]).toEqual([false, true, false, true])
  expect(H.from).toHaveBeenCalledWith('club_config')
  H.select.mockResolvedValue({ data: null, error: { code: '42501', message: 'no' } })
  await expect(getAppleActivo('local-a')).rejects.toBeTruthy()
})
