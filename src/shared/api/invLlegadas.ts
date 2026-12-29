// Mig 336: la hora de la foto de la factura pasa a ser la hora de llegada de su compra. La base decide qué foto confirma (rol y local
// incluidos); repetirlo no cambia nada. Archivo aparte para que «Consumo» no arrastre todo lo de Compras. Contrato:
// invLlegadas.contrato336.test.ts.
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'

const sb = supabase as unknown as SupabaseClient
const NO_SE_PUDO = 'No se pudo revisar cuándo llegó la mercadería: por ahora vale lo que ya estaba.'
export const LLEGADAS_OCUPADO = 'Otra persona está cargando compras: falta revisar cuándo llegó lo último. Volvé a entrar en un minuto.'
const ESPERA_MS = 2000

export type ResultadoLlegadas = { ok: true; data: { cambios: number } } | { ok: false; error: string }

/**
 * null = todos los locales de quien llama. Base sin la 336: ok, 0 cambios (todo sigue por la fecha de la factura).
 * «ocupado» (otro está cargando compras): espera y prueba UNA vez más; si sigue, es un error que se dice, nunca «al día».
 */
export async function sincronizarLlegadas(local: string | null = null, esperaMs = ESPERA_MS): Promise<ResultadoLlegadas> {
  let cambios = 0
  try {
    for (let vez = 0; vez < 2; vez++) {
      if (vez > 0) await new Promise(r => setTimeout(r, esperaMs))
      const { data, error } = await sb.rpc('inv_llegadas_sincronizar', { p_local: local })
      if (error) return error.code === 'PGRST202' || error.code === '42883' ? { ok: true, data: { cambios } } : { ok: false, error: NO_SE_PUDO }
      const d = (data ?? {}) as { cambios?: unknown; ocupado?: unknown }
      cambios += Number(d.cambios) || 0
      if (d.ocupado !== true) return { ok: true, data: { cambios } }
    }
    return { ok: false, error: LLEGADAS_OCUPADO }
  } catch {
    return { ok: false, error: NO_SE_PUDO }
  }
}
