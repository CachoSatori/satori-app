// Ficha única del producto (27-dic): lecturas que YA existen, por producto. Sin función, permiso ni migración nueva.
//   · inv_movimientos, inv_producto_lugar, inv_lugares, inv_conteo_envios y sus líneas: RLS de gerencia (208 y 244: owner y
//     contador; manager, su local). Las recetas: RLS de la 246, las mismas tablas de Recetario → «Fichas».
//   · inv_vinculos (298) e inv_consumo_real (291): las mismas llamadas de «Ligar lo que se vende» y de «Consumo».
// Cada lectura va sola: si una falla, las otras secciones siguen. Una lectura fallida o cortada es un error, nunca una lista vacía.
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { leerTodo, type Resultado } from './invCompras'
import { consumoLeer } from './invConsumo'
import { dateCR } from '../utils'
import { esArea, type Area } from '../../modules/inventario/conteo/conteoLogica'
import {
  armarConteo, fechaAMedias, ingredientesDe, versionesQueValen,
  type CompraCorta, type ContadoEnLugar, type Conteo, type LineaReceta, type LugarProducto, type RecetaCorta, type Uso, type Usos, type VersionReceta,
  type VinculoIngrediente,
} from '../fe/fichaProducto'
import type { Consumo } from '../../modules/inventario/conteo/consumoLogica'

const sb = supabase as unknown as SupabaseClient
type Fila = Record<string, unknown>
const s = (x: unknown): string => (typeof x === 'string' ? x : '')
const sn = (x: unknown): string | null => (typeof x === 'string' && x ? x : null)
const n = (x: unknown): number | null => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x))
const TROZO = 150   // ids por pedido (largo de la URL)

/** Compras que mira la cabecera (último costo, si saltó, a quién, lo que llegó desde el conteo). */
export const COMPRAS_CABECERA = 40
export interface ComprasCortas { compras: CompraCorta[]; cortada: boolean; aConfirmar: number }
export async function leerCompras(producto: string): Promise<Resultado<ComprasCortas>> {
  const error = 'No se pudieron leer las compras.'
  try {
    const { data, error: e } = await sb.from('inv_movimientos')
      .select('fecha, recibido_en, proveedor, proveedor_nombre, costo_crc, cantidad, factor_usado, tipo, estado')
      .eq('producto_id', producto).in('estado', ['vigente', 'a_confirmar'])
      .order('fecha', { ascending: false }).order('creado_en', { ascending: false }).order('id', { ascending: false }).limit(COMPRAS_CABECERA)
    if (e || !data) return { ok: false, error }
    const compras = (data as Fila[]).map((r): CompraCorta => ({
      fecha: s(r.fecha), dia: sn(r.recibido_en) ? dateCR(s(r.recibido_en)) : s(r.fecha), proveedor: s(r.proveedor), proveedorNombre: sn(r.proveedor_nombre),
      costo: n(r.costo_crc), cantidad: n(r.cantidad) ?? 0, factor: n(r.factor_usado) ?? 0, tipo: sn(r.tipo) ?? 'compra', estado: s(r.estado),
    }))
    return { ok: true, data: { compras, cortada: data.length >= COMPRAS_CABECERA, aConfirmar: compras.filter(c => c.estado === 'a_confirmar').length } }
  } catch { return { ok: false, error } }
}

/** ¿Se cuenta en el inventario físico? (`inv_productos.inventariable`) */
export async function leerSeCuenta(producto: string): Promise<Resultado<boolean>> {
  const error = 'No se pudo leer si se cuenta en el inventario.'
  try {
    const { data, error: e } = await sb.from('inv_productos').select('inventariable').eq('id', producto).maybeSingle()
    return e || !data ? { ok: false, error } : { ok: true, data: (data as Fila).inventariable !== false }
  } catch { return { ok: false, error } }
}

export async function leerLugares(producto: string): Promise<Resultado<LugarProducto[]>> {
  const error = 'No se pudo leer dónde se cuenta.'
  try {
    const { data, error: e } = await sb.from('inv_producto_lugar').select('lugar_id').eq('producto_id', producto).eq('activo', true).limit(100)
    if (e || !data) return { ok: false, error }
    const ids = [...new Set((data as Fila[]).map(r => s(r.lugar_id)))]
    if (!ids.length) return { ok: true, data: [] }
    const l = await sb.from('inv_lugares').select('id, nombre, area').in('id', ids).is('baja_en', null).order('area').order('orden').order('id')
    if (l.error || !l.data) return { ok: false, error }
    return { ok: true, data: (l.data as Fila[]).flatMap(r => { const area = s(r.area); return esArea(area) ? [{ id: s(r.id), nombre: s(r.nombre), area }] : [] }) }
  } catch { return { ok: false, error } }
}

/** El último conteo y el último período, con la cuenta de «Consumo» (la base la hace). Si hay una fecha más nueva aprobada a medias, también esa. */
export async function leerConteo(local: string, producto: string, areas: readonly Area[], hoy: string): Promise<Resultado<Conteo>> {
  const porArea = await Promise.all(areas.map(async (a): Promise<Resultado<Consumo[]>> => {
    const c = await consumoLeer(local, a, null, null)
    if (!c.ok) return c
    const nueva = fechaAMedias(c.data)
    if (!nueva) return { ok: true, data: [c.data] }
    const m = await consumoLeer(local, a, null, nueva)
    return m.ok ? { ok: true, data: [c.data, m.data] } : m
  }))
  const todos: Consumo[] = []
  for (const r of porArea) { if (!r.ok) return { ok: false, error: r.error }; todos.push(...r.data) }
  return { ok: true, data: armarConteo(todos, producto, hoy) }
}

/** Lo contado de este producto en cada lugar (envíos vigentes y aprobados o importados). */
export async function leerContadoPorLugar(producto: string, lugares: readonly string[]): Promise<Resultado<ContadoEnLugar[]>> {
  const error = 'No se pudo leer cuánto se contó en cada lugar.'
  if (!lugares.length) return { ok: true, data: [] }
  try {
    const { data, error: e } = await sb.from('inv_conteo_envios')
      .select('lugar_id, fecha_conteo, aprobado_en, origen, lineas:inv_conteo_lineas!inner(cantidad)')
      .in('lugar_id', [...lugares]).eq('estado', 'vigente').neq('tipo', 'prueba').eq('lineas.producto_id', producto)
      .order('fecha_conteo', { ascending: false }).order('id').limit(200)
    if (e || !data) return { ok: false, error }
    return { ok: true, data: (data as Fila[]).filter(r => !!r.aprobado_en || r.origen === 'importado').flatMap(r => {
      const l = Array.isArray(r.lineas) ? r.lineas[0] as Fila | undefined : undefined
      const cantidad = l ? n(l.cantidad) : null
      return cantidad === null ? [] : [{ lugar: s(r.lugar_id), fecha: s(r.fecha_conteo), cantidad }]
    }) }
  } catch { return { ok: false, error } }
}

/** Niveles de preparación que se suben: el mismo tope de la base (246). */
const NIVELES = 5
/** Las recetas que lo llevan hoy: directo por su ingrediente, o a través de una preparación. */
export async function leerUsos(local: string, producto: string): Promise<Resultado<Usos>> {
  const error = 'No se pudo leer quién lo usa.'
  try {
    const { data, error: e } = await sb.rpc('inv_vinculos', { p_local: local })
    const v = (data ?? {}) as Fila
    if (e || !Array.isArray(v.ingredientes) || !s(v.hoy)) return { ok: false, error }
    const vinculos = (v.ingredientes as Fila[]).map((x): VinculoIngrediente => ({
      insumoId: s(x.insumo_id), insumo: s(x.insumo), base: s(x.insumo_base), productoId: sn(x.producto_id), rendimiento: n(x.rendimiento) ?? 1,
      revisado: x.rendimiento_revisado === true, faltaDato: x.falta_un_dato === true, desde: sn(x.desde),
    }))
    const ingredientes = ingredientesDe(vinculos, producto, s(v.hoy))
    if (!ingredientes.length) return { ok: true, data: { ingredientes, recetas: [] } }

    const fuera = await leerTodo((a, b) => sb.from('inv_receta_local').select('receta_id').eq('location_id', local).eq('activa', false).order('receta_id').range(a, b))
    if (!fuera) return { ok: false, error }
    const apagadas = new Set(fuera.map(x => s(x.receta_id)))
    const usos = new Map<string, Uso>()
    let columna: 'insumo_id' | 'subreceta_id' = 'insumo_id'
    let buscar = ingredientes.map(i => i.insumoId)
    let nombres = new Map<string, string>()
    for (let nivel = 0; nivel <= NIVELES && buscar.length; nivel++) {
      const paso = await recetasCon(columna, buscar)
      if (!paso) return { ok: false, error }
      const nuevas: RecetaCorta[] = []
      for (const { receta, version, lineas } of paso) {
        if (apagadas.has(receta.id) || usos.has(receta.id)) continue
        usos.set(receta.id, { ...receta, publicada: version.estado === 'publicada',
          lleva: columna === 'insumo_id' ? lineas.map(l => ({ cantidad: l.cantidad, unidad: l.unidad })) : [],
          por: columna === 'insumo_id' ? null : nombres.get(lineas[0]?.preparacion ?? '') ?? 'una preparación' })
        if (receta.tipo === 'preparacion') nuevas.push(receta)
      }
      columna = 'subreceta_id'
      buscar = nuevas.map(r => r.id)
      nombres = new Map(nuevas.map(r => [r.id, r.nombre]))
    }
    return { ok: true, data: { ingredientes, recetas: [...usos.values()].sort((a, b) => Number(!!a.por) - Number(!!b.por) || a.nombre.localeCompare(b.nombre, 'es') || a.id.localeCompare(b.id)) } }
  } catch { return { ok: false, error } }
}

const COLS_VERSION = 'id, receta_id, estado, numero, actualizado_en'
/** Las recetas activas cuya versión que vale tiene una línea con alguno de esos ids. null = una lectura falló. */
async function recetasCon(columna: 'insumo_id' | 'subreceta_id', ids: readonly string[]): Promise<{ receta: RecetaCorta; version: VersionReceta; lineas: LineaReceta[] }[] | null> {
  const lin = await porTrozos(ids, (t, a, b) => sb.from('inv_receta_lineas').select('version_id, orden, insumo_id, subreceta_id, cantidad, unidad').in(columna, t)
    .order('version_id').order('orden').range(a, b))
  if (!lin) return null
  const lineas = lin.map((l): LineaReceta => ({ version: s(l.version_id), insumo: sn(l.insumo_id), preparacion: sn(l.subreceta_id), cantidad: n(l.cantidad), unidad: s(l.unidad) }))
  const tocadas = await porTrozos([...new Set(lineas.map(l => l.version))], (t, a, b) => sb.from('inv_receta_versiones').select(COLS_VERSION).in('id', t).is('location_id', null).order('id').range(a, b))
  if (!tocadas) return null
  const deRecetas = [...new Set(tocadas.map(v => s(v.receta_id)))]
  // todas las versiones de esas recetas: si la que vale ya no lo lleva, esa receta no lo usa
  const [todas, recs] = await Promise.all([
    porTrozos(deRecetas, (t, a, b) => sb.from('inv_receta_versiones').select(COLS_VERSION).in('receta_id', t).is('location_id', null).order('id').range(a, b)),
    porTrozos(deRecetas, (t, a, b) => sb.from('inv_recetas').select('id, nombre, area, tipo').in('id', t).eq('activa', true).order('id').range(a, b)),
  ])
  if (!todas || !recs) return null
  const valen = versionesQueValen(todas.map((v): VersionReceta => ({ id: s(v.id), receta: s(v.receta_id), estado: s(v.estado), numero: n(v.numero), actualizado: s(v.actualizado_en) })))
  return recs.flatMap(r => {
    const receta: RecetaCorta = { id: s(r.id), nombre: s(r.nombre), area: s(r.area), tipo: s(r.tipo) }
    const version = valen.get(receta.id)
    const suyas = version ? lineas.filter(l => l.version === version.id) : []
    return version && suyas.length ? [{ receta, version, lineas: suyas }] : []
  })
}
async function porTrozos(ids: readonly string[], pedir: (t: string[], a: number, b: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>): Promise<Fila[] | null> {
  const out: Fila[] = []
  for (let i = 0; i < ids.length; i += TROZO) {
    const t = ids.slice(i, i + TROZO)
    const r = await leerTodo((a, b) => pedir(t, a, b))
    if (!r) return null
    out.push(...r)
  }
  return out
}
