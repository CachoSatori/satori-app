// ── Cierre del conteo por el jefe del área (mig 307) ────────────────────────────────────────────────────────────────
// La base decide quién cierra, qué vale y quién reabre. Contrato: invCierre.contrato307.test.ts (lee la migración).
// El correo lo manda la Edge conteo-cierre-email: un solo correo por cierre aunque se la llame varias veces.
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { clasificarError } from '../../modules/inventario/conteo/colaConteo'
import { parsearCierre, parsearResumen, parsearVer, type Cierre, type ResumenCierre, type VerCierre } from '../../modules/inventario/conteo/cierreLogica'
import type { Area } from '../../modules/inventario/conteo/conteoLogica'

const sb = supabase as unknown as SupabaseClient
/** `falta`: la base todavía no tiene la 307 (la app salió antes): no se ofrece nada. `cambio`: lo que se miraba ya no es lo que hay.
 *  `sinCodigo`: contestó la puerta (502, 504…) y no la base: no se sabe si se hizo. `tarde`: hubo señal, pero la base cortó por tiempo (va junto con `red`: se puede reintentar). */
export type ResultadoCierre<T> = { ok: true; data: T } | { ok: false; error: string; red?: boolean; tarde?: boolean; sinCodigo?: boolean; falta?: boolean; cambio?: boolean }

const SIN_SENAL = 'Sin señal: probá de nuevo en un rato.'
export async function rpcCierre<T>(fn: string, args: Record<string, unknown>, porDefecto: string, leer: (d: unknown) => T): Promise<ResultadoCierre<T>> {
  try {
    const { data, error } = await sb.rpc(fn, args)
    if (!error) return { ok: true, data: leer(data) }
    if (error.code === 'PGRST202' || error.code === '42883') return { ok: false, falta: true, error: 'Esta función todavía no está en la base: avisá al dueño.' }
    if (clasificarError(error).tipo === 'red') return { ok: false, red: true, ...(error.code === '57014' ? { tarde: true } : {}), error: SIN_SENAL }
    const m = error.message ?? ''
    // 54000: el tope de la 316 (200 mermas por tablet y día), con su texto para la pantalla
    const propio = ['42501', '22023', 'P0001', '54000'].includes(error.code ?? '') && m
    return { ok: false, ...(error.code ? {} : { sinCodigo: true }), cambio: error.details === 'cambio', error: propio ? m.charAt(0).toUpperCase() + m.slice(1) + (/[.:!?]$/.test(m) ? '' : '.') : porDefecto }
  } catch { return { ok: false, red: true, error: SIN_SENAL } }
}
const o = (d: unknown): Record<string, unknown> => (d && typeof d === 'object' && !Array.isArray(d) ? d as Record<string, unknown> : {})
const cierreDe = (d: unknown): Cierre => { const c = parsearCierre(o(d).cierre); if (!c) throw new Error('ilegible'); return c }

// ── Aparato ──
/** Sin `fecha`: el conteo actual. */
export const aparatoCierreVer = (credencial: string, area: Area, fecha: string | null = null): Promise<ResultadoCierre<VerCierre>> =>
  rpcCierre('inv_aparato_cierre_ver', { p_credencial: credencial, p_area: area, p_fecha: fecha }, 'No se pudo leer qué falta para cerrar.', parsearVer)
/** `fecha`: la que el jefe tenía en pantalla (a medianoche puede cambiar la actual). */
export interface PedidoCierre { id: string; fecha: string; empleado: string; huella: string; aMedias: boolean; confirmar: { lugar_id: string; producto_id: string }[] }
export const aparatoCierreCerrar = (credencial: string, area: Area, p: PedidoCierre): Promise<ResultadoCierre<Cierre>> =>
  rpcCierre('inv_aparato_cierre_cerrar', { p_credencial: credencial, p_area: area, p_empleado: p.empleado, p_id: p.id, p_huella: p.huella, p_a_medias: p.aMedias, p_confirmar: p.confirmar, p_fecha: p.fecha },
    'No se pudo cerrar. Probá de nuevo; si sigue, avisá al encargado.', cierreDe)

// ── Gerencia ──
export interface CierreConFoto extends Cierre { resumen: ResumenCierre }
export interface EstadoCierre { aplica: boolean; sePuedeContar: boolean; cierres: CierreConFoto[]; envios: Record<string, string> }
export const cierreEstado = (local: string, area: Area, fecha: string): Promise<ResultadoCierre<EstadoCierre>> =>
  rpcCierre('inv_conteo_cierre_estado', { p_local: local, p_area: area, p_fecha: fecha }, 'No se pudo leer el cierre del conteo.', d => {
    const r = o(d)
    return { aplica: r.aplica === true, sePuedeContar: r.se_puede_contar === true, envios: o(r.envios) as Record<string, string>,
      cierres: (Array.isArray(r.cierres) ? r.cierres : []).flatMap(x => { const c = parsearCierre(x); return c ? [{ ...c, resumen: parsearResumen(o(x).resumen) }] : [] }) }
  })
export const cierreReabrir = (cierre: string, motivo: string): Promise<ResultadoCierre<Cierre>> =>
  rpcCierre('inv_conteo_cierre_reabrir', { p_cierre: cierre, p_motivo: motivo }, 'No se pudo reabrir. Probá de nuevo.', cierreDe)

export interface CierrePendiente { local: string; localNombre: string; area: Area; fecha: string; que: 'sin_cerrar' | 'correo'; reabierto: boolean }
/** Inicio: áreas sin cerrar desde la noche del día del conteo, y cierres cuyo correo no salió. Sin la 307 en la base: ninguna. */
export async function cierresPendientes(): Promise<CierrePendiente[]> {
  const r = await rpcCierre('inv_conteo_cierres_pendientes', {}, 'x', d => (Array.isArray(d) ? d : []).map(x => { const p = o(x)
    return { local: String(p.local ?? ''), localNombre: String(p.local_nombre ?? ''), area: p.area as Area, fecha: String(p.fecha ?? ''), que: p.que as CierrePendiente['que'], reabierto: p.reabierto === true } }))
  if (r.ok) return r.data
  if (r.falta) return []
  throw new Error(r.error)
}

// ── Correo ──
/** Manda (o reenvía) el correo del cierre. Nunca lanza: si falla, el cierre queda igual y el estado se lee de la base. */
export async function cierreCorreo(cierre: string, credencial?: string): Promise<boolean> {
  try {
    const { data, error } = await sb.functions.invoke('conteo-cierre-email', { body: { cierre_id: cierre, ...(credencial ? { credencial } : {}) } })
    return !error && o(data).ok === true
  } catch { return false }
}
