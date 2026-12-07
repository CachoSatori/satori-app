// @vitest-environment happy-dom
// 237 (segunda decisión del dueño, 7-dic): la lista de miembros del cajero ya NO va en la Caja: va en Club → Miembros
// (modo caja). Ningún rol ve «Miembros» en la Caja, y un ?vista=miembros viejo cae a la primera pestaña del rol, sin
// pantalla rota. Datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const s = vi.hoisted(() => ({ role: 'cajero', miembros: 0 }))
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
vi.mock('../club/Miembros', () => ({ default: () => { s.miembros++; return <p>pantalla miembros del club</p> } }))

import CashModule from './CashModule'

const montar = (url = '/caja') => render(<MemoryRouter initialEntries={[url]}><CashModule /></MemoryRouter>)
const pestana = () => screen.queryByText('Miembros', { selector: '.cd-nav-tab' })

beforeEach(() => { cleanup(); s.role = 'cajero'; s.miembros = 0 })

describe('Caja · sin pestaña «Miembros» (va en el Club)', () => {
  for (const r of ['cajero', 'manager', 'owner', 'contador']) {
    it(`${r}: no ve «Miembros»; ?vista=miembros cae a su primera pestaña`, async () => {
      s.role = r
      montar('/caja?vista=miembros')
      await screen.findByText(r === 'contador' ? 'pantalla movimientos' : 'pantalla turno')
      expect(screen.getAllByText(/./, { selector: '.cd-nav-tab' }).length).toBeGreaterThan(0)
      expect(pestana()).toBeNull()
      expect(screen.queryByText('pantalla miembros del club')).toBeNull()
      expect(s.miembros).toBe(0)
    })
  }
})
