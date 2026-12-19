// R3 recetas — pantalla «Importar fichas» (solo owner). Llama a la RPC de la mig 248 con la sesión de quien está en la
// app: el permiso lo decide la base (`recetario_importar_lote` responde 42501 a cualquiera que no sea owner). Lee el
// historial de corridas y las dudas de las fichas que escribió una corrida (RLS de la 248: owner y contador).
// Sin migración nueva.

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import type { Lote } from '../../modules/recetario/importar/tipos'

const sb = supabase as unknown as SupabaseClient

/** Lo que devuelve la 248 (solo conteos, sin nombres). */
export interface ResumenImportacion {
  corrida: number
  fichas: number
  referidas: number
  rechazadas: number
  completas: number
  por_completar: number
  dudosas: number
  /** creada | actualizada | sin_cambios | publicada | conflicto_* | error | rechazada → cantidad. */
  resultados: Record<string, number>
  insumos_creados: number
  insumos_en_conflicto: number
  no_vinieron: number
}

export interface Corrida {
  id: number
  hecho_por: string
  hecho_en: string
  formato: string
  huella_lote: string
  resumen: Partial<ResumenImportacion>
}

const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0)

export function parsearResumen(x: unknown): ResumenImportacion {
  const o = (typeof x === 'object' && x !== null ? x : {}) as Record<string, unknown>
  const res: Record<string, number> = {}
  if (typeof o.resultados === 'object' && o.resultados !== null) {
    for (const [k, v] of Object.entries(o.resultados as Record<string, unknown>)) res[k] = num(v)
  }
  return {
    corrida: num(o.corrida), fichas: num(o.fichas), referidas: num(o.referidas), rechazadas: num(o.rechazadas),
    completas: num(o.completas), por_completar: num(o.por_completar), dudosas: num(o.dudosas), resultados: res,
    insumos_creados: num(o.insumos_creados), insumos_en_conflicto: num(o.insumos_en_conflicto), no_vinieron: num(o.no_vinieron),
  }
}

export type Resultado<T> = { ok: true; dato: T } | { ok: false; error: string }

export async function importarLote(lote: Lote): Promise<Resultado<ResumenImportacion>> {
  const porDefecto = 'No se pudo importar el lote. No se cambió nada (la importación es una sola transacción).'
  try {
    const { data, error } = await sb.rpc('recetario_importar_lote', { p_lote: lote })
    if (error) {
      if (error.code === '42501') return { ok: false, error: 'Solo el dueño importa fichas a la base de la marca.' }
      if (error.code === '22023' && error.message) return { ok: false, error: `La base rechazó el lote: ${error.message}` }
      if (error.code === '57014') return { ok: false, error: 'La base tardó demasiado y canceló la importación (no se cambió nada).' }
      return { ok: false, error: porDefecto }
    }
    return { ok: true, dato: parsearResumen(data) }
  } catch {
    return { ok: false, error: porDefecto }
  }
}

/** Últimas corridas (más nueva primero), con el nombre de quien la hizo si se puede leer. */
export async function getCorridas(limite = 20): Promise<Resultado<(Corrida & { quien: string | null })[]>> {
  try {
    const { data, error } = await sb.from('inv_receta_import_corridas')
      .select('id, hecho_por, hecho_en, formato, huella_lote, resumen').order('id', { ascending: false }).limit(limite)
    if (error) return { ok: false, error: 'No se pudo leer el historial de importaciones.' }
    const filas = (data ?? []) as Corrida[]
    const ids = [...new Set(filas.map(f => f.hecho_por))]
    const nombres = new Map<string, string>()
    if (ids.length) {
      const { data: p } = await sb.from('profiles').select('id, full_name').in('id', ids)
      for (const x of (p ?? []) as { id: string; full_name: string | null }[]) if (x.full_name) nombres.set(x.id, x.full_name)
    }
    return { ok: true, dato: filas.map(f => ({ ...f, resumen: parsearResumen(f.resumen), quien: nombres.get(f.hecho_por) ?? null })) }
  } catch {
    return { ok: false, error: 'No se pudo leer el historial de importaciones.' }
  }
}

/** Dudas por tipo de las fichas que ESTA corrida escribió (las «sin_cambios» no se reescriben y no cuentan acá). */
export async function getDudasCorrida(corrida: number): Promise<Resultado<{ fichas: number; por_tipo: Record<string, number> }>> {
  try {
    const { data, error } = await sb.from('inv_receta_importacion').select('dudas').eq('corrida_id', corrida)
    if (error) return { ok: false, error: 'No se pudieron leer las dudas de la corrida.' }
    return { ok: true, dato: contarDudas((data ?? []) as { dudas: unknown }[]) }
  } catch {
    return { ok: false, error: 'No se pudieron leer las dudas de la corrida.' }
  }
}

export function contarDudas(filas: { dudas: unknown }[]): { fichas: number; por_tipo: Record<string, number> } {
  const por_tipo: Record<string, number> = {}
  for (const f of filas) {
    if (!Array.isArray(f.dudas)) continue
    for (const d of f.dudas) {
      const t = typeof d === 'object' && d !== null && typeof (d as { tipo?: unknown }).tipo === 'string' ? (d as { tipo: string }).tipo : 'otra'
      por_tipo[t] = (por_tipo[t] ?? 0) + 1
    }
  }
  return { fichas: filas.length, por_tipo }
}
