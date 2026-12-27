// Recetario → «Para publicar» (PR 5 de SPEC-recetario-consumo-por-producto §2.2): llama a las funciones de la 292 (publicar,
// en la versión de la 299) y a `recetario_local_activar` de la 246. La base decide todo (rol, local, RC-11,
// «sin cambios», lote, deshacer); acá solo se traduce a palabras. Contrato: recetarioPublicar.contrato292.test.ts.
//   · recetario_propuestas(local, estado)              owner, contador, manager de su local (leer)
//   · recetario_propuestas_publicar(lote, local, ids…) owner y contador; UN lote por toque, con id del cliente
//   · recetario_propuesta_devolver(id, motivo, desc.)   owner y contador; con p_descartar = true cierra la revisión
//   · inv_receta_lote_deshacer(lote)                    quien hizo el lote; owner y contador, cualquiera de su local
//   · recetario_local_activar(receta, local, false)     «Sacar de uso» (decisión del dueño, 20-dic): apaga la receta
//                                                       en ese local; owner y contador (D-RC-2) o manager de su local
// Sin plata: ninguna de estas funciones devuelve costos; igual se controla la respuesta (RC-7).

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { clavesDePlata } from '../../modules/recetario/fichas/fichasLogica'
import {
  parsearDeshacer, parsearPropuestas, parsearResultadoLote,
  type ListaPropuestas, type ResultadoDeshacer, type ResultadoLote, type TipoCambio, type Vistas,
} from '../../modules/recetario/publicar/publicarLogica'

const sb = supabase as unknown as SupabaseClient

export type Res<T> = { ok: true; dato: T } | { ok: false; error: string; red?: boolean }

const SIN_SENAL = 'Sin señal: probá de nuevo cuando vuelva.'

/** Sin código no contestó la base: corte de red, o un 502/504 del camino. Ahí no se sabe si la acción entró (`red`).
 *  Error de la base → palabras. 42501, 22023 y 55P03 («otra persona está publicando», 312) traen un texto pensado para leer; lo demás, el texto por defecto.
 *  57014 = la base cortó por tiempo: contestó, y deshizo todo. Quien pasa `tardo` lo dice así; no es falta de señal. */
export function errorEnPalabras(e: { code?: string; message?: string } | null | undefined, porDefecto: string, tardo?: string): { error: string; red: boolean } {
  const m = e?.message ?? ''
  if (tardo && e?.code === '57014') return { error: tardo, red: false }
  if (!e?.code || /^(08|57|53|PGRST0)/.test(e.code ?? '')) {
    return { error: SIN_SENAL, red: true }
  }
  if ((e.code === '42501' || e.code === '22023' || e.code === '55P03') && m) {
    return { error: m.charAt(0).toUpperCase() + m.slice(1) + (/[.:!?]$/.test(m) ? '' : '.'), red: false }
  }
  return { error: porDefecto, red: false }
}

async function rpc<T>(fn: string, args: Record<string, unknown>, porDefecto: string, leer: (d: unknown) => T | null, tardo?: string): Promise<Res<T>> {
  try {
    const { data, error } = await sb.rpc(fn, args)
    if (error) { const x = errorEnPalabras(error, porDefecto, tardo); return { ok: false, error: x.error, red: x.red } }
    if (clavesDePlata(data).length > 0) return { ok: false, error: 'La respuesta trajo un dato que esta pantalla no debe mostrar. Avisá al coordinador.' }
    const v = leer(data)
    return v === null ? { ok: false, error: porDefecto } : { ok: true, dato: v }
  } catch {
    return { ok: false, error: SIN_SENAL, red: true }
  }
}

/** Las revisiones del local (por defecto, de cualquier estado) y los lotes de los últimos 30 días. */
export const leerPropuestas = (local: string, estado: 'todas' | 'enviada' = 'todas') =>
  rpc('recetario_propuestas', { p_local: local, p_estado: estado }, 'No se pudieron leer las recetas para publicar. Probá de nuevo en un rato.',
    parsearPropuestas) as Promise<Res<ListaPropuestas>>

export const TARDO_PUBLICAR = 'Tardó demasiado y se cortó: no se publicó nada. Probá de nuevo con menos fichas.'
/** Publica en UN lote (un toque = una llamada). `lote` lo pone la pantalla: un reintento devuelve lo mismo. `vistas` (299):
 *  el `enviado_en` de cada revisión TAL CUAL vino en la lista (sin pasarlo por Date: pierde los microsegundos). */
export const publicarLote = (lote: string, local: string, ids: string[], tipoCambio: TipoCambio | null, desde: string | null, vistas: Vistas) =>
  rpc('recetario_propuestas_publicar', { p_lote: lote, p_local: local, p_ids: ids, p_tipo_cambio: tipoCambio, p_desde: desde, p_vistas: vistas },
    'No se pudo publicar. No cambió nada: probá de nuevo.', parsearResultadoLote, TARDO_PUBLICAR) as Promise<Res<ResultadoLote>>

export const devolverPropuesta = (id: string, motivo: string, descartar = false) =>
  rpc('recetario_propuesta_devolver', { p_id: id, p_motivo: motivo, p_descartar: descartar },
    descartar ? 'No se pudo cerrar la revisión.' : 'No se pudo devolver.', d => (d && typeof d === 'object' ? true : null))

export const deshacerLote = (lote: string) =>
  rpc('inv_receta_lote_deshacer', { p_lote: lote }, 'No se pudo deshacer. Probá de nuevo.', parsearDeshacer) as Promise<Res<ResultadoDeshacer>>

/** Prende o apaga una receta en un local (246). Devuelve void: cualquier respuesta sin error vale. */
export const activarEnLocal = (receta: string, local: string, activa: boolean) =>
  rpc('recetario_local_activar', { p_receta: receta, p_local: local, p_activa: activa },
    activa ? 'No se pudo volver a usar.' : 'No se pudo sacar de uso.', () => true)

/** «Sacar de uso»: primero apaga la receta en el local; recién si eso anduvo, cierra la revisión (descartada). Si lo
 *  segundo falla, la receta ya quedó apagada y la revisión sigue abierta: se puede tocar de nuevo (las dos son
 *  idempotentes: apagar otra vez no cambia nada y la 292 contesta «repetida»). */
export async function sacarDeUso(receta: string, local: string, propuesta: string, motivo: string): Promise<Res<true>> {
  const a = await activarEnLocal(receta, local, false)
  if (!a.ok) return a
  const d = await devolverPropuesta(propuesta, motivo, true)
  if (!d.ok) return { ok: false, error: `La receta ya quedó fuera de uso en este local, pero la revisión no se cerró: ${d.error}`, red: d.red }
  return { ok: true, dato: true }
}

/** Los locales de quien mira (locales estrictos, D-G28-3: sin local asignado, ninguno). */
export async function misLocales(): Promise<string[] | null> {
  try {
    const { data, error } = await sb.rpc('mis_locales_estricto')
    if (error || !Array.isArray(data)) return null
    return (data as unknown[]).map(String)
  } catch { return null }
}

export const nuevoIdLote = () => crypto.randomUUID()
