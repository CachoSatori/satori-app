// @vitest-environment happy-dom
//
// Incidente 27/28-nov: a la 01:10 del 28 se abrió la Caja Diaria del 28 con el 27 sin cerrar. La fecha de apertura
// sigue fija en hoy (Ítem 4); antes de abrir, si queda un día sin cerrar, aviso grande. «Volver al <día>» lleva al
// Cierre del día de ese día y no abre nada; «Sí, es el <hoy>» abre como siempre. Harness de guardFecha. Datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { conRelojCR } from '../../test/relojCR.testutil'

const cashApi = vi.hoisted(() => ({
  createCashSession: vi.fn(async (m: { session_date: string }) => ({ id: 's-new', ...m })),
}))
vi.mock('../../shared/api/cash', () => ({
  createCashMovement: vi.fn(),
  createCashSession: cashApi.createCashSession,
  closeCashSession: vi.fn(),
  deleteCashMovement: vi.fn(),
  getPreviousCierre: vi.fn(async () => null),
  discardCashSession: vi.fn(),
  upsertSupplier: vi.fn(),
  updateMiddayCheck: vi.fn(),
}))
vi.mock('../../shared/hooks/useAuth', () => ({
  useAuth: () => ({ profile: { id: 'u1', role: 'cajero', full_name: 'Caja Test' } }),
}))
vi.mock('../../shared/api/tips', () => ({
  getActiveEmployees: vi.fn(async () => [{ id: 'e1', full_name: 'Caja Test' }]),
  getTipPayoutsSince: vi.fn(async () => []),
}))
vi.mock('../../shared/api/exchangeRate', () => ({ getCurrentRate: vi.fn(async () => 500) }))
vi.mock('../../shared/api/facturas', () => ({ uploadFacturaPhoto: vi.fn(), movementAttachments: vi.fn(() => []) }))
vi.mock('../../shared/api/documents', () => ({ listLinkedDocs: vi.fn(async () => []) }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => vi.fn(async () => ({ ok: true })) }))
vi.mock('./deletionNote', () => ({ useDeletionNote: () => vi.fn(async () => 'nota') }))
vi.mock('../../shared/FacturaThumbs', () => ({ default: () => null }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))

import CashTurno from './CashTurno'
const { createCashSession } = cashApi

function renderApertura(diaPendiente: string | null | undefined, pendienteCargando = false) {
  const onIrACierre = vi.fn()
  render(
    <CashTurno
      openSession={null} suppliers={[]} sessions={[]} sessionMovements={[]} allMovements={[]}
      onSessionOpen={vi.fn()} onSessionClose={vi.fn()} onMovAdded={vi.fn()} onError={vi.fn()} onRefresh={vi.fn()}
      diaPendiente={diaPendiente} pendienteCargando={pendienteCargando} onIrACierre={onIrACierre}
    />,
  )
  return { onIrACierre }
}
const abrir = () => fireEvent.click(screen.getByRole('button', { name: /CONFIRMAR APERTURA/i }))

beforeEach(() => vi.clearAllMocks())

describe('Apertura a las 01:10 CR del 28-nov', () => {
  conRelojCR({ iso: '2026-11-28T07:10:00Z', hoy: '2026-11-28' })

  it('con el 27 sin cerrar → aviso; «Volver al 27-nov» lleva al Cierre del 27 y no abre', async () => {
    const { onIrACierre } = renderApertura('2026-11-27')
    abrir()
    const aviso = await screen.findByTestId('aviso-fecha-pendiente')
    expect(aviso.textContent).toContain('Vas a abrir la Caja Diaria del 28-nov, pero el 27-nov todavía no está cerrado. ¿Seguro?')
    fireEvent.click(screen.getByRole('button', { name: 'Volver al 27-nov' }))
    expect(onIrACierre).toHaveBeenCalledWith('2026-11-27')
    expect(createCashSession).not.toHaveBeenCalled()
  })

  it('«Sí, es el 28-nov» abre la caja del 28 como siempre', async () => {
    renderApertura('2026-11-27')
    abrir()
    fireEvent.click(await screen.findByRole('button', { name: 'Sí, es el 28-nov' }))
    await waitFor(() => expect(createCashSession).toHaveBeenCalledTimes(1))
    expect(createCashSession.mock.calls[0][0]).toMatchObject({ session_date: '2026-11-28' })
  })

  it('sin día pendiente → abre directo, sin aviso', async () => {
    renderApertura(null)
    abrir()
    await waitFor(() => expect(createCashSession).toHaveBeenCalledTimes(1))
    expect(screen.queryByTestId('aviso-fecha-pendiente')).toBeNull()
  })

  it('(#390 I2) mientras no se sabe el pendiente, la apertura espera: «Cargando…» y no abre', async () => {
    renderApertura(undefined, true)
    const btn = screen.getByRole('button', { name: 'Cargando…' }) as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    fireEvent.click(btn)
    await new Promise(r => setTimeout(r, 20))
    expect(createCashSession).not.toHaveBeenCalled()
  })
})
