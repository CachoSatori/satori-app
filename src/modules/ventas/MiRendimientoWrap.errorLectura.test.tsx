// @vitest-environment happy-dom
//
// Mi Rendimiento dice la verdad cuando falla la lectura: «Perfil no vinculado» SOLO si se leyó bien y no hay ficha. Si falla
// la ficha o las propinas, «No pudimos leer tus propinas» con «Reintentar». Antes, cualquier corte de red decía «no vinculado».
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, waitFor, screen, fireEvent, cleanup, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { Comp, DiasMap } from '../../shared/types/ventas'

const H = vi.hoisted(() => ({
  profile: null as null | { id: string; full_name: string; role: string },
  cargarDias: vi.fn(), getMisDias: vi.fn(), getAllEmployees: vi.fn(), getEmployeeByProfileId: vi.fn(), getAttendanceHistory: vi.fn(),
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
vi.mock('../../shared/api/admin', () => ({ getAllEmployees: H.getAllEmployees, getEmployeeByProfileId: H.getEmployeeByProfileId }))

import MiRendimientoWrap from './MiRendimientoWrap'
import { getComps, getProductMap } from '../../shared/api/ventas'

const emp = (id: string, full_name: string, role: string, pos_login: string | null) =>
  ({ id, full_name, role, is_active: true, profile_id: null, pos_name: null, pos_login, location_id: 'santa-teresa', created_at: '', updated_at: '' })
const SAL  = emp('e-sal', 'Persona Ficticia', 'salonero', '901')
const SAL2 = emp('e-sal2', 'Otra Ficticia', 'salonero', '903')
const COC  = emp('e-coc', 'Cocina Ficticia', 'cocina', null)
const ayer = new Date(Date.now() - 86_400_000 - 6 * 3_600_000).toISOString().slice(0, 10)   // ayer en CR
const FILA = { dia: ayer, pax: 10, icom: 20, ibeb: 10, salon_pax: 15000, salon_item: null, total_item: 5000, plato: 6000, bebida: 3000,
               prods: [['ROLL FICTICIO', 20, 3], ['CERVEZA FICTICIA', 10, 5]] }
const propina = (employee_id: string, payout_crc: number) =>
  ({ employee_id, session_date: ayer, shift_type: 'noche', exchange_rate: 500, hours_worked: 6, payout_crc, points: 10, tip_amount_crc: 3000, tip_amount_usd: 0 })
const RED = new Error('Failed to fetch')
const FALLO = 'No pudimos leer tus propinas.'

const arbol = (url: string) => <MemoryRouter initialEntries={[url]}><MiRendimientoWrap /></MemoryRouter>
const montar = (url = '/mi-rendimiento') => render(arbol(url))
const texto = () => document.body.textContent ?? ''
const soy = (role: string, full_name = 'Persona Ficticia') => { H.profile = { id: `p-${role}`, full_name, role } }
const reintentar = () => fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
const irAPropinas = () => fireEvent.click(screen.getByText('Propinas', { selector: '.cd-nav-tab' }))

beforeEach(() => {
  H.cargarDias.mockReset().mockResolvedValue({ dias: {}, pm: {}, estadoPos: 'ok' })
  H.getMisDias.mockReset().mockResolvedValue([FILA])
  H.getAllEmployees.mockReset().mockResolvedValue([SAL, SAL2])
  H.getEmployeeByProfileId.mockReset().mockResolvedValue(SAL)
  H.getAttendanceHistory.mockReset().mockResolvedValue([propina('e-sal', 12000)])
})
afterEach(cleanup)

describe('Mi Rendimiento · cuando falla la lectura', () => {
  it('falla la ficha: no dice «no vinculado»; «Reintentar» recupera y abre en Mi evolución', async () => {
    soy('salonero')
    H.getEmployeeByProfileId.mockRejectedValueOnce(RED)
    montar()
    await waitFor(() => expect(texto()).toContain(FALLO))
    expect(texto()).not.toContain('Perfil no vinculado')
    reintentar()
    await waitFor(() => expect(texto()).toContain('Venta por persona'))
    expect(texto()).not.toContain(FALLO)
    expect(H.getEmployeeByProfileId).toHaveBeenCalledTimes(2)
  })

  it('fallan solo las propinas: las ventas siguen, el ICP va sin dato, y «Reintentar» no relee las ventas', async () => {
    soy('salonero')
    H.getAttendanceHistory.mockRejectedValueOnce(RED)
    montar()
    await waitFor(() => expect(texto()).toContain('₡15.000'))
    expect(texto()).not.toContain('0.0%')                   // sin propinas leídas no hay ICP; 0 % sería mentira
    expect(screen.getAllByText(/El ICP sale «—» porque no pudimos leer tus propinas/)).toHaveLength(1)   // una sola vez
    irAPropinas()
    expect(texto()).toContain(FALLO)
    expect(texto()).not.toContain('Perfil no vinculado')
    expect(texto()).not.toContain('Total cobrado')          // ni ceros
    H.getMisDias.mockRejectedValue(RED)
    reintentar()
    await waitFor(() => expect(texto()).toContain('Total cobrado'))   // y se queda en Propinas
    expect(texto()).toContain('₡12.000')
    expect(texto()).not.toContain(FALLO)
    expect(H.getMisDias).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByText('📈 Mi evolución'))
    expect(texto()).not.toContain('no pudimos leer tus propinas')
  })

  it('cocina: fallan las propinas → el error; si vuelve a fallar, sigue el botón', async () => {
    soy('cocina', 'Cocina Ficticia')
    H.getEmployeeByProfileId.mockResolvedValue(COC)
    H.getMisDias.mockResolvedValue([])
    H.getAttendanceHistory.mockRejectedValue(RED)
    montar()
    await waitFor(() => expect(texto()).toContain(FALLO))
    reintentar()
    await waitFor(() => expect(H.getAttendanceHistory).toHaveBeenCalledTimes(2))
    await waitFor(() => expect((screen.getByRole('button', { name: 'Reintentar' }) as HTMLButtonElement).disabled).toBe(false))
    expect(texto()).toContain(FALLO)
  })

  it('leyó bien y no hay ficha: «Perfil no vinculado», sin «Reintentar»', async () => {
    soy('salonero')
    H.getEmployeeByProfileId.mockResolvedValue(null)
    montar()
    await waitFor(() => expect(texto()).toContain('Perfil no vinculado'))
    expect(texto()).not.toContain(FALLO)
    expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull()
  })

  it('falló, y al reintentar resulta que no hay ficha: ahí sí «Perfil no vinculado»', async () => {
    soy('salonero')
    H.getEmployeeByProfileId.mockRejectedValueOnce(RED).mockResolvedValue(null)
    montar()
    await waitFor(() => expect(texto()).toContain(FALLO))
    reintentar()
    await waitFor(() => expect(texto()).toContain('Perfil no vinculado'))
    expect(texto()).not.toContain(FALLO)
  })

  it('un error viejo no pisa una respuesta nueva', async () => {
    soy('owner', 'Dueño Ficticio')
    let caerVieja: (e: Error) => void = () => {}
    H.getAttendanceHistory
      .mockImplementationOnce(() => new Promise((_, no) => { caerVieja = no }))
      .mockResolvedValue([propina('e-sal2', 25000)])
    H.profile = { ...H.profile!, id: 'p-viejo' }
    const url = '/mi-rendimiento?empleado=e-sal2&tab=propinas'
    const { rerender } = montar(url)
    await waitFor(() => expect(H.getAttendanceHistory).toHaveBeenCalledTimes(1))
    H.profile = { ...H.profile!, id: 'p-nuevo' }
    rerender(arbol(url))
    await waitFor(() => expect(texto()).toContain('₡25.000'))
    await act(async () => { caerVieja(RED) })
    expect(texto()).toContain('₡25.000')
    expect(texto()).not.toContain(FALLO)
  })

  it('la sesión renueva el perfil y esa relectura falla: lo que ya se veía queda', async () => {
    soy('cocina', 'Cocina Ficticia')
    H.getEmployeeByProfileId.mockResolvedValueOnce(COC).mockRejectedValue(RED)
    H.getAttendanceHistory.mockResolvedValue([propina('e-coc', 18000)])
    H.getMisDias.mockResolvedValue([])
    const { rerender } = montar()
    await waitFor(() => expect(texto()).toContain('₡18.000'))
    H.profile = { ...H.profile! }
    rerender(arbol('/mi-rendimiento'))
    await waitFor(() => expect(H.getMisDias).toHaveBeenCalledTimes(2))
    await act(async () => {})
    expect(texto()).toContain('₡18.000')
    expect(texto()).not.toContain(FALLO)
  })

  it('owner en «Ver como»: si falla, lo dice sin mostrar sus propios datos; el selector sigue', async () => {
    soy('owner', 'Dueño Ficticio')
    H.getAllEmployees.mockRejectedValueOnce(RED)
    montar('/mi-rendimiento?empleado=e-sal')
    await waitFor(() => expect(texto()).toContain(FALLO))
    expect(texto()).toContain('Ver como')
    expect(texto()).not.toContain('Dueño Ficticio')
    reintentar()
    await waitFor(() => expect(texto()).toContain('Viendo como Persona Ficticia · solo lectura'))
    await waitFor(() => expect(texto()).toContain('₡15.000'))
  })

  // ── Que el dato de una persona no quede bajo el nombre de otra ──
  const verComo = (id: string) => fireEvent.change(screen.getByLabelText('Ver como'), { target: { value: id } })

  it('owner: elige a B, vuelve a A con las propinas de B cargando y esa relectura falla → sigue A', async () => {
    soy('owner', 'Dueño Ficticio')
    H.getAttendanceHistory.mockReset()
      .mockResolvedValueOnce([propina('e-sal', 12000), propina('e-sal2', 25000)])
      .mockImplementation(() => new Promise(() => {}))
    H.getAllEmployees.mockReset().mockResolvedValueOnce([SAL, SAL2]).mockResolvedValueOnce([SAL, SAL2]).mockRejectedValue(RED)
    montar('/mi-rendimiento?empleado=e-sal&tab=propinas')
    await waitFor(() => expect(texto()).toContain('₡12.000'))
    verComo('e-sal2')
    await waitFor(() => expect(H.getAttendanceHistory).toHaveBeenCalledTimes(2))
    expect(texto()).toContain('Cargando…')
    verComo('e-sal')
    await waitFor(() => expect(H.getAllEmployees).toHaveBeenCalledTimes(3))
    await waitFor(() => expect(texto()).toContain('Viendo como Persona Ficticia'))
    expect(texto()).toContain('₡12.000')
    expect(texto()).not.toContain('₡25.000')
  })

  it('owner: ve a A y, al elegir a B, falla la ficha → el error, sin nada de A', async () => {
    soy('owner', 'Dueño Ficticio')
    H.getAllEmployees.mockReset().mockResolvedValueOnce([SAL, SAL2]).mockRejectedValue(RED)
    montar('/mi-rendimiento?empleado=e-sal&tab=propinas')
    await waitFor(() => expect(texto()).toContain('₡12.000'))
    verComo('e-sal2')
    await waitFor(() => expect(texto()).toContain(FALLO))
    expect(texto()).not.toContain('Viendo como')
    expect(texto()).not.toContain('₡12.000')
    expect(document.querySelectorAll('.cd-nav-tab')).toHaveLength(0)
  })

  it('entra otra persona y falla la ficha → el error, sin nada de la anterior', async () => {
    soy('salonero')
    const { rerender } = montar('/mi-rendimiento?tab=propinas')
    await waitFor(() => expect(texto()).toContain('₡12.000'))
    H.getEmployeeByProfileId.mockRejectedValue(RED)
    H.profile = { id: 'p-otra', full_name: 'Otra Ficticia', role: 'salonero' }
    rerender(arbol('/mi-rendimiento?tab=propinas'))
    await waitFor(() => expect(texto()).toContain(FALLO))
    expect(texto()).not.toContain('₡12.000')
    expect(document.querySelectorAll('.cd-nav-tab')).toHaveLength(0)
  })

  it('manager con la ficha caída y las ventas del local leídas: no adivina a la persona por el primer nombre', async () => {
    soy('manager', 'Persona Gerente')
    H.getEmployeeByProfileId.mockRejectedValue(RED)
    const s = { pax: 10, total: 150000, com: 0, beb: 0, iCom: 20, iBeb: 10, iva: 0, serv: 0, promPax: 15000, promPlato: 0, promBebida: 0, ratioCB: 0, ratioU: 0, bebPax: 1, prods: [] }
    const dias: DiasMap = { [ayer]: { fileName: 'x', uploadedAt: ayer, saloneros: { 'PERSONA AJENA': s } } }
    H.cargarDias.mockResolvedValue({ dias, pm: {}, estadoPos: 'ok' })
    montar()
    await waitFor(() => expect(texto()).toContain(FALLO))
    expect(texto()).not.toContain('PERSONA AJENA')
    expect(document.querySelectorAll('.cd-nav-tab')).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy()
  })

  it('salonero con ventas y sin propinas: «Reintentar» sin red (cae también la ficha) no le quita ventas ni pestañas', async () => {
    soy('salonero')
    H.getAttendanceHistory.mockRejectedValue(RED)
    montar()
    await waitFor(() => expect(texto()).toContain('₡15.000'))
    irAPropinas()
    H.getEmployeeByProfileId.mockRejectedValue(RED)
    H.getMisDias.mockRejectedValue(RED)
    reintentar()
    await waitFor(() => expect(H.getEmployeeByProfileId).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy())
    expect(texto()).toContain(FALLO)
    fireEvent.click(screen.getByText('📈 Mi evolución'))
    expect(texto()).toContain('₡15.000')
  })

  it('owner: al pasar de A a su perfil, «Cargando…» y nada de A hasta tener lo suyo; la pestaña elegida queda', async () => {
    soy('owner', 'Dueño Ficticio')
    let llega: (e: unknown) => void = () => {}
    H.getEmployeeByProfileId.mockReset().mockImplementation(() => new Promise(si => { llega = si }))
    montar('/mi-rendimiento?empleado=e-sal')
    await waitFor(() => expect(texto()).toContain('Viendo como Persona Ficticia'))
    irAPropinas()
    expect(texto()).toContain('₡12.000')
    H.cargarDias.mockRejectedValue(RED)                      // las ventas terminan antes (caídas) y la ficha sigue en camino
    verComo('')
    await act(async () => {})
    expect(texto()).toContain('Cargando…')
    expect(texto()).not.toContain('₡12.000')
    expect(texto()).not.toContain('Total cobrado')
    await waitFor(() => expect(H.getEmployeeByProfileId).toHaveBeenCalled())
    H.getAttendanceHistory.mockResolvedValue([propina('e-due', 31000)])
    await act(async () => { llega(emp('e-due', 'Dueño Ficticio', 'owner', null)) })
    await waitFor(() => expect(texto()).toContain('₡31.000'))   // sigue en Propinas
    expect(texto()).not.toContain('Cargando…')
  })

  it('al abrir fallaron propinas, competencias y catálogo: «Reintentar» trae todo, sin releer las ventas', async () => {
    soy('salonero')
    H.getAttendanceHistory.mockRejectedValueOnce(RED)
    vi.mocked(getComps).mockRejectedValueOnce(RED)
      .mockResolvedValueOnce([{ id: 'c1', nombre: 'Competencia Ficticia', tipo: 'mensual', inicio: ayer, fin: ayer, premio: 'Cena', prods: [],
                                parts: ['Persona Ficticia', 'PERSONA FICTICIA'] } satisfies Comp])
    vi.mocked(getProductMap).mockResolvedValueOnce({})
      .mockResolvedValueOnce({ 'ROLL FICTICIO': { tipo: 'bebida', clasificacion: '', subclasificacion: '', multiplicador: 1, costo_unitario: 0 } })
    montar()
    await waitFor(() => expect(texto()).toContain('₡15.000'))
    irAPropinas()
    reintentar()
    await waitFor(() => expect(texto()).toContain('Total cobrado'))
    fireEvent.click(screen.getByText('🏆 Competencias'))
    await waitFor(() => expect(texto()).toContain('Competencia Ficticia'))
    fireEvent.click(screen.getByText('🍱 Productos'))
    fireEvent.click(screen.getByRole('button', { name: 'Hoy' }))   // cae al último día trabajado: vale cualquier día del mes
    expect(document.querySelectorAll('.vt-prod-tipo.comida')).toHaveLength(0)   // el catálogo curado se aplicó
    expect(H.getMisDias).toHaveBeenCalledTimes(1)
  })

  it('owner: llegan su ficha y sus propinas pero no las ventas → sigue «Cargando…», sin las ventas de A', async () => {
    soy('owner', 'Dueño Ficticio')
    montar('/mi-rendimiento?empleado=e-sal')
    await waitFor(() => expect(texto()).toContain('₡15.000'))
    H.getEmployeeByProfileId.mockResolvedValue(emp('e-due', 'Dueño Ficticio', 'owner', null))
    H.cargarDias.mockImplementation(() => new Promise(() => {}))
    verComo('')
    await waitFor(() => expect(H.getAttendanceHistory).toHaveBeenCalledTimes(2))
    await act(async () => {})
    expect(texto()).toContain('Cargando…')
    expect(texto()).not.toContain('₡15.000')
    expect(document.querySelectorAll('.cd-nav-tab')).toHaveLength(0)
  })
})
