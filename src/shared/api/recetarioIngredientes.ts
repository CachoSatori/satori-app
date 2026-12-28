// Recetario → Salud → «Confirmar con qué producto se hace cada ingrediente» (PR 8 de SPEC-recetario-consumo-por-producto §2.5): gerencia (owner, contador, manager de
// su local), sobre las funciones de la 298. La base decide rol, local y cada fila; acá se traduce. Las del jefe, en
// recetarioPreguntas.ts. Contrato: recetarioIngredientes.contrato298.test.ts.
//   · inv_vinculos(local) · inv_insumo_preguntas(local, estado) · inv_recetas_salud(local, días)     leer
//   · inv_insumo_producto_lote(lote, local, filas)   UN lote por toque, con id del cliente (repetirlo no duplica)
//   · inv_receta_lote_deshacer(lote) · inv_insumo_pregunta_crear(…) · inv_insumo_pregunta_anular(id)
// Fichas, glosario, productos y compras se leen por RLS, con las columnas en lista blanca: ningún costo ni proveedor (RC-7).

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { leerTodo } from './invCompras'
import { errorEnPalabras, type Res } from './recetarioPublicar'
import { conTope, TOPE_ESCRIBIR_MS, TOPE_LEER_MS } from './tope'
import { todayCR } from '../utils'
import { clavesDePlata } from '../../modules/recetario/fichas/fichasLogica'
import {
  baseDeTexto, cuentaDe, ingredientesDe, parsearDeshacer, parsearFrena, parsearLote, parsearPreguntas, parsearVinculos,
  type AreaPregunta, type EntradaFichas, type FilaEnvio, type Ingrediente, type Pregunta, type Producto, type TipoPregunta, type Vinculos,
} from '../../modules/recetario/ingredientes/ingredientesLogica'

const sb = supabase as unknown as SupabaseClient

export const COLS_PRODUCTOS = 'id, nombre, unidad, unidad_base, contenido_base'
export const COLS_COMPRAS = 'id, producto_id'
const NO_MOSTRAR = 'La respuesta trajo un dato que esta pantalla no debe mostrar. Avisá al coordinador.'

const VENCIDO = { ok: false, error: 'No llegó la respuesta a tiempo: probá de nuevo.', red: true } as const

const rpc = <T>(fn: string, args: Record<string, unknown>, porDefecto: string, leer: (d: unknown) => T | null, ms = TOPE_LEER_MS, revisarPlata = true): Promise<Res<T>> => {
  const c = new AbortController()
  return conTope(pedir(fn, args, porDefecto, leer, revisarPlata, c.signal), ms, VENCIDO, () => c.abort())
}
async function pedir<T>(fn: string, args: Record<string, unknown>, porDefecto: string, leer: (d: unknown) => T | null, revisarPlata: boolean, corte: AbortSignal): Promise<Res<T>> {
  try {
    const { data, error } = await sb.rpc(fn, args).abortSignal(corte)
    if (error) { const x = errorEnPalabras(error, porDefecto); return { ok: false, error: x.error, red: x.red } }
    if (revisarPlata && clavesDePlata(data).length > 0) return { ok: false, error: NO_MOSTRAR }
    const v = leer(data)
    return v === null ? { ok: false, error: porDefecto } : { ok: true, dato: v }
  } catch {
    return { ok: false, error: 'Sin señal: probá de nuevo cuando vuelva.', red: true }
  }
}

export const leerVinculos = (local: string) =>
  rpc('inv_vinculos', { p_local: local }, 'No se pudo leer lo que ya está confirmado.', parsearVinculos)
export const leerPreguntas = (local: string) =>
  rpc('inv_insumo_preguntas', { p_local: local, p_estado: 'todas' }, 'No se pudieron leer las preguntas al jefe.', parsearPreguntas)
/** Cuánta venta frena cada ingrediente. Los nombres de sus métricas dicen «costo» (son porcentajes): se toma solo eso. */
const leerFrena = (local: string) =>
  rpc('inv_recetas_salud', { p_local: local, p_dias: 30 }, 'No se pudo leer cuánta venta frena cada uno.', parsearFrena, TOPE_LEER_MS, false)

export const ligarLote = (lote: string, local: string, filas: FilaEnvio[]) =>
  rpc('inv_insumo_producto_lote', { p_lote: lote, p_local: local, p_filas: filas }, 'No se pudo confirmar. No cambió nada: probá de nuevo.', parsearLote, TOPE_ESCRIBIR_MS)
export const deshacerLigado = (lote: string) =>
  rpc('inv_receta_lote_deshacer', { p_lote: lote }, 'No se pudo deshacer. Probá de nuevo.', parsearDeshacer, TOPE_ESCRIBIR_MS)

export const preguntar = (id: string, local: string, area: AreaPregunta, insumo: string, tipo: TipoPregunta, producto: string | null) =>
  rpc('inv_insumo_pregunta_crear', { p_id: id, p_local: local, p_area: area, p_insumo: insumo, p_tipo: tipo, p_producto: producto },
    'No se pudo guardar la pregunta.', d => (d && typeof d === 'object' ? { yaEstaba: (d as { ok?: unknown }).ok !== true } : null))
export const retirarPregunta = (id: string) =>
  rpc('inv_insumo_pregunta_anular', { p_id: id }, 'No se pudo retirar la pregunta.',
    d => (d && typeof d === 'object' ? { yaRespondida: (d as { ok?: unknown }).ok !== true } : null))

export interface DatosIngredientes {
  ingredientes: Ingrediente[]; productos: Producto[]; vinculos: Vinculos; preguntas: Pregunta[]
  /** false = todavía no frena venta ninguno; null = no se pudo leer. En los dos casos van por cuántas fichas lo llevan. */
  conVenta: boolean | null
}
const hace90 = () => { const d = new Date(`${todayCR()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - 90); return d.toISOString().slice(0, 10) }

const s = (v: unknown) => (typeof v === 'string' ? v : null)
const num = (v: unknown) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v))
/** Las fichas y su glosario. null = no se pudo leer alguna parte. */
async function leerFichas(): Promise<EntradaFichas | null> {
  const [recetas, versiones, lineas, insumos] = await Promise.all([
    leerTodo((d, h) => sb.from('inv_recetas').select('id, nombre, area, activa').order('id').range(d, h)),
    leerTodo((d, h) => sb.from('inv_receta_versiones').select('id, receta_id, location_id, numero, estado').order('id').range(d, h)),
    leerTodo((d, h) => sb.from('inv_receta_lineas').select('version_id, orden, insumo_id, cantidad, unidad').order('version_id').order('orden').range(d, h)),
    leerTodo((d, h) => sb.from('inv_receta_insumos').select('id, nombre, unidad_base, activo').order('id').range(d, h)),
  ])
  if (!recetas || !versiones || !lineas || !insumos) return null
  return {
    recetas: recetas.map(r => ({ id: String(r.id), nombre: String(r.nombre), area: String(r.area), activa: r.activa !== false })),
    versiones: versiones.map(v => ({ id: String(v.id), receta_id: String(v.receta_id), location_id: s(v.location_id), numero: num(v.numero), estado: String(v.estado) })),
    lineas: lineas.map(l => ({ version_id: String(l.version_id), insumo_id: s(l.insumo_id), cantidad: num(l.cantidad), unidad: String(l.unidad) })),
    insumos: insumos.flatMap(i => { const b = baseDeTexto(i.unidad_base); return b ? [{ id: String(i.id), nombre: String(i.nombre), base: b, activo: i.activo !== false }] : [] }),
  }
}

/** Para el renglón de «Salud»: la misma cuenta que dice arriba la pantalla. null = no se pudo leer (nunca cero). */
export interface CuentaIngredientes { sinProducto: number; total: number }
export const contarSinProducto = (local: string): Promise<CuentaIngredientes | null> =>
  conTope(Promise.all([leerFichas(), leerVinculos(local)])
    .then(([f, v]) => (f && v.ok ? cuentaDe(ingredientesDe(f, local, new Map()), v.dato) : null)).catch(() => null), TOPE_LEER_MS, null)

const aProducto = (p: Record<string, unknown>, compras: number | null): Producto =>
  ({ id: String(p.id), nombre: String(p.nombre), unidad: String(p.unidad), base: baseDeTexto(p.unidad_base), contenido: num(p.contenido_base), compras })
/** Cómo están ahora esos productos (los activos del local): para comparar con lo que se veía, justo antes de guardar. */
export const leerProductosDe = (local: string, ids: readonly string[]): Promise<Producto[] | null> =>
  ids.length === 0 ? Promise.resolve([]) : conTope(
    leerTodo((d, h) => sb.from('inv_productos').select(COLS_PRODUCTOS).eq('location_id', local).eq('activo', true).in('id', [...ids]).order('id').range(d, h))
      .then(ps => ps && ps.map(p => aProducto(p, null))).catch(() => null), TOPE_LEER_MS, null)

export const leerIngredientes = (local: string): Promise<Res<DatosIngredientes>> => conTope(pedirIngredientes(local), TOPE_LEER_MS, VENCIDO)
async function pedirIngredientes(local: string): Promise<Res<DatosIngredientes>> {
  const error = 'No se pudieron leer los ingredientes. Probá de nuevo en un rato.'
  try {
    const [fichas, productos, compras, vinculos, preguntas, frena] = await Promise.all([
      leerFichas(),
      leerTodo((d, h) => sb.from('inv_productos').select(COLS_PRODUCTOS).eq('location_id', local).eq('activo', true).order('id').range(d, h)),
      leerTodo((d, h) => sb.from('inv_movimientos').select(COLS_COMPRAS).eq('location_id', local).eq('tipo', 'compra').eq('estado', 'vigente')
        .gte('fecha', hace90()).order('id').range(d, h)),
      leerVinculos(local), leerPreguntas(local), leerFrena(local),
    ])
    if (!vinculos.ok) return vinculos
    if (!preguntas.ok) return preguntas
    if (!fichas || !productos) return { ok: false, error }
    const n = new Map<string, number>()
    for (const c of compras ?? []) n.set(String(c.producto_id), (n.get(String(c.producto_id)) ?? 0) + 1)
    const venta = frena.ok ? frena.dato : new Map<string, number>()
    return {
      ok: true,
      dato: {
        ingredientes: ingredientesDe(fichas, local, venta),
        productos: productos.map(p => aProducto(p, compras ? n.get(String(p.id)) ?? 0 : null)),
        vinculos: vinculos.dato, preguntas: preguntas.dato, conVenta: frena.ok ? venta.size > 0 : null,
      },
    }
  } catch { return { ok: false, error, red: true } }
}
