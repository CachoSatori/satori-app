// Pulso · la lectura: qué se le pide a cada función (190, 198, 193, ventas_metas, 067) para una fecha. Datos ficticios;
// la base simulada.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const ll = vi.hoisted(() => ({
  rangos: [] as unknown[], opciones: [] as unknown[], productos: [] as unknown[][], latido: [] as unknown[], tiempos: [] as unknown[][], metas: 0,
  fallaTiempos: false, fallaMetas: false,
}))
vi.mock('../ventas/resumenV2Datos', () => ({
  cargarLecturaDeRangos: async (local: string, rangos: unknown, opciones: unknown) => {
    ll.rangos.push([local, rangos]); ll.opciones.push(opciones)
    return { tickets: [], lineas: [], facturas: [], nombres: {} }
  },
}))
vi.mock('../ventas/tiemposV2Datos', () => ({
  cargarTiempos: async (...a: unknown[]) => {
    ll.tiempos.push(a)
    if (ll.fallaTiempos) throw new Error('boom')
    return { horas: [], sentados: [], descartes: { sin_pedido: 0, internas: 0, sin_pax: 0, menos_de_5: 0, mas_de_240: 0 } }
  },
}))
vi.mock('../../shared/api/ventas', () => ({
  getMetas: async () => {
    ll.metas += 1
    if (ll.fallaMetas) throw new Error('boom')
    return { restaurante: { '2026-11': 30_000_000 }, margen: {}, global: {}, salMetas: {} }
  },
}))
vi.mock('../../shared/api/posNdf', () => ({
  getVentasProductos: async (...a: unknown[]) => { ll.productos.push(a); return { productos: [], meses: [], catalogo: [], familias: [], sinLineas: { facturas: 0, cts: 0 }, netaCts: 0 } },
  getLatidoVentas: async (local: string) => { ll.latido.push(local); return { acceso: true, ultimoPollAt: '2026-11-27T06:00:00Z' } },
}))

import { cargarPulsoGerencia } from './pulsoDatos'

beforeEach(() => {
  ll.rangos = []; ll.opciones = []; ll.productos = []; ll.latido = []; ll.tiempos = []; ll.metas = 0
  ll.fallaTiempos = false; ll.fallaMetas = false
})

describe('Pulso · cargarPulsoGerencia', () => {
  it('productos y tiempos: ayer (N) y el mismo día de la semana anterior (N − 7), un día cada uno, del local elegido', async () => {
    const { entrada, error } = await cargarPulsoGerencia('nosara', 'Local Dos', '2026-11-27')
    expect(error).toBeNull()
    expect(ll.productos).toEqual([
      ['nosara', '2026-11-26', '2026-11-26'],
      ['nosara', '2026-11-19', '2026-11-19'],
    ])
    expect(ll.tiempos).toEqual([
      ['nosara', { desde: '2026-11-26', hasta: '2026-11-26' }],
      ['nosara', { desde: '2026-11-19', hasta: '2026-11-19' }],
    ])
    expect(ll.latido).toEqual(['nosara'])
    expect(entrada.latido).toBe('ok')
    expect(entrada.tiempos?.ayer).not.toBeNull()
    // La meta es del local principal (como «Resumen»): en otro local no se pide.
    expect(ll.metas).toBe(0)
    expect('meta' in entrada).toBe(false)
    expect('productosMes' in entrada).toBe(false)
  })
  it('la 190: ayer, la quincena a la fecha y sus bases, más el mes y las 8 semanas de la meta', async () => {
    const { entrada } = await cargarPulsoGerencia('santa-teresa', 'Local Ejemplo', '2026-11-27')
    expect(ll.rangos).toEqual([['santa-teresa', [
      { desde: '2026-11-26', hasta: '2026-11-26' },
      { desde: '2026-11-16', hasta: '2026-11-26' },
      { desde: '2026-11-19', hasta: '2026-11-19' },
      { desde: '2025-11-27', hasta: '2025-11-27' },
      { desde: '2026-10-16', hasta: '2026-10-26' },
      { desde: '2026-09-28', hasta: '2026-11-26' },
      { desde: '2026-10-01', hasta: '2026-11-19' },   // el comentario de G1: los jueves de 8 semanas
    ]]])
    expect(ll.metas).toBe(1)
    expect(entrada.meta).toBe(30_000_000)
    // Sin los nombres de los saloneros: Pulso no los muestra.
    expect(ll.opciones).toEqual([{ nombres: false }])
  })
  it('un lunes: también la semana cerrada y sus bases', async () => {
    await cargarPulsoGerencia('santa-teresa', 'Local Ejemplo', '2026-11-30')
    const rangos = (ll.rangos[0] as [string, unknown[]])[1]
    expect(rangos).toContainEqual({ desde: '2026-11-23', hasta: '2026-11-29' })
    expect(rangos).toContainEqual({ desde: '2026-11-16', hasta: '2026-11-22' })
  })
  it('el día 1: el mes cerrado y el anterior (190 y 198)', async () => {
    const { entrada } = await cargarPulsoGerencia('santa-teresa', 'Local Ejemplo', '2026-12-01')
    const rangos = (ll.rangos[0] as [string, unknown[]])[1]
    expect(rangos).toContainEqual({ desde: '2026-11-01', hasta: '2026-11-30' })
    expect(rangos).toContainEqual({ desde: '2026-10-01', hasta: '2026-10-31' })
    expect(ll.productos).toContainEqual(['santa-teresa', '2026-11-01', '2026-11-30'])
    expect(ll.productos).toContainEqual(['santa-teresa', '2026-10-01', '2026-10-31'])
    expect(entrada.productosMes).not.toBeNull()
    expect(entrada.meta).toBe(30_000_000)   // la del mes que cerró (noviembre): la usa G17
  })
  it('una fuente que falla no tumba a las otras: tiempos y meta quedan en null (sus tarjetas cuentan como fallidas)', async () => {
    ll.fallaTiempos = true; ll.fallaMetas = true
    const { entrada, error } = await cargarPulsoGerencia('santa-teresa', 'Local Ejemplo', '2026-11-27')
    expect(error).toBeNull()
    expect(entrada.tiempos).toBeNull()
    expect(entrada.meta).toBeNull()
    expect(entrada.productos).not.toBeNull()
  })
})
