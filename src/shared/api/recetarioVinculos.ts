// Recetario → «Salud» y «Ligar lo que se vende» (PR 7 de SPEC-recetario-consumo-por-producto §2.3 y §2.4): llama a las
// funciones de la 298. La base decide todo (rol, local, qué se acepta, lote, deshacer); acá se traduce a palabras.
//   · inv_recetas_salud(local, días)          la métrica y los grupos; partes de la venta, sin colones
//   · inv_vinculos(local)                     lo ligado hoy y los lotes de 30 días
//   · inv_receta_pos_lote(lote, local, filas) liga en UN lote con id del cliente (el mismo id contesta «repetido»)
//   · inv_receta_lote_deshacer(lote)          quien hizo el lote; owner y contador, cualquiera de su local
// Owner, contador y manager de su local; cualquier otro rol recibe 42501. Contrato: recetarioVinculos.contrato298.test.ts.
// Sin costos: se controla cada respuesta (RC-7) y las tablas se leen con columnas nombradas, nunca `costo_manual`.

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { leerTodo } from './invCompras'
import { errorEnPalabras, type Res } from './recetarioPublicar'
import { getVentasProductos, type VentasProductosRpc } from './posNdf'
import { clavesDePlata } from '../../modules/recetario/fichas/fichasLogica'
import { parsearSalud, type Salud } from '../../modules/recetario/salud/saludLogica'
import { seVende, type Ficha, type Producto } from '../../modules/recetario/venta/sugerencias'
import {
  parsearDeshecho, parsearLote, parsearVinculos, type Deshecho, type ResultadoLote, type Vinculos,
} from '../../modules/recetario/venta/ventaLogica'

const sb = supabase as unknown as SupabaseClient
const SIN_SENAL = 'Sin señal: probá de nuevo cuando vuelva.'
const TRAJO_PLATA = 'La respuesta trajo un dato que esta pantalla no debe mostrar. Avisá al coordinador.'

/** Claves de Salud que hablan de costo y no traen plata: una parte de la venta (0 a 1) y dos avisos vacíos hasta el PR 9. */
export const CLAVES_SIN_PLATA = ['.metrica.con_costo_confiable', '.grupos.subieron_de_costo', '.grupos.subieron_de_costo_motivo']
export function trajoPlata(d: unknown): boolean {
  const g = (d as { grupos?: { subieron_de_costo?: unknown } } | null)?.grupos
  return clavesDePlata(d).some(k => !CLAVES_SIN_PLATA.includes(k)) || (g?.subieron_de_costo ?? null) !== null
}

/** Topes: una conexión colgada no contesta ni falla. Vencido, se cancela el pedido, pero puede haber salido: no se sabe si entró (`red`): la pantalla lo comprueba. */
export const TOPE_LEER_MS = 20_000
export const TOPE_ESCRIBIR_MS = 30_000
const VENCIDO = { ok: false, error: 'No llegó la respuesta a tiempo: probá de nuevo.', red: true } as const
function conTope<T, V>(p: Promise<T>, ms: number, vencido: V, cortar?: () => void): Promise<T | V> {
  let t: ReturnType<typeof setTimeout>
  return Promise.race([p, new Promise<V>(r => { t = setTimeout(() => { r(vencido); cortar?.() }, ms) })]).finally(() => clearTimeout(t))
}

const rpc = <T>(fn: string, args: Record<string, unknown>, porDefecto: string, leer: (d: unknown) => T | null, ms = TOPE_LEER_MS): Promise<Res<T>> => {
  const c = new AbortController()
  return conTope(pedir(fn, args, porDefecto, leer, c.signal), ms, VENCIDO, () => c.abort())
}
async function pedir<T>(fn: string, args: Record<string, unknown>, porDefecto: string, leer: (d: unknown) => T | null, corte: AbortSignal): Promise<Res<T>> {
  try {
    const { data, error } = await sb.rpc(fn, args).abortSignal(corte)
    if (error) return { ok: false, ...errorEnPalabras(error, porDefecto) }
    if (trajoPlata(data)) return { ok: false, error: TRAJO_PLATA }
    const v = leer(data)
    return v === null ? { ok: false, error: porDefecto } : { ok: true, dato: v }
  } catch {
    return { ok: false, error: SIN_SENAL, red: true }
  }
}

/** `siFalla`: lo que la pantalla que pide estaba leyendo, en sus palabras. */
export const leerSalud = (local: string, dias = 30, siFalla = 'No se pudo leer qué falta en las recetas. Probá de nuevo en un rato.'): Promise<Res<Salud>> =>
  rpc('inv_recetas_salud', { p_local: local, p_dias: dias }, siFalla, parsearSalud)

export const leerVinculos = (local: string): Promise<Res<Vinculos>> =>
  rpc('inv_vinculos', { p_local: local }, 'No se pudo leer lo que ya está ligado. Probá de nuevo en un rato.', parsearVinculos)

/** Un toque = un lote. `lote` lo pone la pantalla: el reintento de lo mismo va con el mismo id y no liga dos veces. */
export const ligarVenta = (lote: string, local: string, filas: Record<string, unknown>[]): Promise<Res<ResultadoLote>> =>
  rpc('inv_receta_pos_lote', { p_lote: lote, p_local: local, p_filas: filas }, 'No se pudo ligar. No cambió nada: probá de nuevo.', parsearLote, TOPE_ESCRIBIR_MS)

export const deshacerVinculos = (lote: string): Promise<Res<Deshecho>> =>
  rpc('inv_receta_lote_deshacer', { p_lote: lote }, 'No se pudo deshacer. Probá de nuevo.', parsearDeshecho, TOPE_ESCRIBIR_MS)

export const COLS_FICHAS_VENTA = 'id, nombre, area, tipo'
export const COLS_PRODUCTOS_VENTA = 'id, nombre, unidad, area, unidad_base, contenido_base'

/** Con qué se puede ligar: platos y reventas en uso (también en borrador) y los productos activos del local. */
type Candidatos = { fichas: Ficha[]; /** No se ligan: para poder decir «está, pero como preparación». */ preparaciones: Ficha[]; productos: Producto[] }
export const leerCandidatos = (local: string): Promise<Res<Candidatos>> => conTope(pedirCandidatos(local), TOPE_LEER_MS, VENCIDO)
async function pedirCandidatos(local: string): Promise<Res<Candidatos>> {
  const error = 'No se pudieron leer las fichas y los productos. Probá de nuevo en un rato.'
  try {
    const [recetas, apagadas, productos] = await Promise.all([
      leerTodo((d, h) => sb.from('inv_recetas').select(COLS_FICHAS_VENTA).eq('activa', true).order('id').range(d, h)),
      leerTodo((d, h) => sb.from('inv_receta_local').select('receta_id').eq('location_id', local).eq('activa', false).order('receta_id').range(d, h)),
      leerTodo((d, h) => sb.from('inv_productos').select(COLS_PRODUCTOS_VENTA).eq('location_id', local).eq('activo', true).order('id').range(d, h)),
    ])
    if (!recetas || !apagadas || !productos) return { ok: false, error }
    if (clavesDePlata({ recetas, productos }).length > 0) return { ok: false, error: TRAJO_PLATA }
    const fuera = new Set(apagadas.map(a => String(a.receta_id)))   // «Sacar de uso» en este local
    const enUso = recetas.map(r => ({ id: String(r.id), nombre: String(r.nombre), area: String(r.area), tipo: String(r.tipo) })).filter(f => !fuera.has(f.id))
    return { ok: true, dato: {
      fichas: enUso.filter(seVende), preparaciones: enUso.filter(f => f.tipo === 'preparacion'),
      productos: productos.map(p => ({ id: String(p.id), nombre: String(p.nombre), unidad: String(p.unidad), area: String(p.area),
        base: (p.unidad_base as string | null) ?? null, contenido: p.contenido_base === null || p.contenido_base === undefined ? null : Number(p.contenido_base) })),
    } }
  } catch {
    return { ok: false, error: SIN_SENAL, red: true }
  }
}

/** Los vendidos del mismo período que Salud, para completar más allá de sus 100. null: la pantalla sigue con esos y lo dice. */
export async function leerVendidos(local: string, desde: string, hasta: string): Promise<VentasProductosRpc | null> {
  try { return await conTope(getVentasProductos(local, desde, hasta), TOPE_LEER_MS, null) } catch { return null }
}
