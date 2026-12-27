// ── Corregir un turno de propinas ya cerrado (mig 318) ──────────────────────────────────────────────────────────────
// Una sola operación en la base: horas, propinas, pozos, pago por persona, Caja y rastro entran todos o ninguno. La pantalla
// manda lo que la persona vio (`huella`) y un id por pedido: repetirlo no duplica. Sin cola: sin señal no se guarda.
import type { SupabaseClient } from '@supabase/supabase-js'
import { pendingCount } from '../offline/outbox'
import { supabase } from './supabase'
import { conTope, esPasajero } from './tipsTurno'

const sb = supabase as unknown as SupabaseClient

export type CasoCorreccion = 'sin_pago' | 'pendiente' | 'dia_abierto' | 'dia_cerrado'
export type Eleccion = 'efectivo_hoy' | 'transferencia' | 'ya_pagado' | 'devuelto_efectivo' | 'no_se_recupera'
export interface EntradaPrevia {
  employee_id: string; hours_worked: number; tip_amount_crc: number; tip_amount_usd: number
  covered_role: string | null; points: number | null; payout_crc: number | null
  /** Puesto y puntos por hora con que entró al reparto (mig 325). Sin puesto = no consta. */
  rol_cierre?: string | null; pts_rol_cierre?: number | null
}
/** Cómo está el turno y su pago en la base, ahora. */
export interface Previa {
  huella: string
  turno: { id: string; fecha: string; turno: string; exchange_rate: number; pool_efectivo_crc: number; pool_efectivo_usd: number
    pool_barra_crc: number; pool_barra_electronico_crc: number; pool_total_crc: number | null }
  entradas: EntradaPrevia[]
  electronico: number
  caso: CasoCorreccion
  pagos: number
  turnos_iguales: number
  pago: { id: string; monto: number; dia: string } | null
  ajustes: number
  correcciones: number
  /** Ajustes que todavía pueden terminar pagados o rechazados: mientras haya uno, no se corrige otra diferencia. */
  ajustes_pendientes: number
  monto_pendiente: number
  /** `anotado`: diferencia registrada sin movimiento de Caja («ya estaba pagado», «no se recupera»). */
  ajustes_detalle: Array<{ id: string; estado: string; monto: number }>
  /** Lo pagado hasta hoy: el pago, más o menos lo ya ajustado. */
  vigente: number | null
  caja: { session_id: string | null; dia: string; sin_cerrar: string | null }
}
export interface PedidoCorreccion {
  id: string
  sesion: string
  huella: string
  personas: Array<{ employee_id: string; hours_worked: number; tip_amount_crc: number; tip_amount_usd: number; covered_role: string | null; points: number; payout_crc: number
    /** Con qué puesto entró al reparto; `rol_confirmado`: no constaba y lo dijo quien corrige (mig 325; la 318 sola los ignora). */
    rol: string; rol_confirmado: boolean }>
  quitar: string[]
  pozos: { pool_efectivo_crc: number; pool_efectivo_usd: number; pool_barra_crc: number; pool_barra_electronico_crc: number; pool_total_crc: number }
  motivo: string | null
  eleccion: Eleccion | null
  confirmaMonto: boolean
}
export interface ResultadoCorreccion { caso: CasoCorreccion; diferencia: number; eleccion: Eleccion | null; movimiento_id: string | null; repetido: boolean }

/** `cambio`: lo que se miraba ya no es lo que hay. `incierto`: no llegó la respuesta, puede que haya quedado guardado. `frenado`: ese turno no se elimina. */
export class ErrorCorreccion extends Error {
  cambio: boolean; incierto: boolean; frenado: boolean
  constructor(mensaje: string, o: { cambio?: boolean; incierto?: boolean; frenado?: boolean } = {}) { super(mensaje); this.name = 'ErrorCorreccion'; this.cambio = !!o.cambio; this.incierto = !!o.incierto; this.frenado = !!o.frenado }
}
export const SIN_SENAL = 'Sin señal no se puede corregir un turno cerrado. No se guardó nada: probá cuando vuelva.'
export const INCIERTO = 'No llegó la respuesta y no sabemos si quedó guardado. Tocá «Guardar cambios» otra vez sin cambiar nada: no se duplica.'
export const COLA_PENDIENTE = 'Este aparato tiene cosas de Caja o Propinas sin mandar. Esperá a que salgan y volvé a intentar.'
const sinSenal = () => typeof navigator !== 'undefined' && navigator.onLine === false

async function rpc<T>(fn: string, args: Record<string, unknown>, escribe = false): Promise<T> {
  if (sinSenal()) throw new ErrorCorreccion(SIN_SENAL)
  let r: { data: unknown; error: { message: string; code?: string } | null; status?: number }
  try {
    r = await conTope(s => sb.rpc(fn, args).abortSignal(s))
  } catch {
    throw new ErrorCorreccion(escribe ? INCIERTO : 'No se pudo leer: revisá la señal y volvé a intentar.', { incierto: escribe })
  }
  if (!r.error) return r.data as T
  const { code = '', message = '' } = r.error
  if (code === 'PGRST202' || code === '42883') throw new ErrorCorreccion('Esta función todavía no está en la base: avisá al dueño.')
  if (code === '55P03') throw new ErrorCorreccion('Otro aparato está usando la caja en este momento. No se guardó nada: probá de nuevo.')
  if (/^PC\d{3}$|^42501$|^22023$/.test(code) && message) throw new ErrorCorreccion(message, { cambio: code === 'PC001' || code === 'PC007', frenado: code === 'PC013' })
  if (esPasajero({ ...r.error, status: r.status })) throw new ErrorCorreccion(escribe ? INCIERTO : 'No se pudo leer: volvé a intentar.', { incierto: escribe })
  throw new ErrorCorreccion('La base no aceptó el cambio. No se guardó nada.')
}

const n = (v: unknown) => Number(v) || 0
/** Siempre de la base, nunca una copia: de acá sale lo que se va a comparar al guardar. */
export async function leerPrevia(sesion: string): Promise<Previa> {
  // Lo que quedó en la cola de este aparato entraría DESPUÉS y pisaría la corrección.
  if (await pendingCount().catch(() => 0) > 0) throw new ErrorCorreccion(COLA_PENDIENTE)
  const p = await rpc<Previa>('propina_correccion_previa', { p_session: sesion })
  if (!p?.huella || !p.turno || !Array.isArray(p.entradas) || !p.caja) throw new ErrorCorreccion('No se pudo leer: volvé a intentar.')
  return p
}

export async function corregirTurno(p: PedidoCorreccion): Promise<ResultadoCorreccion> {
  const r = await rpc<ResultadoCorreccion>('propina_turno_corregir', {
    p_id: p.id, p_session: p.sesion, p_huella: p.huella, p_personas: p.personas, p_quitar: p.quitar, p_pozos: p.pozos,
    p_motivo: p.motivo, p_eleccion: p.eleccion, p_confirma_monto: p.confirmaMonto,
  }, true)
  return { ...r, diferencia: n(r.diferencia) }
}

// ── Eliminar un turno cerrado (mig 325) ──
export const SIN_SENAL_ELIMINAR = 'Sin señal no se puede eliminar un turno. No se borró nada: probá cuando vuelva.'
export const INCIERTO_ELIMINAR = 'No llegó la respuesta y no sabemos si se eliminó. Tocá «Eliminar turno» otra vez: no se duplica.'
/** Por qué no se elimina (pagado, con ajustes, caja cerrada), o null si se puede. */
export async function leerFrenoEliminar(sesion: string): Promise<string | null> {
  if (sinSenal()) throw new ErrorCorreccion(SIN_SENAL_ELIMINAR)
  const r = await rpc<{ freno: string | null }>('propina_eliminar_previa', { p_session: sesion })
  if (!r || r.freno === undefined) throw new ErrorCorreccion('No se pudo leer: volvé a intentar.')
  return r.freno
}
export async function eliminarTurno(id: string, sesion: string, motivo: string): Promise<void> {
  if (sinSenal()) throw new ErrorCorreccion(SIN_SENAL_ELIMINAR)
  try {
    await rpc('propina_turno_eliminar', { p_id: id, p_session: sesion, p_motivo: motivo }, true)
  } catch (e) {
    throw e instanceof ErrorCorreccion && e.incierto ? new ErrorCorreccion(INCIERTO_ELIMINAR, { incierto: true }) : e
  }
}

// ── Aviso al dueño (Inicio) ──
export interface CorreccionPorVer {
  id: string; local: string; fecha: string; turno: string; pagado_antes: number | null; electronico_despues: number
  diferencia: number; eleccion: Eleccion | null; motivo: string; quien: string | null; en: string
}
export async function correccionesPorVer(): Promise<CorreccionPorVer[]> {
  const d = await rpc<CorreccionPorVer[]>('propina_correcciones_por_ver', {})
  if (!Array.isArray(d)) throw new ErrorCorreccion('No se pudo leer.')
  return d
}
export const marcarCorreccionVista = (id: string) => rpc<null>('propina_correccion_vista', { p_id: id })

// ── Cierre del día: qué se corrigió después de cerrarlo ──
export type CorreccionDelDia = Pick<CorreccionPorVer, 'id' | 'turno' | 'diferencia' | 'eleccion' | 'motivo' | 'en'> & { fecha: string }
/** RLS: dueño, encargado y contador del local. A los demás la base les devuelve vacío. */
export async function correccionesDelDia(dia: string, local: string | undefined): Promise<CorreccionDelDia[]> {
  if (!local) throw new Error('cierre sin local')   // no se adivina: el dueño ve varios locales
  const { data, error } = await sb.from('propina_correcciones')
    .select('id, fecha:turno_fecha, turno, diferencia, eleccion, motivo, en:hecho_en')
    .eq('location_id', local).eq('dia_caja', dia).eq('caso', 'dia_cerrado').order('hecho_en', { ascending: true })
  if (error) throw new Error(error.message)
  return (data ?? []) as unknown as CorreccionDelDia[]
}
