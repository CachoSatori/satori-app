// «Se compra y no se cuenta» · la lectura: solo SELECT, y si una falla o falta algo, error (nunca una lista vacía). Datos ficticios.
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Fila = Record<string, unknown>
const H = vi.hoisted(() => ({ tablas: {} as Record<string, unknown[] | 'error' | 'corte'>, pedidos: [] as { tabla: string; filtros: unknown[][] }[] }))
vi.mock('./supabase', () => ({ supabase: { from: (tabla: string) => {
  const p = { tabla, filtros: [] as unknown[][] }; H.pedidos.push(p)
  const q: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'neq', 'in', 'is', 'gte', 'order']) q[m] = (...a: unknown[]) => { p.filtros.push([m, ...a]); return q }
  q.range = async (a: number, b: number) => {
    const t = H.tablas[tabla] ?? []
    if (t === 'corte') throw new TypeError('Failed to fetch')
    return t === 'error' ? { data: null, error: { code: '42501', message: 'x' } } : { data: t.slice(a, b + 1), error: null }
  }
  return q
} } }))
const F = vi.hoisted(() => ({ frecuenciasLeer: vi.fn() }))
vi.mock('./invFrecuencia', () => F)
import { sinContarLeer } from './invSinContar'
import { parsearFrecuencias } from '../../modules/inventario/conteo/frecuenciaLogica'

const envio = (id: string, fecha: string, x: Fila = {}): Fila => ({ id, area: 'cocina', fecha_conteo: fecha, aprobado_en: '2026-12-21T15:00:00Z', origen: 'app', ...x })
beforeEach(() => { F.frecuenciasLeer.mockResolvedValue({ ok: true, data: null }); H.pedidos = []; H.tablas = {
  inv_movimientos: [{ producto_id: 'p1', cantidad: '2', costo_crc: '50.5', estado: 'vigente', fecha: '2026-12-10' }],
  inv_productos: [{ id: 'p1', nombre: 'Arroz ficticio', unidad: 'kg', area: 'cocina', activo: true, inventariable: null }],
  inv_lugares: [{ id: 'C1', nombre: 'Cámara', area: 'cocina' }],
  inv_producto_lugar: [{ producto_id: 'p1', lugar_id: 'C1', en: '2026-12-01T00:00:00Z', origen_id: 'x' }],
  inv_conteo_envios: [envio('e1', '2026-12-14'), envio('e2', '2026-12-21'), envio('e3', '2026-12-28', { aprobado_en: null })],
  inv_conteo_lineas: [{ envio_id: 'e2', producto_id: 'p9' }],
} })

describe('sinContarLeer', () => {
  it('arma los datos y mira solo las líneas del último conteo aprobado', async () => {
    const r = await sinContarLeer('l', '2026-11-23')
    expect(r).toEqual({ ok: true, data: {
      compras: [{ producto_id: 'p1', cantidad: 2, costo_crc: 50.5, estado: 'vigente', fecha: '2026-12-10' }],
      productos: [{ id: 'p1', nombre: 'Arroz ficticio', unidad: 'kg', area: 'cocina', activo: true, inventariable: true }],
      lugares: [{ id: 'C1', nombre: 'Cámara', area: 'cocina' }], ubicaciones: [{ producto_id: 'p1', lugar_id: 'C1', desde: null }],
      ultimo: { barra: null, cocina: '2026-12-21' }, contados: ['p9'], frecuencias: new Map() } })
    expect(H.pedidos.find(p => p.tabla === 'inv_conteo_lineas')!.filtros).toContainEqual(['in', 'envio_id', ['e2']])
    for (const p of H.pedidos.filter(x => x.tabla !== 'inv_conteo_lineas')) expect(p.filtros).toContainEqual(['eq', 'location_id', 'l'])
  })
  it('más de 1000 compras: las lee todas', async () => {
    H.tablas.inv_movimientos = Array.from({ length: 2300 }, () => ({ producto_id: 'p1', cantidad: 1, costo_crc: 1, estado: 'vigente', fecha: '2026-12-10' }))
    const r = await sinContarLeer('l', '2026-11-23')
    expect(r.ok && r.data.compras.length).toBe(2300)
  })
  it.each(['inv_movimientos', 'inv_productos', 'inv_lugares', 'inv_producto_lugar', 'inv_conteo_envios', 'inv_conteo_lineas'])('%s falla: error, no lista', async t => {
    H.tablas[t] = 'error'
    expect(await sinContarLeer('l', '2026-11-23')).toMatchObject({ ok: false, error: expect.stringMatching(/No se pudo leer/) })
    H.tablas[t] = 'corte'
    expect(await sinContarLeer('l', '2026-11-23')).toMatchObject({ ok: false, error: expect.stringMatching(/Sin señal/) })
  })
  it('una compra de un producto que no se puede leer: error, no una lista incompleta', async () => {
    H.tablas.inv_productos = []
    expect((await sinContarLeer('l', '2026-11-23')).ok).toBe(false)
  })
  it('337: trae la frecuencia que ya rige (no la que viene); si no se puede leer, error y no una lista que reclama de más', async () => {
    const d = (frecuencia: string, desde: string) => ({ frecuencia, desde, motivo: 'm', en: '2026-12-29T15:00:00Z', por: 'x' })
    F.frecuenciasLeer.mockResolvedValue({ ok: true, data: parsearFrecuencias({ productos: [{ producto_id: 'p1', ahora: d('nunca', '2026-12-28'), proxima: null }, { producto_id: 'p2', ahora: null, proxima: d('nunca', '2027-01-01') }] }) })
    const r = await sinContarLeer('l', '2026-11-23')
    expect(r.ok && [...r.data.frecuencias!]).toEqual([['p1', 'nunca']])
    F.frecuenciasLeer.mockResolvedValue({ ok: false, error: 'x' })
    expect(await sinContarLeer('l', '2026-11-23')).toMatchObject({ ok: false, error: expect.stringMatching(/No se pudo leer/) })
  })
  it('las compras se piden por la fecha de la factura (336)', async () => {
    await sinContarLeer('l', '2026-11-23')
    expect(H.pedidos.find(p => p.tabla === 'inv_movimientos')!.filtros).toContainEqual(['gte', 'fecha', '2026-11-23'])
  })
  it('solo lee', () => expect(readFileSync('src/shared/api/invSinContar.ts', 'utf8')).not.toMatch(/\.(insert|update|upsert|delete|rpc)\(/))
})
