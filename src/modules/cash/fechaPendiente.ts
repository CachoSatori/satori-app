// Fecha por defecto del Cierre del día y aviso de fecha (incidente 27/28-nov, decisión del dueño del 28-nov).
//
// Pasó: el restaurante cerró pasada la medianoche y la app tomó sola la fecha del calendario (28) en vez del día que
// faltaba cerrar (27): se abrió una Caja Diaria del 28 a la 01:10 y se selló un Mediodía del 28 que era del 27.
//
// Regla: el día con que arranca el Cierre del día es el MÁS VIEJO sin cierre «completo» del local (las mismas señales
// que la alerta de días sin cierre: `calcularAlertaCierres`, que reusa `diasPendientesDeCierre` del sagrado sin
// tocarlo); si no hay ninguno, el hoy de Costa Rica. Elegir, sellar o abrir con una fecha MÁS NUEVA que ese día pide
// confirmación. SOLO LECTURA: no calcula plata ni cambia qué se sella; solo la fecha que se propone y el aviso.
import type { CashCierreDia, CashMovement, CashSession } from '../../shared/types/database'
import { LOCAL_PRINCIPAL } from '../../shared/utils/ordenLocales'
import { calcularAlertaCierres, type AlertaCierres } from './diasSinCierre'

/** Local de la Caja mientras no haya selector (default de `location_id` en la 091). */
export const LOCAL_CAJA = LOCAL_PRINCIPAL

/** El local de una fila de caja. `location_id` viene en el `select('*')` (mig 091), pero no está en los tipos. */
export function localDe(fila: unknown): string {
  const l = (fila as { location_id?: string | null } | null)?.location_id
  return l || LOCAL_PRINCIPAL
}

/** Solo las filas del local (cierres, movimientos o turnos). Un local nunca ve los pendientes de otro. */
export function filasDelLocal<T>(filas: readonly T[], local: string): T[] {
  return filas.filter(f => localDe(f) === local)
}

/** La alerta de días sin cierre, calculada con las filas de UN local. */
export function alertaDelLocal(p: {
  hoy: string
  local: string
  corte?: string
  cierres: CashCierreDia[]
  movements: CashMovement[]
  sessions: CashSession[]
  jornadasConVentas?: readonly string[]
}): AlertaCierres {
  return calcularAlertaCierres({
    hoy: p.hoy,
    corte: p.corte,
    cierres: filasDelLocal(p.cierres, p.local),
    movements: filasDelLocal(p.movements, p.local),
    sessions: filasDelLocal(p.sessions, p.local),
    jornadasConVentas: p.jornadasConVentas,
  })
}

/** El día más viejo sin cierre completo (días de la alerta y turnos abiertos de días anteriores), o null. */
export function diaPendienteDeCierre(alerta: AlertaCierres): string | null {
  const fechas = [...alerta.dias.map(d => d.fecha), ...alerta.turnos.map(t => t.fecha)].filter(Boolean).sort()
  return fechas[0] ?? null
}

/** La fecha con que arranca el Cierre del día: la pedida (si no es futura), si no el pendiente, si no hoy. */
export function fechaInicialCierre(p: { hoy: string; pedida?: string; pendiente?: string | null }): string {
  if (p.pedida && p.pedida <= p.hoy) return p.pedida
  return p.pendiente && p.pendiente < p.hoy ? p.pendiente : p.hoy
}

/** ¿Hay que confirmar? Solo si la fecha es MÁS NUEVA que un día que sigue sin cerrar. */
export function pideConfirmarFecha(fecha: string, pendiente: string | null | undefined): pendiente is string {
  return !!pendiente && !!fecha && fecha > pendiente
}

/** Estado de la lectura de los cierres del local: hasta saber el pendiente no se muestra ni se sella nada (#390 I1/I2). */
export type EstadoPendiente = 'cargando' | 'listo' | 'error'

const ISO_DIA = /^\d{4}-\d{2}-\d{2}$/

/**
 * (28-nov, pedido del dueño) La fecha en que se está trabajando el Cierre del día, guardada en la URL
 * (`?fecha=AAAA-MM-DD&local=<local>`) para que un refresco, un sellado o volver de la Caja Diaria la mantengan.
 * Solo vale si es del MISMO local y no es futura; si no, null (arranca como siempre: pendiente u hoy).
 */
export function fechaDeTrabajo(params: URLSearchParams, local: string, hoy: string): string | null {
  const f = params.get('fecha')
  if (!f || !ISO_DIA.test(f) || f > hoy) return null
  return params.get('local') === local ? f : null
}

/** Clave de un «Sí, es el <fecha>» ya dado con <pendiente> sin cerrar: vale para ese par en la sesión. */
export function claveConfirmacion(pendiente: string, fecha: string): string {
  return `${pendiente}>${fecha}`
}

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'set', 'oct', 'nov', 'dic']

/** «2026-11-27» → «27-nov». Texto puro (sin Date: no depende de la zona del aparato). */
export function fechaCorta(iso: string): string {
  const [, m, d] = (iso || '').split('-').map(Number)
  if (!m || !d || m < 1 || m > 12) return iso
  return `${d}-${MESES[m - 1]}`
}
