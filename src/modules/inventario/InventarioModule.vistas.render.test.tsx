// @vitest-environment happy-dom
// Pestañas de Inventario por rol, links guardados a las pantallas que salieron el 28-dic, y novedades del owner.
// Render real de InventarioModule con las pantallas hijas reemplazadas por un rótulo (no se prueba su contenido acá).
// Datos y ids ficticios.
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

const H = vi.hoisted(() => ({
  profile: { id: 'u-ficticio', role: 'owner' } as { id: string; role: string },
  getLocalesCorreo: vi.fn(),
}))
// 307: por defecto, una base sin el cierre del jefe (nada cambia en estas pruebas)
vi.mock('../../shared/api/invCierre', () => ({ cierreEstado: async () => ({ ok: false, falta: true, error: '' }), cierreReabrir: vi.fn(), cierreCorreo: vi.fn() }))
vi.mock('../../shared/api/invCompartidos', () => ({ compartidosLeer: vi.fn(async () => ({ ok: true, data: [] })), compartirProducto: vi.fn() }))   // 304
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: H.profile }) }))
vi.mock('../../shared/api/locales', () => ({ getLocalesCorreo: H.getLocalesCorreo }))
vi.mock('../../shared/api/club', () => ({ localActual: () => null }))
const stub = (nombre: string) => ({ default: () => <div data-testid={`pantalla-${nombre}`}>{nombre}</div> })
vi.mock('./InvFacturasFe', () => stub('fe'))
// el cruce muestra el valor de su interruptor (PASE-226 §9) para probar el cableado
vi.mock('./InvCruceFe', () => ({ default: (p: { verNuevo226?: boolean }) => <div data-testid="pantalla-cruce">cruce nuevo226={String(!!p.verNuevo226)}</div> }))
vi.mock('./InvLineasCostos', () => stub('costos'))
vi.mock('./InvCoberturaFotos', () => stub('cobertura'))
vi.mock('./conteo/InvConteos', () => stub('conteos'))

import InventarioModule from './InventarioModule'
import { guardarVerNovedad } from '../../shared/novedades'
import { VISTAS_VIEJAS } from './vistasViejas'

function Donde() { const l = useLocation(); return <span data-testid="donde">{l.pathname}{l.search}</span> }
function abrir(url = '/inventario') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/inventario" element={<><InventarioModule /><Donde /></>} />
        <Route path="/recetario" element={<><div data-testid="pantalla-recetario" /><Donde /></>} />
      </Routes>
    </MemoryRouter>)
}
const pestanas = () => Array.from(document.querySelectorAll('.vt-nav-tab')).map(e => e.textContent ?? '')

beforeEach(() => {
  localStorage.clear()
  H.getLocalesCorreo.mockReset().mockResolvedValue([
    { id: 'santa-teresa', name: 'Local Ficticio A', is_active: true, correo_base: null },
    { id: 'nosara', name: 'Local Ficticio B', is_active: true, correo_base: null },
  ])
})
afterEach(cleanup)

const ROLES = ['owner', 'manager', 'contador'] as const
const PESTANAS = {
  owner: ['📨 Facturas electrónicas', '🔗 Cruce de compras', '🧮 Líneas y costos', '🗂 Ver conteos'],
  manager: ['🔗 Cruce de compras', '🧮 Líneas y costos', '🗂 Ver conteos'],
  contador: ['📨 Facturas electrónicas', '🔗 Cruce de compras', '🧮 Líneas y costos', '🗂 Ver conteos'],
}

describe('Inventario · pestañas por rol', () => {
  it.each(ROLES)('%s: solo las pestañas vivas, y la de entrada es la de siempre', async rol => {
    H.profile = { id: 'u-ficticio', role: rol }
    abrir()
    await screen.findByTestId(`pantalla-${rol === 'manager' ? 'cruce' : 'fe'}`)
    expect(pestanas()).toEqual(PESTANAS[rol])
  })

  it('el interruptor viejo guardado en el navegador ya no hace nada', async () => {
    H.profile = { id: 'u-ficticio', role: 'owner' }
    localStorage.setItem('inv.pausa.ver:u-ficticio:santa-teresa', '1')
    abrir()
    await screen.findByTestId('pantalla-fe')
    await waitFor(() => expect(H.getLocalesCorreo).toHaveBeenCalled())
    await new Promise(r => setTimeout(r, 20))
    expect(pestanas()).toEqual(PESTANAS.owner)
    expect(document.body.textContent).not.toMatch(/en pausa|⏸/)
  })

  it.each(['cajero', 'salonero', 'barman', 'cocina'])('%s: no hay pestañas y la URL no abre «Ver conteos»', async rol => {
    H.profile = { id: 'u-ficticio', role: rol }
    abrir('/inventario?vista=dashboard')
    expect(await screen.findByText('No hay pantallas de Inventario para tu rol.')).toBeTruthy()
    expect(pestanas()).toEqual([])
    expect(screen.queryByTestId('pantalla-conteos')).toBeNull()
  })

  it('una pestaña que el rol nunca vio se ignora (el parámetro no da permisos)', async () => {
    H.profile = { id: 'u-ficticio', role: 'manager' }
    abrir('/inventario?vista=fe')
    expect(await screen.findByTestId('pantalla-cruce')).toBeTruthy()
    expect(screen.queryByTestId('pantalla-fe')).toBeNull()
  })

  it('un toque en «🗂 Ver conteos» la abre y queda en la URL', async () => {
    H.profile = { id: 'u-ficticio', role: 'manager' }
    abrir()
    await screen.findByTestId('pantalla-cruce')
    await userEvent.click(screen.getByText('🗂 Ver conteos'))
    expect(await screen.findByTestId('pantalla-conteos')).toBeTruthy()
    expect(screen.getByTestId('donde').textContent).toBe('/inventario?vista=dashboard')
  })

  it('(7-dic) el encabezado dice «Compras e inventario», ya no «Ingredientes & Recetas»', async () => {
    abrir()
    expect(await screen.findByText('Satori · Compras e inventario')).toBeTruthy()
    expect(document.body.textContent).not.toContain('Ingredientes & Recetas')
  })
})

describe('Inventario · links guardados', () => {
  const DESTINO = {
    revision: ['costos', '/inventario?vista=costos'], ingredientes: ['costos', '/inventario?vista=costos'],
    recetas: ['recetario', '/recetario'], consumo: ['conteos', '/inventario?vista=dashboard'],
    foodcost: ['conteos', '/inventario?vista=dashboard'], movimientos: ['conteos', '/inventario?vista=dashboard'],
  } as const
  it('están las seis pantallas que salieron', () => {
    expect(Object.keys(VISTAS_VIEJAS).sort()).toEqual(Object.keys(DESTINO).sort())
  })
  it.each(ROLES.flatMap(rol => Object.entries(DESTINO).map(([vista, [pantalla, ruta]]) => [rol, vista, pantalla, ruta] as const)))(
    '%s · ?vista=%s → %s', async (rol, vista, pantalla, ruta) => {
      H.profile = { id: 'u-ficticio', role: rol }
      abrir(`/inventario?vista=${vista}`)
      expect(await screen.findByTestId(`pantalla-${pantalla}`)).toBeTruthy()
      expect(screen.getByTestId('donde').textContent).toBe(ruta)
    })
  it.each(ROLES)('%s · ?vista=stock y ?vista=dashboard siguen abriendo «Ver conteos»', async rol => {
    H.profile = { id: 'u-ficticio', role: rol }
    for (const v of ['stock', 'dashboard']) {
      abrir(`/inventario?vista=${v}`)
      expect(await screen.findByTestId('pantalla-conteos')).toBeTruthy()
      cleanup()
    }
  })
  it('una vista inventada (o heredada del objeto) no redirige: la de entrada', async () => {
    H.profile = { id: 'u-ficticio', role: 'owner' }
    abrir('/inventario?vista=constructor')
    expect(await screen.findByTestId('pantalla-fe')).toBeTruthy()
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
    expect(pestanas()).not.toContain('📷 Cobertura de fotos')   // sin pestaña nueva
    H.profile = { id: 'u-ficticio', role: 'owner' }
  })
})
