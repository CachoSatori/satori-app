// «Preguntas de gerencia» (PR 8 de SPEC-recetario-consumo-por-producto §2.5, N8): el jefe las lee y las contesta, por aparato
// (tablet) o con su sesión, sobre las funciones de la 298. La base decide todo (aparato, jefe vigente, área). Lo que contesta
// no liga nada: vuelve a gerencia como sugerencia. Contrato: recetarioIngredientes.contrato298.test.ts.
// OJO: la 298 dio estas dos funciones SOLO a quien entra con usuario. La tablet (anon) recibe «permission denied»: se lee como
// «todavía no disponible» (`noDisponible`), no como una falla: no aparece nada nuevo hasta que se dé el permiso, con firma.

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { conTope, TOPE_ESCRIBIR_MS } from './tope'
import { textoError, type Llave } from './recetarioJefe'
import { clasificarError } from '../../modules/inventario/conteo/colaConteo'
import { parsearPreguntasJefe, type DatosPreguntas, type RespuestaJefe } from '../../modules/recetario/ingredientes/preguntasLogica'

const sb = supabase as unknown as SupabaseClient
export type ResultadoPregunta<T> = { ok: true; data: T } | { ok: false; error: string; red?: boolean; noHabilitado?: boolean; noDisponible?: boolean }

/** Con tope: si la respuesta nunca llega, cuenta como «sin señal» y lo contestado queda guardado, sin enviar. */
const rpc = <T>(fn: string, args: Record<string, unknown>, porDefecto: string, leer: (d: unknown) => T | null): Promise<ResultadoPregunta<T>> => {
  const c = new AbortController()
  return conTope(pedir(fn, args, porDefecto, leer, c.signal), TOPE_ESCRIBIR_MS, { ok: false, error: 'Sin señal.', red: true } as const, () => c.abort())
}
async function pedir<T>(fn: string, args: Record<string, unknown>, porDefecto: string, leer: (d: unknown) => T | null, corte: AbortSignal): Promise<ResultadoPregunta<T>> {
  try {
    const { data, error } = await sb.rpc(fn, args).abortSignal(corte)
    if (error) {
      const m = error.message ?? ''
      if (error.code === 'PGRST202' || (error.code === '42501' && /permission denied for function/i.test(m))) return { ok: false, error: 'Todavía no está disponible en este aparato.', noDisponible: true }
      if (clasificarError(error).tipo === 'red') return { ok: false, error: 'Sin señal.', red: true }
      return { ok: false, error: textoError(error.code, m, porDefecto), noHabilitado: error.code === '42501' && /aparato no est[aá] habilitado/i.test(m) && !/para el [aá]rea/i.test(m) }
    }
    const v = leer(data)
    return v === null ? { ok: false, error: porDefecto } : { ok: true, data: v }
  } catch {
    return { ok: false, error: 'Sin señal.', red: true }
  }
}

export const jefePreguntas = (llave: Llave, area: string, empleado: string | null): Promise<ResultadoPregunta<DatosPreguntas>> =>
  rpc('inv_insumo_preguntas_jefe', { p_credencial: llave.credencial, p_area: area, p_empleado: empleado, p_local: llave.local ?? null },
    'No se pudieron leer las preguntas.', parsearPreguntasJefe)

export const jefeResponder = (llave: Llave, area: string, empleado: string | null, id: string, r: RespuestaJefe): Promise<ResultadoPregunta<{ ok: boolean; motivo: string | null }>> =>
  rpc('inv_insumo_pregunta_responder', {
    p_credencial: llave.credencial, p_area: area, p_empleado: empleado, p_id: id, p_productos: r.productos ?? null, p_numero: r.numero ?? null,
    p_no_se: r.noSe === true, p_local: llave.local ?? null,
  }, 'No se pudo guardar la respuesta.', d => {
    if (!d || typeof d !== 'object') return null
    const x = d as { ok?: unknown; motivo?: unknown }
    return { ok: x.ok === true, motivo: typeof x.motivo === 'string' ? x.motivo : null }
  })
