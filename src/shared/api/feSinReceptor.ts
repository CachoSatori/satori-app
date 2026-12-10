// ── Mig 242: comprobantes SIN receptor → P&L del local (solo el owner acepta o quita; el contador ve) ────────────────
// La base valida rol, cuenta y emisor (42501 / 22023 con su texto). Nada de acá toca la Caja ni los comprobantes: la
// decisión hace que la vista fe_comprobantes_pl los cuente con ese local y la cuenta va por gasto por proveedor (217).

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { parsearSinReceptor, type SinReceptor } from '../fe/sinReceptor'

const sb = supabase as unknown as SupabaseClient
type R<T> = { ok: true; data: T } | { ok: false; error: string }

function textoError(e: { code?: string; message?: string } | null, porDefecto: string): string {
  if (!e) return porDefecto
  if (e.code === '42501') return e.message && /owner|dueño|contador/.test(e.message) ? e.message : 'No tenés permiso para esto.'
  if (e.code === '22023' && e.message) return e.message
  return porDefecto
}
async function rpc<T>(fn: string, args: Record<string, unknown>, porDefecto: string, leer: (d: unknown) => T): Promise<R<T>> {
  try {
    const { data, error } = await sb.rpc(fn, args)
    if (error) return { ok: false, error: textoError(error, porDefecto) }
    return { ok: true, data: leer(data) }
  } catch {
    return { ok: false, error: porDefecto }
  }
}
const resultadoDe = (d: unknown) => (d && typeof d === 'object' ? (d as Record<string, unknown>) : {})

export const getSinReceptor = () =>
  rpc('fe_sin_receptor', {}, 'No se pudo leer la lista de comprobantes sin receptor.', parsearSinReceptor)
export const aceptarSinReceptor = (local: string, cedula: string, cuenta: string, nota: string | null) =>
  rpc('fe_sin_receptor_aceptar', { p_local: local, p_cedula: cedula, p_cuenta: cuenta, p_nota: nota && nota.trim() ? nota.trim() : null },
      'No se pudo aceptar.', resultadoDe)
export const quitarSinReceptor = (id: string, nota: string) =>
  rpc('fe_sin_receptor_quitar', { p_id: id, p_nota: nota.trim() }, 'No se pudo quitar.', resultadoDe)
export type { SinReceptor }
