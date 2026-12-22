/**
 * El pozo de un turno de propinas, para las pantallas que solo lo muestran (Inicio, resúmenes y reporte del mes). SOLO LECTURA.
 *
 *  · Turno cerrado: el total GUARDADO al cerrar (`pool_total_crc`, mig 051), que es lo que se repartió. No se recalcula.
 *  · Turno abierto (o uno viejo sin total guardado): `calcTurno`, el cálculo de Propinas (sagrado: se usa, no se copia), con lo
 *    cargado hasta ahora: efectivo + barra + la propina electrónica de cada persona de sala. Lo individual de quien trabaja
 *    en la barra (por su rol o porque cubre ese puesto) no entra, y los dólares van con el tipo de cambio del turno.
 *
 * Antes cada pantalla sumaba solo efectivo y barra: desde junio, con la propina por tarjeta cargada a cada salonero, eso es
 * una parte chica del pozo.
 */
import type { UserRole } from '../types/database'
import { calcTurno, type DraftLine } from './tipCalculations'

export interface TurnoPozo {
  id: string
  status: string
  pool_total_crc: number | null
  pool_efectivo_crc: number | null
  pool_efectivo_usd: number | null
  pool_barra_crc: number | null
  pool_barra_electronico_crc: number | null
  exchange_rate: number | null
}
export interface EntradaPozo {
  /** El puesto que cubrió en el turno; null = el suyo. */
  covered_role: string | null
  /** El rol de la persona. null = quien mira no puede verla: la RLS le oculta al contador los empleados dados de baja. */
  rol: string | null
  tip_amount_crc: number | null
  tip_amount_usd: number | null
}

/** Sin total guardado hacen falta las propinas de cada persona. */
export const faltanEntradas = (t: TurnoPozo): boolean => t.status !== 'closed' || t.pool_total_crc === null

/** Tira error si una propina no se puede ubicar en sala o barra: cada rol vería un pozo distinto sin saberlo. */
export function pozoTurno(t: TurnoPozo, entradas: readonly EntradaPozo[]): number {
  if (!faltanEntradas(t)) return Number(t.pool_total_crc)
  if (entradas.some(e => !e.covered_role && !e.rol && (e.tip_amount_crc || e.tip_amount_usd))) {
    throw new Error('Propinas: hay una propina de alguien cuyo puesto no se puede leer')
  }
  const lineas = entradas.map((e, i): DraftLine => ({
    employeeId: String(i), employeeName: '', role: (e.covered_role ?? e.rol ?? '') as UserRole, active: true, hours: 0,
    propina_crc: e.tip_amount_crc ?? 0, propina_usd: e.tip_amount_usd ?? 0, pts_rol: 0, pts_val: 0, take_home: 0,
  }))
  return calcTurno(lineas, t.pool_efectivo_crc ?? 0, t.pool_efectivo_usd ?? 0,
    (t.pool_barra_crc ?? 0) + (t.pool_barra_electronico_crc ?? 0), t.exchange_rate ?? 640).totals.totalPool
}
