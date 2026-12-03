// Contenido por unidad, pieza 2 (D10): «Asociar igual» deja fila con `inv_asociar_igual_registrar` (la 219) y, mientras la
// función no exista, no rompe ni frena nada: detecta el «no existe» (PGRST202 / 42883), lo recuerda y no vuelve a llamar.
import { beforeEach, describe, expect, it, vi } from 'vitest'
const rpc = vi.hoisted(() => vi.fn())
vi.mock('./supabase', () => ({ supabase: { rpc } }))
import { _reiniciarAsociarIgual, FN_ASOCIAR_IGUAL, registrarAsociarIgual } from './invCompras'

beforeEach(() => { rpc.mockReset(); _reiniciarAsociarIgual() })

describe('registrarAsociarIgual', () => {
  it('con la 219: llama con la línea, el artículo y el aviso, y dice que dejó fila', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    expect(await registrarAsociarIgual('fe:clave-ficticia:3', 'p1', 'nombre')).toEqual({ registrado: true })
    expect(rpc).toHaveBeenCalledWith(FN_ASOCIAR_IGUAL, { p_linea: 'fe:clave-ficticia:3', p_producto: 'p1', p_aviso: 'nombre' })
    expect(FN_ASOCIAR_IGUAL).toBe('inv_asociar_igual_registrar')
  })
  it.each(['PGRST202', '42883'])('sin la 219 (%s): no deja fila, no tira, y no vuelve a llamar', async code => {
    rpc.mockResolvedValue({ data: null, error: { code, message: 'no existe' } })
    expect(await registrarAsociarIgual('fe:x:1', 'p1', 'otro_contenido')).toEqual({ registrado: false })
    expect(await registrarAsociarIgual('fe:x:2', 'p1', 'otro_contenido')).toEqual({ registrado: false })
    expect(rpc).toHaveBeenCalledTimes(1)
  })
  it('otro error (permiso, red): no deja fila pero vuelve a intentar la próxima vez', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '42501' } }).mockRejectedValueOnce(new Error('red'))
    expect(await registrarAsociarIgual('fe:x:1', 'p1', 'ambos')).toEqual({ registrado: false })
    expect(await registrarAsociarIgual('fe:x:1', 'p1', 'ambos')).toEqual({ registrado: false })
    expect(rpc).toHaveBeenCalledTimes(2)
  })
})
