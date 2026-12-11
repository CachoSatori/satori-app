// @vitest-environment happy-dom
// D2 (14-nov) · Admin → Empleados: «Login del PoS» (solo owner; la base lo exige con club_employees_pos_login_guardia)
// y aviso «Login del PoS 041 sin empleado: asignar» con los logins de los últimos 14 días (pos_prompax_agregado, mig 080).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import type { Employee } from '../../shared/types/database'
import { loginsSinEmpleado, rangoLogins } from './loginsPosSinEmpleado'

const rol = vi.hoisted(() => ({ v: 'owner' }))
const api = vi.hoisted(() => ({
  updateEmployee: vi.fn(), createEmployee: vi.fn(), toggleEmployeeActive: vi.fn(), linkProfileToEmployee: vi.fn(),
  getAllProfiles: vi.fn(async () => []),
  getLoginsPos: vi.fn(async (): Promise<Array<{ login: string; employee_id: string; principal: boolean }>> => []), agregarLoginPos: vi.fn(), quitarLoginPos: vi.fn(),
}))
const pos = vi.hoisted(() => ({ getPromPaxAgregado: vi.fn() }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: rol.v, full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/admin', () => api)
vi.mock('../../shared/api/posNdf', () => pos)
vi.mock('../../shared/api/ventas', () => ({ getVentasDias: async () => [] }))

import EmployeeList from './EmployeeList'

const emp = (id: string, full_name: string, pos_login: string | null, is_active = true) =>
  ({ id, full_name, role: 'salonero', profile_id: null, is_active, pos_name: null, pos_login, created_at: '', updated_at: '' }) as Employee
const EMPS = [emp('e1', 'ANA PRUEBA', '034'), emp('e2', 'BETO PRUEBA', null), emp('e3', 'VIEJO PRUEBA', '099', false)]
const fila = (salonero_login: string | null, tickets: number, dia = '2026-11-10') =>
  ({ dia, franja: 'noche' as const, salonero_login, canal: 'salon', tickets, pax: 0, neta: 0, neta_sin_pax: 0, tickets_sin_pax: 0 })

describe('loginsSinEmpleado', () => {
  it('saca los asignados (también de inactivos), los null y los vacíos; suma por login; más facturas primero', () => {
    const r = loginsSinEmpleado([fila('034', 9), fila('041', 2, '2026-11-08'), fila('041', 3, '2026-11-12'), fila(null, 50),
                                 fila(' ', 1), fila('099', 4), fila('050', 7)], EMPS)
    expect(r).toEqual([{ login: '050', facturas: 7, ultimoDia: '2026-11-10' }, { login: '041', facturas: 5, ultimoDia: '2026-11-12' }])
  })
  it('14 días contados en CR, hoy incluido', () => {
    expect(rangoLogins('2026-11-14')).toEqual({ desde: '2026-11-01', hasta: '2026-11-14' })
    expect(rangoLogins('2026-03-05')).toEqual({ desde: '2026-02-20', hasta: '2026-03-05' })
  })
})

describe('EmployeeList · Login del PoS', () => {
  beforeEach(() => {
    cleanup()
    rol.v = 'owner'
    for (const f of Object.values(api)) f.mockClear()
    api.updateEmployee.mockReset().mockResolvedValue(undefined)
    api.createEmployee.mockReset().mockResolvedValue(emp('e9', 'NUEVO', '041'))
    pos.getPromPaxAgregado.mockReset().mockImplementation(async (local: string) => local === 'santa-teresa' ? [fila('041', 6), fila('034', 3)] : [])
  })

  it('owner: ve el aviso del login sin empleado (14 días, todos los locales) y no el del que ya tiene empleado', async () => {
    render(<EmployeeList employees={EMPS} onRefresh={async () => {}} />)
    expect(await screen.findByText('Login del PoS 041 sin empleado: asignar')).toBeTruthy()
    expect(screen.queryByText(/Login del PoS 034 sin empleado/)).toBeNull()
    expect(pos.getPromPaxAgregado).toHaveBeenCalledWith('santa-teresa', expect.any(String), expect.any(String))
    expect(pos.getPromPaxAgregado).toHaveBeenCalledWith('nosara', expect.any(String), expect.any(String))
  })

  it('owner: «Asignar» → elegir empleado abre Editar con el login precargado y guarda pos_login', async () => {
    const onRefresh = vi.fn(async () => {})
    render(<EmployeeList employees={EMPS} onRefresh={onRefresh} />)
    await screen.findByText('Login del PoS 041 sin empleado: asignar')
    fireEvent.click(screen.getByText('Asignar'))
    fireEvent.change(screen.getByLabelText('Asignar 041 a un empleado'), { target: { value: 'e2' } })
    const input = screen.getByLabelText('Login del PoS') as HTMLInputElement
    expect(input.value).toBe('041')
    fireEvent.click(screen.getByText('Guardar'))
    await waitFor(() => expect(api.updateEmployee).toHaveBeenCalledWith('e2', expect.objectContaining({ pos_login: '041' })))
  })

  it('owner: «+ Empleado nuevo» abre Agregar con el login precargado y lo manda al crear', async () => {
    render(<EmployeeList employees={EMPS} onRefresh={async () => {}} />)
    await screen.findByText('Login del PoS 041 sin empleado: asignar')
    fireEvent.click(screen.getByText('Asignar'))
    fireEvent.click(screen.getByText('+ Empleado nuevo'))
    expect((screen.getByLabelText('Login del PoS (opcional)') as HTMLInputElement).value).toBe('041')
    fireEvent.change(screen.getByPlaceholderText('Ej: DOLORES'), { target: { value: 'Nuevo Prueba' } })
    fireEvent.submit(screen.getByPlaceholderText('Ej: DOLORES').closest('form')!)
    await waitFor(() => expect(api.createEmployee).toHaveBeenCalledWith({ full_name: 'NUEVO PRUEBA', role: 'salonero', pos_login: '041' }))
  })

  it('owner: editar sin cambiar el login NO lo manda (no ensucia el historial)', async () => {
    render(<EmployeeList employees={EMPS} onRefresh={async () => {}} />)
    fireEvent.click(screen.getAllByText('Editar')[0])
    expect((screen.getByLabelText('Login del PoS') as HTMLInputElement).value).toBe('034')
    fireEvent.click(screen.getByText('Guardar'))
    await waitFor(() => expect(api.updateEmployee).toHaveBeenCalled())
    expect(api.updateEmployee.mock.calls[0][1]).not.toHaveProperty('pos_login')
  })

  it('owner: formato inválido no llama a la base; el error de la base se muestra tal cual', async () => {
    render(<EmployeeList employees={EMPS} onRefresh={async () => {}} />)
    fireEvent.click(screen.getAllByText('Editar')[0])
    fireEvent.change(screen.getByLabelText('Login del PoS'), { target: { value: '41' } })
    fireEvent.click(screen.getByText('Guardar'))
    expect(await screen.findByText('El login del PoS son 3 dígitos (ej. 041).')).toBeTruthy()
    expect(api.updateEmployee).not.toHaveBeenCalled()
    const msg = 'duplicate key value violates unique constraint "employees_pos_login_key"'
    api.updateEmployee.mockRejectedValue(new Error(msg))
    fireEvent.change(screen.getByLabelText('Login del PoS'), { target: { value: '099' } })
    fireEvent.click(screen.getByText('Guardar'))
    expect(await screen.findByText(msg)).toBeTruthy()
  })

  it('cajero (ni owner ni manager): ni el campo, ni el aviso, ni la lectura del PoS ni de los logins', async () => {
    rol.v = 'cajero'
    render(<EmployeeList employees={EMPS} onRefresh={async () => {}} />)
    fireEvent.click(screen.getAllByText('Editar')[0])
    expect(screen.queryByLabelText('Login del PoS')).toBeNull()
    expect(screen.queryByText(/sin empleado: asignar/)).toBeNull()
    expect(screen.queryByText(/Logins del PoS/)).toBeNull()
    expect(pos.getPromPaxAgregado).not.toHaveBeenCalled()
    expect(api.getLoginsPos).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Guardar'))
    await waitFor(() => expect(api.updateEmployee).toHaveBeenCalled())
    expect(api.updateEmployee.mock.calls[0][1]).not.toHaveProperty('pos_login')
  })

  it('manager: el login PRINCIPAL sigue siendo solo del owner (sin el campo en Editar)', async () => {
    rol.v = 'manager'
    render(<EmployeeList employees={EMPS} onRefresh={async () => {}} />)
    fireEvent.click(screen.getAllByText('Editar')[0])
    expect(screen.queryByLabelText('Login del PoS')).toBeNull()
    fireEvent.click(screen.getByText('Guardar'))
    await waitFor(() => expect(api.updateEmployee).toHaveBeenCalled())
    expect(api.updateEmployee.mock.calls[0][1]).not.toHaveProperty('pos_login')
  })

  it('si fallan todos los locales, lo dice (no se calla)', async () => {
    pos.getPromPaxAgregado.mockRejectedValue(new Error('No autorizado'))
    render(<EmployeeList employees={EMPS} onRefresh={async () => {}} />)
    expect(await screen.findByText(/No se pudieron revisar los logins del PoS/)).toBeTruthy()
  })
})

// ── Mig 252 · varios logins del PoS por empleado ─────────────────────────────────────────────────────────────────
describe('EmployeeList · varios logins del PoS (252)', () => {
  beforeEach(() => {
    cleanup()
    rol.v = 'owner'
    for (const f of Object.values(api)) f.mockClear()
    api.getLoginsPos.mockReset().mockResolvedValue([])
    api.agregarLoginPos.mockReset().mockResolvedValue(undefined)
    api.quitarLoginPos.mockReset().mockResolvedValue(undefined)
    api.updateEmployee.mockReset().mockResolvedValue(undefined)
    pos.getPromPaxAgregado.mockReset().mockImplementation(async (local: string) => local === 'santa-teresa' ? [fila('041', 6), fila('034', 3)] : [])
  })

  it('owner: «asignar» a un empleado que YA tiene login le agrega el login como otro suyo (no toca el principal)', async () => {
    render(<EmployeeList employees={EMPS} onRefresh={async () => {}} />)
    await screen.findByText('Login del PoS 041 sin empleado: asignar')
    fireEvent.click(screen.getByText('Asignar'))
    fireEvent.change(screen.getByLabelText('Asignar 041 a un empleado'), { target: { value: 'e1' } })
    await waitFor(() => expect(api.agregarLoginPos).toHaveBeenCalledWith('e1', '041'))
    expect(api.updateEmployee).not.toHaveBeenCalled()
    await waitFor(() => expect(api.getLoginsPos).toHaveBeenCalledTimes(2))   // relee los logins
  })

  it('un login que ya es ADICIONAL de alguien no sale en el aviso', async () => {
    api.getLoginsPos.mockResolvedValue([{ login: '034', employee_id: 'e1', principal: true }, { login: '041', employee_id: 'e1', principal: false }])
    pos.getPromPaxAgregado.mockImplementation(async (local: string) => local === 'santa-teresa' ? [fila('041', 6), fila('050', 2)] : [])
    render(<EmployeeList employees={EMPS} onRefresh={async () => {}} />)
    expect(await screen.findByText('Login del PoS 050 sin empleado: asignar')).toBeTruthy()
    await waitFor(() => expect(screen.queryByText('Login del PoS 041 sin empleado: asignar')).toBeNull())
  })

  it('ficha: «Logins del PoS: 034, 041»; quitar el adicional llama a la base; el principal no se quita acá', async () => {
    api.getLoginsPos.mockResolvedValue([{ login: '034', employee_id: 'e1', principal: true }, { login: '041', employee_id: 'e1', principal: false }])
    render(<EmployeeList employees={EMPS} onRefresh={async () => {}} />)
    expect(await screen.findByText(/, 041/)).toBeTruthy()
    expect(screen.getByText(/Logins del PoS: 034/)).toBeTruthy()
    expect(screen.queryByLabelText('Quitar login 034')).toBeNull()
    fireEvent.click(screen.getByLabelText('Quitar login 041'))
    await waitFor(() => expect(api.quitarLoginPos).toHaveBeenCalledWith('e1', '041'))
  })

  it('ficha: «+ agregar» valida 3 dígitos antes de llamar y después agrega; el error de la base se muestra tal cual', async () => {
    render(<EmployeeList employees={EMPS} onRefresh={async () => {}} />)
    fireEvent.click(await screen.findByText('(+ agregar)'))
    fireEvent.change(screen.getByLabelText('Otro login del PoS'), { target: { value: '45' } })
    fireEvent.click(screen.getByText('Agregar'))
    expect(await screen.findByText('El login del PoS son 3 dígitos (ej. 041).')).toBeTruthy()
    expect(api.agregarLoginPos).not.toHaveBeenCalled()
    const msg = 'El login 945 ya es de otro empleado: quitáselo primero'
    api.agregarLoginPos.mockRejectedValueOnce(new Error(msg))
    fireEvent.change(screen.getByLabelText('Otro login del PoS'), { target: { value: '945' } })
    fireEvent.click(screen.getByText('Agregar'))
    expect(await screen.findByText(msg)).toBeTruthy()
    expect(api.agregarLoginPos).toHaveBeenCalledWith('e1', '945')
  })

  it('manager: ve el aviso; solo ofrece empleados que ya tienen login y no a sí mismo; sin «+ Empleado nuevo»', async () => {
    rol.v = 'manager'
    const conMio = [...EMPS, { ...emp('e4', 'YO MANAGER', '077'), profile_id: 'u1' } as Employee]
    render(<EmployeeList employees={conMio} onRefresh={async () => {}} />)
    await screen.findByText('Login del PoS 041 sin empleado: asignar')
    fireEvent.click(screen.getByText('Asignar'))
    const sel = screen.getByLabelText('Asignar 041 a un empleado') as HTMLSelectElement
    const ids = [...sel.options].map(o => o.value).filter(Boolean)
    expect(ids).toEqual(['e1'])
    expect(screen.queryByText('+ Empleado nuevo')).toBeNull()
    // en su propia ficha no puede agregar (la base también lo rechaza)
    expect(screen.getAllByText('(+ agregar)')).toHaveLength(1)
    fireEvent.change(sel, { target: { value: 'e1' } })
    await waitFor(() => expect(api.agregarLoginPos).toHaveBeenCalledWith('e1', '041'))
  })
})

