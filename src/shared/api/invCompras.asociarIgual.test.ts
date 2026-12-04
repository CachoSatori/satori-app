// Contenido por unidad, pieza 2 (D10): «Asociar igual» deja fila con `inv_asociar_igual_registrar` (la 222) y, mientras la
// función no exista, no rompe ni frena nada: detecta el «no existe» (PGRST202 / 42883), lo recuerda y no vuelve a llamar.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const rpc = vi.hoisted(() => vi.fn())
vi.mock('./supabase', () => ({ supabase: { rpc } }))
import { FN_ASOCIAR_IGUAL, registrarAsociarIgual, REPROBAR_ASOCIAR_IGUAL_MS, reintentarAsociarIgual } from './invCompras'

const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
beforeEach(() => { rpc.mockReset(); warn.mockClear(); reintentarAsociarIgual() })
afterEach(() => reintentarAsociarIgual())

describe('registrarAsociarIgual', () => {
  it('con la 222: llama con la línea, el artículo y el aviso, y dice que dejó fila', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    expect(await registrarAsociarIgual('fe:clave-ficticia:3', 'p1', 'nombre')).toEqual({ registrado: true })
    expect(rpc).toHaveBeenCalledWith(FN_ASOCIAR_IGUAL, { p_linea: 'fe:clave-ficticia:3', p_producto: 'p1', p_aviso: 'nombre' })
    expect(FN_ASOCIAR_IGUAL).toBe('inv_asociar_igual_registrar')
  })
  it.each(['PGRST202', '42883'])('sin la migración (%s): no deja fila, no tira, no vuelve a llamar por un rato y después reprueba', async code => {
    let t = 1_000_000
    const ahora = () => t
    rpc.mockResolvedValue({ data: null, error: { code, message: 'no existe' } })
    expect(await registrarAsociarIgual('fe:x:1', 'p1', 'otro_contenido', ahora)).toEqual({ registrado: false })
    t += REPROBAR_ASOCIAR_IGUAL_MS - 1
    expect(await registrarAsociarIgual('fe:x:2', 'p1', 'otro_contenido', ahora)).toEqual({ registrado: false })
    expect(rpc).toHaveBeenCalledTimes(1)
    t += 1
    rpc.mockResolvedValue({ data: null, error: null })
    expect(await registrarAsociarIgual('fe:x:3', 'p1', 'otro_contenido', ahora)).toEqual({ registrado: true })
    expect(rpc).toHaveBeenCalledTimes(2)
    expect(warn).not.toHaveBeenCalled()
  })
  it('al recargar los datos (`reintentarAsociarIgual`) vuelve a probar enseguida', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } })
    await registrarAsociarIgual('fe:x:1', 'p1', 'nombre')
    reintentarAsociarIgual()
    await registrarAsociarIgual('fe:x:1', 'p1', 'nombre')
    expect(rpc).toHaveBeenCalledTimes(2)
  })
  it.each([['42501'], ['22023']])('otro error (%s): al diagnóstico, no deja fila y vuelve a intentar la próxima vez', async code => {
    rpc.mockResolvedValueOnce({ data: null, error: { code } }).mockRejectedValueOnce(new Error('red'))
    expect(await registrarAsociarIgual('fe:x:1', 'p1', 'ambos')).toEqual({ registrado: false })
    expect(await registrarAsociarIgual('fe:x:1', 'p1', 'ambos')).toEqual({ registrado: false })
    expect(rpc).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(`(${code})`))
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('(red)'))
  })
})
