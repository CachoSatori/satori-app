// @vitest-environment happy-dom
// Inventario ya no muestra «Importar fichas» (pasó a Recetario → «Recetas», botón solo del dueño), ni con la marca vieja
// `fichas248` guardada en el navegador. «Recetas · lo que falta» sigue como estaba: solo el owner que la prendió. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const H = vi.hoisted(() => ({ profile: { id: 'u-ficticio', role: 'owner' }, getLocalesCorreo: vi.fn() }))
// 307: por defecto, una base sin el cierre del jefe (nada cambia en estas pruebas)
vi.mock('../../shared/api/invCierre', () => ({ cierreEstado: async () => ({ ok: false, falta: true, error: '' }), cierreReabrir: vi.fn(), cierreCorreo: vi.fn() }))
vi.mock('../../shared/api/invCompartidos', () => ({ compartidosLeer: vi.fn(async () => ({ ok: true, data: [] })), compartirProducto: vi.fn() }))   // 304
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: H.profile }) }))
vi.mock('../../shared/api/inventario', () => ({ getIngredients: vi.fn().mockResolvedValue([]), getMovements: vi.fn().mockResolvedValue([]) }))
vi.mock('../../shared/api/locales', () => ({ getLocalesCorreo: H.getLocalesCorreo }))
vi.mock('../../shared/api/club', () => ({ localActual: () => null }))
vi.mock('./conteo/InvConteos', () => ({ default: () => <div data-testid="pantalla-conteos">conteos</div> }))
vi.mock('./RecetarioImportar', () => ({ default: () => <div data-testid="importar-fichas">importar</div> }))
vi.mock('./RecetasLoQueFalta', () => ({ default: () => <div data-testid="recetas-lo-que-falta">lo que falta</div> }))
for (const m of ['InvDashboard', 'InvIngredientes', 'InvRecetas', 'InvMovimientos', 'InvConsumo', 'InvFoodCost', 'InvRevision',
  'InvFacturasFe', 'InvCruceFe', 'InvLineasCostos', 'InvCoberturaFotos']) vi.doMock(`./${m}`, () => ({ default: () => null }))

import InventarioModule from './InventarioModule'
import { guardarVerNovedad } from '../../shared/pantallasPausa'

const abrir = () => render(
  <MemoryRouter initialEntries={['/inventario?vista=dashboard']}>
    <Routes><Route path="/inventario" element={<InventarioModule />} /></Routes>
  </MemoryRouter>)

beforeEach(() => {
  localStorage.clear()
  H.getLocalesCorreo.mockReset().mockResolvedValue([{ id: 'local-a', name: 'Local Ficticio A', is_active: true, correo_base: null }])
})
afterEach(cleanup)

describe('Inventario · los bloques del recetario por rol', () => {
  it('owner con la marca vieja de «Importar fichas»: ya no sale acá', async () => {
    H.profile = { id: 'u-ficticio', role: 'owner' }
    localStorage.setItem('inv.novedad.fichas248:u-ficticio:local-a', '1')
    abrir()
    expect(await screen.findByTestId('pantalla-conteos')).toBeTruthy()
    expect(screen.queryByTestId('importar-fichas')).toBeNull()
  })

  it('owner solo con recetas280: ve «Recetas · lo que falta» y no «Importar fichas»', async () => {
    H.profile = { id: 'u-ficticio', role: 'owner' }
    guardarVerNovedad('recetas280', 'owner', 'u-ficticio', 'local-a', true)
    abrir()
    expect(await screen.findByTestId('recetas-lo-que-falta')).toBeTruthy()
    expect(screen.queryByTestId('importar-fichas')).toBeNull()
  })

  it('owner con la novedad apagada: no lo ve', async () => {
    H.profile = { id: 'u-ficticio', role: 'owner' }
    abrir()
    await screen.findByTestId('pantalla-conteos')
    expect(screen.queryByTestId('importar-fichas')).toBeNull()
  })

  it.each(['manager', 'contador'])('%s con la marca puesta a mano en el navegador: no lo ve', async rol => {
    H.profile = { id: 'u-ficticio', role: rol }
    localStorage.setItem('inv.novedad.fichas248:u-ficticio:local-a', '1')
    localStorage.setItem('inv.novedad.recetas280:u-ficticio:local-a', '1')
    abrir()
    await screen.findByTestId('pantalla-conteos')
    await new Promise(r => setTimeout(r, 30))
    expect(screen.queryByTestId('importar-fichas')).toBeNull()
    expect(screen.queryByTestId('recetas-lo-que-falta')).toBeNull()
  })
})
