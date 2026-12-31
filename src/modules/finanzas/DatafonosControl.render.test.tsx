// @vitest-environment happy-dom
// Finanzas → Datáfonos: quién lo ve, qué avisa y el alta. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

const api = vi.hoisted(() => ({ rol: 'owner', control: vi.fn(), guardar: vi.fn(), vista: vi.fn(), locales: vi.fn() }))
vi.mock('../../shared/api/datafonos', () => ({ getControlDatafonos: api.control, guardarDatafono: api.guardar, marcarVista: api.vista }))
vi.mock('../../shared/api/locales', () => ({ getLocalesCorreo: api.locales }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { role: api.rol } }) }))
vi.mock('../../shared/api/finance', () => ({ getFinanceAccounts: async () => [], getFinanceBudget: async () => [], getFinanceActuals: async () => [], getLiveActuals: async () => [] }))
vi.mock('../../shared/api/cash', () => ({ getAllCashMovements: async () => [] }))
vi.mock('../../shared/api/documents', () => ({ listLinkedDocs: async () => [] }))
vi.mock('../../shared/FacturaVerify', () => ({ default: () => null }))
import FinanzasModule from './FinanzasModule'

const VACIO = { latidos: [{ fuente: 'prueba', ultimo_en: '2027-09-29T17:50:00Z' }], ultima_liquidacion: '2027-09-29T15:00:00Z', sin_leer_total: 0, sin_leer: [], vistas: [], sin_local: [], versiones: [], terminales: [], meses: [], errores: [] }
const LLENO = {
  ...VACIO, sin_leer_total: 1,
  sin_leer: [{ id: 'a', recibido_en: '2027-09-29T05:30:00Z', motivo: 'fila 1: el neto no cierra', terminal: '80000001', fecha_deposito: '2027-09-29' }],
  sin_local: [{ terminal: '80000002', lotes: 3, desde: '2027-09-27', hasta: '2027-09-28' }],
  terminales: [{ terminal: '80000001', location_id: 'l1', alias: 'Barra', activo: true, ultima_jornada: '2027-09-28' }],
  meses: [{ mes: '2027-09', leidas: 9, sin_leer: 1, sin_local: 3, vistas: 0 }, { mes: '2027-08', leidas: 90, sin_leer: 0, sin_local: 0, vistas: 1 }],
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-09-29T18:00:00Z') })
  api.rol = 'owner'
  api.control.mockReset().mockResolvedValue({ ok: true, valor: LLENO })
  api.guardar.mockReset().mockResolvedValue({ ok: true, valor: { pasaron: 3 } })
  api.locales.mockResolvedValue([{ id: 'l1', name: 'Local Ficticio', is_active: true }, { id: 'l2', name: 'Otro Ficticio', is_active: true }, { id: 'l3', name: 'Cerrado', is_active: false }])
})
afterEach(() => { cleanup(); vi.useRealTimers() })
const abrir = async () => { render(<MemoryRouter><FinanzasModule /></MemoryRouter>); await userEvent.click(await screen.findByRole('button', { name: /Datáfonos/ })); await screen.findByRole('group', { name: 'Sin leer' }) }
const kpi = (n: string) => screen.getByRole('group', { name: n })

describe('Finanzas · Datáfonos', () => {
  it('el manager no ve la pestaña ni pide nada', async () => {
    api.rol = 'manager'
    render(<MemoryRouter><FinanzasModule /></MemoryRouter>)
    await screen.findByText('Estado de Resultados · P&L')
    expect(screen.queryByRole('button', { name: /Datáfonos/ })).toBeNull()
    expect(api.control).not.toHaveBeenCalled()
  })
  it('lo sin leer y lo sin local se ven, y el mes sale incompleto; el mes completo no', async () => {
    await abrir()
    expect(kpi('Última corrida').textContent).toContain('hace 10 min')
    expect(kpi('Sin leer').textContent).toContain('1No suman en ningún total')
    expect(screen.getByText('Sep 2027 está incompleto: 1 sin leer y 3 sin local.')).toBeTruthy()
    expect(screen.queryByText(/Ago 2027 está incompleto/)).toBeNull()
    expect(screen.getByText(/fila 1: el neto no cierra/).textContent).toBe('2027-09-28 23:30 · Barra · depósito 2027-09-29 · fila 1: el neto no cierra')   // hora de Costa Rica
    expect(screen.getByText(/Qué hacer: abrí ese correo/)).toBeTruthy()
  })
  it('alta: pide nombre y local, guarda, dice cuántas pasaron y vuelve a leer', async () => {
    await abrir()
    const boton = () => screen.getByRole('button', { name: 'Cargar' }) as HTMLButtonElement
    expect(boton().disabled).toBe(true)
    await userEvent.type(screen.getByLabelText('Nombre del datáfono 80000002'), ' Salón ')
    expect(boton().disabled).toBe(true)
    expect(within(screen.getByLabelText('Local del datáfono 80000002')).queryByText('Cerrado')).toBeNull()
    await userEvent.selectOptions(screen.getByLabelText('Local del datáfono 80000002'), 'l2')
    await userEvent.click(boton())
    expect(api.guardar).toHaveBeenCalledWith({ terminal: '80000002', local: 'l2', alias: 'Salón', activo: true })
    expect((await screen.findByRole('status')).textContent).toBe('«Salón» quedó cargado. 3 liquidaciones que esperaban ya cuentan.')
    expect(api.control).toHaveBeenCalledTimes(2)
  })
  it('dar por vista: pide motivo, lo manda y se puede deshacer', async () => {
    api.rol = 'contador'
    api.vista.mockResolvedValue({ ok: true, valor: true })
    await abrir()
    await userEvent.click(screen.getByRole('button', { name: 'Dar por vista' }))
    const guardar = screen.getByRole('button', { name: 'Guardar' }) as HTMLButtonElement
    expect(guardar.disabled).toBe(true)
    await userEvent.type(screen.getByLabelText('Motivo'), 'no era una liquidación')
    api.control.mockResolvedValue({ ok: true, valor: { ...LLENO, sin_leer_total: 0, sin_leer: [], vistas: [{ id: 'a', recibido_en: '2027-09-29T05:30:00Z', mes: '2027-08', terminal: null, vista_motivo: 'no era una liquidación' }] } })
    await userEvent.click(guardar)
    expect(api.vista).toHaveBeenLastCalledWith('a', 'no era una liquidación')
    const mes = await screen.findByText('Ago 2027: 1 descartada, no suma · ver por qué')   // descartada: el mes no se ve completo
    expect(mes.closest('details')!.textContent).toContain('no era una liquidación')
    expect(kpi('Sin leer').className).not.toContain('red')
    await userEvent.click(screen.getByRole('button', { name: 'Deshacer' }))
    expect(api.vista).toHaveBeenLastCalledWith('a', null)
  })
  it('otra versión de un lote: también se da por vista, con motivo', async () => {
    api.vista.mockResolvedValue({ ok: true, valor: true })
    api.control.mockResolvedValue({ ok: true, valor: { ...VACIO, versiones: [{ id: 'v1', lote_fin: '1882809', terminal: '80000001', recibido_en: '2027-09-29T15:00:00Z' }] } })
    await abrir()
    await userEvent.click(screen.getByRole('button', { name: 'Dar por vista' }))
    await userEvent.type(screen.getByLabelText('Motivo'), 'es la misma')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(api.vista).toHaveBeenLastCalledWith('v1', 'es la misma')
  })
  it('si la base lo rechaza, se dice', async () => {
    api.guardar.mockResolvedValue({ ok: false, error: 'Ese datáfono ya está cargado en otro local' })
    await abrir()
    await userEvent.click(screen.getByRole('button', { name: 'Dar de baja' }))
    expect(api.guardar).toHaveBeenCalledWith({ terminal: '80000001', local: 'l1', alias: 'Barra', activo: false })
    expect((await screen.findByRole('alert')).textContent).toBe('Ese datáfono ya está cargado en otro local')
  })
  it('el contador ve todo y no puede cargar ni dar de baja', async () => {
    api.rol = 'contador'
    await abrir()
    expect(screen.getByText('Lo carga el dueño')).toBeTruthy()
    for (const n of ['Cargar', 'Dar de baja']) expect(screen.queryByRole('button', { name: n })).toBeNull()
  })
  it('script parado o que nunca corrió: en rojo', async () => {
    api.control.mockResolvedValue({ ok: true, valor: { ...VACIO, latidos: [] } })
    await abrir()
    expect(kpi('Última corrida').className).toContain('red')
    expect(kpi('Última corrida').textContent).toContain('nuncaRevisar el script del correo')
    cleanup()
    api.control.mockResolvedValue({ ok: true, valor: { ...VACIO, latidos: [{ fuente: 'prueba', ultimo_en: '2027-09-29T10:00:00Z' }] } })
    await abrir()
    expect(kpi('Última corrida').className).toContain('red')
  })
  it('falla la lectura: lo dice, sin ceros, y «Reintentar» lo trae', async () => {
    api.control.mockResolvedValueOnce({ ok: false, error: 'No se pudo leer el control de datáfonos.' })
    render(<MemoryRouter><FinanzasModule /></MemoryRouter>)
    await userEvent.click(await screen.findByRole('button', { name: /Datáfonos/ }))
    expect((await screen.findByRole('alert')).textContent).toContain('No se pudo leer el control de datáfonos.')
    expect(screen.queryByRole('group', { name: 'Sin leer' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect((await screen.findByRole('group', { name: 'Sin leer' })).textContent).toContain('1')
  })
})
