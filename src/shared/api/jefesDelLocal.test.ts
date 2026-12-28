// «Tablets y jefes» → «Jefes»: quién es jefe en ESTE local. Las marcas de otro local, las dadas de baja y las de alguien que no está entre
// los empleados activos no se cuelan. El cliente falso respeta los filtros que se le piden. Datos ficticios.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Fila = Record<string, unknown>
const H = vi.hoisted(() => ({ tablas: {} as Record<string, Record<string, unknown>[]>, falla: '' }))
vi.mock('./supabase', () => ({ supabase: {
  rpc: vi.fn(),
  from: (tabla: string) => {
    const filtros: [string, unknown][] = []
    const q = { select: () => q, order: () => q, eq: (k: string, v: unknown) => { filtros.push([k, v]); return q },
      then: (ok: (r: unknown) => unknown) => Promise.resolve(H.falla === tabla ? { data: null, error: { code: 'XX000', message: 'falla' } }
        : { data: H.tablas[tabla].filter((f: Fila) => filtros.every(([k, v]) => f[k] === v)), error: null }).then(ok) }
    return q
  },
} }))

import { jefesDelLocal } from './invConteo'

const marca = (employee_id: string, location_id: string, area: string, vigente = true) => ({ employee_id, location_id, area, vigente })
beforeEach(() => {
  H.falla = ''
  H.tablas = {
    employees: [{ id: 'e1', full_name: 'Ana Ficticia', is_active: true }, { id: 'e2', full_name: 'Beto Ficticio', is_active: true }, { id: 'e3', full_name: 'Caro Ficticia', is_active: false }],
    inv_jefes_area: [marca('e1', 'local-a', 'barra'), marca('e1', 'local-b', 'cocina'), marca('e2', 'local-b', 'barra'), marca('e2', 'local-a', 'cocina', false), marca('e3', 'local-a', 'cocina')],
  }
})

describe('jefesDelLocal', () => {
  it('con dos locales, cada uno trae solo sus marcas; el jefe del otro local sale sin área', async () => {
    expect(await jefesDelLocal('local-a')).toEqual({ ok: true, data: [{ id: 'e1', nombre: 'Ana Ficticia', areas: ['barra'] }, { id: 'e2', nombre: 'Beto Ficticio', areas: [] }] })
    expect(await jefesDelLocal('local-b')).toEqual({ ok: true, data: [{ id: 'e1', nombre: 'Ana Ficticia', areas: ['cocina'] }, { id: 'e2', nombre: 'Beto Ficticio', areas: ['barra'] }] })
  })
  it.each(['employees', 'inv_jefes_area'])('si falla %s, es un error: nunca «sin jefe»', async tabla => {
    H.falla = tabla
    expect((await jefesDelLocal('local-a')).ok).toBe(false)
  })
})
