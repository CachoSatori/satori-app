// ── Compras F2 (mig 207): cruce factura electrónica ↔ Bandeja ↔ pago ───────────────────────────────────────────────
//
// La base calcula el cruce y valida el rol en cada función (42501 si no corresponde). Nada de acá mueve plata ni marca
// pagado: el pago sigue siendo el botón de siempre en Caja → Pendientes. Contrato de campos: feCruce.contrato207.test.ts.
// Los errores se devuelven con un texto para la pantalla; nunca se inventa un estado.

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { dateCR } from '../utils'
import { parsearConciliacion, parsearGemelas, parsearPagoExactas, parsearUnionesApp, proveedorDelPagoManda, type ClaseComprobante, type Conciliacion, type CruceAlDia,
         type PagoConFacturas, type PagoSinUnir, type ParGemelas, type ProveedorDelPago } from '../fe/cruce'

const sb = supabase as unknown as SupabaseClient

/** `dudoso` (solo en las confirmaciones de un pago, que piden `conDuda`): no se sabe si quedó hecho (sin respuesta de la base) o lo que se ve está viejo (22023, la base lo rechazó por su
 *  estado): hay que releer antes de darlo por fallado. */
export type Resultado<T> = { ok: true; data: T } | { ok: false; error: string; dudoso?: boolean }

interface ErrorPg { code?: string; message?: string }
function textoError(e: ErrorPg | null, porDefecto: string): string {
  if (!e) return porDefecto
  if (e.code === '42501') return 'No tenés permiso para esto (o ese local no es tuyo).'
  // 22023: los motivos los escribe la base en español, para la pantalla (sin la etiqueta en mayúsculas de la 231)
  if (e.code === '22023' && e.message) return e.message.replace(/^[A-Z_]+: /, '')
  return porDefecto
}

async function rpc<T>(fn: string, args: Record<string, unknown>, porDefecto: string, leer: (d: unknown) => T,
                      conDuda = false): Promise<Resultado<T>> {
  try {
    const { data, error } = await sb.rpc(fn, args)
    // sin código = no contestó la base (red cortada, error del intermediario)
    if (error) return { ok: false, error: textoError(error, porDefecto), ...(conDuda && (!error.code || error.code === '22023') ? { dudoso: true } : {}) }
    return { ok: true, data: leer(data) }
  } catch {
    return { ok: false, error: porDefecto, ...(conDuda ? { dudoso: true } : {}) }
  }
}

const resultadoDe = (d: unknown) => (d && typeof d === 'object' ? (d as Record<string, unknown>) : {})

/** Nombre y cédula de los proveedores de los pagos (activos o no). Si no se pueden leer, lista vacía: la recepción se
 *  muestra como vino de la base (nunca se inventa un proveedor). */
async function proveedoresDePagos(ids: string[]): Promise<ProveedorDelPago[]> {
  if (!ids.length) return []
  try {
    const { data, error } = await sb.from('suppliers').select('id, name, cedula').in('id', ids)
    if (error || !Array.isArray(data)) return []
    return (data as Record<string, unknown>[])
      .filter(x => typeof x.id === 'string' && typeof x.name === 'string')
      .map(x => ({ id: x.id as string, name: x.name as string, cedula: typeof x.cedula === 'string' ? x.cedula : null }))
  } catch {
    return []
  }
}

/** El cruce de los últimos `dias` días (todos los locales que el usuario ve, o uno). Dueño 12-dic: en cada recepción con
 *  proveedor del pago, manda el nombre y la cédula de ese proveedor sobre lo que leyó la IA (`proveedorDelPagoManda`). */
export async function getConciliacion(local: string | null = null, dias = 120): Promise<Resultado<Conciliacion>> {
  const r = await rpc('fe_conciliacion', { p_location_id: local, p_dias: dias }, 'No se pudo leer el cruce de facturas.', parsearConciliacion)
  if (!r.ok) return r
  return { ok: true, data: await conProveedorDelPago(r.data) }
}

async function conProveedorDelPago(c: Conciliacion): Promise<Conciliacion> {
  const ids = [...new Set(c.recepciones.map(x => x.supplier_id).filter((x): x is string => !!x))].sort()
  return proveedorDelPagoManda(c, await proveedoresDePagos(ids))
}

const alDia = async (d: unknown, errorUnir: string | null): Promise<CruceAlDia | null> => {
  const cruce = resultadoDe(d).cruce
  if (!cruce || typeof cruce !== 'object') return null
  return { conc: await conProveedorDelPago(parsearConciliacion(cruce)), exactas: parsearPagoExactas(d), ...parsearUnionesApp(d), errorUnir }
}
/** Une de a tandas: la base contesta «releer» si unió o soltó algo. Tope por si no termina nunca: el resto, al abrir otra vez. */
const VUELTAS_UNIR = 6
/** Mig 300: lo que abren Caja → Pendientes y el Cruce de compras. La base une cada pago con su factura exacta 1 a 1, suelta lo
 *  que ella unió y dejó de ser cierto, y devuelve el cruce ya al día (una sola lectura si no había nada que hacer). NO cambia
 *  ningún pago. Si no se puede (sin la 300, sin red), la lectura de la 264; y si tampoco, el cruce solo. `errorUnir` lo dice. */
export async function getCruceAlDia(local: string | null = null): Promise<Resultado<CruceAlDia>> {
  let errorUnir: string | null = null
  for (let i = 0; i < VUELTAS_UNIR; i++) {
    const r = await rpc('fe_pago_exactas_unir', { p_local: local }, 'No se pudo leer el cruce de facturas.', resultadoDe)
    if (!r.ok) { errorUnir = 'sin respuesta'; break }
    if (r.data.releer === true) continue
    const c = await alDia(r.data, t(r.data.error_unir))
    if (c) return { ok: true, data: c }
    errorUnir = 'sin respuesta'
    break
  }
  const l = await rpc('fe_pago_exactas', { p_local: local, p_con_cruce: true }, 'No se pudo leer el cruce de facturas.', d => d)
  const c = l.ok ? await alDia(l.data, errorUnir) : null
  if (c) return { ok: true, data: c }
  const r = await getConciliacion(local, 120)
  return r.ok ? { ok: true, data: { conc: r.data, exactas: null, app: new Set(), soltadas: new Map(), errorUnir } } : r
}

/** El cruce para CONTAR (la fila del Inicio): una sola lectura (264), sin unir ni soltar nada. Sin respuesta de esa función
 *  no hay cruce a medias: sin los pagos no se puede decir qué factura está sin pagar. */
export async function getCruceSoloLectura(): Promise<Resultado<Conciliacion>> {
  const r = await rpc('fe_pago_exactas', { p_local: null, p_con_cruce: true }, 'No se pudo leer el cruce de facturas.', d => d)
  if (!r.ok) return r
  const cruce = resultadoDe(r.data).cruce
  if (!cruce || typeof cruce !== 'object') return { ok: false, error: 'No se pudo leer el cruce de facturas.' }
  return { ok: true, data: parsearConciliacion(cruce) }
}

/** Monto de cada pago y las facturas que cubre (vínculos vigentes), para decir si no coinciden. Solo lectura, por RLS (owner,
 *  contador y manager de su local). null si no se pudo leer: la pantalla dice que no pudo comparar. */
export async function getPagosConFacturas(movimientos: readonly string[]): Promise<Map<string, PagoConFacturas> | null> {
  const ids = [...new Set(movimientos)].sort()
  const m = new Map<string, PagoConFacturas>()
  const n = (v: unknown) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v))
  try {
    for (let i = 0; i < ids.length; i += 50) {
      const trozo = ids.slice(i, i + 50)
      const [p, g] = await Promise.all([
        sb.from('cash_movements').select('id, amount_crc, amount_usd').in('id', trozo),
        sb.from('fe_pago_grupos').select('cash_movement_id, comprobante_id').eq('vigente', true).in('cash_movement_id', trozo),
      ])
      if (p.error || g.error) return null
      for (const x of (p.data ?? []) as Record<string, unknown>[]) m.set(String(x.id), { crc: n(x.amount_crc), usd: n(x.amount_usd), comprobantes: [] })
      for (const x of (g.data ?? []) as Record<string, unknown>[]) m.get(String(x.cash_movement_id))?.comprobantes.push(String(x.comprobante_id))
    }
    return m
  } catch {
    return null
  }
}

/** Los pagos de Caja a esos proveedores desde un día que no están unidos a ninguna factura (ni por grupo ni por su foto: esos
 *  vienen en `unidos`). Solo lectura, por RLS. null si algo no se pudo leer entero: la pantalla no supone que no hubo pagos. */
export async function getPagosSinUnir(proveedores: readonly string[], desde: string, unidos: ReadonlySet<string>): Promise<PagoSinUnir[] | null> {
  const TOPE = 1000
  try {
    const { data, error } = await sb.from('cash_movements').select('id, supplier_id, location_id, status, created_at, currency, amount_crc, amount_usd')
      .in('supplier_id', [...new Set(proveedores)].sort()).in('movement_type', ['egreso_mercaderia', 'egreso_operativo']).in('status', ['aprobado', 'pendiente'])
      .gte('created_at', `${desde}T06:00:00Z`).order('created_at', { ascending: false }).limit(TOPE)   // 00:00 de Costa Rica
    if (error || !Array.isArray(data) || data.length >= TOPE) return null
    const filas = (data as Record<string, unknown>[]).filter(x => !unidos.has(String(x.id)))
    const enGrupo = new Set<string>()
    for (let i = 0; i < filas.length; i += 50) {
      const g = await sb.from('fe_pago_grupos').select('cash_movement_id').eq('vigente', true).in('cash_movement_id', filas.slice(i, i + 50).map(x => String(x.id)))
      if (g.error) return null
      for (const x of (g.data ?? []) as Record<string, unknown>[]) enGrupo.add(String(x.cash_movement_id))
    }
    // un pago en dólares puede traer también sus colones: cuenta una vez, en la moneda en que se pagó
    const enDolares = (x: Record<string, unknown>) => Number(x.amount_usd) !== 0 && x.amount_usd !== null && (x.currency === 'USD' || !Number(x.amount_crc))
    const plata = (x: Record<string, unknown>) => (enDolares(x) ? { moneda: 'USD', monto: Math.abs(Number(x.amount_usd) || 0) } : { moneda: 'CRC', monto: Math.abs(Number(x.amount_crc) || 0) })
    return filas.filter(x => !enGrupo.has(String(x.id))).map(x => ({ ...plata(x), supplier_id: String(x.supplier_id), location_id: typeof x.location_id === 'string' ? x.location_id : null,
      fecha: dateCR(String(x.created_at)), estado: x.status === 'aprobado' ? 'aprobado' : 'pendiente' }))
  } catch {
    return null
  }
}

/** «Es esta recepción» (elegir) o «Descartar» (con nota). La decisión queda con quién y cuándo. */
export function resolverCruce(comprobanteId: string, decision: 'elegir' | 'descartar', documentId: string | null = null,
                              indice = 0, nota: string | null = null) {
  return rpc('fe_cruce_resolver', { p_comprobante_id: comprobanteId, p_decision: decision, p_document_id: documentId, p_indice: indice, p_nota: nota },
             'No se pudo guardar la decisión.', resultadoDe)
}

// ── Mig 226 (D-G21-1): gemelas de un pedido fijo, de a pares ──────────────────────────────────────────────────────
/** Pares de gemelas con su recepción exacta cada una (owner, contador, manager de su local). Si no se puede leer
 *  (p. ej. una base sin la 226), la pantalla sigue sin el bloque: nunca inventa un par. */
export function getGemelas(local: string | null = null): Promise<Resultado<ParGemelas[]>> {
  return rpc('fe_cruce_gemelas', { p_local: local }, 'No se pudieron leer los pedidos repetidos.', parsearGemelas)
}
/** «Cruzar las dos»: la base vuelve a validar el par contra el cruce de ahora y guarda las dos (o ninguna). */
export function cruzarGemelas(p: ParGemelas) {
  return rpc('fe_cruce_gemelas_confirmar', { p_a: p.a, p_documento_a: p.documento_a, p_indice_a: p.indice_a,
                                            p_b: p.b, p_documento_b: p.documento_b, p_indice_b: p.indice_b },
             'No se pudieron cruzar las dos facturas.', resultadoDe)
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
             'No se pudo confirmar el pago agrupado.', resultadoDe, true)
}

/** Mig 264: une el pago con SU pareja exacta (la base la recalcula). NO cambia el pago. Se deshace como un grupo. */
export function confirmarPagoExacto(movimientoId: string) {
  return rpc('fe_pago_exacta_confirmar', { p_movimiento: movimientoId }, 'No se pudo confirmar la factura del pago.', resultadoDe, true)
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
/** «El proveedor te debe…»: facturas pagadas cuyas NC llegaron después (solo lectura; no toca Caja). */
export function getSaldosAFavor(local: string | null = null): Promise<Resultado<SaldoAFavor[]>> {
  return rpc('fe_saldos_a_favor', { p_local: local }, 'No se pudieron leer los saldos a favor.', leerSaldos)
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

/** Mig 300: «la app une sola los pagos exactos» por local (sin fila = prendido). Aparte de getAvisosLocales: si falta la
 *  columna, los avisos igual se leen. */
export interface ExactasLocal { location_id: string; exactas_solas: boolean }
export const getExactasLocales = () => leerTabla<ExactasLocal>('compras_avisos_local', 'location_id, exactas_solas')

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

export function setExactasSolas(locationId: string, encendido: boolean) {
  return guardarFila('compras_avisos_local', { location_id: locationId }, { exactas_solas: encendido })
}

// ── Mig 231: proveedor único (la cédula vive en el proveedor; emisor sin proveedor → alta o «no es proveedor») ─────────
export type SugerenciaEmisor = 'alta' | 'mismo_nombre' | 'ambiguo' | 'a_mano'
export interface EmisorSinDestino {
  cedula: string
  nombre: string | null
  razon_social: string | null
  n_fe: number
  ultima: string | null
  sugerencia: SugerenciaEmisor
  sugerido_supplier_id: string | null
}
const SUGERENCIAS: SugerenciaEmisor[] = ['alta', 'mismo_nombre', 'ambiguo', 'a_mano']
export function leerEmisoresSinDestino(raw: unknown): EmisorSinDestino[] {
  return (Array.isArray(raw) ? raw : []).map((x): EmisorSinDestino | null => {
    const o = resultadoDe(x)
    const cedula = t(o.cedula)
    if (!cedula) return null
    const sug = SUGERENCIAS.includes(o.sugerencia as SugerenciaEmisor) ? (o.sugerencia as SugerenciaEmisor) : 'ambiguo'
    return { cedula, nombre: t(o.nombre), razon_social: t(o.razon_social), n_fe: Number(o.n_fe) || 0, ultima: t(o.ultima),
             sugerencia: sug, sugerido_supplier_id: t(o.sugerido_supplier_id) }
  }).filter((x): x is EmisorSinDestino => x !== null)
}
/** Emisores desde el corte sin proveedor ni destino (owner y contador; el manager no). */
export function getEmisoresSinDestino(local: string | null = null): Promise<Resultado<EmisorSinDestino[]>> {
  return rpc('fe_emisores_sin_destino', { p_local: local }, 'No se pudo leer qué emisores faltan vincular.', leerEmisoresSinDestino)
}
/** Owner: proveedor nuevo con los datos de la última factura del emisor (nombre, razón social, cédula). No toca Caja. */
export function altaProveedorDesdeFe(cedula: string) {
  return rpc('proveedor_alta_desde_fe', { p_cedula: cedula }, 'No se pudo dar de alta el proveedor.', resultadoDe)
}
/** Owner y contador: el emisor no es proveedor (alquiler, servicio público…). Queda con quién, cuándo y la nota. */
export function marcarNoEsProveedor(cedula: string, nota: string) {
  return rpc('fe_emisor_no_es_proveedor', { p_cedula: cedula, p_nota: nota }, 'No se pudo marcar el emisor.', resultadoDe)
}
export function quitarNoEsProveedor(cedula: string, nota: string) {
  return rpc('fe_emisor_destino_quitar', { p_cedula: cedula, p_nota: nota }, 'No se pudo quitar la marca.', resultadoDe)
}
export interface EmisorNoProveedor { cedula: string; nombre: string | null; nota: string | null; en: string | null }
export function leerEmisoresNoProveedor(raw: unknown): EmisorNoProveedor[] {
  return (Array.isArray(raw) ? raw : []).map((x): EmisorNoProveedor | null => {
    const o = resultadoDe(x)
    const cedula = t(o.cedula)
    return cedula ? { cedula, nombre: t(o.nombre), nota: t(o.nota), en: t(o.en) } : null
  }).filter((x): x is EmisorNoProveedor => x !== null)
}
/** Emisores marcados «no es proveedor» (vigentes), para deshacer. Owner y contador. */
export function getEmisoresNoProveedor(): Promise<Resultado<EmisorNoProveedor[]>> {
  return rpc('fe_emisores_no_proveedor', {}, 'No se pudo leer qué emisores están marcados.', leerEmisoresNoProveedor)
}
