// @vitest-environment happy-dom
//
// Mig 261 (decisión del dueño 12-dic, «pantalla + base»): de dónde salen las ventas de Mi Rendimiento, por rol.
//   · Personal (salonero, barman…): SOLO `pos_mi_dias` (promedios); nunca las facturas (`cargarDias`).
//   · Gerencia: las facturas del local, como antes; nunca `pos_mi_dias`.
//   · Owner en «Ver como» a alguien del personal: las facturas del local y, para esa persona, `pos_mi_dias` con su id.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const H = vi.hoisted(() => ({
  profile: null as null | { id: string; full_name: string; role: string },
  cargarDias: vi.fn(),
  getMisDias: vi.fn(),
  getMisPropinas: vi.fn(async () => []),
  getAttendanceHistory: vi.fn(async () => []),
  getAllEmployees: vi.fn(),
  getEmployeeByProfileId: vi.fn(),
}))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: H.profile, loading: false }) }))
vi.mock('../../shared/api/ventas', () => ({
  getProductMap: vi.fn(async () => ({})),
  getMetas: vi.fn(async () => ({ restaurante: {}, margen: {}, global: { promPax: 15000, bebPax: 1.2, ratioCB: 3, ticketItem: 7500, ventas: 800000 }, salMetas: {} })),
  getComps: vi.fn(async () => []),
}))
vi.mock('./ventasFuente', async orig => ({ ...(await orig<Record<string, unknown>>()), cargarDias: H.cargarDias }))
vi.mock('../../shared/api/misDias', () => ({ getMisDias: H.getMisDias }))
vi.mock('../../shared/api/rendimientoEquipo', () => ({ getEquipoAgregado: async () => null, getMiCompetencia: async () => null }))
vi.mock('../../shared/api/tips', () => ({ getAttendanceHistory: H.getAttendanceHistory }))
vi.mock('../../shared/api/misPropinas', () => ({ getMisPropinas: H.getMisPropinas }))
vi.mock('../../shared/api/admin', () => ({ getAllEmployees: H.getAllEmployees, getEmployeeByProfileId: H.getEmployeeByProfileId }))

import MiRendimientoWrap from './MiRendimientoWrap'

const emp = (id: string, full_name: string, role: string, pos_login: string) =>
  ({ id, full_name, role, is_active: true, profile_id: null, pos_name: null, pos_login, location_id: 'santa-teresa', created_at: '', updated_at: '' })
const SAL = emp('e-sal', 'Persona Ficticia', 'salonero', '901')
const ayer = (() => { const d = new Date(Date.now() - 86_400_000 - 6 * 3_600_000); return d.toISOString().slice(0, 10) })()
const FILA = { dia: ayer, pax: 10, icom: 20, ibeb: 10, salon_pax: 15000, salon_item: null, total_item: 5000, plato: 6000, bebida: 3000,
               prods: [['ROLL FICTICIO', 20, 3], ['CERVEZA FICTICIA', 10, 5]] }
const montar = (url = '/mi-rendimiento') => render(<MemoryRouter initialEntries={[url]}><MiRendimientoWrap /></MemoryRouter>)
const texto = () => document.body.textContent ?? ''

beforeEach(() => {
  H.cargarDias.mockReset().mockResolvedValue({ dias: {}, pm: {}, estadoPos: 'ok' })
  H.getMisDias.mockReset().mockResolvedValue([FILA])
  H.getAllEmployees.mockReset().mockResolvedValue([SAL])
  H.getEmployeeByProfileId.mockReset()
  H.getMisPropinas.mockClear(); H.getAttendanceHistory.mockClear()
})

describe('Mi Rendimiento · fuente de ventas por rol (mig 261)', () => {
  it('salonero: lee pos_mi_dias de su local y NUNCA las facturas; ve promedios, no la venta', async () => {
    H.profile = { id: 'p-sal', full_name: 'Persona Ficticia', role: 'salonero' }
    H.getEmployeeByProfileId.mockResolvedValue(SAL)
    montar()
    await waitFor(() => expect(H.getMisDias).toHaveBeenCalled())
    expect(H.getMisDias.mock.calls[0][0]).toBe('santa-teresa')
    expect(H.getMisDias.mock.calls[0][3]).toBeUndefined()          // lo suyo, no «Ver como»
    expect(H.cargarDias).not.toHaveBeenCalled()
    await waitFor(() => expect(texto()).toContain('Venta por persona'))
    expect(texto()).toContain('₡15.000')                           // su venta por persona
    expect(texto()).not.toContain('₡150.000')                      // la venta del día (promedio × unidades) no aparece
  })

  it.each(['salonero', 'barman', 'barback', 'runner', 'cocina'])('mig 305 · %s: sus propinas salen de mis_propinas, nunca de la lectura del turno', async rol => {
    H.profile = { id: 'p-sal', full_name: 'Persona Ficticia', role: rol }
    H.getEmployeeByProfileId.mockResolvedValue({ ...SAL, role: rol })
    montar()
    await waitFor(() => expect(H.getMisPropinas).toHaveBeenCalledWith(12))
    expect(H.getAttendanceHistory).not.toHaveBeenCalled()
  })

  it('mig 305 · manager: sigue con todas las filas', async () => {
    H.profile = { id: 'p-m', full_name: 'Gerente Ficticio', role: 'manager' }
    H.getEmployeeByProfileId.mockResolvedValue(emp('e-m', 'Gerente Ficticio', 'manager', '902'))
    montar()
    await waitFor(() => expect(H.getAttendanceHistory).toHaveBeenCalledWith(12))
    expect(H.getMisPropinas).not.toHaveBeenCalled()
  })

  it('barman sin empleado vinculado: no pide nada a la base de ventas', async () => {
    H.profile = { id: 'p-x', full_name: 'Otra', role: 'barman' }
    H.getEmployeeByProfileId.mockResolvedValue(null)
    montar()
    await waitFor(() => expect(texto()).toContain('Perfil no vinculado'))
    expect(H.getMisDias).not.toHaveBeenCalled()
    expect(H.cargarDias).not.toHaveBeenCalled()
  })

  it('si pos_mi_dias falla, el personal ve la franja de error (no inventa números)', async () => {
    H.profile = { id: 'p-sal', full_name: 'Persona Ficticia', role: 'salonero' }
    H.getEmployeeByProfileId.mockResolvedValue(SAL)
    H.getMisDias.mockRejectedValue(new Error('x'))
    montar()
    await waitFor(() => expect(document.querySelector('[data-estado-pos="error"]')).not.toBeNull())
  })

  it('manager: las facturas del local, como antes; nunca pos_mi_dias', async () => {
    H.profile = { id: 'p-m', full_name: 'Gerente Ficticio', role: 'manager' }
    H.getEmployeeByProfileId.mockResolvedValue(emp('e-m', 'Gerente Ficticio', 'manager', '902'))
    montar()
    await waitFor(() => expect(H.cargarDias).toHaveBeenCalled())
    expect(H.getMisDias).not.toHaveBeenCalled()
  })

  it('owner en «Ver como» a un salonero: pide pos_mi_dias CON el id de esa persona', async () => {
    H.profile = { id: 'p-o', full_name: 'Dueño Ficticio', role: 'owner' }
    montar('/mi-rendimiento?empleado=e-sal')
    await waitFor(() => expect(H.getMisDias).toHaveBeenCalled())
    expect(H.getMisDias.mock.calls[0][3]).toBe('e-sal')
    expect(H.cargarDias).toHaveBeenCalled()
    await waitFor(() => expect(texto()).toContain('Viendo como Persona Ficticia'))
    await waitFor(() => expect(texto()).toContain('₡15.000'))
    expect(texto()).not.toContain('₡150.000')
  })
})
