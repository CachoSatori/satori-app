// @vitest-environment happy-dom
// Mig 237 (decisión del dueño, 7-dic): pestaña «Miembros» en Caja para cajero, manager y owner (el Club en solo
// lectura, con el local de la caja). El contador no la ve (ni por ?vista=), ni otro rol que llegue a Caja. Datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { LOCAL_CAJA } from './fechaPendiente'

const s = vi.hoisted(() => ({ role: 'cajero', props: null as unknown }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: s.role, full_name: 'Prueba' } }) }))
vi.mock('../../shared/hooks/useRealtimeRefetch', () => ({ useRealtimeRefetch: () => {} }))
vi.mock('../../shared/api/cash', () => ({
  getOpenCashSession: async () => null, getCashSessions: async () => [], getAllCashMovements: async () => [],
  getSuppliers: async () => [], getSupplierCredits: async () => [], getCreditApplications: async () => [], getCierresDia: async () => [],
}))
vi.mock('../../shared/api/jornadasConVentas', () => ({ getJornadasConVentas: async () => [] }))
vi.mock('./CashTurno',       () => ({ default: () => <p>pantalla turno</p> }))
vi.mock('./CashCierre',      () => ({ default: () => <p>pantalla cierre</p> }))
vi.mock('./CashMovimientos', () => ({ default: () => <p>pantalla movimientos</p> }))
vi.mock('./CashProveedores', () => ({ default: () => <p>pantalla proveedores</p> }))
vi.mock('./CashPendientes',  () => ({ default: () => <p>pantalla pendientes</p> }))
vi.mock('./CashResumen',     () => ({ default: () => <p>pantalla resumen</p> }))
vi.mock('../club/Miembros', () => ({ default: (p: unknown) => { s.props = p; return <p>pantalla miembros del club</p> } }))

import CashModule from './CashModule'

const montar = (url = '/caja') => render(<MemoryRouter initialEntries={[url]}><CashModule /></MemoryRouter>)
const pestana = () => screen.queryByText('Miembros', { selector: '.cd-nav-tab' })

beforeEach(() => { cleanup(); s.role = 'cajero'; s.props = null })

describe('Caja · pestaña «Miembros» (237)', () => {
  for (const r of ['cajero', 'manager', 'owner']) {
    it(`${r}: ve la pestaña y abre el Club en modo caja con el local de la caja`, async () => {
      s.role = r
      montar()
      await screen.findByText('pantalla turno')
      fireEvent.click(pestana()!)
      expect(await screen.findByText('pantalla miembros del club')).toBeTruthy()
      expect(s.props).toEqual({ caja: { local: LOCAL_CAJA } })
    })
  }
  it('?vista=miembros la abre directo (cajero)', async () => {
    montar('/caja?vista=miembros')
    expect(await screen.findByText('pantalla miembros del club')).toBeTruthy()
  })
  for (const r of ['contador', 'salonero']) {
    it(`${r}: no ve la pestaña, ni con ?vista=miembros`, async () => {
      s.role = r
      montar('/caja?vista=miembros')
      await screen.findByText(r === 'contador' ? 'pantalla movimientos' : 'pantalla turno')
      expect(pestana()).toBeNull()
      expect(screen.queryByText('pantalla miembros del club')).toBeNull()
      expect(s.props).toBeNull()
    })
  }
})
