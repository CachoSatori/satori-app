// Mig 191 + 252 — `getSaloneroNombres(local)`: el mapa login → nombre es SIEMPRE el de un local (decisión del dueño,
// 11-dic: el login del PoS es único por local). Junta la vista `pos_login_empleado` filtrada por local (principal y
// adicionales que la RLS deja ver) con `pos_nombres_por_login(local)` (inactivos, para owner/manager/contador; decisión
// del dueño 18-nov 11:50). Datos ficticios (logins 9xx).
import { describe, it, expect, vi, beforeEach } from 'vitest'

type Resp = { data: unknown; error: { message: string } | null }
const H = vi.hoisted(() => ({
  rpc: vi.fn(),
  vista: {} as Record<string, Resp>,            // por local
  empleados: { data: [], error: null } as Resp,
  eqs: [] as Array<[string, unknown]>,
}))
vi.mock('./supabase', () => ({
  supabase: {
    rpc: H.rpc,
    from: (t: string) => ({
      select: () => {
        if (t === 'employees') return Promise.resolve(H.empleados)
        return {
          eq: (c: string, v: unknown) => {
            H.eqs.push([c, v])
            return Promise.resolve(H.vista[String(v)] ?? { data: [], error: null })
          },
        }
      },
    }),
  },
}))

const { getSaloneroNombres } = await import('./posNdf')

const EMPLEADOS = [
  { id: 'e1', full_name: 'Persona Ficticia A' }, { id: 'e2', full_name: 'Persona Ficticia B' },
  { id: 'n1', full_name: 'Persona Ficticia N' },
]

beforeEach(() => {
  vi.clearAllMocks()
  H.eqs.length = 0
  H.rpc.mockResolvedValue({ data: [], error: null })
  H.empleados = { data: EMPLEADOS, error: null }
  H.vista = {
    'santa-teresa': { data: [
      { login: '946', employee_id: 'e1' }, { login: '945', employee_id: 'e1' }, { login: '947', employee_id: 'e2' },
    ], error: null },
    // el MISMO 946 en nosara es otra persona
    nosara: { data: [{ login: '946', employee_id: 'n1' }], error: null },
  }
})

describe('getSaloneroNombres · por local (252)', () => {
  it('pide la vista y la función SIEMPRE con el local', async () => {
    await getSaloneroNombres('santa-teresa')
    expect(H.eqs).toEqual([['location_id', 'santa-teresa']])
    expect(H.rpc).toHaveBeenCalledWith('pos_nombres_por_login', { p_local: 'santa-teresa' })
  })

  it('el mismo login en dos locales son dos personas: no se mezclan', async () => {
    expect((await getSaloneroNombres('santa-teresa'))['946']).toBe('Persona Ficticia A')
    expect((await getSaloneroNombres('nosara'))['946']).toBe('Persona Ficticia N')
    expect(await getSaloneroNombres('nosara')).not.toHaveProperty('947')
  })

  it('un adicional (945) sale con el nombre de su empleado: las dos cuentas son la misma persona', async () => {
    const n = await getSaloneroNombres('santa-teresa')
    expect(n['945']).toBe('Persona Ficticia A')
    expect(n['945']).toBe(n['946'])
  })

  it('con un login por empleado, el mapa es exactamente login → nombre (oráculo de antes)', async () => {
    H.vista['santa-teresa'] = { data: [{ login: '946', employee_id: 'e1' }, { login: '947', employee_id: 'e2' }], error: null }
    expect(await getSaloneroNombres('santa-teresa')).toEqual({ '946': 'Persona Ficticia A', '947': 'Persona Ficticia B' })
  })

  it('el contador: la función suma el inactivo del local; un rol sin acceso (0 filas) o un error de la función, se ignora', async () => {
    H.rpc.mockResolvedValueOnce({ data: [{ pos_login: ' 902 ', nombre: ' Persona Ficticia C ' }], error: null })
    expect((await getSaloneroNombres('santa-teresa'))['902']).toBe('Persona Ficticia C')
    H.rpc.mockResolvedValueOnce({ data: null, error: { message: 'function not found' } })
    expect(await getSaloneroNombres('santa-teresa')).not.toHaveProperty('902')
  })

  it('un empleado que el rol no ve (inactivo) no inventa nombre', async () => {
    H.vista['santa-teresa'] = { data: [{ login: '948', employee_id: 'e-oculto' }], error: null }
    expect(await getSaloneroNombres('santa-teresa')).not.toHaveProperty('948')
  })

  it('un error de la vista o de la tabla se propaga', async () => {
    H.vista['santa-teresa'] = { data: null, error: { message: 'boom' } }
    await expect(getSaloneroNombres('santa-teresa')).rejects.toThrow('boom')
    H.vista['santa-teresa'] = { data: [], error: null }
    H.empleados = { data: null, error: { message: 'boom2' } }
    await expect(getSaloneroNombres('santa-teresa')).rejects.toThrow('boom2')
  })
})
