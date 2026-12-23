// Recetario → «Costos» (PR 9 de SPEC-recetario-consumo-por-producto §2.6), mig 309:
//   · inv_receta_costos(local, fecha, receta)              la única lectura
//   · inv_receta_duda_cerrar(local, receta, clave, resp.)  «Ya se agregó» o «No lleva»: dueño y contador
//   · inv_receta_duda_reabrir(local, cierre)               ídem
// La base decide rol y local (42501 si no corresponde) y hace TODA la cuenta; acá no se calcula ningún costo.
// Contrato: recetarioCostos.contrato309.test.ts (lee la migración).
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { errorEnPalabras, type Res } from './recetarioPublicar'
import { parsearCostos, type Costos, type RespuestaDuda } from '../../modules/recetario/costos/costosLogica'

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

/** Qué pasó al tocar: `ya_estaba` = un toque de más; `ya_contestada` = otra persona contestó otra cosa y no se pisó. */
export interface Cierre { resultado: 'cerrada' | 'ya_estaba' | 'ya_contestada'; respuesta: RespuestaDuda; por: string | null; en: string | null }
const NO_SE_SABE = { ok: false, error: 'No llegó la respuesta: no se sabe si quedó. Mirá si la duda sigue ahí y probá de nuevo.', red: true } as const
const TOPE_MS = 30_000

async function escribir<T>(fn: string, args: Record<string, unknown>, leer: (d: Record<string, unknown>) => T | null): Promise<Res<T>> {
  let t: ReturnType<typeof setTimeout> | undefined
  const vencido = new Promise<null>(r => { t = setTimeout(() => r(null), TOPE_MS) })
  try {
    const r = await Promise.race([sb.rpc(fn, args), vencido])
    if (!r) return NO_SE_SABE
    if (r.error) { const x = errorEnPalabras(r.error, 'No se pudo guardar. No cambió nada: probá de nuevo.'); return x.red ? NO_SE_SABE : { ok: false, error: x.error, red: false } }
    const v = r.data && typeof r.data === 'object' ? leer(r.data as Record<string, unknown>) : null
    return v === null ? NO_SE_SABE : { ok: true, dato: v }
  } catch {
    return NO_SE_SABE
  } finally {
    clearTimeout(t)
  }
}

export const cerrarDuda = (local: string, receta: string, clave: string, respuesta: RespuestaDuda): Promise<Res<Cierre>> =>
  escribir('inv_receta_duda_cerrar', { p_local: local, p_receta: receta, p_clave: clave, p_respuesta: respuesta }, d =>
    ['cerrada', 'ya_estaba', 'ya_contestada'].includes(String(d.resultado)) ? d as unknown as Cierre : null)

export const reabrirDuda = (local: string, cierre: string): Promise<Res<true>> =>
  escribir('inv_receta_duda_reabrir', { p_local: local, p_cierre: cierre }, d => (['reabierta', 'ya_estaba'].includes(String(d.resultado)) ? true : null))
