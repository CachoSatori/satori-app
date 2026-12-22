/**
 * Descuentos del PoS sin registrar + descuento de empleado con QR (mig 284, decisiones del dueño 18-dic).
 *  · El aviso de Caja lee `pos_descuentos_cruce` (solo lectura): no toca el cierre ni sus números.
 *  · El descuento de empleado se registra contra un pedido con el QR propio del empleado (`SATORI-EMP:<token>`).
 * Toda escritura va por funciones SECURITY DEFINER; la tabla es solo inserción.
 */
import { supabase } from './supabase'
import { aClubError, nuevoOp, posParaServidor, type PosRef } from './club'
import { dateCR } from '../utils'

type PgError = { message: string; code?: string } | null
type RpcInvoke = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: PgError }>
const rpc = supabase.rpc?.bind(supabase) as unknown as RpcInvoke

async function llamar<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  let res: { data: unknown; error: PgError }
  try { res = await rpc(fn, args) } catch (e) { throw aClubError(e) }
  if (res.error) throw aClubError(res.error)
  return res.data as T
}

export type Banda = '10' | '15' | '30' | 'otro'
export interface DescuentoPos {
  ticket_id: string; numero_factura: string; jornada: string; hora: string; turno: 'manana' | 'noche'
  area: string | null; mesa: string | null; total_crc: number; descuento_crc: number; pct: number | null
  banda: Banda; tipo_probable: string; registrado: boolean; registro: string | null; registro_id: string | null
  registro_exacto: boolean | null
}
export interface ResumenBanda {
  banda: Banda; tickets: number; sin_registrar: number; descuento_crc: number; descuento_sin_registrar_crc: number
}

/** Cruce de los tickets con descuento del local (jornadas `desde`…`hasta`, AAAA-MM-DD). */
export const getDescuentosCruce = (local: string, desde: string, hasta: string, turno: 'manana' | 'noche' | null = null) =>
  llamar<DescuentoPos[]>('pos_descuentos_cruce', { p_location: local, p_desde: desde, p_hasta: hasta, p_turno: turno })
export const getDescuentosResumen = (local: string, desde: string, hasta: string) =>
  llamar<ResumenBanda[]>('pos_descuentos_resumen', { p_location: local, p_desde: desde, p_hasta: hasta })

/** Solo los que faltan registrar (lo que muestra el aviso de Caja). */
export const sinRegistrar = (filas: DescuentoPos[]) => filas.filter(f => !f.registrado && f.banda !== 'otro')
export const otrosSinRegistrar = (filas: DescuentoPos[]) => filas.filter(f => !f.registrado && f.banda === 'otro')

export const TIPO_BANDA: Record<Banda, string> = {
  '10': 'Tarjeta de referente', '15': 'Local Club', '30': 'Empleado', otro: 'Otro',
}

// ── QR del empleado ───────────────────────────────────────────────────────────────────────────
/** Texto fijo del QR del empleado. No es un link: escaneado con la cámara de un teléfono no abre nada. */
export const PREFIJO_QR_EMPLEADO = 'SATORI-EMP:'
const RE_QR_EMPLEADO = /^SATORI-EMP:([0-9a-f]{32})$/i
export const textoQrEmpleado = (token: string) => `${PREFIJO_QR_EMPLEADO}${token.toLowerCase()}`
/** El token si el texto leído es un QR de empleado; si no, null. */
export const tokenQrEmpleado = (texto: string | null | undefined): string | null => {
  const m = (texto ?? '').trim().match(RE_QR_EMPLEADO)
  return m ? m[1].toLowerCase() : null
}

export interface QrEmpleado { empleado_id: string; nombre: string; token: string | null }
/** Lo que ve la gerencia del QR de un empleado (ronda 2): si tiene uno vigente y desde cuándo. Nunca el token. */
export interface EstadoQr { empleado_id: string; nombre: string; vigente: boolean; desde: string | null }
export const getMiQr = () => llamar<QrEmpleado | null>('empleado_qr_mio', {})
export const renovarMiQr = () => llamar<QrEmpleado>('empleado_qr_renovar', {})
export const qrGerencia = (empleado: string, accion: 'estado' | 'renovar' | 'anular') =>
  llamar<EstadoQr>('empleado_qr_gerencia', { p_employee: empleado, p_accion: accion })
export const leerQrEmpleado = (token: string, local: string) =>
  llamar<{ empleado_id: string; nombre: string }>('empleado_qr_leer', { p_token: token, p_location: local })

// ── Registrar ─────────────────────────────────────────────────────────────────────────────────
export interface Registro { id: string; nombre?: string; repetido: boolean }
/** Descuento de empleado contra un ticket del aviso o un pedido del escáner; con el QR o elegido de la lista (con nota). */
export const registrarDescuentoEmpleado = (a: {
  local: string; ticket?: string | null; pos?: PosRef | null; token?: string | null; empleado?: string | null; nota?: string | null; op: string
}) => llamar<Registro>('pos_descuento_empleado_registrar', {
  p_location: a.local, p_ticket: a.ticket ?? null, p_pos: a.pos ? posParaServidor(a.pos) : null,
  p_token: a.token ?? null, p_employee: a.empleado ?? null, p_nota: a.nota ?? null, p_op: a.op,
})
/** Anota qué referente dio el descuento de un ticket del aviso (el socio va con `asignarFacturaSocio`). No da créditos ni toca el saldo. */
export const anotarDescuentoClub = (local: string, ticket: string, miembro: string, op: string, nota: string | null = null) =>
  llamar<Registro>('pos_descuento_club_anotar', { p_location: local, p_ticket: ticket, p_miembro: miembro, p_nota: nota, p_op: op })
/** Mig 306: un socio encontrado por nombre o por los últimos 4 del teléfono. `primera_vez` = su alta se activa con esto. */
export interface SocioCaja { id: string; nombre: string; ultimos4: string | null; primera_vez: boolean }
export const buscarSocioCaja = (local: string, q: string) =>
  llamar<SocioCaja[]>('club_socio_buscar_caja', { p_location: local, p_q: q })
/** Mig 306: asigna la factura a un socio. Es su visita de ese día; una sola por factura. */
export const asignarFacturaSocio = (local: string, ticket: string, miembro: string, op: string) =>
  llamar<{ visita_id: string; socio: string; repetida: boolean; primera_vez?: boolean }>('club_socio_asignar_factura',
    { p_location: local, p_ticket: ticket, p_miembro: miembro, p_op: op })
export { nuevoOp }

// ── Reportes ──────────────────────────────────────────────────────────────────────────────────
export interface FilaReporteEmpleado {
  employee_id: string; nombre: string; activo: boolean; usos: number; descuento_crc: number
  por_qr: number; por_lista: number; sin_factura: number
  /** Ronda 2: registrados por owner/manager sin QR (con nota). */
  por_gerencia: number
}
export interface DetalleEmpleado {
  id: string; jornada: string; hora: string; area: string | null; mesa: string | null; pct: number | null
  descuento_crc: number | null; via: 'qr' | 'lista' | 'gerencia'; nota: string | null; registrado_por: string | null; registrado_en: string
}
export interface MiDescuento { jornada: string; hora: string; pct: number | null; descuento_crc: number | null }
export const getReporteEmpleados = (mes: string, local: string) =>
  llamar<FilaReporteEmpleado[]>('pos_descuento_empleado_reporte', { p_mes: mes, p_location: local })
export const getDetalleEmpleado = (mes: string, local: string, empleado: string) =>
  llamar<DetalleEmpleado[]>('pos_descuento_empleado_detalle', { p_mes: mes, p_location: local, p_employee: empleado })
export const getMisDescuentos = (mes: string) => llamar<MiDescuento[]>('pos_descuento_mios', { p_mes: mes })

// ── Formato ───────────────────────────────────────────────────────────────────────────────────
export const colonesDesc = (n: number | null | undefined) => `₡${Math.round(Number(n ?? 0)).toLocaleString('de-DE')}`
export const horaDesc = (iso: string) =>
  new Date(iso).toLocaleTimeString('es-CR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Costa_Rica' })
export const mesaDesc = (area: string | null, mesa: string | null) =>
  mesa ? [area ? `Área ${area}` : null, `Mesa ${mesa}`].filter(Boolean).join(' · ') : 'Sin mesa'
/** «Hay 1 descuento del PoS sin registrar» / «Hay N descuentos…» */
export const textoAviso = (n: number) =>
  n === 1 ? 'Hay 1 descuento del PoS sin registrar' : `Hay ${n} descuentos del PoS sin registrar`

/** Jornada del PoS (como `_pos_jornada` de la 284): día CR de la hora menos 5 h. */
export const jornadaDe = (ahora: Date = new Date()) => dateCR(new Date(ahora.getTime() - 5 * 3600 * 1000))
/** El día anterior de una jornada AAAA-MM-DD. */
export const jornadaAnterior = (j: string) => {
  const d = new Date(`${j}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10)
}
