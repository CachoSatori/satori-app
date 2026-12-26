// @vitest-environment happy-dom
//
// «Equipo» en «Año»: primero el resumen y después las líneas, las tapas y las secciones abiertas. La función del resumen suma un año
// y la base la corta a los 8 s: si compite con las decenas de pedidos de facturas y líneas, no llega. Si igual la corta, se pide UNA
// vez más. En «Mes» todo sale junto, como siempre. Base simulada, datos ficticios; reloj de noche en CR.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import type { Meta } from '../../shared/types/ventas'

type Resp = { data: unknown; error: { code?: string; message: string } | null }
type Args = { p_desde: string; p_hasta: string }
const st = vi.hoisted(() => ({ pedidos: [] as string[], responder: (() => null) as (fn: string, a: { p_desde: string; p_hasta: string }) => unknown }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u-1', role: 'owner' } }) }))
vi.mock('../../shared/api/supabase', () => {
  const tabla = (nombre: string) => {
    const filas = nombre === 'locations' ? [{ id: 'santa-teresa', name: 'Local A' }] : []
    const q: object = new Proxy({}, { get: (_, k) => k === 'then' ? (ok: (r: unknown) => void) => ok({ data: filas, error: null }) : () => q })
    return q
  }
  return { supabase: { from: tabla, rpc: (fn: string, a: { p_desde: string; p_hasta: string }) => { st.pedidos.push(fn); return Promise.resolve(st.responder(fn, a) ?? { data: [], error: null }) } } }
})

import { cargarLecturaResumen, limpiarCacheResumen, tramosDeLectura, trasElResumen } from './resumenV2Datos'
import { limpiarCacheLineas } from './lineasPeriodo'
import { periodoDeBarra } from './barraVentasV2'
import VentasCajeros from './VentasCajeros'
import VentasEquipo from './VentasEquipo'
import VentasICP from './VentasICP'
import VentasSaloneroLineas from './VentasSaloneroLineas'

const METAS = { restaurante: {}, margen: {}, global: { promPax: 0, bebPax: 0, ratioCB: 0, ticketItem: 0, ventas: 0 }, salMetas: {} } as unknown as Meta
const BIEN: Resp = { data: { dias: [], facturas: [], lotes: [] }, error: null }
const CORTE: Resp = { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }
const cuantos = (fn: string) => st.pedidos.filter(p => p === fn).length
const PESADOS = ['pos_ventas_tickets_rango', 'pos_ventas_mix']
const respirar = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)) })

/** Las lecturas del resumen quedan esperando hasta que la prueba las suelta. */
let soltar: ((r: Resp) => void)[] = []
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-19T05:30:00Z'))   // 18-nov 23:30 CR
  st.pedidos.length = 0; soltar = []
  limpiarCacheResumen(); limpiarCacheLineas()
  st.responder = fn => fn === 'pos_ventas_resumen' ? new Promise<Resp>(ok => soltar.push(ok)) : null
})
afterEach(() => { cleanup(); vi.useRealTimers() })
const soltarTodo = async (r: Resp) => { const s = soltar; soltar = []; s.forEach(ok => ok(r)); await respirar() }

const PANTALLAS = { Equipo: <VentasEquipo metas={METAS} />, ICP: <VentasICP />, 'Cajas y canales': <VentasCajeros />, 'Por línea': <VentasSaloneroLineas /> }
let ir: (u: string) => void = () => {}
function Ir() { const n = useNavigate(); useEffect(() => { ir = u => { void n(u) } }, [n]); return null }
const url = (p: string) => `/ventas?tab=equipo&p=${p}`
const abrir = async (p: string, ui: React.ReactNode) => { render(<MemoryRouter initialEntries={[url(p)]}>{ui}<Ir /></MemoryRouter>); await respirar() }
const cambiarA = async (p: string) => { act(() => ir(url(p))); await respirar() }
const FACTURAS = 'pos_ventas_tickets_rango'
const anio = () => periodoDeBarra({ tipo: 'anioALaFecha' } as Parameters<typeof periodoDeBarra>[0], '2026-11-18').periodo

describe('qué se pide primero', () => {
  it.each(Object.entries(PANTALLAS))('«Año» · %s: ni facturas ni tapas hasta que el resumen termina', async (_, ui) => {
    await abrir('anioALaFecha', ui)
    expect(soltar.length).toBeGreaterThan(0)
    for (const f of PESADOS) expect(cuantos(f), f).toBe(0)
    await soltarTodo(BIEN)
    expect(cuantos('pos_ventas_tickets_rango')).toBeGreaterThan(0)
  })
  it('las cuatro juntas comparten la lectura del resumen: no se pide de más', async () => {
    await abrir('anioALaFecha', PANTALLAS.Equipo)
    const solo = cuantos('pos_ventas_resumen')
    cleanup(); st.pedidos.length = 0; soltar = []; limpiarCacheResumen()
    await abrir('anioALaFecha', <>{PANTALLAS.ICP}{PANTALLAS.Equipo}{PANTALLAS['Cajas y canales']}{PANTALLAS['Por línea']}</>)
    expect(cuantos('pos_ventas_resumen')).toBe(solo)
    await soltarTodo(BIEN)
    expect(cuantos('pos_ventas_mix')).toBe(1)
  })
  it.each(Object.entries(PANTALLAS))('«Mes» · %s: no espera nada, sale todo junto', async (_, ui) => {
    await abrir('mesALaFecha', ui)
    expect(cuantos('pos_ventas_tickets_rango')).toBeGreaterThan(0)
  })
  it('una sección abierta lee igual aunque el resumen haya fallado', async () => {
    await abrir('anioALaFecha', PANTALLAS['Cajas y canales'])
    await soltarTodo({ data: null, error: { message: 'otra falla' } })
    expect(cuantos('pos_ventas_tickets_rango')).toBeGreaterThan(0)
  })
})

describe('las tapas, al final', () => {
  /** El resumen sale enseguida; las facturas quedan esperando hasta que la prueba las suelta. */
  beforeEach(() => { st.responder = fn => fn === 'pos_ventas_resumen' ? BIEN : fn === FACTURAS ? new Promise<Resp>(ok => soltar.push(ok)) : null })

  it('«Año»: se piden cuando terminan las líneas, y una sola vez', async () => {
    await abrir('anioALaFecha', PANTALLAS.Equipo)
    expect(cuantos(FACTURAS)).toBeGreaterThan(0)
    expect(cuantos('pos_ventas_mix')).toBe(0)
    while (soltar.length > 0) await soltarTodo({ data: [], error: null })
    expect(cuantos('pos_ventas_mix')).toBe(1)
  })
  it('«Mes»: no esperan a las líneas', async () => {
    await abrir('mesALaFecha', PANTALLAS.Equipo)
    expect(soltar.length).toBeGreaterThan(0)
    expect(cuantos('pos_ventas_mix')).toBe(1)
  })
  it('si las líneas fallan, la pantalla lo dice y no queda leyendo; «Reintentar» trae las líneas y después las tapas', async () => {
    await abrir('anioALaFecha', PANTALLAS.Equipo)
    await soltarTodo({ data: null, error: { message: 'caída' } })
    expect(screen.getByRole('alert').textContent).toContain('No se pudo leer el PoS.')
    expect(document.querySelector('.vt2-cargando')).toBeNull()
    expect(cuantos('pos_ventas_mix')).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await respirar()
    while (soltar.length > 0) await soltarTodo({ data: [], error: null })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(cuantos('pos_ventas_mix')).toBe(1)
  })
  it('si el período cambia mientras se leen las líneas, las tapas del anterior no se piden', async () => {
    await abrir('anioALaFecha', PANTALLAS.Equipo)
    const viejas = soltar; soltar = []
    await cambiarA('mesALaFecha')
    expect(cuantos('pos_ventas_mix')).toBe(1)                       // las de «Mes»
    viejas.forEach(ok => ok({ data: [], error: null })); await respirar()
    expect(cuantos('pos_ventas_mix')).toBe(1)
  })
})

describe('lo que ya no se mira', () => {
  it.each(Object.entries(PANTALLAS))('%s: al salir de «Año» antes de que termine el resumen, sus facturas no se piden ni se avisa nada', async (_, ui) => {
    await abrir('anioALaFecha', ui)
    const viejas = soltar; soltar = []
    await cambiarA('hoy')
    viejas.forEach(ok => ok(BIEN)); await respirar()
    expect(cuantos(FACTURAS)).toBe(0)
    expect(cuantos('pos_ventas_mix')).toBe(0)
    expect(document.querySelector('.est-error-lectura')).toBeNull()
  })
  it('al volver a «Año», se lee', async () => {
    await abrir('anioALaFecha', PANTALLAS.Equipo)
    await cambiarA('hoy')
    await cambiarA('anioALaFecha')
    await soltarTodo(BIEN)
    expect(cuantos(FACTURAS)).toBeGreaterThan(0)
  })
})

describe('«Reintentar» en una sección con el resumen caído', () => {
  const caida: Resp = { data: null, error: { message: 'caída' } }
  it('relee lo suyo sin volver a pedir el resumen', async () => {
    st.responder = fn => fn === 'pos_ventas_resumen' || fn === FACTURAS ? caida : null
    await abrir('anioALaFecha', PANTALLAS['Cajas y canales'])
    const resumenes = cuantos('pos_ventas_resumen'), facturas = cuantos(FACTURAS)
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await respirar()
    expect(cuantos(FACTURAS)).toBeGreaterThan(facturas)
    expect(cuantos('pos_ventas_resumen')).toBe(resumenes)
  })
  it('vale para ese toque: en el período siguiente vuelve a esperar al resumen', async () => {
    st.responder = fn => fn === 'pos_ventas_resumen' || fn === FACTURAS ? caida : null
    await abrir('anioALaFecha', PANTALLAS['Cajas y canales'])
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await respirar()
    st.responder = fn => fn === 'pos_ventas_resumen' ? new Promise<Resp>(ok => soltar.push(ok)) : null
    st.pedidos.length = 0
    await cambiarA('rango&desde=2026-03-01&hasta=2026-08-31')
    expect(cuantos('pos_ventas_resumen')).toBeGreaterThan(0)
    expect(cuantos(FACTURAS)).toBe(0)
  })
  it('si el resumen ya está en camino, igual lo espera: no compite con él', async () => {
    const lee = vi.fn(async () => 'leído'), modo = { reintento: true, vigente: () => true }
    void cargarLecturaResumen('santa-teresa', anio())
    const r = trasElResumen('santa-teresa', anio(), lee, modo)
    await respirar()
    expect(lee).not.toHaveBeenCalled()
    await soltarTodo(BIEN)
    await expect(r).resolves.toBe('leído')
  })
})

describe('desde cuándo y qué se espera', () => {
  const rango = (desde: string, hasta: string) => periodoDeBarra({ tipo: 'rango', desde, hasta } as Parameters<typeof periodoDeBarra>[0], '2026-11-18').periodo
  it.each([
    ['un mes entero de 31 días', '2026-10-01', '2026-10-31', 31, 1],
    ['62 días', '2026-08-01', '2026-10-01', 62, 1],
    ['63 días', '2026-08-01', '2026-10-02', 63, 0],
  ])('%s', async (_, desde, hasta, dias, enseguida) => {
    const p = rango(desde, hasta), lee = vi.fn(async () => null)
    expect(p.dias).toBe(dias)
    void trasElResumen('santa-teresa', p, lee)
    await respirar()
    expect(lee).toHaveBeenCalledTimes(enseguida)
  })
  it.each(['Equipo', 'Cajas y canales'] as const)('«Mes» entero de 31 días · %s: no espera', async cual => {
    await abrir('mes&d=2026-10-10', PANTALLAS[cual])
    expect(cuantos(FACTURAS)).toBeGreaterThan(0)
  })
  it('espera también las bases de comparación, no solo el período', async () => {
    const p = rango('2026-03-01', '2026-08-31'), lee = vi.fn(async () => null)
    const deLaBase: ((r: Resp) => void)[] = []
    st.responder = (fn, a) => fn !== 'pos_ventas_resumen' ? null
      : a.p_hasta < p.desde || a.p_desde > p.hasta ? new Promise<Resp>(ok => deLaBase.push(ok)) : BIEN
    expect(tramosDeLectura(p).length).toBeGreaterThan(1)
    void trasElResumen('santa-teresa', p, lee)
    await respirar()
    expect(deLaBase.length).toBeGreaterThan(0)
    expect(lee).not.toHaveBeenCalled()
    deLaBase.forEach(ok => ok(BIEN)); await respirar()
    expect(lee).toHaveBeenCalledTimes(1)
  })
})

describe('cuando la base corta por tiempo', () => {
  /** Cada tramo falla con `r` las primeras `n` veces. */
  const fallar = (n: number, r: Resp, cual = 'pos_ventas_resumen') => {
    const veces = new Map<string, number>()
    st.responder = (fn: string, a: Args) => {
      if (fn !== cual) return fn === 'pos_ventas_resumen' ? BIEN : null
      const k = `${a.p_desde}|${a.p_hasta}`, v = (veces.get(k) ?? 0) + 1
      veces.set(k, v)
      return v <= n ? r : fn === 'pos_ventas_resumen' ? BIEN : null
    }
    return veces
  }

  it.each(['pos_ventas_resumen', 'pos_ventas_internas'])('%s: un corte se vuelve a pedir una vez y la pantalla sale', async fn => {
    const veces = fallar(1, CORTE, fn)
    await cargarLecturaResumen('santa-teresa', anio())
    expect([...veces.values()].every(v => v === 2)).toBe(true)
  })
  it('las tapas no se repiten solas: en un año no entran en el corte ni sin competencia', async () => {
    const veces = fallar(1, CORTE, 'pos_ventas_mix')
    await abrir('anioALaFecha', PANTALLAS.Equipo)
    expect([...veces.values()]).toEqual([1])
  })
  it('al segundo corte, el error de siempre; no queda guardado: «Reintentar» vuelve a leer y sale', async () => {
    const veces = fallar(2, CORTE)
    await abrir('anioALaFecha', PANTALLAS.Equipo)
    expect([...veces.values()].every(v => v === 2)).toBe(true)
    expect(screen.getByRole('alert').textContent).toContain('No se pudo leer el PoS.')
    expect(document.body.textContent).not.toContain('canceling')
    expect(cuantos('pos_ventas_tickets_rango')).toBe(0)          // si el resumen no salió, no se cargan las líneas
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await respirar()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(cuantos('pos_ventas_tickets_rango')).toBeGreaterThan(0)
  })
  it('las mesas internas: un fallo no queda guardado, la próxima lectura las vuelve a pedir y sale', async () => {
    const veces = fallar(1, { data: null, error: { message: 'caída' } }, 'pos_ventas_internas')
    await expect(cargarLecturaResumen('santa-teresa', anio())).rejects.toThrow('caída')
    await expect(cargarLecturaResumen('santa-teresa', anio())).resolves.toBeTruthy()
    expect([...veces.values()].every(v => v === 2)).toBe(true)
  })
  it('otro error no se repite solo', async () => {
    const veces = fallar(9, { data: null, error: { code: '42501', message: 'No autorizado' } })
    await expect(cargarLecturaResumen('santa-teresa', anio())).rejects.toThrow('No autorizado')
    expect([...veces.values()].every(v => v === 1)).toBe(true)
  })
  it('lo que espera al resumen se lee aunque el resumen falle', async () => {
    fallar(9, CORTE)
    await expect(trasElResumen('santa-teresa', anio(), async () => 'leído')).resolves.toBe('leído')
  })
})
