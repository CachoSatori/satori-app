// Contenido por unidad, pieza 2 (D10): «Asociar igual» deja fila con `inv_asociar_igual_registrar` (la 222) y, mientras la
// función no exista, no rompe ni frena nada: detecta el «no existe» (PGRST202 / 42883), lo recuerda y no vuelve a llamar.
// Grok 326 (mig 228): la base es idempotente, así que un error pasajero se reintenta UNA vez; si igual falla, `fallo`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const rpc = vi.hoisted(() => vi.fn())
vi.mock('./supabase', () => ({ supabase: { rpc } }))
import { FN_ASOCIAR_IGUAL, registrarAsociarIgual, REINTENTO_ASOCIAR_IGUAL_MS, REPROBAR_ASOCIAR_IGUAL_MS, reintentarAsociarIgual } from './invCompras'

const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
beforeEach(() => { rpc.mockReset(); warn.mockClear(); reintentarAsociarIgual() })
afterEach(() => reintentarAsociarIgual())

describe('registrarAsociarIgual', () => {
  it('con la 222: llama con la línea, el artículo y el aviso, y dice que dejó fila', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    expect(await registrarAsociarIgual('fe:clave-ficticia:3', 'p1', 'nombre')).toEqual({ registrado: true, fallo: false })
    expect(rpc).toHaveBeenCalledWith(FN_ASOCIAR_IGUAL, { p_linea: 'fe:clave-ficticia:3', p_producto: 'p1', p_aviso: 'nombre' })
    expect(FN_ASOCIAR_IGUAL).toBe('inv_asociar_igual_registrar')
  })
  it.each(['PGRST202', '42883'])('sin la migración (%s): no deja fila, no tira, no vuelve a llamar por un rato y después reprueba', async code => {
    let t = 1_000_000
    const ahora = () => t
    rpc.mockResolvedValue({ data: null, error: { code, message: 'no existe' } })
    expect(await registrarAsociarIgual('fe:x:1', 'p1', 'otro_contenido', ahora)).toEqual({ registrado: false, fallo: false })
    t += REPROBAR_ASOCIAR_IGUAL_MS - 1
    expect(await registrarAsociarIgual('fe:x:2', 'p1', 'otro_contenido', ahora)).toEqual({ registrado: false, fallo: false })
    expect(rpc).toHaveBeenCalledTimes(1)
    t += 1
    rpc.mockResolvedValue({ data: null, error: null })
    expect(await registrarAsociarIgual('fe:x:3', 'p1', 'otro_contenido', ahora)).toEqual({ registrado: true, fallo: false })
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
  const sinEspera = vi.fn(async () => {})
  it.each([['42501'], ['22023']])('error definitivo (%s): no reintenta, al diagnóstico, `fallo` (la pantalla lo dice) y la próxima vez vuelve a intentar', async code => {
    sinEspera.mockClear()
    rpc.mockResolvedValue({ data: null, error: { code } })
    expect(await registrarAsociarIgual('fe:x:1', 'p1', 'ambos', Date.now, sinEspera)).toEqual({ registrado: false, fallo: true })
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(sinEspera).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(`(${code})`))
    await registrarAsociarIgual('fe:x:1', 'p1', 'ambos', Date.now, sinEspera)
    expect(rpc).toHaveBeenCalledTimes(2)
  })
  it('error pasajero (red, 40001): reintenta UNA vez, corto, y si entra no hay aviso', async () => {
    sinEspera.mockClear()
    rpc.mockRejectedValueOnce(new Error('red')).mockResolvedValueOnce({ data: null, error: null })
    expect(await registrarAsociarIgual('fe:x:1', 'p1', 'nombre', Date.now, sinEspera)).toEqual({ registrado: true, fallo: false })
    expect(rpc).toHaveBeenCalledTimes(2)
    expect(sinEspera).toHaveBeenCalledWith(REINTENTO_ASOCIAR_IGUAL_MS)
    expect(REINTENTO_ASOCIAR_IGUAL_MS).toBeLessThanOrEqual(1000)
    expect(warn).not.toHaveBeenCalled()
    rpc.mockReset()
    rpc.mockResolvedValueOnce({ data: null, error: { code: '40001' } }).mockResolvedValueOnce({ data: null, error: null })
    expect(await registrarAsociarIgual('fe:x:1', 'p1', 'nombre', Date.now, sinEspera)).toEqual({ registrado: true, fallo: false })
    expect(rpc).toHaveBeenCalledTimes(2)
  })
  it('falla dos veces: no más de 2 llamadas, al diagnóstico y `fallo` (no tira: la asociación ya entró)', async () => {
    rpc.mockRejectedValue(new Error('red'))
    expect(await registrarAsociarIgual('fe:x:1', 'p1', 'nombre', Date.now, sinEspera)).toEqual({ registrado: false, fallo: true })
    expect(rpc).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('(red)'))
  })
})
