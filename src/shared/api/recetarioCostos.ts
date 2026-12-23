// Recetario → «Costos» (PR 9 de SPEC-recetario-consumo-por-producto §2.6): una sola lectura, `inv_receta_costos` (mig 309).
// La base decide rol y local (42501 si no corresponde) y hace TODA la cuenta; acá no se calcula ningún costo.
// Contrato: recetarioCostos.contrato309.test.ts (lee la migración).
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { errorEnPalabras, type Res } from './recetarioPublicar'
import { parsearCostos, type Costos } from '../../modules/recetario/costos/costosLogica'

const sb = supabase as unknown as SupabaseClient
const POR_DEFECTO = 'No se pudieron leer los costos. Probá de nuevo en un rato.'

/** Los costos de hoy de un local. Con `receta`, además de dónde sale cada colón de esa ficha y de sus preparaciones. */
export async function leerCostos(local: string, receta: string | null = null): Promise<Res<Costos>> {
  try {
    const { data, error } = await sb.rpc('inv_receta_costos', { p_local: local, p_fecha: null, p_receta: receta })
    if (error) { const x = errorEnPalabras(error, POR_DEFECTO); return { ok: false, error: x.error, red: x.red } }
    const c = parsearCostos(data)
    return c ? { ok: true, dato: c } : { ok: false, error: POR_DEFECTO }
  } catch {
    return { ok: false, error: 'Sin señal: probá de nuevo cuando vuelva.', red: true }
  }
}
