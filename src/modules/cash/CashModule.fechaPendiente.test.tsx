// @vitest-environment happy-dom
// Incidente 27/28-nov: Caja calcula el día pendiente POR LOCAL y lo pasa al Cierre y a la Caja Diaria; «Cerrar el turno
// ahora» del Cierre lleva a la Caja Diaria al cierre del turno, y «Volver al <día>» de la apertura lleva al Cierre de
// ese día. Solo navegación. Las pantallas hijas son dobles que muestran lo que reciben. Datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { conRelojCR } from '../../test/relojCR.testutil'

const s = vi.hoisted(() => ({
  role: 'manager',
  sessions: [] as unknown[],
  movements: [] as unknown[],
  cierres: [] as unknown[],
}))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: s.role, full_name: 'Prueba' } }) }))
vi.mock('../../shared/hooks/useRealtimeRefetch', () => ({ useRealtimeRefetch: () => {} }))
vi.mock('../../shared/api/cash', () => ({
  getOpenCashSession: async () => null,
  getCashSessions: async () => s.sessions,
  getAllCashMovements: async () => s.movements,
  getSuppliers: async () => [],
  getSupplierCredits: async () => [],
  getCreditApplications: async () => [],
  getCierresDia: async () => s.cierres,
}))
vi.mock('../../shared/api/jornadasConVentas', () => ({ getJornadasConVentas: async () => [] }))
vi.mock('./useReemplazosAparato', () => ({ useMovimientosSinReemplazados: (m: unknown[]) => ({ cuenta: m, abiertos: [], estados: {} }) }))
vi.mock('./CashTurno', () => ({
  default: (p: { diaPendiente?: string | null; irAlCierre?: boolean; onIrACierre?: (f: string) => void }) => (
    <div>
      <p>pantalla turno · pendiente={String(p.diaPendiente)} · irAlCierre={String(!!p.irAlCierre)}</p>
      <button onClick={() => p.onIrACierre?.('2026-11-27')}>volver al pendiente</button>
    </div>
  ),
}))
vi.mock('./CashCierre', () => ({
  default: (p: { diaPendiente?: string | null; fechaInicial?: string; onIrACerrarTurno?: () => void }) => (
    <div>
      <p>pantalla cierre · pendiente={String(p.diaPendiente)} · inicial={String(p.fechaInicial)}</p>
      <button onClick={p.onIrACerrarTurno}>cerrar turno ahora</button>
    </div>
  ),
}))
vi.mock('./CashMovimientos', () => ({ default: () => <p>pantalla movimientos</p> }))
vi.mock('./CashProveedores', () => ({ default: () => <p>pantalla proveedores</p> }))
vi.mock('./CashPendientes',  () => ({ default: () => <p>pantalla pendientes</p> }))
vi.mock('./CashResumen',     () => ({ default: () => <p>pantalla resumen</p> }))

import CashModule from './CashModule'

const mov = (id: string, session_id: string, location_id: string) => ({
  id, session_id, location_id, movement_type: 'egreso_operativo', amount_crc: 15_000, amount_usd: 0, currency: 'CRC',
  method: 'Efectivo', caja_origen: 'Caja Proveedores', status: 'aprobado', created_at: '2026-11-27T20:00:00Z',
})
const montar = (url = '/caja?vista=cierre') => render(<MemoryRouter initialEntries={[url]}><CashModule /></MemoryRouter>)

beforeEach(() => {
  cleanup(); s.role = 'manager'
  s.sessions = [{ id: 's27', session_date: '2026-11-27', status: 'closed', cajero_name: 'C', location_id: 'santa-teresa' }]
  s.movements = [mov('m1', 's27', 'santa-teresa')]
  s.cierres = []
})

describe('Caja · día pendiente y navegación (00:30 CR del 28-nov)', () => {
  conRelojCR({ iso: '2026-11-28T06:30:00Z', hoy: '2026-11-28' })

  it('el 27 de Santa Teresa sin cierre → el Cierre recibe pendiente 2026-11-27', async () => {
    montar()
    expect(await screen.findByText(/pendiente=2026-11-27/)).toBeTruthy()
  })

  it('el pendiente de otro local no se ve en Santa Teresa', async () => {
    s.sessions = [{ id: 'n27', session_date: '2026-11-27', status: 'closed', cajero_name: 'C', location_id: 'nosara' }]
    s.movements = [mov('m1', 'n27', 'nosara')]
    montar()
    await waitFor(() => expect(screen.getByText(/pantalla cierre/).textContent).toContain('pendiente=null'))
  })

  it('«Cerrar el turno ahora» abre la Caja Diaria en el cierre del turno', async () => {
    montar()
    fireEvent.click(await screen.findByText('cerrar turno ahora'))
    expect(await screen.findByText(/pantalla turno .* irAlCierre=true/)).toBeTruthy()
  })

  it('el cajero también recibe el pendiente (aviso de apertura) y «Volver» lleva al Cierre de ese día', async () => {
    s.role = 'cajero'
    montar('/caja')
    expect(await screen.findByText(/pantalla turno · pendiente=2026-11-27/)).toBeTruthy()
    // El cajero no ve la alerta de días sin cierre (solo gerencia).
    expect(screen.queryByText(/sin cierre completo/)).toBeNull()
  })

  it('«Volver al pendiente» desde la apertura abre el Cierre del día con esa fecha', async () => {
    montar('/caja')
    fireEvent.click(await screen.findByText('volver al pendiente'))
    expect(await screen.findByText(/pantalla cierre .* inicial=2026-11-27/)).toBeTruthy()
  })
})
