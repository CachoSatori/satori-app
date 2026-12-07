// @vitest-environment happy-dom
// 237 (segunda decisión del dueño, 7-dic): la lista de miembros del cajero va en el Club, no en la Caja. El cajero ve
// «Escanear» y «Miembros»; su Miembros es el modo caja (solo lectura, local de la caja). Owner y manager siguen con su
// Miembros completo (sin `caja`); el contador sigue solo con el Tablero. Datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { LOCAL_CAJA } from '../cash/fechaPendiente'

const s = vi.hoisted(() => ({ role: 'cajero', props: [] as unknown[] }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: s.role, full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/club', async orig => ({
  ...(await orig<typeof import('../../shared/api/club')>()),
  getLocalesClub: async () => [{ id: 'local-a', nombre: 'Local A', activo: true }],
  getLocalesClubParaRol: async () => [{ id: 'local-a', nombre: 'Local A', activo: true }],
  getClubUrl: async () => null,
}))
vi.mock('./Escanear', () => ({ default: () => <p>pantalla escanear</p> }))
vi.mock('./Tablero', () => ({ default: () => <p>pantalla tablero</p> }))
vi.mock('./Miembros', () => ({ default: (p: { caja?: { local: string } | null }) => {
  s.props.push(p)
  return <p>{p.caja ? `miembros modo caja ${p.caja.local}` : 'miembros completo'}</p>
} }))

import ClubModule from './ClubModule'

const montar = (url = '/club') => render(<MemoryRouter initialEntries={[url]}><ClubModule /></MemoryRouter>)
const pestana = (t: string) => screen.queryByText(t, { selector: '.vt-nav-tab' })

beforeEach(() => { cleanup(); s.role = 'cajero'; s.props = []; localStorage.clear() })

describe('Club · Miembros del cajero (modo caja)', () => {
  it('cajero: ve «Escanear» y «Miembros» (y nada más); Miembros abre el modo caja con el local de la caja', async () => {
    montar()
    expect(await screen.findByText('pantalla escanear')).toBeTruthy()
    expect(pestana('Escanear')).toBeTruthy()
    expect(pestana('Miembros')).toBeTruthy()
    for (const t of ['Negocios', 'Excepciones', 'Reportes', 'Tablero', 'Promociones', 'Campañas', 'Locales']) expect(pestana(t)).toBeNull()
    fireEvent.click(pestana('Miembros')!)
    expect(await screen.findByText(`miembros modo caja ${LOCAL_CAJA}`)).toBeTruthy()
    expect(screen.queryByText('miembros completo')).toBeNull()
    expect(s.props.at(-1)).toEqual({ caja: { local: LOCAL_CAJA } })
  })
  it('cajero: ?vista=miembros abre directo el modo caja; ?vista=excepciones sigue en Escanear', async () => {
    montar('/club?vista=miembros')
    expect(await screen.findByText(`miembros modo caja ${LOCAL_CAJA}`)).toBeTruthy()
    cleanup()
    montar('/club?vista=excepciones')
    expect(await screen.findByText('pantalla escanear')).toBeTruthy()
  })
  for (const r of ['owner', 'manager']) {
    it(`${r}: su Miembros sigue siendo el completo (sin modo caja)`, async () => {
      s.role = r
      montar('/club?vista=miembros')
      expect(await screen.findByText('miembros completo')).toBeTruthy()
      expect(screen.queryByText(/miembros modo caja/)).toBeNull()
      expect(s.props.every(p => !(p as { caja?: unknown }).caja)).toBe(true)
      expect(pestana('Negocios')).toBeTruthy()
    })
  }
  for (const r of ['contador', 'salonero']) {
    it(`${r}: no ve el modo caja ni la pestaña Miembros, ni con ?vista=miembros`, async () => {
      s.role = r
      montar('/club?vista=miembros')
      expect(await screen.findByText(r === 'contador' ? 'pantalla tablero' : 'pantalla escanear')).toBeTruthy()
      expect(pestana('Miembros')).toBeNull()
      expect(s.props).toEqual([])
    })
  }
})
