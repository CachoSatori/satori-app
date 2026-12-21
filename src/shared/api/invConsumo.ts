// Recetario PR 2 (mig 291): consumo real por producto entre dos conteos. Una sola lectura, `inv_consumo_real`.
// La base decide rol y local (42501 si no corresponde) y hace toda la cuenta; acá no se decide ningún permiso ni se
// calcula nada. Contrato: invConsumo.contrato291.test.ts (lee la migración).
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import type { Area } from '../../modules/inventario/conteo/conteoLogica'
import { parsearConsumo, textoErrorConsumo, type Consumo } from '../../modules/inventario/conteo/consumoLogica'
import { clasificarError } from '../../modules/inventario/conteo/colaConteo'

const sb = supabase as unknown as SupabaseClient

export type ResultadoConsumo = { ok: true; data: Consumo } | { ok: false; error: string; code?: string; red?: boolean }

/** desde/hasta vacíos = el período por defecto (del conteo anterior al último del área). */
export async function consumoLeer(local: string, area: Area, desde: string | null, hasta: string | null): Promise<ResultadoConsumo> {
  try {
    const { data, error } = await sb.rpc('inv_consumo_real', { p_local: local, p_area: area, p_desde: desde, p_hasta: hasta })
    if (error) {
      const red = clasificarError(error).tipo === 'red'
      return { ok: false, error: red ? 'Sin señal: probá de nuevo en un rato.' : textoErrorConsumo(error.code, error.message ?? ''), code: error.code, red }
    }
    return { ok: true, data: parsearConsumo(data) }
  } catch {
    return { ok: false, error: 'Sin señal: probá de nuevo en un rato.', red: true }
  }
}
