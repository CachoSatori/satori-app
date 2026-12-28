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
import { esArea } from '../../modules/inventario/conteo/conteoLogica'
import {
  armarConteo, ultimoConteo, usosDe,
  type CompraCorta, type Contado, type Conteo, type LugarProducto, type Recetario, type Usos, type VinculoIngrediente,
} from '../fe/fichaProducto'

const sb = supabase as unknown as SupabaseClient
type Fila = Record<string, unknown>
const s = (x: unknown): string => (typeof x === 'string' ? x : '')
const sn = (x: unknown): string | null => (typeof x === 'string' && x ? x : null)
const n = (x: unknown): number | null => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x))

/** Compras que mira la cabecera (último costo, si saltó, a quién, lo que llegó desde el conteo). */
export const COMPRAS_CABECERA = 40
/** `habia`: tuvo compras que hoy no cuentan (solo se mira si no hay ninguna que cuente). */
export interface ComprasCortas { compras: CompraCorta[]; cortada: boolean; aConfirmar: number; habia: boolean }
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
    let habia = false
    if (!compras.length) {
      const r = await sb.from('inv_movimientos').select('id').eq('producto_id', producto).eq('tipo', 'compra').limit(1)
      if (r.error || !r.data) return { ok: false, error }
      habia = r.data.length > 0
    }
    return { ok: true, data: { compras, habia, cortada: data.length >= COMPRAS_CABECERA, aConfirmar: compras.filter(c => c.estado === 'a_confirmar').length } }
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
    const { data, error: e } = await sb.from('inv_producto_lugar').select('en, origen_id, lugar:inv_lugares!inner(id, nombre, area, orden, baja_en)')
      .eq('producto_id', producto).eq('activo', true).limit(100)
    if (e || !data) return { ok: false, error }
    return { ok: true, data: (data as Fila[]).map(r => ({ r, l: (r.lugar ?? {}) as Fila })).filter(x => !x.l.baja_en)
      .sort((x, y) => s(x.l.area).localeCompare(s(y.l.area)) || (n(x.l.orden) ?? 0) - (n(y.l.orden) ?? 0) || s(x.l.id).localeCompare(s(y.l.id)))
      .flatMap(({ r, l }) => { const area = s(l.area); return esArea(area) ? [{ id: s(l.id), nombre: s(l.nombre), area, desde: r.origen_id ? null : dateCR(s(r.en)) }] : [] }) }
  } catch { return { ok: false, error } }
}

/** Cada número aprobado (o importado) de este producto, en cualquier lugar, del más nuevo al más viejo. */
export async function leerContados(producto: string): Promise<Resultado<Contado[]>> {
  const error = 'No se pudo leer cuánto se contó.'
  try {
    const { data, error: e } = await sb.from('inv_conteo_envios')
      .select('lugar_id, fecha_conteo, lugar:inv_lugares!inner(nombre, area), lineas:inv_conteo_lineas!inner(cantidad)')
      .eq('estado', 'vigente').neq('tipo', 'prueba').or('aprobado_en.not.is.null,origen.eq.importado').eq('lineas.producto_id', producto)
      .order('fecha_conteo', { ascending: false }).order('id').limit(100)
    if (e || !data) return { ok: false, error }
    return { ok: true, data: (data as Fila[]).flatMap(r => {
      const lin = Array.isArray(r.lineas) ? r.lineas[0] as Fila | undefined : undefined
      const l = (r.lugar ?? {}) as Fila; const area = s(l.area); const cantidad = lin ? n(lin.cantidad) : null
      return cantidad === null || !esArea(area) ? [] : [{ lugar: s(r.lugar_id), nombre: s(l.nombre), area, fecha: s(r.fecha_conteo), cantidad }]
    }) }
  } catch { return { ok: false, error } }
}

// ── Lo que sirve para muchos productos: se lee una vez y lo comparten las fichas que se abren desde la misma pantalla ───────────
/** Vive lo que vive la pantalla (ConFicha): al salir, o al cambiar de usuario, se va con ella. */
export type Compartido = Map<string, { hasta: number; dato: Promise<Resultado<unknown>> }>
export const COMPARTIDO_MS = 5 * 60 * 1000
/** Lo ya pedido hace menos de 5 minutos no se vuelve a pedir. Un error no se guarda: «Reintentar» lee de nuevo. */
export function compartir<T>(c: Compartido, clave: string, leer: () => Promise<Resultado<T>>): Promise<Resultado<T>> {
  const ya = c.get(clave)
  if (ya && ya.hasta > Date.now()) return ya.dato as Promise<Resultado<T>>
  const dato = leer()
  c.set(clave, { hasta: Date.now() + COMPARTIDO_MS, dato })
  const olvidar = () => { if (c.get(clave)?.dato === dato) c.delete(clave) }
  dato.then(r => { if (!r.ok) olvidar() }, olvidar)
  return dato
}

/** El período que termina en el último conteo del producto, con la cuenta de «Consumo» (la base la hace). */
export async function leerConteo(c: Compartido, local: string, producto: string, contados: readonly Contado[], lugares: readonly LugarProducto[], hoy: string): Promise<Resultado<Conteo>> {
  const hay = ultimoConteo(contados, lugares)
  if (!hay) return { ok: true, data: armarConteo(null, null, producto, hoy) }
  const r = await compartir(c, `consumo:${local}:${hay.area}:${hay.fecha}`, () => consumoLeer(local, hay.area, null, hay.fecha))
  return r.ok ? { ok: true, data: armarConteo(hay, r.data, producto, hoy) } : { ok: false, error: r.error }
}

/** Las recetas que lo llevan hoy (`usosDe`). La lectura del Recetario se comparte: la segunda ficha no la repite. */
export async function leerUsos(c: Compartido, local: string, producto: string): Promise<Resultado<Usos>> {
  const r = await compartir(c, `recetario:${local}`, () => leerRecetario(local))
  return r.ok ? { ok: true, data: usosDe(r.data, producto) } : r
}
async function leerRecetario(local: string): Promise<Resultado<Recetario>> {
  const error = 'No se pudo leer quién lo usa.'
  try {
    const [v, recetas, versiones, lineas, fuera] = await Promise.all([
      sb.rpc('inv_vinculos', { p_local: local }),
      leerTodo((a, b) => sb.from('inv_recetas').select('id, nombre, area, tipo').eq('activa', true).order('id').range(a, b)),
      leerTodo((a, b) => sb.from('inv_receta_versiones').select('id, receta_id, estado, numero, actualizado_en').is('location_id', null).order('id').range(a, b)),
      leerTodo((a, b) => sb.from('inv_receta_lineas').select('version_id, orden, insumo_id, subreceta_id, cantidad, unidad').order('version_id').order('orden').range(a, b)),
      leerTodo((a, b) => sb.from('inv_receta_local').select('receta_id').eq('location_id', local).eq('activa', false).order('receta_id').range(a, b)),
    ])
    const d = (v.data ?? {}) as Fila
    if (v.error || !Array.isArray(d.ingredientes) || !s(d.hoy) || !recetas || !versiones || !lineas || !fuera) return { ok: false, error }
    return { ok: true, data: {
      hoy: s(d.hoy), apagadas: new Set(fuera.map(x => s(x.receta_id))),
      vinculos: (d.ingredientes as Fila[]).map((x): VinculoIngrediente => ({
        insumoId: s(x.insumo_id), insumo: s(x.insumo), base: s(x.insumo_base), productoId: sn(x.producto_id), rendimiento: n(x.rendimiento) ?? 1,
        revisado: x.rendimiento_revisado === true, faltaDato: x.falta_un_dato === true, desde: sn(x.desde),
      })),
      recetas: recetas.map(r => ({ id: s(r.id), nombre: s(r.nombre), area: s(r.area), tipo: s(r.tipo) })),
      versiones: versiones.map(x => ({ id: s(x.id), receta: s(x.receta_id), estado: s(x.estado), numero: n(x.numero), actualizado: s(x.actualizado_en) })),
      lineas: lineas.map(l => ({ version: s(l.version_id), insumo: sn(l.insumo_id), preparacion: sn(l.subreceta_id), cantidad: n(l.cantidad), unidad: s(l.unidad) })),
    } }
  } catch { return { ok: false, error } }
}
