// Ficha única del producto · las lecturas: solo SELECT y dos funciones que ya se usan; una que falla es error, nunca una lista vacía.
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Fila = Record<string, unknown>
const H = vi.hoisted(() => ({ tablas: {} as Record<string, unknown[] | 'error' | 'corte'>, rpc: {} as Record<string, unknown>, llamadas: [] as string[], consumo: vi.fn() }))
vi.mock('./invConsumo', () => ({ consumoLeer: H.consumo }))
vi.mock('./supabase', () => ({ supabase: {
  rpc: async (fn: string) => { H.llamadas.push(fn); return H.rpc[fn] === 'error' ? { data: null, error: { code: '42501' } } : { data: H.rpc[fn], error: null } },
  from: (tabla: string) => {
    H.llamadas.push(tabla)
    let filas = H.tablas[tabla] ?? []
    const q: Record<string, unknown> = {}
    const filtrar = (f: (x: Fila) => boolean) => { if (Array.isArray(filas)) filas = (filas as Fila[]).filter(f); return q }
    for (const m of ['select', 'neq', 'order', 'or']) q[m] = () => q
    q.eq = (c: string, x: unknown) => filtrar(r => c.includes('.') || r[c] === x)
    q.is = (c: string) => filtrar(r => (r[c] ?? null) === null)
    q.in = (c: string, xs: unknown[]) => filtrar(r => xs.includes(r[c]))
    const dar = (a = 0, b = 1e9) => { if (filas === 'corte') throw new TypeError('Failed to fetch'); return filas === 'error' ? { data: null, error: { code: 'x' } } : { data: (filas as Fila[]).slice(a, b + 1), error: null } }
    q.range = async (a: number, b: number) => dar(a, b)
    q.limit = async (n: number) => dar(0, n - 1)
    q.maybeSingle = async () => { const r = dar(); return { ...r, data: r.data?.[0] ?? null } }
    q.then = (ok: (x: unknown) => unknown, mal: (e: unknown) => unknown) => Promise.resolve().then(() => dar()).then(ok, mal)
    return q
  } } }))
import { compartir, COMPARTIDO_MS, leerCompras, leerContados, leerConteo, leerLugares, leerSeCuenta, leerUsos, type Compartido } from './fichaProducto'
import { parsearConsumo } from '../../modules/inventario/conteo/consumoLogica'

const receta = (id: string, tipo = 'plato', o: Fila = {}) => ({ id, nombre: `Receta ${id}`, area: 'sushi', tipo, activa: true, ...o })
const version = (id: string, receta_id: string, o: Fila = {}) => ({ id, receta_id, location_id: null, estado: 'publicada', numero: 1, actualizado_en: '2026-12-01', ...o })
const linea = (version_id: string, x: Fila) => ({ version_id, orden: 1, insumo_id: null, subreceta_id: null, cantidad: '60', unidad: 'g', ...x })
let c: Compartido = new Map()
beforeEach(() => {
  c = new Map()
  H.llamadas = []; H.consumo.mockReset()
  H.rpc = { inv_vinculos: { hoy: '2026-12-27', ingredientes: [{ insumo_id: 'i1', insumo: 'Salmón limpio', insumo_base: 'g', producto_id: 'p1', rendimiento: 0.82, rendimiento_revisado: false, falta_un_dato: false, desde: null }] } }
  H.tablas = {
    inv_recetas: [receta('roll'), receta('curado', 'preparacion'), receta('tabla'), receta('vieja'), receta('sacada'), receta('apagada', 'plato', { activa: false })],
    inv_receta_versiones: [version('v1', 'roll'), version('v2', 'curado'), version('v3', 'tabla', { estado: 'borrador' }), version('v4', 'vieja'), version('v5', 'vieja', { numero: 2 }),
      version('v6', 'sacada'), version('v7', 'apagada')],
    inv_receta_lineas: [linea('v1', { insumo_id: 'i1' }), linea('v2', { insumo_id: 'i1', cantidad: '1', unidad: 'kg' }), linea('v3', { subreceta_id: 'curado' }), linea('v4', { insumo_id: 'i1' }),
      linea('v6', { insumo_id: 'i1' }), linea('v7', { insumo_id: 'i1' }), linea('v1', { insumo_id: 'otro' })],
    inv_receta_local: [{ receta_id: 'sacada', location_id: 'x', activa: false }],
  }
})

describe('quién lo usa', () => {
  it('directo y a través de una preparación; no cuenta la versión vieja, la receta inactiva ni la sacada de este local', async () => {
    const r = await leerUsos(c, 'x', 'p1')
    expect(r.ok && r.data.recetas).toEqual([
      { ...ref('curado', 'preparacion'), publicada: true, lleva: [{ cantidad: 1, unidad: 'kg' }], por: null },
      { ...ref('roll'), publicada: true, lleva: [{ cantidad: 60, unidad: 'g' }], por: null },
      { ...ref('tabla'), publicada: false, lleva: [], por: 'Receta curado' },
    ])
  })
  it('el Recetario se lee una vez: 5 pedidos para la primera ficha y ninguno para la segunda, aunque sea de otro producto', async () => {
    await Promise.all([leerUsos(c, 'x', 'p1'), leerUsos(c, 'x', 'p1')])
    expect(H.llamadas.slice().sort()).toEqual(['inv_receta_lineas', 'inv_receta_local', 'inv_receta_versiones', 'inv_recetas', 'inv_vinculos'])
    expect(await leerUsos(c, 'x', 'p9')).toEqual({ ok: true, data: { ingredientes: [], recetas: [] } })
    expect(H.llamadas).toHaveLength(5)
    await leerUsos(c, 'otro-local', 'p1')
    expect(H.llamadas).toHaveLength(10)
  })
  it('lo compartido vence a los 5 minutos, y un error no se guarda', async () => {
    vi.useFakeTimers()
    const leer = vi.fn(async () => ({ ok: true as const, data: 1 }))
    await compartir(c, 'k', leer); await compartir(c, 'k', leer)
    expect(leer).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(COMPARTIDO_MS + 1)
    await compartir(c, 'k', leer)
    expect(leer).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
    const mal = vi.fn(async () => ({ ok: false as const, error: 'x' }))
    await compartir(c, 'm', mal); await compartir(c, 'm', mal)
    expect(mal).toHaveBeenCalledTimes(2)
  })
  it.each(['inv_recetas', 'inv_receta_versiones', 'inv_receta_lineas', 'inv_receta_local'])('si falla %s: error, no una lista a medias', async t => {
    for (const como of ['error', 'corte'] as const) { H.tablas[t] = como; expect(await leerUsos(c, 'x', 'p1')).toMatchObject({ ok: false }) }
  })
  it('si la base no deja leer los vínculos: error', async () => { H.rpc.inv_vinculos = 'error'; expect(await leerUsos(c, 'x', 'p1')).toMatchObject({ ok: false }) })
  it('dos preparaciones que se llaman entre sí no cuelgan la lectura', async () => {
    H.tablas.inv_receta_lineas = [linea('v2', { insumo_id: 'i1' }), linea('v2', { subreceta_id: 'curado' })]
    expect((await leerUsos(c, 'x', 'p1')).ok).toBe(true)
  })
})
const ref = (id: string, tipo = 'plato') => ({ id, nombre: `Receta ${id}`, area: 'sushi', tipo })

describe('las otras lecturas', () => {
  it('lugares: sin los dados de baja, con el día (CR) desde que se cuenta ahí; uno importado, desde siempre', async () => {
    const l = (id: string, baja_en: string | null = null) => ({ id, nombre: id, area: 'cocina', orden: 1, baja_en })
    H.tablas.inv_producto_lugar = [{ producto_id: 'p1', activo: true, en: '2026-12-22T05:30:00Z', origen_id: null, lugar: l('a') }, { producto_id: 'p1', activo: true, en: 'x', origen_id: 'o', lugar: l('b') },
      { producto_id: 'p1', activo: true, en: 'x', lugar: l('vieja', '2026-12-01') }, { producto_id: 'p1', activo: false, en: 'x', lugar: l('c') }]
    expect(await leerLugares('p1')).toEqual({ ok: true, data: [{ id: 'a', nombre: 'a', area: 'cocina', desde: '2026-12-21' }, { id: 'b', nombre: 'b', area: 'cocina', desde: null }] })
  })
  it('compras: las que cuentan y las a confirmar; sin ninguna, dice si hubo otras que ya no cuentan', async () => {
    H.tablas.inv_movimientos = [{ producto_id: 'p1', estado: 'a_confirmar', tipo: 'compra', fecha: '2026-12-20', recibido_en: '2026-12-22T05:30:00Z', costo_crc: '5', cantidad: '1' },
      { producto_id: 'p1', estado: 'reemplazado', tipo: 'compra', fecha: '2026-12-20' }, { producto_id: 'unido', estado: 'reemplazado', tipo: 'compra', fecha: '2026-12-20' }]
    const r = await leerCompras('p1')
    expect(r.ok && [r.data.compras.length, r.data.aConfirmar, r.data.compras[0].dia]).toEqual([1, 1, '2026-12-21'])   // 23:30 del 21 en CR
    expect(await leerCompras('unido')).toMatchObject({ ok: true, data: { compras: [], habia: true } })
    expect(await leerCompras('nuevo')).toMatchObject({ ok: true, data: { compras: [], habia: false } })
  })
  it('contados: con su lugar y su área; la base filtra lo aprobado o importado', async () => {
    H.tablas.inv_conteo_envios = [{ lugar_id: 'a', estado: 'vigente', fecha_conteo: '2026-12-21', lugar: { nombre: 'Cámara', area: 'cocina' }, lineas: [{ cantidad: '4.5' }] }]
    expect(await leerContados('p1')).toEqual({ ok: true, data: [{ lugar: 'a', nombre: 'Cámara', area: 'cocina', fecha: '2026-12-21', cantidad: 4.5 }] })
    expect(readFileSync('src/shared/api/fichaProducto.ts', 'utf8')).toContain(".eq('estado', 'vigente').neq('tipo', 'prueba').or('aprobado_en.not.is.null,origen.eq.importado')")
  })
  it('una lectura que falla es error, nunca vacío', async () => {
    for (const como of ['error', 'corte'] as const) {
      for (const t of ['inv_producto_lugar', 'inv_movimientos', 'inv_conteo_envios', 'inv_productos']) H.tablas[t] = como
      for (const r of [await leerLugares('p1'), await leerCompras('p1'), await leerContados('p1'), await leerSeCuenta('p1')]) expect(r).toMatchObject({ ok: false })
    }
    expect(await leerSeCuenta('no-existe')).toMatchObject({ ok: false })
  })
  it('conteo: pide UN Consumo, el que termina en el último conteo del producto, y otra ficha de esa fecha no lo repite', async () => {
    const dato = { ok: true, data: parsearConsumo({ local: 'x', area: 'cocina', hasta: '2026-12-21', cobertura: {}, productos: [], fechas: [] }) }
    H.consumo.mockResolvedValue(dato)
    const cs = ['2026-12-21', '2026-12-14'].map(fecha => ({ lugar: 'a', nombre: 'A', area: 'cocina' as const, fecha, cantidad: 1 }))
    await leerConteo(c, 'x', 'p1', cs, [], '2026-12-27')
    await leerConteo(c, 'x', 'p2', cs, [], '2026-12-27')
    expect(H.consumo.mock.calls).toEqual([['x', 'cocina', null, '2026-12-21']])
    H.consumo.mockResolvedValue({ ok: false, error: 'Sin señal.' })
    expect(await leerConteo(new Map(), 'x', 'p1', cs, [], '2026-12-27')).toEqual({ ok: false, error: 'Sin señal.' })
    H.consumo.mockClear()
    expect(await leerConteo(new Map(), 'x', 'p1', [], [], '2026-12-27')).toMatchObject({ ok: true, data: { hay: null } })
    expect(H.consumo).not.toHaveBeenCalled()
  })
  it('solo lee, y solo llama a inv_vinculos', () => {
    const f = readFileSync('src/shared/api/fichaProducto.ts', 'utf8')
    expect(f).not.toMatch(/\.(insert|update|upsert)\(|from\([^)]*\)\s*\.delete\(/)
    expect([...f.matchAll(/\.rpc\('(\w+)'/g)].map(m => m[1])).toEqual(['inv_vinculos'])
  })
})
