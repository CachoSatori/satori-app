// ── «Los mismos días» de un mes contra otro: la regla única de los dos reportes mensuales ──
//
// La usan `ventas/ReporteMensual.tsx` («🖨 Reporte») y `resumen/ReporteMensual.tsx` (`/reporte-mensual`).
//   · Mes en curso: del 1 al último día CON ventas, contra los mismos días del otro mes. Si el otro es más
//     corto (30 o 31 de marzo contra febrero), llega hasta su último día.
//   · Mes cerrado: mes entero contra mes entero (30 días contra 31 inclusive).
//   · Mes sin ventas todavía (el día 1 antes de abrir): `null`, no hay qué comparar (nunca −100 %).
// Puro: el único reloj es `todayCR()` (hora de Costa Rica), y solo como valor por defecto.
import { todayCR } from '../../shared/utils'
import { nombreMes } from './aLaFecha'
import type { Rango } from './periodos'
import { daysInMonth } from './ventasUtils'

export interface MismosDias { actual: Rango; base: Rango }

const hastaDia = (ym: string, dia: number): Rango => ({ desde: `${ym}-01`, hasta: `${ym}-${String(dia).padStart(2, '0')}` })

/** El mes anterior a `ym` (enero → diciembre del año anterior). */
export function mesAnteriorDe(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

/** Qué días se comparan de `ym` y de `ymBase`. `dias` = los días con ventas de `ym`. */
export function mismosDias(ym: string, ymBase: string, dias: readonly { fecha: string }[], hoy: string = todayCR()): MismosDias | null {
  if (dias.length === 0) return null
  const cerrado = ym < hoy.slice(0, 7)
  const corte = cerrado ? daysInMonth(ym) : Math.max(...dias.map(d => Number(d.fecha.slice(8, 10))))
  return {
    actual: hastaDia(ym, corte),
    base: hastaDia(ymBase, cerrado ? daysInMonth(ymBase) : Math.min(corte, daysInMonth(ymBase))),
  }
}

/** Venta neta de los días que caen en `r`. */
export const netaEnRango = (dias: readonly { fecha: string; ventaNeta: number }[], r: Rango | undefined): number =>
  r ? dias.filter(d => d.fecha >= r.desde && d.fecha <= r.hasta).reduce((s, d) => s + d.ventaNeta, 0) : 0

/** «1 al 22 de diciembre» y «1 al 22 de noviembre»; con el año en los dos si no son del mismo. */
export function rotulosMismosDias({ actual, base }: MismosDias): { actual: string; base: string } {
  const conAnio = actual.desde.slice(0, 4) !== base.desde.slice(0, 4)
  const rotulo = (r: Rango) => {
    const [y, m, d] = r.hasta.split('-').map(Number)
    return `${d === 1 ? '1' : `1 al ${d}`} de ${nombreMes(m)}${conAnio ? ` de ${y}` : ''}`
  }
  return { actual: rotulo(actual), base: rotulo(base) }
}

/** «1 al 22 de diciembre contra 1 al 22 de noviembre». */
export function textoMismosDias(c: MismosDias): string {
  const r = rotulosMismosDias(c)
  return `${r.actual} contra ${r.base}`
}
