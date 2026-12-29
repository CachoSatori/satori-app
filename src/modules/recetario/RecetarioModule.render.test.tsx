// @vitest-environment happy-dom
// Recetario · qué pestañas ve cada rol y qué abre cada una (PR 4 «Pantalla del jefe», PR 5 «Para publicar» y PR 9 «Costos»). Las vistas
// son dobles: acá se prueba solo el módulo que las junta. Si la condición de una pestaña tapa otra, cae.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const H = vi.hoisted(() => ({ rol: 'owner', puestos: [] as object[] }))
vi.mock('../../shared/hooks/useAuth', () => {
  const perfiles: Record<string, object> = {}   // mismo objeto por rol: el efecto depende del id
  return { useAuth: () => ({ profile: (perfiles[H.rol] ??= { id: `u-${H.rol}`, role: H.rol }) }) }
})
vi.mock('./jefe/puestosJefe', () => ({ buscarPuestosJefe: vi.fn(async () => H.puestos) }))
vi.mock('./fichas/FichasVista', () => ({ default: ({ rol }: { rol: string }) => <div data-testid="vista">fichas:{rol}</div> }))
vi.mock('./jefe/RevisarSesion', () => ({
  EnviadasGerencia: ({ perfil, rol }: { perfil: string; rol: string }) => <div data-testid="vista">enviadas:{perfil}:{rol}</div>,
  PorRevisarSesion: ({ puestos, usuario }: { puestos: object[]; usuario: string }) => <div data-testid="vista">revisar:{usuario}:{puestos.length}</div>,
}))
vi.mock('./publicar/ParaPublicarVista', () => ({
  default: ({ onCantidad }: { onCantidad: (n: number) => void }) => <div data-testid="vista">publicar<button onClick={() => onCantidad(3)}>contar</button></div>,
}))
vi.mock('./costos/CostosVista', () => ({ default: () => <div data-testid="vista">costos</div> }))
vi.mock('./ingredientes/IngredientesVista', () => ({ default: ({ rol, localInicial, onVolver }: { rol: string; localInicial: string | null; onVolver: (l?: string) => void }) => <div data-testid="vista">ingredientes:{rol}{localInicial ? `:${localInicial}` : ''}<button aria-label="volver" onClick={() => onVolver('local-m')} /></div> }))
vi.mock('./salud/SaludRecetario', () => ({
  default: ({ vista, rol, localInicial, vistas, onIr }: { vista: string; rol: string; localInicial: string | null; vistas: string[]; onIr: (v: string, local?: string) => void }) =>
    <div data-testid="vista">{vista}:{rol}{localInicial ? `:${localInicial}:` : ''}<button onClick={() => onIr('venta')}>{vistas.join()}</button><button aria-label="ingredientes" onClick={() => onIr('ingredientes', 'local-m')} /></div>,
}))
vi.mock('./alergenos/AlergenosVista', () => ({ default: () => <div data-testid="vista">alergenos</div> }))
import RecetarioModule from './RecetarioModule'

const FICHAS = '📋 Fichas', ENVIADAS = '📨 Enviadas por los jefes', PUBLICAR = '✅ Para publicar', SALUD = '🩺 Salud', COSTOS = '💰 Costos', ALERGENOS = '🥜 Alérgenos', REVISAR = '✍️ Por revisar'
const PUESTO = { local: 'local-ficticio', nombreLocal: 'Local', area: 'cocina' }

async function abrir(rol: string, jefe: boolean, url = '/recetario') {
  H.rol = rol; H.puestos = jefe ? [PUESTO] : []
  const r = render(<MemoryRouter initialEntries={[url]}><RecetarioModule /></MemoryRouter>)
  await act(async () => {})
  return r.container.querySelector<HTMLElement>('.vt-nav-tabs')!
}
const pestanas = (nav: HTMLElement) => within(nav).getAllByRole('button').map(b => b.textContent)
const vista = () => screen.getAllByTestId('vista').map(v => v.textContent)
afterEach(cleanup)

describe('Recetario · pestañas por rol', () => {
  for (const rol of ['owner', 'contador', 'manager']) {
    it(`${rol}: Fichas, Enviadas, Para publicar, Salud, Costos y Alérgenos; sin «Por revisar» si no es jefe`, async () => {
      expect(pestanas(await abrir(rol, false))).toEqual([FICHAS, ENVIADAS, PUBLICAR, SALUD, COSTOS, ALERGENOS])
      expect(vista()).toEqual([`fichas:${rol}`])
    })
    it(`${rol} que además es jefe: se suma «Por revisar» y no pierde ninguna`, async () => {
      const nav = await abrir(rol, true)
      expect(pestanas(nav)).toEqual([FICHAS, ENVIADAS, PUBLICAR, SALUD, COSTOS, ALERGENOS, REVISAR])
      const abre: [string, string][] = [[ENVIADAS, `enviadas:u-${rol}:${rol}`], [PUBLICAR, 'publicarcontar'], [COSTOS, 'costos'], [ALERGENOS, 'alergenos'], [REVISAR, `revisar:u-${rol}:1`], [FICHAS, `fichas:${rol}`]]
      for (const [txt, que] of abre) {
        fireEvent.click(within(nav).getByText(txt))
        expect(vista(), txt).toEqual([que])
        expect(within(nav).getAllByRole('button').filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.textContent)).toEqual([txt])
      }
    })
  }
  it('?vista=publicar (renglón del Inicio) abre «Para publicar», y su número queda en la pestaña', async () => {
    const nav = await abrir('owner', true, '/recetario?vista=publicar')
    expect(vista()).toEqual(['publicarcontar'])
    fireEvent.click(screen.getByText('contar'))
    fireEvent.click(within(nav).getByText(ENVIADAS))
    expect(pestanas(nav)).toEqual([FICHAS, ENVIADAS, `${PUBLICAR} · 3`, SALUD, COSTOS, ALERGENOS, REVISAR])
  })
  it('de «Salud» a los ingredientes y vuelta: va con el local elegido y no suelta la pestaña «Salud»', async () => {
    const nav = await abrir('owner', false, '/recetario?vista=salud')
    fireEvent.click(screen.getByLabelText('ingredientes')); expect(vista()).toEqual(['ingredientes:owner:local-m'])
    expect(within(nav).getByText(SALUD).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByLabelText('volver')); expect(vista()[0]).toContain('salud:owner:local-m:')
  })
  for (const rol of ['owner', 'contador', 'manager']) it(`${rol}: la dirección de siempre (?vista=ingredientes) sigue llevando ahí`, async () => {
    await abrir(rol, false, '/recetario?vista=ingredientes')
    expect(vista()).toEqual([`ingredientes:${rol}`])
  })
  it('?vista=revisar sin ser jefe cae en «Fichas»; siendo jefe, abre', async () => {
    await abrir('manager', false, '/recetario?vista=revisar')
    expect(vista()).toEqual(['fichas:manager'])
    cleanup()
    await abrir('manager', true, '/recetario?vista=revisar')
    expect(vista()).toEqual(['revisar:u-manager:1'])
  })
  it('«Salud» abre «Ligar lo que se vende» sin soltar su pestaña, y solo ofrece vistas que existen', async () => {
    const nav = await abrir('manager', false, '/recetario?vista=salud')
    expect(vista()).toEqual(['salud:managersalud,venta,publicar,ingredientes'])
    fireEvent.click(screen.getByText('salud,venta,publicar,ingredientes'))
    expect(vista()[0]).toContain('venta:manager')
    expect(within(nav).getByText(SALUD).getAttribute('aria-pressed')).toBe('true')
  })
})
