// @vitest-environment happy-dom
// Mig 318 · el ajuste de una propina vieja en la Caja Diaria ABIERTA: mueve su «Disponible» solo por la plata que pasó por esa caja.
// Fondo 100.000, datos ficticios.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { CashMovement, CashSession } from '../../shared/types/database'

vi.mock('../../shared/api/cash', () => ({ createCashMovement: vi.fn(), createCashSession: vi.fn(), closeCashSession: vi.fn(), deleteCashMovement: vi.fn(),
  getPreviousCierre: vi.fn(async () => null), discardCashSession: vi.fn(), upsertSupplier: vi.fn(), updateMiddayCheck: vi.fn() }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'cajero', full_name: 'Caja Test' } }) }))
vi.mock('../../shared/api/tips', () => ({ getActiveEmployees: vi.fn(async () => []), getTipPayoutsSince: vi.fn(async () => []) }))
vi.mock('../../shared/api/exchangeRate', () => ({ getCurrentRate: vi.fn(async () => 500) }))
vi.mock('../../shared/api/facturas', () => ({ uploadFacturaPhoto: vi.fn(), movementAttachments: vi.fn(() => []) }))
vi.mock('../../shared/api/documents', () => ({ listLinkedDocs: vi.fn(async () => []) }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => vi.fn(async () => ({ ok: true })) }))
vi.mock('./deletionNote', () => ({ useDeletionNote: () => vi.fn(async () => 'nota') }))
vi.mock('../../shared/FacturaThumbs', () => ({ default: () => null }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
import CashTurno from './CashTurno'
import { ajuste318 } from './ajustePropina318.testutil'

const SES = { id: 's25', cajero_name: 'Caja Test', shift_type: 'Día', session_date: '2026-12-25', initial_suppliers_crc: 100000, initial_cash_usd: 0 } as unknown as CashSession
const abierta = (movs: CashMovement[]) => {
  render(<CashTurno openSession={SES} suppliers={[]} sessions={[]} sessionMovements={movs} allMovements={movs}
    onSessionOpen={vi.fn()} onSessionClose={vi.fn()} onMovAdded={vi.fn()} onError={vi.fn()} onRefresh={vi.fn()} />)
  const t = (r: string) => Number((screen.getByText(r).parentElement?.querySelector('.cd-tc-val')?.textContent ?? '').replace(/\D/g, ''))
  return { disponible: t('Disponible'), gastado: t('Gastado efectivo') }
}
const de = (dif: number, medio: 'efectivo' | 'transferencia') => ajuste318(dif, medio, { created_at: '2026-12-25T18:00:00Z', session_id: 's25' })
beforeEach(() => { vi.stubEnv('VITE_SUPABASE_URL', 'http://localhost:54321'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test-anon-key') })
afterEach(() => { cleanup() })

it.each([
  ['se pagan 5.000 en efectivo: 100.000 − 5.000', de(5000, 'efectivo'), { disponible: 95000, gastado: 5000 }],
  ['devuelven 5.000: 100.000 + 5.000, una sola vez y sin contarlo como gasto', de(-5000, 'efectivo'), { disponible: 105000, gastado: 0 }],
  ['por transferencia: no toca la caja', de(5000, 'transferencia'), { disponible: 100000, gastado: 0 }],
] as const)('%s', (_n, m, espera) => { expect(abierta([m])).toEqual(espera) })
it('muerde: la devolución como «Caja Proveedores» se contaría dos veces (entra y sale)', () => {
  expect(abierta([{ ...de(-5000, 'efectivo'), caja_origen: 'Caja Proveedores' }]).disponible).toBe(100000)
})
it.each([['pago', 5000, /se le sigue debiendo/], ['devolución', -5000, /devolvió/]] as const)('quitar el ajuste (%s) con la × avisa que la diferencia queda sin resolver', (_n, dif, dice) => {
  const pregunta = vi.fn<(t: string) => boolean>(() => false)
  Object.defineProperty(window, 'confirm', { value: pregunta, configurable: true, writable: true })
  abierta([de(dif, 'efectivo')])
  const x = [...document.querySelectorAll('button')].filter(b => /^[×✕]$/.test(b.textContent!.trim()))
  expect(x.length).toBeGreaterThan(0)
  x.forEach(b => fireEvent.click(b))
  expect(pregunta.mock.calls.some(([t]) => dice.test(t))).toBe(true)
})
