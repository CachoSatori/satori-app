// Mig 336: la hora de la foto de la factura pasa a ser la hora de llegada de su compra. La base decide qué foto confirma (rol y local
// incluidos); repetirlo no cambia nada. Archivo aparte para que «Consumo» no arrastre todo lo de Compras. Contrato:
// invLlegadas.contrato336.test.ts.
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'

const sb = supabase as unknown as SupabaseClient
const NO_SE_PUDO = 'No se pudo revisar cuándo llegó la mercadería: por ahora vale lo que ya estaba.'

export type ResultadoLlegadas = { ok: true; data: { cambios: number } } | { ok: false; error: string }

/** null = todos los locales de quien llama. Base sin la 336: ok, 0 cambios (todo sigue por la fecha de la factura). */
export async function sincronizarLlegadas(local: string | null = null): Promise<ResultadoLlegadas> {
  try {
    const { data, error } = await sb.rpc('inv_llegadas_sincronizar', { p_local: local })
    if (error) return error.code === 'PGRST202' || error.code === '42883' ? { ok: true, data: { cambios: 0 } } : { ok: false, error: NO_SE_PUDO }
    return { ok: true, data: { cambios: Number((data as { cambios?: unknown } | null)?.cambios) || 0 } }
  } catch {
    return { ok: false, error: NO_SE_PUDO }
  }
}
