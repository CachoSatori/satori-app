// @vitest-environment happy-dom
// Incidente del 31-dic en Propinas: a las 00:30 del 1-ene «+ Cargar turno» propone el 31 si le falta ese turno, lo dice
// en grande, y la persona siempre puede cambiarla. Datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { conRelojCR } from '../../test/relojCR.testutil'

const api = vi.hoisted(() => ({ sesiones: [] as unknown[], crear: vi.fn(async (p: Record<string, unknown>) => ({ id: 'n', exchange_rate: 500, ...p })) }))
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'p1', role: 'cajero' } }) }))
vi.mock('../../shared/hooks/useRealtimeRefetch', () => ({ useRealtimeRefetch: () => {} }))
vi.mock('../../shared/api/exchangeRate', () => ({ getCurrentRate: vi.fn(async () => 500) }))
vi.mock('../../shared/api/tips', () => ({
  getOpenTipSession: vi.fn(async () => null), getTipSessions: vi.fn(async () => api.sesiones), getTipEntriesBySession: vi.fn(async () => []),
  getActiveEmployees: vi.fn(async () => []), getAllEmployees: vi.fn(async () => []), getRoleTipPoints: vi.fn(async () => []),
  createTipSession: api.crear, deleteTipSession: vi.fn(), deleteTipEntry: vi.fn(), upsertTipEntry: vi.fn(),
  updateSessionPools: vi.fn(async () => {}), savePayouts: vi.fn(), closeTipSession: vi.fn(),
}))
import TipsModule from './TipsModule'

const grande = () => screen.getByTestId('fecha-que-se-carga').textContent
const turno = (t: string) => fireEvent.change(screen.getByRole('combobox'), { target: { value: t } })
const fecha = () => screen.getByLabelText('Fecha de las propinas') as HTMLInputElement
const abrirForm = async () => { render(<TipsModule />); fireEvent.click(await screen.findByRole('button', { name: /Cargar turno/ })) }
beforeEach(() => { vi.clearAllMocks(); api.sesiones = [] })

describe('00:30 CR del 1-ene', () => {
  conRelojCR({ iso: '2027-01-01T06:30:00Z', hoy: '2027-01-01' })
  it('propone el 31, lo dice en grande y abre con esa fecha', async () => {
    await abrirForm()
    expect(grande()).toBe('Vas a cargar las propinas del jueves 31-dic · Noche')
    fireEvent.click(screen.getByRole('button', { name: /Abrir turno/ }))
    await waitFor(() => expect(api.crear).toHaveBeenCalledWith(expect.objectContaining({ session_date: '2026-12-31', shift_type: 'PM' })))
    expect((await screen.findByTestId('fecha-turno-activo')).textContent).toBe('jueves 31-dic')
  })
  it('la propuesta es por turno: con la Noche del 31 cargada, Noche → hoy y Mediodía → 31', async () => {
    api.sesiones = [{ id: 'x', session_date: '2026-12-31', shift_type: 'PM', status: 'closed' }]
    await abrirForm()
    expect(fecha().value).toBe('2027-01-01')
    turno('AM')
    expect(fecha().value).toBe('2026-12-31')
  })
  it('la fecha puesta a mano manda: cambiar de turno no la pisa', async () => {
    await abrirForm()
    fireEvent.change(fecha(), { target: { value: '2026-12-28' } })
    turno('AM')
    expect(grande()).toBe('Vas a cargar las propinas del lunes 28-dic · Mediodía')
  })
})
describe('06:00 CR del 1-ene', () => {
  conRelojCR({ iso: '2027-01-01T12:00:00Z', hoy: '2027-01-01' })
  it('propone hoy', async () => { await abrirForm(); expect(grande()).toBe('Vas a cargar las propinas del viernes 1-ene · Noche') })
})
