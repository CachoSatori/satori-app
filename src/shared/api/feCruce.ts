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

// ── Mig 212: notas de crédito / débito por referencia ──────────────────────────────────────────────────────────────
export type DecisionNota = 'unir' | 'sin_factura' | 'efecto'
export type EfectoAMano = 'devolucion' | 'ajuste_precio' | 'anula' | 'sin_efecto'

/** Owner y contador (D8): unir la nota a una factura, «No tenemos esa factura», «¿Qué corrige?» o «Ya lo descontaron». */
export function decidirNota(notaId: string, decision: DecisionNota, opciones: { factura?: string | null; efecto?: EfectoAMano | null;
                            texto: string; descontado?: boolean }) {
  return rpc('fe_nota_decidir', { p_nota: notaId, p_decision: decision, p_factura: opciones.factura ?? null, p_efecto: opciones.efecto ?? null,
                                  p_texto: opciones.texto, p_descontado: opciones.descontado ?? false },
             'No se pudo guardar la decisión sobre la nota.', resultadoDe)
}

export function deshacerNota(notaId: string, texto: string) {
  return rpc('fe_nota_deshacer', { p_nota: notaId, p_texto: texto }, 'No se pudo deshacer.', resultadoDe)
}

export interface SaldoAFavor {
  factura_id: string
  location_id: string | null
  emisor_nombre: string | null
  consecutivo: string | null
  clave_fin: string | null
  moneda: string
  saldo: number
  /** la nota más nueva que lo genera (para «Ya lo descontaron») */
  nota_id: string | null
  nota_clave_fin: string | null
}
const t = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null)
export function leerSaldos(raw: unknown): SaldoAFavor[] {
  const r = resultadoDe(raw)
  return (Array.isArray(r.saldos) ? r.saldos : []).map((x): SaldoAFavor | null => {
    const o = resultadoDe(x)
    const id = t(o.factura_id)
    const saldo = Number(o.saldo)
    if (!id || !Number.isFinite(saldo) || saldo <= 0) return null
    const notas = (Array.isArray(o.notas) ? o.notas : []).map(resultadoDe)
      .filter(n => n.tipo === 'nota_credito' && n.descontado !== true)
    const ultima = notas[notas.length - 1]
    return { factura_id: id, location_id: t(o.location_id), emisor_nombre: t(o.emisor_nombre), consecutivo: t(o.consecutivo),
             clave_fin: t(o.clave_fin), moneda: t(o.moneda) ?? 'CRC', saldo, nota_id: ultima ? t(ultima.id) : null,
             nota_clave_fin: ultima ? t(ultima.clave_fin) : null }
  }).filter((x): x is SaldoAFavor => x !== null)
}
/** (212; desde la 225 la app usa getSaldosRegistro) «El proveedor te debe…»: facturas pagadas cuyas NC llegaron después. */
export function getSaldosAFavor(local: string | null = null): Promise<Resultado<SaldoAFavor[]>> {
  return rpc('fe_saldos_a_favor', { p_local: local }, 'No se pudieron leer los saldos a favor.', leerSaldos)
}

// ── Mig 225 (ítem 40): registro de saldos a favor ─────────────────────────────────────────────────────────────────
// El saldo de una NC electrónica entra al registro de Caja (supplier_credits) y se ve en Caja → Pendientes del proveedor.
// Acá, owner y contador: lo detectado («Pasar a Caja», D-B2) y lo que ya está en Caja (cerrar / reabrir / deshacer).
export type OrigenSaldo = 'nc_posterior' | 'dif_pago'
export type EstadoDetectado = 'por_abrir' | 'falta_decidir' | 'sin_proveedor' | 'en_dolares' | 'otro_local' | 'pago_compartido'
export type MotivoCierre = 'descontado' | 'devolvio' | 'revertir'
/** Ronda 3 (345): el pago de la factura se borró o cambió después de abrir el saldo; ronda 4 (H1): o cambió el vínculo
 *  nota ↔ factura ↔ pago por fuera de Caja (reclasificar, foto, cruce a mano, pago agrupado). No se aplica hasta confirmarlo. */
export type MotivoRevisar = 'pago_borrado' | 'pago_cambio' | 'vinculo_cambio'
export interface SaldoDetectado {
  factura_id: string
  nota_id: string
  /** las notas que forman el saldo (una en «nc_posterior»; las anteriores al pago en «dif_pago»): «Ya lo descontaron» las marca todas */
  notas: string[]
  location_id: string | null
  emisor_nombre: string | null
  consecutivo: string | null
  clave_fin: string | null
  nota_clave_fin: string | null
  moneda: string
  monto: number
  origen: OrigenSaldo
  estado: EstadoDetectado
}
export interface SaldoEnCaja {
  id: string
  factura_id: string | null
  nota_id: string | null
  location_id: string | null
  proveedor: string | null
  origen: OrigenSaldo | null
  monto: number
  aplicado: number
  saldo: number
  aplicaciones: number
  nota_clave_fin: string | null
  factura_clave_fin: string | null
  cerrado_motivo: MotivoCierre | null
  cerrado_nota: string | null
  /** ronda 3 (345): «a revisar» (no se aplica en Caja hasta que owner o contador lo confirme) */
  revisar_motivo: MotivoRevisar | null
}
export interface RegistroSaldos { detectados: SaldoDetectado[]; en_caja: SaldoEnCaja[] }
const num = (v: unknown): number | null => { const n = Number(v); return v !== null && v !== '' && Number.isFinite(n) ? n : null }
const ORIGENES: readonly string[] = ['nc_posterior', 'dif_pago']
const ESTADOS: readonly string[] = ['por_abrir', 'falta_decidir', 'sin_proveedor', 'en_dolares', 'otro_local', 'pago_compartido']
const CIERRES: readonly string[] = ['descontado', 'devolvio', 'revertir']
const REVISAR: readonly string[] = ['pago_borrado', 'pago_cambio', 'vinculo_cambio']
/** Lector del JSON de fe_saldos_registro: lo que no viene o no se entiende se descarta (nunca se inventa un monto). */
export function leerRegistro(raw: unknown): RegistroSaldos {
  const r = resultadoDe(raw)
  const detectados = (Array.isArray(r.detectados) ? r.detectados : []).map((x): SaldoDetectado | null => {
    const o = resultadoDe(x)
    const fid = t(o.factura_id), nid = t(o.nota_id), monto = num(o.monto), origen = t(o.origen), estado = t(o.estado)
    if (!fid || !nid || monto === null || monto <= 0 || !origen || !ORIGENES.includes(origen) || !estado || !ESTADOS.includes(estado)) return null
    const notas = (Array.isArray(o.notas) ? o.notas : []).map(t).filter((z): z is string => !!z)
    return { factura_id: fid, nota_id: nid, notas: notas.length ? notas : [nid], location_id: t(o.location_id), emisor_nombre: t(o.emisor_nombre),
             consecutivo: t(o.consecutivo), clave_fin: t(o.clave_fin), nota_clave_fin: t(o.nota_clave_fin), moneda: t(o.moneda) ?? 'CRC',
             monto, origen: origen as OrigenSaldo, estado: estado as EstadoDetectado }
  }).filter((x): x is SaldoDetectado => x !== null)
  const en_caja = (Array.isArray(r.en_caja) ? r.en_caja : []).map((x): SaldoEnCaja | null => {
    const o = resultadoDe(x)
    const id = t(o.id), monto = num(o.monto), aplicado = num(o.aplicado) ?? 0, saldo = num(o.saldo)
    if (!id || monto === null || saldo === null) return null
    const origen = t(o.origen), cierre = t(o.cerrado_motivo), revisar = t(o.revisar_motivo)
    return { id, factura_id: t(o.factura_id), nota_id: t(o.nota_id), location_id: t(o.location_id), proveedor: t(o.proveedor),
             origen: origen && ORIGENES.includes(origen) ? origen as OrigenSaldo : null, monto, aplicado, saldo,
             aplicaciones: num(o.aplicaciones) ?? 0, nota_clave_fin: t(o.nota_clave_fin), factura_clave_fin: t(o.factura_clave_fin),
             cerrado_motivo: cierre && CIERRES.includes(cierre) ? cierre as MotivoCierre : null, cerrado_nota: t(o.cerrado_nota),
             // un motivo que no se entiende igual cuenta como «a revisar» (nunca se da por bueno un saldo dudoso)
             revisar_motivo: revisar ? (REVISAR.includes(revisar) ? revisar as MotivoRevisar : 'pago_cambio') : null }
  }).filter((x): x is SaldoEnCaja => x !== null)
  return { detectados, en_caja }
}
/** Owner y contador (el manager 42501, decisión del dueño 1-dic). UNA conciliación desde el corte + el registro. */
export function getSaldosRegistro(local: string | null = null): Promise<Resultado<RegistroSaldos>> {
  return rpc('fe_saldos_registro', { p_local: local }, 'No se pudieron leer los saldos a favor.', leerRegistro)
}
/** «Pasar a Caja» (D-B2): la base lo vuelve a calcular; «dif_pago» pide por qué. No mueve plata. */
export function abrirSaldo(notaId: string, facturaId: string, texto: string | null = null) {
  return rpc('fe_saldo_abrir', { p_nota: notaId, p_factura: facturaId, p_texto: texto }, 'No se pudo pasar el saldo a Caja.', resultadoDe)
}
/** «Ya lo descontaron» · «Devolvió la plata» · «Deshacer» (solo sin nada aplicado). Con nota. */
export function cerrarSaldo(creditoId: string, motivo: MotivoCierre, texto: string) {
  return rpc('fe_saldo_cerrar', { p_credito: creditoId, p_motivo: motivo, p_texto: texto }, 'No se pudo cerrar el saldo.', resultadoDe)
}
export function reabrirSaldo(creditoId: string, texto: string) {
  return rpc('fe_saldo_reabrir', { p_credito: creditoId, p_texto: texto }, 'No se pudo reabrir el saldo.', resultadoDe)
}
/** Ronda 3 (345): el pago de la factura cambió o se borró; owner o contador confirma que el saldo sigue valiendo. */
export function confirmarSaldo(creditoId: string, texto: string) {
  return rpc('fe_saldo_confirmar', { p_credito: creditoId, p_texto: texto }, 'No se pudo confirmar el saldo.', resultadoDe)
}

export interface AvisoNotas { moneda: string; total: number; esperado: number; notas_credito: number; notas_debito: number; anulada: boolean }
export function leerAvisoNotas(raw: unknown): AvisoNotas | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const total = Number(o.total), esperado = Number(o.esperado)
  if (!Number.isFinite(total) || !Number.isFinite(esperado)) return null
  return { moneda: t(o.moneda) ?? 'CRC', total, esperado, notas_credito: Number(o.notas_credito) || 0,
           notas_debito: Number(o.notas_debito) || 0, anulada: o.anulada === true }
}
/** D10: aviso de la Bandeja (cualquier rol con el local; también el cajero). Solo lectura: no cambia el monto. */
export function getAvisoNotas(clave: string): Promise<Resultado<AvisoNotas | null>> {
  return rpc('fe_factura_notas_aviso', { p_clave: clave }, 'No se pudo leer si la factura tiene notas.', leerAvisoNotas)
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
