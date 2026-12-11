// Mig 252 — `getSaloneroNombres` suma los logins ADICIONALES de `pos_login_empleado` con el nombre de su empleado:
// «945 y 946 son la misma persona», sus ventas salen en una sola fila. Con un solo login, el mapa es idéntico al de
// antes. Datos ficticios (logins 9xx).
import { describe, it, expect, vi, beforeEach } from 'vitest'

const H = vi.hoisted(() => ({ rpc: vi.fn(), tablas: {} as Record<string, { data: unknown; error: { message: string } | null }> }))
vi.mock('./supabase', () => ({
  supabase: {
    rpc: H.rpc,
    from: (t: string) => ({
      select: () => {
        const resp = Promise.resolve(H.tablas[t] ?? { data: [], error: null })
        return Object.assign(resp, { not: () => resp })
      },
    }),
  },
}))

const { getSaloneroNombres } = await import('./posNdf')

const EMPLEADOS = [{ id: 'e1', pos_login: '946', full_name: 'Persona Ficticia A' }, { id: 'e2', pos_login: '947', full_name: 'Persona Ficticia B' }]

beforeEach(() => {
  vi.clearAllMocks()
  H.rpc.mockResolvedValue({ data: [], error: null })
  H.tablas = { employees: { data: EMPLEADOS, error: null } }
})

describe('getSaloneroNombres · logins adicionales (252)', () => {
  it('un adicional (945) sale con el nombre de su empleado: las dos cuentas son la misma persona', async () => {
    H.tablas.pos_login_empleado = { data: [
      { login: '946', employee_id: 'e1', principal: true }, { login: '945', employee_id: 'e1', principal: false },
      { login: '947', employee_id: 'e2', principal: true },
    ], error: null }
    const n = await getSaloneroNombres()
    expect(n['945']).toBe('Persona Ficticia A')
    expect(n['945']).toBe(n['946'])
  })

  it('con un solo login por empleado, el mapa es idéntico al de antes (oráculo)', async () => {
    H.tablas.pos_login_empleado = { data: [
      { login: '946', employee_id: 'e1', principal: true }, { login: '947', employee_id: 'e2', principal: true },
    ], error: null }
    const con = await getSaloneroNombres()
    H.tablas.pos_login_empleado = { data: null, error: { message: 'relation does not exist' } }
    const sin = await getSaloneroNombres()
    expect(con).toEqual(sin)
    expect(sin).toEqual({ '946': 'Persona Ficticia A', '947': 'Persona Ficticia B' })
  })

  it('un adicional nunca pisa el nombre de un login que ya tiene empleado', async () => {
    H.tablas.pos_login_empleado = { data: [{ login: '947', employee_id: 'e1', principal: false }], error: null }
    expect((await getSaloneroNombres())['947']).toBe('Persona Ficticia B')
  })

  it('un adicional de un empleado que el rol no ve (inactivo) no inventa nombre', async () => {
    H.tablas.pos_login_empleado = { data: [{ login: '948', employee_id: 'e-oculto', principal: false }], error: null }
    expect(await getSaloneroNombres()).not.toHaveProperty('948')
  })
})
