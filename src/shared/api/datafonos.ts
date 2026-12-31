// Datáfonos (mig 350): control de la ingesta de liquidaciones (owner y contador) y alta de un datáfono (owner). Sin montos.
// Si la función no está o falla, se devuelve el error y la pantalla lo dice: nunca se inventa un cero.
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'

const sb = supabase as unknown as SupabaseClient

export interface ControlDatafonos {
  latidos: { fuente: string; ultimo_en: string }[]
  ultima_liquidacion: string | null
  sin_leer_total: number
  sin_leer: { id: string; recibido_en: string; motivo: string; terminal: string | null; fecha_deposito: string | null }[]
  /** Lo descartado con su motivo. `mes` null = una versión de un lote que ya está (no le falta a ningún mes). */
  vistas: { id: string; mes: string | null; recibido_en: string; terminal: string | null; vista_motivo: string }[]
  sin_local: { terminal: string; lotes: number; desde: string; hasta: string }[]
  versiones: { id: string; lote_fin: string; terminal: string; recibido_en: string }[]
  terminales: { terminal: string; location_id: string; alias: string; activo: boolean; ultima_jornada: string | null }[]
  meses: { mes: string; leidas: number; sin_leer: number; sin_local: number; vistas: number }[]
  errores: { ts: string; motivo: string | null }[]
}
export type Respuesta<T> = { ok: true; valor: T } | { ok: false; error: string }

/** Los errores que escribe la 350 ya vienen en palabras; el resto (red, función que falta) no se muestra crudo. */
const mensaje = (e: { code?: string; message: string }, otro: string) =>
  (['22023', '42501', 'P0001'].includes(e.code ?? '') ? e.message : otro)

export async function getControlDatafonos(): Promise<Respuesta<ControlDatafonos>> {
  const { data, error } = await sb.rpc('datafono_control')
  if (error || !data) return { ok: false, error: mensaje(error ?? { message: '' }, 'No se pudo leer el control de datáfonos.') }
  return { ok: true, valor: data as ControlDatafonos }
}

/** Alta, cambio de nombre o baja. `pasaron`: liquidaciones que estaban esperando el local y ahora cuentan. */
export async function guardarDatafono(d: { terminal: string; local: string; alias: string; activo: boolean }): Promise<Respuesta<{ pasaron: number }>> {
  const { data, error } = await sb.rpc('datafono_terminal_guardar', { p_terminal: d.terminal, p_local: d.local, p_alias: d.alias, p_activo: d.activo })
  if (error || !data) return { ok: false, error: mensaje(error ?? { message: '' }, 'No se guardó. Probá de nuevo.') }
  return { ok: true, valor: data as { pasaron: number } }
}

/** Da por vista una «sin leer» o una versión (no hace sumar nada). `motivo` null = deshacer. */
export async function marcarVista(id: string, motivo: string | null): Promise<Respuesta<true>> {
  const { error } = await sb.rpc('datafono_dar_por_vista', { p_id: id, p_motivo: motivo })
  return error ? { ok: false, error: mensaje(error, 'No se guardó. Probá de nuevo.') } : { ok: true, valor: true }
}
