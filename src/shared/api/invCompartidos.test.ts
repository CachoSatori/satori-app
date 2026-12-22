// Mig 304 · leer la lista de compartidos: una base sin la 304 no tiene ninguno; cualquier otro error NO es «ninguno».
import { afterEach, describe, expect, it, vi } from 'vitest'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('./supabase', () => ({ supabase: { rpc } }))
import { compartidosLeer } from './invCompartidos'

afterEach(() => vi.clearAllMocks())
describe('compartidosLeer', () => {
  it.each(['PGRST202', '42883'])('base sin la 304 (%s): lista vacía', async code => {
    rpc.mockResolvedValue({ data: null, error: { code, message: 'no existe' } })
    expect(await compartidosLeer('l')).toEqual({ ok: true, data: [] })
  })
  it.each(['42501', '57014', 'XX000'])('otro error (%s): no se sabe, nunca una lista vacía', async code => {
    rpc.mockResolvedValue({ data: null, error: { code, message: 'falló' } })
    expect(await compartidosLeer('l')).toMatchObject({ ok: false, code })
  })
  it('sin señal: tampoco', async () => {
    rpc.mockRejectedValue(new TypeError('Failed to fetch'))
    expect(await compartidosLeer('l')).toMatchObject({ ok: false, red: true })
  })
})
