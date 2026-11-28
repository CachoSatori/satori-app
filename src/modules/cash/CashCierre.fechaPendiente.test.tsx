// @vitest-environment happy-dom
//
// Incidente 27/28-nov: a las 00:30 CR del 28 el Cierre del día arranca en el día pendiente (27), no en el calendario;
// elegir o sellar el 28 con el 27 pendiente pide confirmar; el aviso de turno abierto lleva a cerrarlo. Solo fecha,
// presentación y navegación: el payload del Mediodía es el de siempre (se mira solo `session_date`). Datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { CashSession } from '../../shared/types/database'
import { conRelojCR } from '../../test/relojCR.testutil'

const api = vi.hoisted(() => ({
  saveCierreParcial: vi.fn(async (payload: Record<string, unknown>) => ({ saved: payload })),
  getCierresDia:     vi.fn(async () => [] as unknown[]),
}))
vi.mock('../../shared/api/cash', () => ({
  ...api,
  getAllCashMovements: vi.fn(async () => []),
  getCashSessions:     vi.fn(async () => []),
  createDayMovement:   vi.fn(async () => ({})),
  sendCierreEmail:     vi.fn(async () => {}),
}))
vi.mock('../../shared/api/exchangeRate', () => ({ getCurrentRate: vi.fn(async () => 600) }))
vi.mock('../../shared/api/tips', () => ({ getTipPayoutsSince: vi.fn(async () => []) }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'manager', full_name: 'Encargado Prueba' } }) }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => vi.fn(async () => ({ ok: true })) }))

import CashCierre from './CashCierre'

const turno28: CashSession = { id: 's28', session_date: '2026-11-28', status: 'open', cajero_name: 'Caja Prueba' } as CashSession
const fechaInput = () => screen.getByLabelText('Fecha del cierre') as HTMLInputElement
const cargado = () => screen.findByLabelText('Fecha del cierre')
const montos = () => Array.from(document.querySelectorAll<HTMLInputElement>('.cierre-monto input'))
const sellarMediodia = async () => {
  const btn = await screen.findByText(/Confirmar cierre mediodía/)
  fireEvent.change(montos()[0], { target: { value: '120000' } })
  fireEvent.click(btn)
}

beforeEach(() => { vi.clearAllMocks(); api.getCierresDia.mockResolvedValue([]) })

describe('Cierre del día a las 00:30 CR del 28-nov', () => {
  conRelojCR({ iso: '2026-11-28T06:30:00Z', hoy: '2026-11-28' })

  it('con el 27 sin completo → abre en el 27 y el Mediodía se sella con el 27, sin aviso', async () => {
    render(<CashCierre onRefresh={vi.fn()} diaPendiente="2026-11-27" />)
    await cargado()
    expect(fechaInput().value).toBe('2026-11-27')
    await sellarMediodia()
    await waitFor(() => expect(api.saveCierreParcial).toHaveBeenCalledTimes(1))
    expect(api.saveCierreParcial.mock.calls[0][0]).toMatchObject({ session_date: '2026-11-27', tipo: 'parcial_mediodia' })
    expect(screen.queryByTestId('aviso-fecha-pendiente')).toBeNull()
  })

  it('con todo cerrado → hoy (28), sin aviso', async () => {
    render(<CashCierre onRefresh={vi.fn()} diaPendiente={null} />)
    await cargado()
    expect(fechaInput().value).toBe('2026-11-28')
    await sellarMediodia()
    await waitFor(() => expect(api.saveCierreParcial).toHaveBeenCalledTimes(1))
    expect(api.saveCierreParcial.mock.calls[0][0]).toMatchObject({ session_date: '2026-11-28' })
  })

  it('el pendiente que llega después de montar se aplica (una vez)', async () => {
    const { rerender } = render(<CashCierre onRefresh={vi.fn()} diaPendiente={undefined} />)
    await cargado()
    expect(fechaInput().value).toBe('2026-11-28')
    rerender(<CashCierre onRefresh={vi.fn()} diaPendiente="2026-11-27" />)
    await waitFor(() => expect(fechaInput().value).toBe('2026-11-27'))
  })

  it('elegir el 28 con el 27 pendiente → aviso grande; «Volver al 27-nov» vuelve al 27', async () => {
    render(<CashCierre onRefresh={vi.fn()} diaPendiente="2026-11-27" />)
    await cargado()
    fireEvent.change(fechaInput(), { target: { value: '2026-11-28' } })
    const aviso = await screen.findByTestId('aviso-fecha-pendiente')
    expect(aviso.textContent).toContain('Vas a cerrar el 28-nov, pero el 27-nov todavía no está cerrado. ¿Seguro?')
    fireEvent.click(screen.getByRole('button', { name: 'Volver al 27-nov' }))
    expect(((await cargado()) as HTMLInputElement).value).toBe('2026-11-27')
    expect(screen.queryByTestId('aviso-fecha-pendiente')).toBeNull()
  })

  it('«Sí, es el 28-nov» deja el 28 y ya no vuelve a preguntar al sellar', async () => {
    render(<CashCierre onRefresh={vi.fn()} diaPendiente="2026-11-27" />)
    await cargado()
    fireEvent.change(fechaInput(), { target: { value: '2026-11-28' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Sí, es el 28-nov' }))
    expect(fechaInput().value).toBe('2026-11-28')
    await sellarMediodia()
    await waitFor(() => expect(api.saveCierreParcial).toHaveBeenCalledTimes(1))
    expect(api.saveCierreParcial.mock.calls[0][0]).toMatchObject({ session_date: '2026-11-28' })
  })

  it('sellar el 28 (llegó por la alerta) con el 27 pendiente → aviso ANTES de sellar; «Volver» no sella', async () => {
    render(<CashCierre onRefresh={vi.fn()} fechaInicial="2026-11-28" diaPendiente="2026-11-27" />)
    await cargado()
    expect(fechaInput().value).toBe('2026-11-28')
    await sellarMediodia()
    expect(await screen.findByTestId('aviso-fecha-pendiente')).toBeTruthy()
    expect(api.saveCierreParcial).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Volver al 27-nov' }))
    expect(((await cargado()) as HTMLInputElement).value).toBe('2026-11-27')
    expect(api.saveCierreParcial).not.toHaveBeenCalled()
  })

  it('sellar el 28 y confirmar «Sí» → sella el 28 (la confirmación sigue con lo pedido)', async () => {
    render(<CashCierre onRefresh={vi.fn()} fechaInicial="2026-11-28" diaPendiente="2026-11-27" />)
    await cargado()
    await sellarMediodia()
    fireEvent.click(await screen.findByRole('button', { name: 'Sí, es el 28-nov' }))
    await waitFor(() => expect(api.saveCierreParcial).toHaveBeenCalledTimes(1))
    expect(api.saveCierreParcial.mock.calls[0][0]).toMatchObject({ session_date: '2026-11-28' })
  })

  it('turno abierto: el aviso dice de qué día es y «Cerrar el turno ahora» navega (no cierra nada)', async () => {
    const irACerrar = vi.fn()
    render(<CashCierre onRefresh={vi.fn()} openSession={turno28} diaPendiente="2026-11-27" onIrACerrarTurno={irACerrar} />)
    await cargado()
    const banner = await screen.findByText(/turno de caja abierto/)
    expect(banner.textContent).toContain('del 28-nov')
    expect(banner.textContent).toMatch(/ese turno es del 28-nov.*cierre del 27-nov/)
    fireEvent.click(screen.getByRole('button', { name: /Cerrar el turno ahora/ }))
    expect(irACerrar).toHaveBeenCalledTimes(1)
    expect(api.saveCierreParcial).not.toHaveBeenCalled()
  })
})
