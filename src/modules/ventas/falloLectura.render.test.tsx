// @vitest-environment happy-dom
//
// Si falla una lectura, «Productos», «Equipo», «Tiempos», «Regalías» y lo que leen al abrirse dicen qué hacer (nunca el texto de la
// base) y «Reintentar» vuelve a pedir de verdad. Lo que falla es la función de la base: las memorias de lectura van por delante.
import type { ReactElement } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Meta } from '../../shared/types/ventas'

const CRUDO = 'permission denied for function pos_ficticia'
const h = vi.hoisted(() => ({ falla: (): boolean => false, veces: 0 }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { role: 'owner' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/admin', () => ({ getAllEmployees: async () => [] }))
vi.mock('./equipoPropinas', () => ({ getPropinasRango: async () => [] }))
/** Una lectura de la base: falla mientras `h.falla()`. */
const base = vi.hoisted(() => <T,>(d: () => T) => async () => { h.veces += 1; if (h.falla()) throw new Error('permission denied for function pos_ficticia'); return d() })
vi.mock('./resumenV2Datos', async orig => {
  const { armarLectura } = await import('./resumenV2')
  const { datos } = await import('./resumenV2.fixture')
  const d = datos('2026-08-20', 90), l = armarLectura(d.tickets, d.lineas, {})
  return {
    ...(await orig<typeof import('./resumenV2Datos')>()), getLocalesVentas: async () => [{ id: 'santa-teresa', nombre: 'Local A' }],
    cargarLecturaResumen: vi.fn(base(() => l)), cargarLecturaRango: vi.fn(base(() => l)), cargarLecturaDeRangos: vi.fn(base(() => l)),
  }
})
vi.mock('./tiemposV2Datos', async orig => ({ ...(await orig<typeof import('./tiemposV2Datos')>()), cargarTiempos: async () => null, cargarTurnos: async () => null }))
// Con su memoria de verdad (`lineasPeriodo.ts`): si guardara el fallo, «Reintentar» no serviría.
vi.mock('./ventasDiasDesdePos', async orig => ({ ...(await orig<typeof import('./ventasDiasDesdePos')>()), getDiasMapDesdePos: vi.fn(base(() => ({ dias: {}, pm: {}, estadoPos: null }))) }))
vi.mock('../../shared/api/ventas', async orig => ({ ...(await orig<typeof import('../../shared/api/ventas')>()), getProductMap: async () => ({}) }))
vi.mock('../../shared/api/ventasMix', async orig => ({ ...(await orig<typeof import('../../shared/api/ventasMix')>()), getVentasMix: vi.fn(base(() => ({ turnos: [], grupos: [], saloneros: [], cuadre: {} }))) }))
vi.mock('../../shared/api/posNdf', async orig => {
  const real = await orig<typeof import('../../shared/api/posNdf')>()
  return {
    ...real, getVentasProductos: vi.fn(base(() => real.parsearVentasProductos({
      productos: [['10', 'GYOZA', 2, 'salon', 10, 50_000_00, 8, 'comida', 0]], meses: [], catalogo: [], familias: [[2, 'ENTRADAS', 'comida', 1]],
      sin_lineas: { facturas: 0, cts: 0 }, neta_cts: 50_000_00,
    }))),
  }
})

import VentasEquipo from './VentasEquipo'
import VentasProductos from './VentasProductos'
import VentasRegalias from './VentasRegalias'
import VentasResumen from './VentasResumen'
import VentasTiempos from './VentasTiempos'
import { limpiarCacheLineas } from './lineasPeriodo'
import { abrirSeccion } from './barraVentas.testutil'

const METAS = { restaurante: {}, margen: {}, global: { promPax: 9_000, bebPax: 0, ratioCB: 0, ticketItem: 0, ventas: 0 }, salMetas: {} } as unknown as Meta
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-19T05:30:00Z'))   // 18-nov 23:30 en Costa Rica
  h.falla = () => true; h.veces = 0; limpiarCacheLineas()
})
afterEach(() => { cleanup(); vi.useRealTimers() })
const abrir = (ui: ReactElement) => render(<MemoryRouter initialEntries={['/ventas?p=mes&d=2026-10-01']}>{ui}</MemoryRouter>)

/** El aviso está bien dicho; al reintentar con la base caída sigue, y con la base de vuelta se va. */
async function avisaYRelee(titulo: string) {
  const suyo = () => screen.queryAllByRole('alert').filter(a => a.textContent!.includes(titulo))
  await waitFor(() => expect(suyo()).toHaveLength(1))
  expect(suyo()[0].textContent).toContain('Tocá «Reintentar». Si sigue, avisá a la gerencia.')
  expect(document.body.textContent).not.toContain(CRUDO)
  const boton = () => suyo()[0].closest('.est-error-lectura')!.querySelector('button')!
  let antes = h.veces
  fireEvent.click(boton())
  await waitFor(() => { expect(h.veces).toBeGreaterThan(antes); expect(suyo()).toHaveLength(1) })
  h.falla = () => false; antes = h.veces
  fireEvent.click(boton())
  await waitFor(() => { expect(h.veces).toBeGreaterThan(antes); expect(suyo()).toHaveLength(0) })
}

describe('una lectura que falla', () => {
  it.each<[string, ReactElement]>([
    ['Productos', <VentasProductos key="p" />],
    ['Equipo', <VentasEquipo key="e" metas={METAS} />],
    ['Tiempos', <VentasTiempos key="t" />],
    ['Regalías', <VentasRegalias key="r" />],
    ['Resumen', <VentasResumen key="s" metas={METAS} />],
  ])('«%s»: dice qué hacer y «Reintentar» relee', async (_, ui) => {
    abrir(ui)
    await avisaYRelee('No se pudo leer el PoS.')
    // Y termina de cargar: ya no dice «Leyendo…».
    await waitFor(() => expect(document.querySelector('.vt2-cargando')).toBeNull())
  })

  it.each([
    ['Mix por persona', 'No se pudo leer el mix.'],
    ['Últimos 12 meses por categoría', 'No se pudo leer el PoS.'],
  ])('«Productos» → «%s», que lee al abrirse', async (seccion, titulo) => {
    h.falla = () => false
    abrir(<VentasProductos />)
    await screen.findByTestId('productos-bajada')
    h.falla = () => true
    await abrirSeccion(seccion)
    await avisaYRelee(titulo)
  })

  it('«Tiempos» → «Meses y temporadas»', async () => {
    h.falla = () => false
    abrir(<VentasTiempos />)
    await screen.findByRole('button', { name: 'Meses y temporadas' })
    h.falla = () => true
    await abrirSeccion('Meses y temporadas')
    await avisaYRelee('No se pudieron leer los años anteriores.')
  })
})
