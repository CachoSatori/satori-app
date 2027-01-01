// @vitest-environment happy-dom
//
// Ítem 4 — fecha de la APERTURA de Caja Diaria con ayer YA resuelto (tuvo su caja): se abre con la fecha de HOY en
// Costa Rica, sin pregunta y sin ningún cuadro donde escribir otra fecha. El rechazo de cualquier otro día está en
// aperturaCaja.test.ts; ayer SIN caja, en CashTurno.diaAnterior.test.tsx.
// Harness espejo de CashTurno.gastadoEfectivo.test.tsx — sin DB ni red.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { todayCR } from '../../shared/utils'
import { RELOJES_CR, conRelojCR } from '../../test/relojCR.testutil'

const cashApi = vi.hoisted(() => ({
  createCashSession: vi.fn(async (m: { session_date: string }) => ({ id: 's-new', ...m })),
}))
vi.mock('../../shared/api/cash', () => ({
  createCashMovement: vi.fn(),
  closeCashSession: vi.fn(),
  deleteCashMovement: vi.fn(),
  getPreviousCierre: vi.fn(async () => null),
  discardCashSession: vi.fn(),
  upsertSupplier: vi.fn(),
  updateMiddayCheck: vi.fn(),
}))
vi.mock('../../shared/api/cajaApertura', () => ({ abrirCajaDiaria: (_local: string, m: { session_date: string }) => cashApi.createCashSession(m) }))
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
import type { CashSession } from '../../shared/types/database'
import { diaConNombre, relojCaja } from '../../shared/utils/jornada'
const { createCashSession } = cashApi

// R34: «hoy» sale del reloj FIJO de cada caso de la matriz (beforeEach), no de la fecha real al importar.
let hoy = ''

function renderApertura() {
  const onError = vi.fn()
  const ayer = { id: 's-ayer', session_date: relojCaja().ayer, status: 'closed' } as unknown as CashSession
  render(
    <CashTurno
      openSession={null} suppliers={[]} sessions={[ayer]} cierres={[]} sessionMovements={[]} allMovements={[]}
      onSessionOpen={vi.fn()} onSessionClose={vi.fn()} onMovAdded={vi.fn()} onError={onError} onRefresh={vi.fn()}
    />,
  )
  return { onError }
}
const abrir = async () => fireEvent.click(await screen.findByRole('button', { name: /CONFIRMAR APERTURA/i }))

beforeEach(() => vi.clearAllMocks())

describe.each(RELOJES_CR)('reloj fijo $hoy · $caso', reloj => {
  conRelojCR(reloj)
  beforeEach(() => { hoy = todayCR() })

  it('no pregunta ni deja escribir una fecha; dice la de hoy en CR', () => {
    renderApertura()
    expect(screen.queryByTestId('pregunta-dia-apertura')).toBeNull()
    expect(document.querySelector('input[type="date"]')).toBeNull()
    expect(screen.getByTestId('fecha-apertura').textContent).toBe(`${diaConNombre(reloj.hoy)} (hoy)`)
  })

  it('abre con session_date = hoy (la de CR, no la UTC)', async () => {
    renderApertura()
    await abrir()
    await waitFor(() => expect(createCashSession).toHaveBeenCalledTimes(1))
    expect(createCashSession.mock.calls[0][0].session_date).toBe(hoy)
    expect(hoy).toBe(reloj.hoy)
  })
})
