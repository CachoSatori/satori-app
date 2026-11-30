// ── Compras F2 (mig 207): cruce factura electrónica ↔ Bandeja ↔ pago ───────────────────────────────────────────────
//
// La base calcula el cruce y valida el rol en cada función (42501 si no corresponde). Nada de acá mueve plata ni marca
// pagado: el pago sigue siendo el botón de siempre en Caja → Pendientes. Contrato de campos: feCruce.contrato207.test.ts.
// Los errores se devuelven con un texto para la pantalla; nunca se inventa un estado.

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { parsearConciliacion, type ClaseComprobante, type Conciliacion } from '../fe/cruce'

const sb = supabase as unknown as SupabaseClient

export type Resultado<T> = { ok: true; data: T } | { ok: false; error: string }

interface ErrorPg { code?: string; message?: string }
function textoError(e: ErrorPg | null, porDefecto: string): string {
  if (!e) return porDefecto
  if (e.code === '42501') return 'No tenés permiso para esto (o ese local no es tuyo).'
  // 22023: los motivos los escribe la 207 en español, para la pantalla
  if (e.code === '22023' && e.message) return e.message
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

const resultadoDe = (d: unknown) => (d && typeof d === 'object' ? (d as Record<string, unknown>) : {})

/** El cruce de los últimos `dias` días (todos los locales que el usuario ve, o uno). */
export function getConciliacion(local: string | null = null, dias = 120): Promise<Resultado<Conciliacion>> {
  return rpc('fe_conciliacion', { p_location_id: local, p_dias: dias }, 'No se pudo leer el cruce de facturas.', parsearConciliacion)
}

/** «Es esta recepción» (elegir) o «Descartar» (con nota). La decisión queda con quién y cuándo. */
export function resolverCruce(comprobanteId: string, decision: 'elegir' | 'descartar', documentId: string | null = null,
                              indice = 0, nota: string | null = null) {
  return rpc('fe_cruce_resolver', { p_comprobante_id: comprobanteId, p_decision: decision, p_document_id: documentId, p_indice: indice, p_nota: nota },
             'No se pudo guardar la decisión.', resultadoDe)
}

export function deshacerCruce(comprobanteId: string, nota: string | null = null) {
  return rpc('fe_cruce_deshacer', { p_comprobante_id: comprobanteId, p_nota: nota }, 'No se pudo deshacer.', resultadoDe)
}

/** Owner y contador: otro local (con destino), otra empresa, personal, o normal (vuelve). Nunca borra. */
export function reclasificar(comprobanteId: string, clase: ClaseComprobante, destino: string | null = null, nota: string | null = null) {
  return rpc('fe_reclasificar', { p_comprobante_id: comprobanteId, p_clase: clase, p_destino: destino, p_nota: nota },
             'No se pudo reclasificar.', resultadoDe)
}

/** «Este pago cubre N facturas»: la base vuelve a validar proveedor, local y suma. NO cambia el pago. */
export function confirmarPagoGrupo(movimientoId: string, comprobantes: string[]) {
  return rpc('fe_pago_grupo_confirmar', { p_movimiento: movimientoId, p_comprobantes: comprobantes },
             'No se pudo confirmar el pago agrupado.', resultadoDe)
}

export function deshacerPagoGrupo(movimientoId: string, nota: string | null = null) {
  return rpc('fe_pago_grupo_deshacer', { p_movimiento: movimientoId, p_nota: nota }, 'No se pudo deshacer.', resultadoDe)
}

// ── Lo que corrige el owner (tablas con RLS: solo el owner escribe; quién y cuándo lo pone la base) ──────────────────
export interface ConfigCompras {
  supplier_id: string
  location_id: string
  emite_fe: boolean | null
  ventana_antes: number | null
  ventana_despues: number | null
  margen_pct: number | null
  margen_min: number | null
}
export interface VinculoEmisor { cedula: string; supplier_id: string; activo: boolean }
export interface AvisosLocal { location_id: string; avisos_manager: boolean }

async function leerTabla<T>(tabla: string, columnas: string): Promise<Resultado<T[]>> {
  try {
    const { data, error } = await sb.from(tabla).select(columnas)
    if (error) return { ok: false, error: textoError(error, 'No se pudo leer la configuración de compras.') }
    return { ok: true, data: (data ?? []) as T[] }
  } catch {
    return { ok: false, error: 'No se pudo leer la configuración de compras.' }
  }
}
export const getConfigCompras = () => leerTabla<ConfigCompras>('proveedor_compras_config',
  'supplier_id, location_id, emite_fe, ventana_antes, ventana_despues, margen_pct, margen_min')
export const getVinculosEmisor = () => leerTabla<VinculoEmisor>('fe_emisor_proveedor', 'cedula, supplier_id, activo')
export const getAvisosLocales = () => leerTabla<AvisosLocal>('compras_avisos_local', 'location_id, avisos_manager')

// Primero se actualiza la fila; si no había, se inserta. (Un upsert pediría permiso de update sobre la llave.)
// La RLS no da error al que no puede escribir: devuelve 0 filas → se avisa.
async function guardarFila(tabla: string, llave: Record<string, string>, valores: Record<string, unknown>): Promise<Resultado<null>> {
  const NO = 'No se guardó: solo el owner cambia esto.'
  try {
    let q = sb.from(tabla).update(valores)
    for (const [k, v] of Object.entries(llave)) q = q.eq(k, v)
    const u = await q.select(Object.keys(llave).join(', '))
    if (u.error) return { ok: false, error: textoError(u.error, NO) }
    if ((u.data ?? []).length === 1) return { ok: true, data: null }
    const i = await sb.from(tabla).insert({ ...llave, ...valores }).select(Object.keys(llave).join(', '))
    if (i.error) return { ok: false, error: i.error.code === '23505' ? 'Otro usuario lo cambió recién: actualizá y probá otra vez.' : textoError(i.error, NO) }
    return (i.data ?? []).length === 1 ? { ok: true, data: null } : { ok: false, error: NO }
  } catch {
    return { ok: false, error: NO }
  }
}

export function guardarConfigCompras(c: ConfigCompras) {
  const { supplier_id, location_id, ...valores } = c
  return guardarFila('proveedor_compras_config', { supplier_id, location_id }, valores)
}
export function vincularEmisor(cedula: string, supplierId: string, activo = true) {
  return guardarFila('fe_emisor_proveedor', { cedula }, { supplier_id: supplierId, activo })
}
export function setAvisosManager(locationId: string, encendido: boolean) {
  return guardarFila('compras_avisos_local', { location_id: locationId }, { avisos_manager: encendido })
}
