// @vitest-environment happy-dom
// Recetario · tres pestañas (plan de insumos, pieza F): qué ve cada rol, qué abre cada renglón y a dónde llevan las
// direcciones de antes. Las vistas son dobles: acá se prueba solo el módulo que las junta. Datos ficticios.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'

const H = vi.hoisted(() => ({ rol: 'owner', puestos: [] as object[] }))
vi.mock('../../shared/hooks/useAuth', () => {
  const perfiles: Record<string, object> = {}   // mismo objeto por rol: el efecto depende del id
  return { useAuth: () => ({ profile: (perfiles[H.rol] ??= { id: `u-${H.rol}`, role: H.rol }) }) }
})
vi.mock('./jefe/puestosJefe', () => ({ buscarPuestosJefe: vi.fn(async () => H.puestos) }))
vi.mock('./fichas/FichasVista', () => ({ default: ({ rol, perfil, abrir, conElJefe, onImportar }: { rol: string; perfil: string; abrir: string | null; conElJefe: boolean; onImportar: () => void }) =>
  <div data-testid="vista">recetas:{rol}:{perfil}{abrir ? `:abre-${abrir}` : ''}{conElJefe ? ':con-el-jefe' : ''}<button aria-label="importar" onClick={onImportar} /></div> }))
vi.mock('./jefe/RevisarSesion', () => ({
  PorRevisarSesion: ({ puestos, usuario, empezar }: { puestos: object[]; usuario: string; empezar: object }) => <div data-testid="vista">revisar:{usuario}:{puestos.length}:{JSON.stringify(empezar)}</div>,
}))
vi.mock('./jefe/RenglonesJefe', () => ({
  default: ({ puestos, onAbrir }: { puestos: object[]; onAbrir: (p: object, q: boolean) => void }) => <>{puestos.map((p, i) => <span key={i}>
    <button aria-label="lo-del-jefe" onClick={() => onAbrir(p, false)} /><button aria-label="preguntas" onClick={() => onAbrir(p, true)} /></span>)}</>,
}))
vi.mock('./publicar/ParaPublicarVista', () => ({ default: ({ onVerFicha }: { onVerFicha: (id: string) => void }) => <div data-testid="vista">publicar<button aria-label="ver-ficha" onClick={() => onVerFicha('r1')} /></div> }))
vi.mock('./costos/CostosVista', () => ({ default: () => <div data-testid="vista">costos</div> }))
vi.mock('../inventario/RecetarioImportar', () => ({ default: () => <div data-testid="vista">importar</div> }))
vi.mock('./ingredientes/IngredientesVista', () => ({ default: ({ rol, localInicial, onVolver }: { rol: string; localInicial: string | null; onVolver: (l?: string) => void }) =>
  <div data-testid="vista">ingredientes:{rol}{localInicial ? `:${localInicial}` : ''}<button aria-label="volver" onClick={() => onVolver('local-m')} /></div> }))
vi.mock('./salud/SaludRecetario', () => ({
  default: ({ vista, rol, localInicial, vistas, onIr, arriba }: { vista: string; rol: string; localInicial: string | null; vistas: string[]; onIr: (v: string, local?: string) => void; arriba: ReactNode }) =>
    <><div data-testid="vista">{vista === 'salud' ? 'pendientes' : vista}:{rol}{localInicial ? `:${localInicial}` : ''}</div>{arriba}
      {[...vistas, 'salud'].map(v => <button key={v} aria-label={`ir-${v}`} onClick={() => onIr(v, 'local-m')} />)}</>,
}))
import RecetarioModule from './RecetarioModule'

const TRES = ['Pendientes', 'Recetas', 'Costos']
const PUESTO = { local: 'local-ficticio', nombreLocal: 'Local', area: 'cocina' }
const Donde = () => <output data-testid="url">{useLocation().search}</output>

async function abrir(rol: string, jefe = false, url = '/recetario') {
  cleanup()
  H.rol = rol; H.puestos = jefe ? [PUESTO] : []
  const r = render(<MemoryRouter initialEntries={[url]}><RecetarioModule /><Donde /></MemoryRouter>)
  await act(async () => {})
  return r.container.querySelector<HTMLElement>('.vt-nav-tabs')!
}
const pestanas = (nav: HTMLElement) => within(nav).getAllByRole('button').map(b => b.textContent)
const activa = (nav: HTMLElement) => within(nav).getAllByRole('button').filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.textContent)
const vista = () => screen.getAllByTestId('vista').map(v => v.textContent)
const tocar = async (n: string) => { await act(async () => { fireEvent.click(screen.getByLabelText(n)) }) }
afterEach(cleanup)

for (const rol of ['owner', 'contador', 'manager']) describe(`Recetario · ${rol}`, () => {
  for (const jefe of [false, true]) it(`tres pestañas y entra en «Pendientes»${jefe ? '; ser jefe suma sus renglones, no una pestaña' : ''}`, async () => {
    const nav = await abrir(rol, jefe)
    expect(pestanas(nav)).toEqual(TRES)
    expect(vista()).toEqual([`pendientes:${rol}`])
    expect(screen.queryAllByLabelText('lo-del-jefe')).toHaveLength(jefe ? 1 : 0)
    for (const [txt, que] of [['Recetas', `recetas:${rol}:u-${rol}`], ['Costos', 'costos'], ['Pendientes', `pendientes:${rol}`]]) {
      fireEvent.click(within(nav).getByText(txt))
      expect(vista(), txt).toEqual([que]); expect(activa(nav)).toEqual([txt])
    }
  })
  it.each([
    ['?vista=salud', `pendientes:${rol}`, 'Pendientes'], ['?vista=venta', `venta:${rol}`, 'Pendientes'], ['?vista=ingredientes', `ingredientes:${rol}`, 'Pendientes'],
    ['?vista=salud&local=local-m', `pendientes:${rol}:local-m`, 'Pendientes'], ['?vista=publicar', 'publicar', 'Pendientes'],
    ['?vista=fichas', `recetas:${rol}:u-${rol}`, 'Recetas'], ['?ficha=r1', `recetas:${rol}:u-${rol}:abre-r1`, 'Recetas'],
    ['?vista=enviadas', `recetas:${rol}:u-${rol}:con-el-jefe`, 'Recetas'], ['?vista=alergenos', `recetas:${rol}:u-${rol}`, 'Recetas'],
    ['?vista=costos', 'costos', 'Costos'], ['?vista=cualquiera', `pendientes:${rol}`, 'Pendientes'], ['?vista=constructor', `pendientes:${rol}`, 'Pendientes'],
  ])('la dirección %s abre %s, en «%s»', async (url, que, pestana) => {
    const nav = await abrir(rol, false, `/recetario${url}`)
    expect(vista()).toEqual([que]); expect(activa(nav)).toEqual([pestana])
  })
  it('«Por revisar» solo si es jefe: sin serlo, su dirección cae en «Pendientes»', async () => {
    await abrir(rol, false, '/recetario?vista=revisar'); expect(vista()).toEqual([`pendientes:${rol}`])
    await abrir(rol, true, '/recetario?vista=revisar'); expect(vista()[0]).toContain(`revisar:u-${rol}:1`)
  })
  it(`«Importar fichas»: ${rol === 'owner' ? 'abre' : 'ni con la dirección ni con el botón'}`, async () => {
    const espera = rol === 'owner' ? ['importar'] : [`recetas:${rol}:u-${rol}`]
    await abrir(rol, true, '/recetario?vista=importar'); await vi.waitFor(() => expect(vista()).toEqual(espera))
    await abrir(rol, true, '/recetario?vista=recetas'); await tocar('importar'); await vi.waitFor(() => expect(vista()).toEqual(espera))
  })
})

describe('Recetario · ir y volver', () => {
  it('de «Pendientes» a cada renglón y vuelta, sin soltar la pestaña ni el local', async () => {
    const nav = await abrir('owner')
    await tocar('ir-ingredientes'); expect(vista()).toEqual(['ingredientes:owner:local-m']); expect(activa(nav)).toEqual(['Pendientes'])
    await tocar('volver'); expect(vista()).toEqual(['pendientes:owner:local-m'])
    await tocar('ir-venta'); expect(vista()).toEqual(['venta:owner:local-m']); await tocar('ir-salud'); expect(vista()).toEqual(['pendientes:owner:local-m'])
    await tocar('ir-publicar'); expect(vista()).toEqual(['publicar']); fireEvent.click(screen.getByText('← Pendientes')); expect(vista()).toEqual(['pendientes:owner'])
  })
  it('de «Publicar las recetas» a una receta que falta completar', async () => {
    const nav = await abrir('owner', false, '/recetario?vista=publicar')
    await tocar('ver-ficha'); expect(vista()).toEqual(['recetas:owner:u-owner:abre-r1']); expect(activa(nav)).toEqual(['Recetas'])
  })
  it('lo del jefe abre en su puesto, y las preguntas van directo', async () => {
    await abrir('manager', true)
    await tocar('lo-del-jefe'); expect(vista()[0]).toContain('{"local":"local-ficticio","area":"cocina","preguntas":false}')
    fireEvent.click(screen.getByText('← Pendientes')); await act(async () => {})
    await tocar('preguntas'); expect(vista()[0]).toContain('"preguntas":true')
  })
})
