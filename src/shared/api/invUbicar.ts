// ── Inventario · «Ubicar productos» (mig 251) ──────────────────────────────────────────────────────────────────────
//
// La base decide rol, local y área en cada función (42501 si no corresponde); acá no se decide ningún permiso.
// Contrato de nombres y argumentos: invUbicar.contrato251.test.ts (lee la migración).
// Lista blanca: de cada producto solo id, nombre, unidad y lugares. Nada de costo, proveedor ni stock (la base no los
// manda y el parser no los copia).

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import type { Area } from '../../modules/inventario/conteo/conteoLogica'

const sb = supabase as unknown as SupabaseClient

export type Resultado<T> = { ok: true; data: T } | { ok: false; error: string; code?: string }

interface ErrorPg { code?: string; message?: string }
function textoError(e: ErrorPg, porDefecto: string): string {
  if (e.message && ['42501', '22023', 'P0001', '23505'].includes(e.code ?? '')) {
    return e.message.charAt(0).toUpperCase() + e.message.slice(1) + (/[.:!?]$/.test(e.message) ? '' : '.')
  }
  if (e.code === '42501') return 'No tenés permiso para esto.'
  return porDefecto
}

async function rpc<T>(fn: string, args: Record<string, unknown>, porDefecto: string, leer: (d: unknown) => T): Promise<Resultado<T>> {
  try {
    const { data, error } = await sb.rpc(fn, args)
    if (error) return { ok: false, error: textoError(error, porDefecto), code: error.code }
    return { ok: true, data: leer(data) }
  } catch {
    return { ok: false, error: 'Sin señal: probá de nuevo en un rato.' }
  }
}

const o = (d: unknown): Record<string, unknown> => (d && typeof d === 'object' && !Array.isArray(d) ? d as Record<string, unknown> : {})
const a = (d: unknown): unknown[] => (Array.isArray(d) ? d : [])
const s = (x: unknown): string => (typeof x === 'string' ? x : '')

export interface LugarSimple { id: string; nombre: string }
export interface PorConfirmar {
  propuesta_id: string; producto_id: string; nombre: string; unidad: string
  lugar_id: string; lugar: string; lugar_activo: boolean; ya_en: string[]
}
export interface SinUbicar { producto_id: string; nombre: string; unidad: string }
export interface EstadoUbicar { puede: boolean; lugares: LugarSimple[]; por_confirmar: PorConfirmar[]; sin_ubicar: SinUbicar[] }

/** Parser con lista blanca (lo que no está acá no llega a la pantalla). */
export function parsearEstado(d: unknown): EstadoUbicar {
  const x = o(d)
  return {
    puede: x.puede === true,
    lugares: a(x.lugares).map(y => { const l = o(y); return { id: s(l.id), nombre: s(l.nombre) } }).filter(l => l.id),
    por_confirmar: a(x.por_confirmar).map(y => {
      const p = o(y)
      return { propuesta_id: s(p.propuesta_id), producto_id: s(p.producto_id), nombre: s(p.nombre), unidad: s(p.unidad),
        lugar_id: s(p.lugar_id), lugar: s(p.lugar), lugar_activo: p.lugar_activo !== false, ya_en: a(p.ya_en).map(s).filter(Boolean) }
    }).filter(p => p.propuesta_id && p.producto_id),
    sin_ubicar: a(x.sin_ubicar).map(y => { const p = o(y); return { producto_id: s(p.producto_id), nombre: s(p.nombre), unidad: s(p.unidad) } })
      .filter(p => p.producto_id),
  }
}

export const ubicarEstado = (local: string, area: Area) =>
  rpc('inv_ubicar_estado', { p_local: local, p_area: area }, 'No se pudo leer qué falta ubicar.', parsearEstado)

export type AccionPropuesta = 'aca' | 'otro' | 'fuera'
/** Decide una propuesta. Devuelve el id de la acción (para «Deshacer»). */
export const ubicarDecidir = (propuesta: string, accion: AccionPropuesta, lugar: string | null = null) =>
  rpc('inv_ubicar_decidir', { p_propuesta: propuesta, p_accion: accion, p_lugar: lugar }, 'No se pudo guardar.', d => s(d))

export type AccionProducto = 'sumar' | 'mover' | 'sacar' | 'fuera'
/** Un producto sin propuesta (sin ubicar o buscador). `lugar` = destino; `desde` = origen. */
export const ubicarProducto = (p: { local: string; area: Area; producto: string; accion: AccionProducto; lugar?: string | null; desde?: string | null }) =>
  rpc('inv_ubicar_producto', { p_local: p.local, p_area: p.area, p_producto: p.producto, p_accion: p.accion,
    p_lugar: p.lugar ?? null, p_desde: p.desde ?? null }, 'No se pudo guardar.', d => s(d))

/** Deshace la última acción propia sobre ese producto (si nada cambió después). */
export const ubicarDeshacer = (accion: string) =>
  rpc('inv_ubicar_deshacer', { p_accion: accion }, 'No se pudo deshacer.', () => true)
