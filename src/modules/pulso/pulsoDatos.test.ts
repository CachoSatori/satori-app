// Pulso · la lectura: qué se le pide a cada función (190, 198, 067) para una fecha. Datos ficticios; la base simulada.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const llamadas = vi.hoisted(() => ({ rangos: [] as unknown[], productos: [] as unknown[][], latido: [] as unknown[] }))
vi.mock('../ventas/resumenV2Datos', () => ({
  cargarLecturaDeRangos: async (local: string, rangos: unknown) => { llamadas.rangos.push([local, rangos]); return { tickets: [], lineas: [], facturas: [], nombres: {} } },
}))
vi.mock('../../shared/api/posNdf', () => ({
  getVentasProductos: async (...a: unknown[]) => { llamadas.productos.push(a); return { productos: [], meses: [], catalogo: [], familias: [], sinLineas: { facturas: 0, cts: 0 }, netaCts: 0 } },
  getLatidoVentas: async (local: string) => { llamadas.latido.push(local); return { acceso: true, ultimoPollAt: '2026-11-27T06:00:00Z' } },
}))

import { cargarPulsoGerencia } from './pulsoDatos'

beforeEach(() => { llamadas.rangos = []; llamadas.productos = []; llamadas.latido = [] })

describe('Pulso · cargarPulsoGerencia', () => {
  it('productos: ayer (N) y el mismo día de la semana anterior (N − 7), un día cada uno, del local elegido', async () => {
    const { entrada, error } = await cargarPulsoGerencia('nosara', 'Local Dos', '2026-11-27')
    expect(error).toBeNull()
    expect(llamadas.productos).toEqual([
      ['nosara', '2026-11-26', '2026-11-26'],
      ['nosara', '2026-11-19', '2026-11-19'],
    ])
    expect(llamadas.latido).toEqual(['nosara'])
    expect(entrada.latido).toBe('ok')
  })
  it('la 190: ayer, la quincena a la fecha y sus bases (semana anterior, año pasado, quincena del mes anterior)', async () => {
    await cargarPulsoGerencia('santa-teresa', 'Local Ejemplo', '2026-11-27')
    expect(llamadas.rangos).toEqual([['santa-teresa', [
      { desde: '2026-11-26', hasta: '2026-11-26' },
      { desde: '2026-11-16', hasta: '2026-11-26' },
      { desde: '2026-11-19', hasta: '2026-11-19' },
      { desde: '2025-11-27', hasta: '2025-11-27' },
      { desde: '2026-10-16', hasta: '2026-10-26' },
    ]]])
  })
})
