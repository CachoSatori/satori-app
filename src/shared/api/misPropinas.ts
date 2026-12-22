// ── Mi Rendimiento: MIS propinas (mig 305) — SOLO LECTURA ────────────────────────────────────────────────────────
//
// Decisión del dueño (21-dic): el personal ve solo lo suyo; el pozo queda para owner, manager, contador y cajero.
// `mis_propinas` devuelve los turnos cerrados de quien llama (fecha, turno, horas, propina y tipo de cambio), sin el pozo.
// Gerencia sigue con `getAttendanceHistory` (todas las filas).

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { todayCR } from '../utils'
import { getAttendanceHistory, type AttendanceRow } from './tips'

const sb = supabase as unknown as SupabaseClient

/** PostgREST: «esa función no existe». */
const SIN_FUNCION = 'PGRST202'

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v))

/** El mismo día, `meses` antes (si ese mes es más corto, su último día). */
export function mesesAtras(dia: string, meses: number): string {
  const [y, m, d] = dia.split('-').map(Number)
  const ultimo = new Date(Date.UTC(y, m - meses, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 1 - meses, Math.min(d, ultimo))).toISOString().slice(0, 10)
}

/** Mis propinas de los últimos `meses`, de la más nueva a la más vieja. Lanza si la lectura falla (nunca un cero falso). */
export async function getMisPropinas(meses = 12): Promise<AttendanceRow[]> {
  const { data, error } = await sb.rpc('mis_propinas', { p_desde: mesesAtras(todayCR(), meses) })
  // La app puede llegar minutos antes que la base, y la 305 puede volver atrás: sin la función, la lectura de siempre.
  if (error?.code === SIN_FUNCION) return getAttendanceHistory(meses)
  if (error) throw new Error(error.message)
  return ((data ?? []) as Record<string, unknown>[]).map(r => ({
    session_date:   String(r.session_date),
    shift_type:     String(r.shift_type),
    employee_id:    String(r.employee_id),
    hours_worked:   num(r.hours_worked) ?? 0,
    payout_crc:     num(r.payout_crc),
    points:         null,   // la pantalla no los usa: la base no los manda
    tip_amount_crc: num(r.tip_amount_crc),
    tip_amount_usd: num(r.tip_amount_usd),
    exchange_rate:  num(r.exchange_rate),
  }))
}
