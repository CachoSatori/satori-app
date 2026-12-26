// @vitest-environment happy-dom
// Caja le pasa a la Caja Diaria un refresco que NO tapa la pantalla: «Reintentar» no pierde lo que se estaba escribiendo. Ficticio.
import { act, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({ props: null as Record<string, () => void> | null, montajes: 0, leer: vi.fn(() => new Promise<unknown[]>(r => setTimeout(() => r([]), 20))) }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'cajero', full_name: 'Prueba' } }) }))
vi.mock('../../shared/hooks/useRealtimeRefetch', () => ({ useRealtimeRefetch: () => {} }))
vi.mock('../../shared/api/cash', () => ({ getOpenCashSession: async () => null, getCashSessions: async () => [], getAllCashMovements: H.leer, getSuppliers: async () => [],
  getSupplierCredits: async () => [], getCreditApplications: async () => [], getCierresDia: async () => [] }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/jornadasConVentas', () => ({ getJornadasConVentas: async () => [] }))
vi.mock('./CashTurno', async () => {
  const { useEffect } = await import('react')
  function Turno(p: Record<string, () => void>) { useEffect(() => { H.props = p }); useEffect(() => { H.montajes++ }, []); return <p>pantalla turno</p> }
  return { default: Turno }
})
import CashModule from './CashModule'

it('relee los movimientos sin desmontar la Caja Diaria', async () => {
  render(<MemoryRouter initialEntries={['/caja']}><CashModule /></MemoryRouter>)
  await screen.findByText('pantalla turno')
  const lecturas = H.leer.mock.calls.length, montajes = H.montajes
  await act(async () => { H.props!.onRefrescar() })
  expect(screen.getByText('pantalla turno')).toBeTruthy()
  await waitFor(() => expect(H.leer.mock.calls.length).toBe(lecturas + 1))
  expect(H.montajes).toBe(montajes)
  await act(async () => { H.props!.onRefresh() })   // el de siempre sí la desmonta: por eso hace falta el otro
  expect(screen.queryByText('pantalla turno')).toBeNull()
  await screen.findByText('pantalla turno')
  expect(H.montajes).toBe(montajes + 1)
})
