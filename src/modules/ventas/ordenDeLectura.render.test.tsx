// @vitest-environment happy-dom
//
// «Equipo» en «Año»: primero el resumen y después las líneas, las tapas y las secciones abiertas. La función del resumen suma un año
// y la base la corta a los 8 s: si compite con las decenas de pedidos de facturas y líneas, no llega. Si igual la corta, se pide UNA
// vez más. En «Mes» todo sale junto, como siempre. Base simulada, datos ficticios; reloj de noche en CR.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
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

import { cargarLecturaResumen, limpiarCacheResumen, trasElResumen } from './resumenV2Datos'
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
const abrir = async (p: string, ui: React.ReactNode) => { render(<MemoryRouter initialEntries={[`/ventas?tab=equipo&p=${p}`]}>{ui}</MemoryRouter>); await respirar() }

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
  const anio = () => periodoDeBarra({ tipo: 'anioALaFecha' } as Parameters<typeof periodoDeBarra>[0], '2026-11-18').periodo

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
