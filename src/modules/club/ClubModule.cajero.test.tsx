// @vitest-environment happy-dom
// 237 (segunda decisión del dueño, 7-dic): la lista de miembros del cajero va en el Club, no en la Caja. El cajero ve
// «Escanear» y «Miembros»; su Miembros es el modo caja (solo lectura, local de la caja). Owner y manager siguen con su
// Miembros completo (sin `caja`); el contador sigue solo con el Tablero. Datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const s = vi.hoisted(() => ({ role: 'cajero', props: [] as unknown[], falla: false, locales: [{ id: 'local-a', nombre: 'Local A', activo: true }] as { id: string; nombre: string; activo: boolean }[] }))
const LOCAL_CAJA = 'local-a'
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: s.role, full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/club', async orig => ({
  ...(await orig<typeof import('../../shared/api/club')>()),
  getLocalesClub: async () => [{ id: 'local-a', nombre: 'Local A', activo: true }],
  getLocalesClubParaRol: async () => { if (s.falla) throw new Error('sin red'); return s.locales },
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

beforeEach(() => { cleanup(); s.role = 'cajero'; s.props = []; s.locales = [{ id: 'local-a', nombre: 'Local A', activo: true }]; s.falla = false; localStorage.clear() })

describe('Club · Miembros del cajero (modo caja)', () => {
  it('cajero: ve «Escanear» y «Miembros» (y nada más); Miembros abre el modo caja con el local de la caja', async () => {
    montar()
    expect(await screen.findByText('pantalla escanear')).toBeTruthy()
    expect(pestana('Escanear')).toBeTruthy()
    expect(pestana('Miembros')).toBeTruthy()
    for (const t of ['Resultados', 'Personas', 'Revisar', 'Promociones', 'Ajustes', 'Negocios', 'Tablero']) expect(pestana(t)).toBeNull()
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
      expect(pestana('Personas')?.className).toContain('active')   // 24-dic: Miembros y Negocios, dentro de «Personas»
      expect(screen.getByRole('button', { name: 'Negocios' })).toBeTruthy()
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

  // 243: Club por local
  it('243 cajero con UN local: sin selector; su Miembros usa ese local', async () => {
    montar('/club?vista=miembros')
    expect(await screen.findByText('miembros modo caja local-a')).toBeTruthy()
    expect(screen.queryByRole('combobox')).toBeNull()
  })
  it('243 cajero con DOS locales: aparece el selector y su Miembros sigue al local elegido', async () => {
    s.locales = [{ id: 'local-a', nombre: 'Local A', activo: true }, { id: 'local-b', nombre: 'Local B', activo: true }]
    montar('/club?vista=miembros')
    const sel = await screen.findByRole('combobox') as HTMLSelectElement
    expect([...sel.options].map(o => o.value)).toEqual(['local-a', 'local-b'])
    fireEvent.change(sel, { target: { value: 'local-b' } })
    expect(await screen.findByText('miembros modo caja local-b')).toBeTruthy()
    expect(s.props.at(-1)).toEqual({ caja: { local: 'local-b' } })
  })
  it('243 cajero SIN local asignado: aviso, sin pestañas ni pantallas', async () => {
    s.locales = []
    montar('/club?vista=miembros')
    expect(await screen.findByText(/no tiene un local asignado/)).toBeTruthy()
    expect(pestana('Escanear')).toBeNull()
    expect(pestana('Miembros')).toBeNull()
    expect(screen.queryByText('pantalla escanear')).toBeNull()
    expect(s.props).toEqual([])
  })
  it('243 owner sin locales en la lista: el aviso de siempre (no el de «sin local asignado»)', async () => {
    s.role = 'owner'; s.locales = []
    montar()
    expect(await screen.findByText(/no está activo en ningún local/)).toBeTruthy()
    expect(screen.queryByText(/no tiene un local asignado/)).toBeNull()
  })
  it('243 si la lista de locales no se pudo leer, NO dice «sin local asignado»', async () => {
    s.falla = true
    montar()
    expect(await screen.findByText(/no está activo en ningún local/)).toBeTruthy()
    expect(screen.queryByText(/no tiene un local asignado/)).toBeNull()
  })
})

describe('Club · al salir, el Inicio vuelve a contar las excepciones (E5)', () => {
  it('se borra al salir, no antes; lo de otra cosa queda', async () => {
    const guardar = () => localStorage.setItem('satori-club-inicio:u1:owner:local-a', '{}')
    localStorage.setItem('otra-clave', 'x')
    s.role = 'owner'
    const { unmount } = montar('/club?vista=escanear')
    await screen.findByText('pantalla escanear')
    guardar()
    expect(localStorage.getItem('satori-club-inicio:u1:owner:local-a')).toBe('{}')
    unmount()
    expect(localStorage.getItem('satori-club-inicio:u1:owner:local-a')).toBeNull()
    expect(localStorage.getItem('otra-clave')).toBe('x')
  })
})
