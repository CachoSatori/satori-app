// Hallazgo 297: la lectura de la bitácora de proveedores para el Inicio pide solo lo que avisa (datos ficticios).
import { describe, it, expect, vi, beforeEach } from 'vitest'

const llamadas: Array<[string, string, unknown[]]> = []
let respuestas: Record<string, { data: unknown; error: unknown }> = {}
vi.mock('./supabase', () => {
  const cadena = (t: string): unknown => {
    const p: Record<string, unknown> = {
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) =>
        Promise.resolve(respuestas[t] ?? { data: [], error: null }).then(ok, ko),
    }
    return new Proxy(p, { get: (o, k) => (k in o ? o[k as string] : (...a: unknown[]) => { llamadas.push([t, String(k), a]); return cadena(t) }) })
  }
  return { supabase: {
    from: (t: string) => cadena(t),
    rpc: (fn: string, a: unknown) => { llamadas.push(['rpc', fn, [a]]); return Promise.resolve(respuestas.rpc ?? { data: null, error: null }) },
  } }
})

import { leerCambiosProveedores, leerVistoRemoto, marcarVistoRemoto } from './cambiosProveedores'

beforeEach(() => { llamadas.length = 0; respuestas = {} })

describe('leerCambiosProveedores', () => {
  const de = (m: string) => llamadas.filter(([t, k]) => t === 'suppliers_bitacora' && k === m).map(([, , a]) => a)
  it('filtra en la base: cambios de name/aliases, sin owner ni sistema, de los últimos 7 días; los MÁS VIEJOS primero (en, id); 51', async () => {
    await leerCambiosProveedores(null, new Date('2026-11-17T21:00:00Z'))
    expect(de('eq')).toEqual([['accion', 'cambio']])
    expect(de('in')).toEqual([['columna', ['name', 'aliases']]])
    expect(de('not')).toEqual([['rol', 'in', '(owner,sistema)']])
    expect(de('gte')).toEqual([['en', '2026-11-10T21:00:00.000Z']])
    expect(de('gt')).toEqual([])
    // Grok 325: con más de 50, los más viejos sin ver; «Visto» marca hasta ahí y los siguientes aparecen
    expect(de('order')).toEqual([['en', { ascending: true }], ['id', { ascending: true }]])
    expect(de('limit')).toEqual([[51]])
  })

  it('con «visto»: pide solo lo más nuevo que eso', async () => {
    await leerCambiosProveedores('2026-11-16T00:00:00Z', new Date('2026-11-17T21:00:00Z'))
    expect(de('gt')).toEqual([['en', '2026-11-16T00:00:00Z']])
  })

  it('51 filas → muestra las 50 primeras (las más viejas), avisa que hay más y dice dónde empieza lo que quedó afuera', async () => {
    const en = (i: number) => new Date(Date.UTC(2026, 10, 17, 0, i)).toISOString()
    respuestas.suppliers_bitacora = { data: Array.from({ length: 51 }, (_, i) => ({ id: i, en: en(i), proveedor: 'P', columna: 'name', antes: 'a', despues: 'b', por: null, rol: 'cajero' })), error: null }
    const r = await leerCambiosProveedores()
    expect(r.filas).toHaveLength(50)
    expect(r.filas[49].id).toBe(49)
    expect(r.hayMas).toBe(true)
    expect(r.siguienteEn).toBe(en(50))
  })

  it('50 o menos → sin «siguiente»', async () => {
    respuestas.suppliers_bitacora = { data: [{ id: 1, en: 'x', proveedor: 'P', columna: 'name', antes: 'a', despues: 'b', por: null, rol: 'cajero' }], error: null }
    const r = await leerCambiosProveedores()
    expect(r.hayMas).toBe(false)
    expect(r.siguienteEn).toBeNull()
  })

  it('«visto» en la base: lee la fila del usuario y del aviso; marca con la función de la 220', async () => {
    respuestas.aviso_visto = { data: { visto_hasta: '2026-11-17T15:00:00Z' }, error: null }
    expect(await leerVistoRemoto('u1')).toBe('2026-11-17T15:00:00Z')
    expect(llamadas.filter(([t, k]) => t === 'aviso_visto' && k === 'eq').map(([, , a]) => a))
      .toEqual([['usuario', 'u1'], ['aviso', 'cambios_proveedores']])
    await marcarVistoRemoto('2026-11-17T16:00:00Z')
    expect(llamadas.filter(([t]) => t === 'rpc').map(([, fn, a]) => [fn, a[0]]))
      .toEqual([['aviso_marcar_visto', { p_aviso: 'cambios_proveedores', p_hasta: '2026-11-17T16:00:00Z' }]])
    respuestas.rpc = { data: null, error: { message: 'sin conexión' } }
    await expect(marcarVistoRemoto('x')).rejects.toThrow('sin conexión')
  })

  it('pone el nombre de quien cambió si se puede leer el perfil; si falla, sigue sin nombre', async () => {
    respuestas.suppliers_bitacora = { data: [{ id: 1, en: 'x', proveedor: 'P', columna: 'name', antes: 'a', despues: 'b', por: 'u1', rol: 'cajero' }], error: null }
    respuestas.profiles = { data: [{ id: 'u1', full_name: 'Persona Ficticia' }], error: null }
    expect((await leerCambiosProveedores()).nombres).toEqual({ u1: 'Persona Ficticia' })
    respuestas.profiles = { data: null, error: { message: 'sin permiso' } }
    const r = await leerCambiosProveedores()
    expect(r.nombres).toEqual({})
    expect(r.filas).toHaveLength(1)
  })

  it('si la bitácora no se puede leer, falla (el Inicio dice «sin comprobar»)', async () => {
    respuestas.suppliers_bitacora = { data: null, error: { message: 'sin conexión' } }
    await expect(leerCambiosProveedores()).rejects.toThrow('sin conexión')
  })
})
