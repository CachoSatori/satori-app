// ── Mig 274: aviso de facturas electrónicas sueltas (fase 1, «Ver») ──────────────────────────────────────────────────
//
// La base decide qué es suelta y valida rol y local en cada función (42501 si no corresponde). Nada de acá mueve plata:
// «Más tarde» guarda una decisión, «Descartar» pasa por el cruce (fe_cruce_resolver) o por la 231 («no es proveedor»).
// Contrato con la migración: feSueltas.contrato274.test.ts.
import type { SupabaseClient } from '@supabase/supabase-js'
import { conForma } from '../fe/formaLectura'
import { supabase } from './supabase'
import { leerEstadoSuelta, leerLista, leerResumen, type EstadoSuelta, type ListaSueltas, type MotivoDescarte, type ResumenSueltas } from '../fe/sueltas'

const sb = supabase as unknown as SupabaseClient

export type Resultado<T> = { ok: true; data: T } | { ok: false; error: string }

interface ErrorPg { code?: string; message?: string }
export function textoError(e: ErrorPg | null, porDefecto: string): string {
  if (!e) return porDefecto
  if (e.code === '42501') return 'No tenés permiso para esto (o esa factura no es de tu local).'
  if (e.code === '22023' && e.message) return e.message.replace(/^[A-Z_]+: /, '')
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

const resultado = (d: unknown) => (d && typeof d === 'object' ? (d as Record<string, unknown>) : {})

/** Abiertas y «Resueltas (30 días)» de un local (owner y contador: cualquiera; manager: el suyo). */
export function getSueltas(local: string): Promise<Resultado<ListaSueltas>> {
  return rpc('fe_sueltas', { p_local: local }, 'No se pudieron leer las facturas sueltas.', leerLista)
}
/** El número de la tarjeta del Inicio (por local). Usuario sin local: 0. */
export function getResumenSueltas(exige = false): Promise<Resultado<ResumenSueltas>> {
  return rpc('fe_sueltas_resumen', {}, 'No se pudo leer el aviso de facturas sueltas.',
    conForma(exige, { total: 'numero', viejas: 'numero' }, leerResumen))
}
/** Los locales que el usuario ve (owner y contador: todos; manager: los suyos; sin local: ninguno). */
export function getMisLocales(): Promise<Resultado<string[]>> {
  return rpc('mis_locales_estricto', {}, 'No se pudieron leer tus locales.',
             d => (Array.isArray(d) ? d.filter((x): x is string => typeof x === 'string') : []))
}
/** «Más tarde»: la saca 3 días. → { resultado: 'pospuesta' | 'ya_estaba', hasta } */
export function posponerSuelta(comprobanteId: string) {
  return rpc('fe_suelta_posponer', { p_comprobante: comprobanteId }, 'No se pudo posponer.', resultado)
}
/** «No es de Satori / descartar» con motivo (y nota). */
export function descartarSuelta(comprobanteId: string, motivo: MotivoDescarte, nota: string | null) {
  return rpc('fe_suelta_descartar', { p_comprobante: comprobanteId, p_motivo: motivo, p_nota: nota }, 'No se pudo descartar.', resultado)
}
/** «Deshacer» desde «Resueltas». → { resultado: 'deshecha' | 'ya_no_estaba' | 'ya_estaba' } */
export function deshacerSuelta(decisionId: string) {
  return rpc('fe_suelta_deshacer', { p_decision: decisionId }, 'No se pudo deshacer.', resultado)
}
/** Fase 2 (288): ¿la factura está hoy en «Facturas sueltas»? (el Cruce lo pregunta después de «Deshacer»). */
export function getEstadoSuelta(comprobanteId: string): Promise<Resultado<EstadoSuelta>> {
  return rpc('fe_suelta_estado', { p_comprobante: comprobanteId }, 'No se pudo saber si quedó en Facturas sueltas.', leerEstadoSuelta)
}
