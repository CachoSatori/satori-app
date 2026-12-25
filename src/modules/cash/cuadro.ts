// ¿Cuadró la caja? UNA regla para el Inicio, el Resumen diario y la lista de Caja → Resumen. Lee lo que dejó guardado el Cierre
// del día; no recalcula nada. Los dólares no tienen columna: salen del «Ajuste de cierre» que escribió ese mismo cierre.
// Mismas tolerancias y textos que el cartel del Cierre. Un dato que falta se dice: nunca «Cuadró» por no saber.
import type { CashCierreDia, CashMovement } from '../../shared/types/database'
import { SUBCAT_AJUSTE_CIERRE } from './cierrePozo'
import { overShortEstado, type OverShortEstado } from './cierreStats'
import { resumenDiferencia, textoDiferencia, type TonoDiferencia } from './textoDiferencia'

export interface FilaCierre { session_date: string; tipo: string; diferencia_crc: number | null; ajuste_tipo: string | null }
export interface FilaAjuste { movement_type: string; amount_usd: number | null }
export interface Cuadro {
  fecha: string
  estado: OverShortEstado | 'sin_dato'
  /** «Cuadró», «Faltaron ₡1.200», «Sobraron ₡800 y $ 2,00», «Sin dato». */
  titular: string
  /** La otra moneda cuando va en sentido contrario, o qué dato falta. */
  detalle: string | null
  tono: TonoDiferencia | null
}

export function cuadroDelCierre(c: FilaCierre, ajustes: readonly FilaAjuste[]): Cuadro {
  const { session_date: fecha, diferencia_crc: crc } = c
  if (crc === null || crc === undefined) return { fecha, estado: 'sin_dato', titular: 'Sin dato', detalle: 'el cierre no guardó la diferencia', tono: null }
  const usd = ajustes.reduce((s, a) => s + (a.movement_type === 'ingreso' ? 1 : -1) * (a.amount_usd || 0), 0)
  // Colones bien y el cierre guardó un ajuste: fue por dólares, y su movimiento ya no está.
  if (usd === 0 && c.ajuste_tipo && overShortEstado(crc) === 'cuadro') {
    const falta = c.ajuste_tipo === 'Faltante'
    return { fecha, estado: falta ? 'faltante' : 'sobrante', titular: falta ? 'Faltaron dólares' : 'Sobraron dólares', detalle: 'el monto ya no está en Movimientos', tono: falta ? 'laca' : 'oro' }
  }
  const r = resumenDiferencia(crc, usd === 0 ? null : usd, true)
  if (r.estado === 'cuadra') return { fecha, estado: 'cuadro', titular: 'Cuadró', detalle: null, tono: r.tono }
  const contraria = [textoDiferencia(crc, 'crc', true), textoDiferencia(usd, 'usd', true)].find(t => t.estado !== 'cuadra' && t.estado !== r.estado)
  return { fecha, estado: r.estado, titular: r.titular, detalle: contraria ? contraria.titular.toLowerCase() : null, tono: r.tono }
}

/** Con qué empieza la descripción del ajuste que escribió el cierre de ese día. */
export const inicioAjuste = (fecha: string) => `${SUBCAT_AJUSTE_CIERRE} ${fecha}`

export interface CierreOverShort extends Cuadro {
  diferencia_crc: number
  ajuste_tipo:    string
  ajuste_motivo:  string
}
export interface OverShortSummary {
  items:         CierreOverShort[]   // un ítem por cierre completo, más reciente primero
  total:         number
  nCuadraron:    number
  nDescuadraron: number
  nSinDato:      number
  sumaNeta:      number              // Σ diferencia en ₡, con signo (los dólares no se suman)
  sumaAbs:       number              // Σ |diferencia| en ₡
}

/** Sobrantes y faltantes de los cierres completos. `month`: 'YYYY-MM'; undefined o 'all' = todos. */
export function computeOverShort(cierres: readonly CashCierreDia[], movs: readonly CashMovement[], month?: string): OverShortSummary {
  const ajustes = movs.filter(m => m.subcategory === SUBCAT_AJUSTE_CIERRE)
  const items: CierreOverShort[] = cierres
    .filter(c => c.tipo === 'completo' && (!month || month === 'all' || c.session_date.startsWith(month)))
    .map(c => ({
      ...cuadroDelCierre(c, ajustes.filter(m => (m.description || '').startsWith(inicioAjuste(c.session_date)))),
      diferencia_crc: c.diferencia_crc ?? 0, ajuste_tipo: c.ajuste_tipo ?? '', ajuste_motivo: c.ajuste_motivo ?? '',
    }))
    .sort((a, b) => b.fecha.localeCompare(a.fecha))
  const cuantos = (f: (i: CierreOverShort) => boolean) => items.filter(f).length
  return {
    items, total: items.length,
    nCuadraron: cuantos(i => i.estado === 'cuadro'), nSinDato: cuantos(i => i.estado === 'sin_dato'),
    nDescuadraron: cuantos(i => i.estado === 'faltante' || i.estado === 'sobrante'),
    sumaNeta: items.reduce((s, i) => s + i.diferencia_crc, 0), sumaAbs: items.reduce((s, i) => s + Math.abs(i.diferencia_crc), 0),
  }
}
