// ── Mig 217: gasto por proveedor (SPEC-bandeja-compras-ia §3.4 y D5). Sin pantalla todavía (la pantalla es la pieza 5).
//
// La base valida rol y local en cada función (42501 si no corresponde): confirmar, deshacer y ver qué tocaría D5, owner y
// contador; APLICAR D5, solo el owner (firma). Nada de acá mueve plata; confirmar no crea reglas, artículos ni
// movimientos. Contrato: feGasto.contrato217.test.ts.

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { parsearConfirmarGasto, parsearPaseGasto, type ConfirmarGasto, type PaseGasto } from '../fe/servicios'

const sb = supabase as unknown as SupabaseClient

export type Resultado<T> = { ok: true; data: T } | { ok: false; error: string }

interface ErrorPg { code?: string; message?: string }
function textoError(e: ErrorPg | null, porDefecto: string): string {
  if (!e) return porDefecto
  if (e.code === '42501' && e.message?.includes('solo el dueño')) return 'Pasar lo anterior a gasto lo aplica solo el dueño.'
  if (e.code === '42501') return 'Lo decide el dueño o el contador.'
  // 22023: los motivos los escribe la 217 en español, para la pantalla
  if (e.code === '22023' && e.message) return e.message
  return porDefecto
}

async function rpc<T>(fn: string, args: Record<string, unknown>, porDefecto: string, leer: (d: unknown) => T): Promise<Resultado<T>> {
  try {
    const { data, error } = await sb.rpc(fn, args)
    if (error) return { ok: false, error: textoError(error, porDefecto) }
    return { ok: true, data: leer(data) }
  } catch {
    return { ok: false, error: porDefecto }
  }
}
const resultadoDe = (d: unknown) => (d && typeof d === 'object' ? (d as Record<string, unknown>) : {})

/** «Todo lo de este proveedor es gasto de…» (cuenta de gasto, no costo de ventas). Owner y contador; el manager, 42501.
 *  No crea reglas, artículos ni movimientos: sus líneas sin regla salen de la cola y van a la cuenta. */
export const confirmarGastoEmisor = (local: string, cedula: string, cuenta: string, nota: string | null = null): Promise<Resultado<ConfirmarGasto>> =>
  rpc('fe_emisor_gasto_confirmar', { p_local: local, p_cedula: cedula, p_cuenta: cuenta, p_nota: nota },
      'No se pudo guardar la decisión.', parsearConfirmarGasto)

/** Deshacer (nota obligatoria). Si hubo «pasar también lo anterior», también se deshace. Owner y contador. */
export const deshacerGastoEmisor = (id: string, nota: string) =>
  rpc('fe_emisor_gasto_deshacer', { p_id: id, p_nota: nota }, 'No se pudo deshacer.', resultadoDe)

/** D5 · qué tocaría «pasar también lo anterior» (owner y contador). Con aplicar = true lo hace: SOLO el owner. */
export const pasarAnteriorAGasto = (decisionId: string, aplicar = false): Promise<Resultado<PaseGasto>> =>
  rpc('fe_emisor_gasto_pasar_anterior', { p_id: decisionId, p_aplicar: aplicar },
      aplicar ? 'No se pudo pasar lo anterior a gasto.' : 'No se pudo calcular qué pasaría a gasto.', parsearPaseGasto)

/** D5 · deshacer el pase (nota obligatoria): reglas, compras y artículos vuelven como estaban. Owner y contador. */
export const deshacerPaseGasto = (paseId: string, nota: string) =>
  rpc('fe_emisor_gasto_pase_deshacer', { p_pase: paseId, p_nota: nota }, 'No se pudo deshacer.', resultadoDe)
