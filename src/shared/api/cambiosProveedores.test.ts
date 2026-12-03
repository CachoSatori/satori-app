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
  return { supabase: { from: (t: string) => cadena(t) } }
})

import { leerCambiosProveedores } from './cambiosProveedores'

beforeEach(() => { llamadas.length = 0; respuestas = {} })

describe('leerCambiosProveedores', () => {
  it('filtra en la base: cambios de name/aliases, sin owner ni sistema, de los últimos 7 días', async () => {
    await leerCambiosProveedores(new Date('2026-11-17T21:00:00Z'))
    const de = (m: string) => llamadas.filter(([t, k]) => t === 'suppliers_bitacora' && k === m).map(([, , a]) => a)
    expect(de('eq')).toEqual([['accion', 'cambio']])
    expect(de('in')).toEqual([['columna', ['name', 'aliases']]])
    expect(de('not')).toEqual([['rol', 'in', '(owner,sistema)']])
    expect(de('gte')).toEqual([['en', '2026-11-10T21:00:00.000Z']])
  })

  it('pone el nombre de quien cambió si se puede leer el perfil; si falla, sigue sin nombre', async () => {
    respuestas.suppliers_bitacora = { data: [{ en: 'x', proveedor: 'P', columna: 'name', antes: 'a', despues: 'b', por: 'u1', rol: 'cajero' }], error: null }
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
