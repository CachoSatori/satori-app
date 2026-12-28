// @vitest-environment happy-dom
// Compras P1 (SPEC-bandeja-compras-ia §2.2, §5.1 y §6 fila 1, D1; 2-dic): pestañas en pausa.
// Render real de InventarioModule con las pantallas hijas reemplazadas por un rótulo (no se prueba su contenido acá).
// Datos y ids ficticios.
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

const H = vi.hoisted(() => ({
  profile: { id: 'u-ficticio', role: 'owner' } as { id: string; role: string },
  getIngredients: vi.fn(), getMovements: vi.fn(), getLocalesCorreo: vi.fn(),
}))
// 307: por defecto, una base sin el cierre del jefe (nada cambia en estas pruebas)
vi.mock('../../shared/api/invCierre', () => ({ cierreEstado: async () => ({ ok: false, falta: true, error: '' }), cierreReabrir: vi.fn(), cierreCorreo: vi.fn() }))
vi.mock('../../shared/api/invCompartidos', () => ({ compartidosLeer: vi.fn(async () => ({ ok: true, data: [] })), compartirProducto: vi.fn() }))   // 304
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: H.profile }) }))
vi.mock('../../shared/api/inventario', () => ({ getIngredients: H.getIngredients, getMovements: H.getMovements }))
vi.mock('../../shared/api/locales', () => ({ getLocalesCorreo: H.getLocalesCorreo }))
vi.mock('../../shared/api/club', () => ({ localActual: () => null }))
const stub = (nombre: string) => ({ default: () => <div data-testid={`pantalla-${nombre}`}>{nombre}</div> })
vi.mock('./InvDashboard', () => stub('dashboard'))
vi.mock('./InvIngredientes', () => stub('ingredientes'))
vi.mock('./InvRecetas', () => stub('recetas'))
vi.mock('./InvMovimientos', () => stub('movimientos'))
vi.mock('./InvConsumo', () => stub('consumo'))
vi.mock('./InvFoodCost', () => stub('foodcost'))
vi.mock('./InvRevision', () => stub('revision'))
vi.mock('./Pendientes', () => stub('pendientes'))
vi.mock('./Productos', () => stub('productos'))
vi.mock('./Facturas', () => ({ default: (p: { verNuevo226?: boolean; verCobertura?: boolean }) => <div data-testid="pantalla-fe">facturas nuevo226={String(!!p.verNuevo226)} cobertura={String(!!p.verCobertura)}</div> }))
// el cruce muestra el valor de su interruptor (PASE-226 §9) para probar el cableado
vi.mock('./InvCruceFe', () => ({ default: (p: { verNuevo226?: boolean }) => <div data-testid="pantalla-cruce">cruce nuevo226={String(!!p.verNuevo226)}</div> }))
vi.mock('./InvLineasCostos', () => stub('costos'))
vi.mock('./InvCoberturaFotos', () => stub('cobertura'))
// Inventario C2: «📊 Stock y conteos» monta InvConteos, que muestra la pantalla de stock vieja como «Stock anterior».
// 14-dic: «📊 Stock y conteos» en pausa se ve como «🗂 Ver conteos» y monta InvConteos con `soloRevision`.
vi.mock('./conteo/InvConteos', () => ({ default: (p: { stockAnterior?: () => React.ReactNode; soloRevision?: boolean }) => p.soloRevision
  ? <div data-testid="pantalla-conteos">conteos anterior={String(!!p.stockAnterior)}</div>
  : <div data-testid="pantalla-dashboard">dashboard{p.stockAnterior?.()}</div> }))

import InventarioModule from './InventarioModule'
import { guardarVerNovedad, guardarVerPausa, AVISO_PAUSA_TITULO } from '../../shared/pantallasPausa'

const PAUSA = ['📊 Stock y conteos', '🧾 Revisión', '🧂 Ingredientes', '📋 Recetas', '🍽 Consumo', '💰 Food Cost', '📦 Movimientos']

function Donde() { const l = useLocation(); return <span data-testid="donde">{l.pathname}{l.search}</span> }
function abrir(url = '/inventario') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes><Route path="/inventario" element={<><InventarioModule /><Donde /></>} /></Routes>
    </MemoryRouter>)
}
const pestanas = () => Array.from(document.querySelectorAll('.vt-nav-tab')).map(e => (e.textContent ?? '').replace(' ⏸', ''))

beforeEach(() => {
  localStorage.clear()
  H.getIngredients.mockReset().mockResolvedValue([])
  H.getMovements.mockReset().mockResolvedValue([])
  H.getLocalesCorreo.mockReset().mockResolvedValue([
    { id: 'santa-teresa', name: 'Local Ficticio A', is_active: true, correo_base: null },
    { id: 'nosara', name: 'Local Ficticio B', is_active: true, correo_base: null },
  ])
})
afterEach(cleanup)

describe('Inventario · pestañas en pausa', () => {
  it.each([
    ['owner', ['Pendientes', 'Productos', 'Facturas', '🗂 Ver conteos']],
    ['manager', ['Pendientes', 'Productos', 'Facturas', '🗂 Ver conteos']],
    ['contador', ['Pendientes', 'Productos', 'Facturas', '🗂 Ver conteos']],
  ])('%s: la barra no muestra ninguna pestaña en pausa', async (rol, esperadas) => {
    H.profile = { id: 'u-ficticio', role: rol }
    abrir()
    await screen.findByTestId('pantalla-pendientes')
    expect(pestanas()).toEqual(esperadas)
    for (const p of PAUSA) expect(pestanas()).not.toContain(p)
    // Sin pestañas en pausa a la vista, no se leen ingredientes ni movimientos viejos.
    expect(H.getIngredients).not.toHaveBeenCalled()
  })

  it.each(['owner', 'manager', 'contador'])('%s: la ruta directa a una pestaña en pausa muestra el aviso y el link', async rol => {
    H.profile = { id: 'u-ficticio', role: rol }
    abrir('/inventario?vista=revision')
    expect(await screen.findByText(new RegExp(AVISO_PAUSA_TITULO))).toBeTruthy()
    expect(screen.queryByTestId('pantalla-revision')).toBeNull()
    await userEvent.click(screen.getByRole('link', { name: /Ir a Inventario/ }))
    expect(screen.getByTestId('donde').textContent).toBe('/inventario')
    expect(screen.queryByText(new RegExp(AVISO_PAUSA_TITULO))).toBeNull()
    expect(await screen.findByTestId('pantalla-pendientes')).toBeTruthy()
  })

  it('«?vista=stock» (alias de Stock): desde el 14-dic abre «🗂 Ver conteos» (solo la revisión), no el aviso', async () => {
    H.profile = { id: 'u-ficticio', role: 'manager' }
    abrir('/inventario?vista=stock')
    expect((await screen.findByTestId('pantalla-conteos')).textContent).toBe('conteos anterior=false')
    expect(screen.queryByTestId('aviso-pausa')).toBeNull()
  })

  it('una pestaña que el rol nunca vio se ignora (el parámetro no da permisos ni aviso)', async () => {
    H.profile = { id: 'u-ficticio', role: 'cajero' }
    for (const v of ['pendientes', 'productos', 'fe', 'cruce', 'costos']) {
      abrir(`/inventario?vista=${v}`)
      expect(await screen.findByText('No hay pantallas de Inventario para tu rol.')).toBeTruthy()
      expect(screen.queryByTestId('aviso-pausa')).toBeNull()
      cleanup()
    }
    H.profile = { id: 'u-ficticio', role: 'owner' }
  })

  it('(7-dic) el encabezado dice «Compras e inventario», ya no «Ingredientes & Recetas»', async () => {
    abrir()
    expect(await screen.findByText('Satori · Compras e inventario')).toBeTruthy()
    expect(document.body.textContent).not.toContain('Ingredientes & Recetas')
  })

  it('una pestaña activa abre directo por URL', async () => {
    H.profile = { id: 'u-ficticio', role: 'contador' }
    abrir('/inventario?vista=productos')
    expect(await screen.findByTestId('pantalla-productos')).toBeTruthy()
    expect(screen.queryByTestId('aviso-pantalla-vieja')).toBeNull()
  })

  // 28-dic (dueño): salen del menú; su dirección abre un mes más, con un aviso que lleva a «Pendientes»
  it.each(['owner', 'manager', 'contador'].flatMap(rol => ['cruce', 'costos'].map(v => [rol, v])))('%s: «?vista=%s» sigue abriendo la pantalla vieja, con el aviso que lleva a «Pendientes»', async (rol, vista) => {
    H.profile = { id: 'u-ficticio', role: rol }
    abrir(`/inventario?vista=${vista}`)
    expect(await screen.findByTestId(`pantalla-${vista}`)).toBeTruthy()
    expect(pestanas()).toEqual(['Pendientes', 'Productos', 'Facturas', '🗂 Ver conteos'])
    await userEvent.click(screen.getByRole('button', { name: 'Ir a «Pendientes»' }))
    expect(await screen.findByTestId('pantalla-pendientes')).toBeTruthy()
    expect(screen.queryByTestId('aviso-pantalla-vieja')).toBeNull()
    H.profile = { id: 'u-ficticio', role: 'owner' }
  })

  it('owner con el interruptor prendido en SU local: ve las pestañas en pausa marcadas ⏸ y la abre', async () => {
    H.profile = { id: 'u-ficticio', role: 'owner' }
    guardarVerPausa('owner', 'u-ficticio', 'santa-teresa', true)
    abrir('/inventario?vista=revision')
    expect(await screen.findByTestId('pantalla-revision')).toBeTruthy()
    for (const p of PAUSA) expect(pestanas()).toContain(p)
    expect(screen.getByTestId('nota-pausa').textContent).toMatch(/Local Ficticio A/)
    await waitFor(() => expect(H.getIngredients).toHaveBeenCalled())
  })

  it('owner con el interruptor prendido en OTRO local: sigue en pausa', async () => {
    H.profile = { id: 'u-ficticio', role: 'owner' }
    guardarVerPausa('owner', 'u-ficticio', 'nosara', true)
    abrir('/inventario?vista=revision')
    expect(await screen.findByTestId('aviso-pausa')).toBeTruthy()
    expect(screen.getByTestId('nota-pausa').textContent).toMatch(/7 pantallas en pausa/)
  })

  it('manager con la marca del navegador puesta a mano: sigue en pausa (el interruptor es solo del owner)', async () => {
    H.profile = { id: 'u-ficticio', role: 'manager' }
    localStorage.setItem('inv.pausa.ver:u-ficticio:santa-teresa', '1')
    abrir()
    await screen.findByTestId('pantalla-pendientes')
    for (const p of PAUSA) expect(pestanas()).not.toContain(p)
    expect(screen.queryByTestId('nota-pausa')).toBeNull()
  })

  it('si no se pueden leer los locales, el owner queda con todo en pausa', async () => {
    H.profile = { id: 'u-ficticio', role: 'owner' }
    guardarVerPausa('owner', 'u-ficticio', 'santa-teresa', true)
    H.getLocalesCorreo.mockRejectedValue(new Error('sin conexión'))
    abrir()
    await screen.findByTestId('pantalla-pendientes')
    for (const p of PAUSA) expect(pestanas()).not.toContain(p)
  })
})

// Decisión del dueño (14-dic): «Ver conteos» sale de la pausa SOLA, para owner, manager y contador, sin el interruptor.
describe('Inventario · «🗂 Ver conteos» fuera de pausa (14-dic)', () => {
  it.each(['owner', 'manager', 'contador'])('%s sin interruptor: ve la pestaña, la abre y es solo la revisión', async rol => {
    H.profile = { id: 'u-ficticio', role: rol }
    abrir('/inventario?vista=dashboard')
    expect((await screen.findByTestId('pantalla-conteos')).textContent).toBe('conteos anterior=false')
    expect(pestanas()).toContain('🗂 Ver conteos')
    for (const p of PAUSA) expect(pestanas()).not.toContain(p)
    expect(screen.queryByTestId('pantalla-dashboard')).toBeNull()
    expect(screen.queryByTestId('aviso-pausa')).toBeNull()
    expect(H.getIngredients).not.toHaveBeenCalled()
    H.profile = { id: 'u-ficticio', role: 'owner' }
  })

  it.each(['cajero', 'salonero', 'barman', 'cocina'])('%s: no hay pestaña «Ver conteos» y la URL no la abre', async rol => {
    H.profile = { id: 'u-ficticio', role: rol }
    abrir('/inventario?vista=dashboard')
    expect(await screen.findByText('No hay pantallas de Inventario para tu rol.')).toBeTruthy()
    expect(pestanas()).toEqual([])
    expect(screen.queryByTestId('pantalla-conteos')).toBeNull()
    H.profile = { id: 'u-ficticio', role: 'owner' }
  })

  it('la pestaña de entrada es «Pendientes»: «Ver conteos» va al final y se abre con un toque, sin ⏸', async () => {
    H.profile = { id: 'u-ficticio', role: 'manager' }
    abrir()
    await screen.findByTestId('pantalla-pendientes')
    expect(pestanas().at(-1)).toBe('🗂 Ver conteos')
    expect(document.body.textContent).not.toContain('Ver conteos ⏸')
    await userEvent.click(screen.getByText('🗂 Ver conteos'))
    expect(await screen.findByTestId('pantalla-conteos')).toBeTruthy()
    expect(screen.getByTestId('donde').textContent).toBe('/inventario?vista=dashboard')
    H.profile = { id: 'u-ficticio', role: 'owner' }
  })

  it('owner CON el interruptor: «📊 Stock y conteos» completa (⏸), no la versión solo revisión', async () => {
    H.profile = { id: 'u-ficticio', role: 'owner' }
    guardarVerPausa('owner', 'u-ficticio', 'santa-teresa', true)
    abrir('/inventario?vista=dashboard')
    expect((await screen.findAllByTestId('pantalla-dashboard')).length).toBeGreaterThan(0)   // con «Stock anterior» adentro
    expect(screen.queryByTestId('pantalla-conteos')).toBeNull()
    expect(pestanas()).toContain('📊 Stock y conteos')
    expect(pestanas()).not.toContain('🗂 Ver conteos')
  })
})

// PASE-226 §9 (dueño 5-dic, opción b): el interruptor del cruce llega solo al owner que lo prendió en su local.
describe('Inventario · interruptor «lo nuevo del cruce» (226)', () => {
  it.each([
    ['owner', true, 'true'], ['owner', false, 'false'], ['manager', true, 'false'], ['contador', true, 'false'],
  ] as const)('%s con la clave %s → el cruce recibe %s', async (rol, prendido, esperado) => {
    H.profile = { id: 'u-ficticio', role: rol }
    if (prendido) {
      guardarVerNovedad('cruce226', 'owner', 'u-ficticio', 'santa-teresa', true)
      guardarVerNovedad('cruce226', 'owner', 'u-ficticio', 'nosara', true)
      // aunque alguien escriba la clave a mano, fuera del owner no cuenta
      localStorage.setItem('inv.novedad.cruce226:u-ficticio:santa-teresa', '1')
    }
    abrir('/inventario?vista=cruce')
    await waitFor(() => expect(screen.getByTestId('pantalla-cruce').textContent).toBe(`cruce nuevo226=${esperado}`))
    cleanup(); abrir('/inventario?vista=fe')
    await waitFor(() => expect(screen.getByTestId('pantalla-fe').textContent).toContain(`nuevo226=${esperado}`))
    H.profile = { id: 'u-ficticio', role: 'owner' }
  })
})

// Mig 239: el bloque «📷 Cobertura de fotos» va arriba del cruce solo para el owner que prendió el interruptor en su local.
describe('Inventario · «Cobertura de fotos» (239)', () => {
  it.each([
    ['owner', true, true], ['owner', false, false], ['manager', true, false], ['contador', true, false],
  ] as const)('%s con la clave %s → el bloque se ve: %s', async (rol, prendido, seVe) => {
    H.profile = { id: 'u-ficticio', role: rol }
    if (prendido) {
      guardarVerNovedad('cobertura239', 'owner', 'u-ficticio', 'santa-teresa', true)
      localStorage.setItem('inv.novedad.cobertura239:u-ficticio:santa-teresa', '1')
    }
    abrir('/inventario?vista=cruce')
    await screen.findByTestId('pantalla-cruce')
    if (seVe) await screen.findByTestId('pantalla-cobertura')
    else {
      await new Promise(r => setTimeout(r, 20))   // da tiempo a que el owner lea su local y vuelva a pintar
      expect(screen.queryByTestId('pantalla-cobertura')).toBeNull()
    }
    cleanup(); abrir('/inventario?vista=fe')
    await waitFor(() => expect(screen.getByTestId('pantalla-fe').textContent).toContain(`cobertura=${seVe}`))
    expect(pestanas()).not.toContain('📷 Cobertura de fotos')   // sin pestaña nueva
    H.profile = { id: 'u-ficticio', role: 'owner' }
  })
})
