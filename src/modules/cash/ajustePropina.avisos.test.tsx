// @vitest-environment happy-dom
// Mig 318 · rechazar o borrar un ajuste de propinas avisa que la diferencia queda sin resolver; el cierre cerrado trae su cartel. Ficticio.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { CashMovement } from '../../shared/types/database'
const H = vi.hoisted(() => ({ estado: vi.fn(async () => {}), borrar: vi.fn(async () => {}), delDia: vi.fn(async (): Promise<unknown[]> => []), cierres: [] as unknown[] }))
vi.mock('../../shared/api/cash', async orig => {
  const real = await orig<Record<string, unknown>>()
  const nada = Object.fromEntries(Object.entries(real).filter(([, v]) => typeof v === 'function').map(([k]) => [k, vi.fn(async () => [])]))
  return { ...real, ...nada, updateMovementStatus: H.estado, deleteCashMovement: H.borrar, getCierresDia: vi.fn(async () => H.cierres) }
})
vi.mock('../../shared/api/supabase', () => ({ supabase: { rpc: async () => ({ data: [], error: null }) } }))
vi.mock('../../shared/api/finance', () => ({ getFinanceAccounts: vi.fn(async () => []) }))
vi.mock('../../shared/api/documents', () => ({ listDocsForMovements: vi.fn(async () => []) }))
vi.mock('../../shared/api/exchangeRate', () => ({ getCurrentRate: vi.fn(async () => 600) }))
vi.mock('../../shared/api/tips', () => ({ getTipPayoutsSince: vi.fn(async () => []) }))
vi.mock('../../shared/api/propinaCorreccion', () => ({ correccionesDelDia: H.delDia }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'manager', full_name: 'Encargada Ficticia' } }) }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => vi.fn(async () => ({ ok: true })) }))
vi.mock('./deletionNote', () => ({ useDeletionNote: () => vi.fn(async () => 'nota') }))
import CashCierre from './CashCierre'
import CashMovimientos from './CashMovimientos'
import CashPendientes from './CashPendientes'
import { ajuste318 } from './ajustePropina318.testutil'
import { todayStr } from './cashUtils'

const transfer = { ...ajuste318(5000, 'transferencia', { created_at: new Date().toISOString() }), supplier_name: '', employee_name: '' } as CashMovement
const otro = { ...transfer, id: 'otro', subcategory: '', description: 'Factura 12', supplier_name: 'Proveedor Ficticio' } as CashMovement
let pregunta: ReturnType<typeof vi.fn>
beforeEach(() => { vi.clearAllMocks(); H.cierres = []; pregunta = vi.fn(() => false); Object.defineProperty(window, 'confirm', { value: pregunta, configurable: true, writable: true }) })
afterEach(() => { cleanup() })
const dijo = () => String(pregunta.mock.calls.at(-1)?.[0])

describe('Pendientes · Rechazar', () => {
  const rechazar = async (m: CashMovement) => {
    render(<CashPendientes movements={[m]} sessions={[]} suppliers={[]} credits={[]} applications={[]} onRefresh={vi.fn()} />)
    const b = (await screen.findAllByRole('button')).find(x => /Rechazar/.test(x.textContent!))
    if (!b) throw new Error('sin botón Rechazar')
    fireEvent.click(b)
    await waitFor(() => expect(pregunta).toHaveBeenCalled())
  }
  it('un ajuste: dice que se le sigue debiendo al equipo; si dice que no, no rechaza', async () => {
    await rechazar(transfer)
    expect(dijo()).toContain('se le sigue debiendo'); expect(dijo()).toContain('Historial')
    expect(H.estado).not.toHaveBeenCalled()
  })
  it('otro pendiente: la pregunta de siempre', async () => { await rechazar(otro); expect(dijo()).not.toContain('⚠') })
})
describe('Movimientos · Eliminar', () => {
  it.each([[transfer, true], [otro, false]])('avisa solo en el ajuste', async (m, avisa) => {
    render(<CashMovimientos movements={[m]} sessions={[]} onRefresh={vi.fn()} />)
    const b = [...document.querySelectorAll('button')].find(x => /[×✕🗑]/u.test(x.textContent!) && x.closest('tr'))
    if (!b) throw new Error('sin botón de borrar')
    fireEvent.click(b)
    await waitFor(() => expect(pregunta).toHaveBeenCalled())
    expect(dijo().includes('se le sigue debiendo')).toBe(avisa)
    expect(H.borrar).not.toHaveBeenCalled()
  })
})
it('el Cierre del día ya cerrado trae el cartel, pedido con SU local', async () => {
  H.cierres = [{ id: 'c', session_date: todayStr(), tipo: 'completo', manager: 'x', diferencia_crc: 0, location_id: 'local-a' }]
  H.delDia.mockResolvedValue([{ id: '1', fecha: '2026-12-20', turno: 'PM', diferencia: 5000, eleccion: 'ya_pagado', motivo: 'm', en: '2026-12-25T18:00:00Z' }])
  render(<CashCierre onRefresh={() => {}} openSession={null} />)
  expect((await screen.findByTestId('propina-corregida')).textContent).toContain('Propina corregida después del cierre')
  expect(H.delDia).toHaveBeenCalledWith(todayStr(), 'local-a')
})
