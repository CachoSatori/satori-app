// Mig 332 · Qué se cuenta y cada cuánto: leer y fijar la frecuencia de los productos de un local.
// La base decide todo: fija solo owner y contador (`inv_conteo_frecuencia_fijar`), la leen la gerencia del local y el jefe de su área
// (`inv_conteo_frecuencias`), y desde cuándo rige lo calcula ella. Contrato: invFrecuencia.contrato332.test.ts.
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { clasificarError } from '../../modules/inventario/conteo/colaConteo'
import { parsearFijado, parsearFrecuencias, type Fijado, type Frecuencia, type Frecuencias } from '../../modules/inventario/conteo/frecuenciaLogica'
import type { Resultado } from './invConteo'

const sb = supabase as unknown as SupabaseClient
const SIN_SENAL = 'Sin señal: probá de nuevo en un rato.'
const falta = (code?: string) => code === 'PGRST202' || code === '42883'

/** `null` = la base todavía no tiene la 332: la pantalla no muestra la columna. */
export async function frecuenciasLeer(local: string): Promise<Resultado<Frecuencias | null>> {
  try {
    const { data, error } = await sb.rpc('inv_conteo_frecuencias', { p_local: local, p_area: null })
    if (!error) return { ok: true, data: parsearFrecuencias(data) }
    if (falta(error.code)) return { ok: true, data: null }
    const red = clasificarError(error).tipo === 'red'
    return { ok: false, code: error.code, red, error: red ? SIN_SENAL : 'No se pudo leer cada cuánto se cuenta cada producto.' }
  } catch {
    return { ok: false, error: SIN_SENAL, red: true }
  }
}

/** Todo o nada: si un producto no se puede, no cambia ninguno. */
export async function frecuenciaFijar(local: string, productos: string[], frecuencia: Frecuencia, motivo: string): Promise<Resultado<Fijado>> {
  try {
    const { data, error } = await sb.rpc('inv_conteo_frecuencia_fijar', { p_local: local, p_productos: productos, p_frecuencia: frecuencia, p_motivo: motivo })
    if (!error) return { ok: true, data: parsearFijado(data) }
    const red = clasificarError(error).tipo === 'red'
    // los motivos de la 332 están escritos en español para la pantalla
    const claro = ['42501', '22023'].includes(error.code ?? '') && error.message
      ? `${error.message.charAt(0).toUpperCase()}${error.message.slice(1)}.` : null
    return { ok: false, code: error.code, red, error: red ? SIN_SENAL
      : falta(error.code) ? 'Esta función todavía no está en la base.' : claro ?? 'No se pudo guardar. Probá de nuevo.' }
  } catch {
    return { ok: false, error: SIN_SENAL, red: true }
  }
}
