// Recetario PR 2 (mig 291): consumo real por producto entre dos conteos, `inv_consumo_real`. PR 10 (mig 322): lo mismo más lo que
// debió gastarse y la diferencia, `inv_consumo_producto`; si la base todavía no la tiene, se lee la de antes.
// La base decide rol y local (42501 si no corresponde) y hace toda la cuenta; acá no se decide ningún permiso ni se
// calcula nada. Contratos: invConsumo.contrato291.test.ts y .contrato322.test.ts (leen la migración).
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import type { Area } from '../../modules/inventario/conteo/conteoLogica'
import { parsearConsumo, textoErrorConsumo, type Consumo } from '../../modules/inventario/conteo/consumoLogica'
import { clasificarError } from '../../modules/inventario/conteo/colaConteo'

const sb = supabase as unknown as SupabaseClient

export type ResultadoConsumo = { ok: true; data: Consumo } | { ok: false; error: string; code?: string; red?: boolean }

async function leer(llamada: PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>): Promise<ResultadoConsumo> {
  try {
    const { data, error } = await llamada
    if (error) {
      const red = clasificarError(error).tipo === 'red'
      return { ok: false, error: red ? 'Sin señal: probá de nuevo en un rato.' : textoErrorConsumo(error.code, error.message ?? ''), code: error.code, red }
    }
    return { ok: true, data: parsearConsumo(data) }
  } catch {
    return { ok: false, error: 'Sin señal: probá de nuevo en un rato.', red: true }
  }
}

/** desde/hasta vacíos = el período por defecto (del conteo anterior al último del área). */
export const consumoLeer = (local: string, area: Area, desde: string | null, hasta: string | null): Promise<ResultadoConsumo> =>
  leer(sb.rpc('inv_consumo_real', { p_local: local, p_area: area, p_desde: desde, p_hasta: hasta }))

const NO_ESTA = ['PGRST202', '42883']
/** Lo mismo, con lo que debió gastarse y la diferencia (322). `producto`: además, de dónde sale el suyo. */
export async function consumoProductoLeer(local: string, area: Area, desde: string | null, hasta: string | null, producto: string | null = null): Promise<ResultadoConsumo> {
  const r = await leer(sb.rpc('inv_consumo_producto', { p_local: local, p_area: area, p_desde: desde, p_hasta: hasta, p_producto: producto }))
  return !r.ok && NO_ESTA.includes(r.code ?? '') ? consumoLeer(local, area, desde, hasta) : r
}
