// (24-dic) UNA cuenta de «cuánto entró y cuánto salió» en Caja, compartida por Movimientos y Resumen. Resumen sumaba solo lo
// que tenía turno: las ventas y los ajustes del Cierre del día se guardan sin turno y quedaban afuera casi todos los ingresos.
// El día de un movimiento es `diaDelMovimiento` (el del turno; sin turno, el día de Costa Rica en que se registró).
// No suman: rechazados, traspasos (incluye el retiro de dueños a banco) y asientos de apertura. Los pendientes sí. Dólares aparte.
import type { CashMovement, CreditApplication, MovementType } from '../../shared/types/database'
import { formatDate, MOVEMENT_LABELS } from './cashUtils'
import { isAperturaAjuste, sumaEnEgresos } from './egresoPeriodo'
import { esPostCorte, fechaOperativa, SUBCAT_AJUSTE_CIERRE, SUBCAT_VENTAS_CIERRE } from './cierrePozo'

export interface Monto { crc: number; usd: number }

export const sumaEnIngresos = (m: CashMovement): boolean =>
  m.movement_type === 'ingreso' && m.status !== 'rechazado' && !isAperturaAjuste(m)

// Al céntimo: con decimales sueltos, la misma suma en otro orden puede dar x,4999… o x,5, y cada pantalla ordena distinto: ₡1 de diferencia.
const centimos = (n: number) => Math.round(n * 100) / 100
export function sumar(movs: CashMovement[]): Monto {
  let crc = 0, usd = 0
  for (const m of movs) { crc += m.amount_crc || 0; usd += m.amount_usd || 0 }
  return { crc: centimos(crc), usd: centimos(usd) }
}

export function cuentaPeriodo(movs: CashMovement[]): { ingresos: Monto; egresos: Monto; resultado: Monto } {
  const ingresos = sumar(movs.filter(sumaEnIngresos)), egresos = sumar(movs.filter(sumaEnEgresos))
  return { ingresos, egresos, resultado: { crc: centimos(ingresos.crc - egresos.crc), usd: centimos(ingresos.usd - egresos.usd) } }
}

export function pendientesDe(movs: CashMovement[]): Monto & { cantidad: number } {
  const p = movs.filter(m => m.status === 'pendiente')
  return { ...sumar(p), cantidad: p.length }
}

/** Agrupa por nombre y ordena de mayor a menor en ₡. Suma todo, también los ₡ negativos (vuelto de un cobro en dólares). */
export function agrupar(movs: CashMovement[], nombre: (m: CashMovement) => string): (Monto & { nombre: string; cantidad: number })[] {
  const grupos = new Map<string, CashMovement[]>()
  for (const m of movs) {
    const g = grupos.get(nombre(m))
    if (g) g.push(m); else grupos.set(nombre(m), [m])
  }
  return [...grupos].map(([n, ms]) => ({ nombre: n, cantidad: ms.length, ...sumar(ms) }))
    .sort((a, b) => b.crc - a.crc || b.usd - a.usd || a.nombre.localeCompare(b.nombre))
}

/** Lo que se ve en Movimientos y no suma en ninguno de los dos totales, con su nombre. */
export const noSuman = (movs: CashMovement[]) =>
  agrupar(movs.filter(m => !sumaEnIngresos(m) && !sumaEnEgresos(m)), m =>
    m.status === 'rechazado' ? 'Rechazados'
      : isAperturaAjuste(m) ? 'Apertura de caja'
        : `Traspaso · ${m.subcategory?.trim() || 'sin dirección'}`)

/** Cierres del día sellados en otro mes (pasada la medianoche o días después): sus ventas cuentan en el mes del sello. */
export function cierresSelladosEnOtroMes(filas: { m: CashMovement; mes: string }[]): { dia: string; mes: string }[] {
  const r = new Map<string, string>()
  for (const { m, mes } of filas) {
    if (m.subcategory !== SUBCAT_VENTAS_CIERRE && m.subcategory !== SUBCAT_AJUSTE_CIERRE) continue
    const dia = fechaOperativa(m, new Map())
    if (dia.slice(0, 7) !== mes) r.set(dia, mes)
  }
  return [...r].map(([dia, mes]) => ({ dia, mes })).sort((a, b) => a.dia.localeCompare(b.dia))
}

/** Primer cierre que guardó las ventas ya sin las propinas pagadas. Los del 1 al 6-jun las guardaron completas (medido en prod). */
export const VENTAS_SIN_PROPINAS_DESDE = '2026-06-28'

/**
 * Del 28-jun al corte del pozo, el Cierre del día guardó las ventas YA sin las propinas pagadas, y esas propinas son además un
 * egreso: quedan restadas dos veces. Se ve en el mes en que cuenta el cierre: los del 28 y 29-jun se sellaron en julio, así que
 * es todo de julio (9,0 % de sus egresos, medido en prod). Es del dato viejo y pasa igual en Movimientos: no se corrige, se avisa.
 */
export const conVentasSinPropinas = (movs: CashMovement[]): boolean => movs.some(m => {
  if (m.subcategory !== SUBCAT_VENTAS_CIERRE) return false
  const dia = fechaOperativa(m, new Map())
  return dia >= VENTAS_SIN_PROPINAS_DESDE && !esPostCorte(dia)
})

// ── Lo que Caja → Resumen y el Reporte mensual dicen con las mismas palabras ──
const MN = ['', 'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']
export const nombreMesCorto = (ym: string): string => `${MN[Number(ym.slice(5, 7))]} ${ym.slice(0, 4)}`

export const categoriaDe = (m: CashMovement): string =>
  m.subcategory?.trim() || `${MOVEMENT_LABELS[m.movement_type as MovementType] ?? m.movement_type} · sin categoría`

export const QUE_ES_RESULTADO = '«Resultado» es el efectivo y el banco de Caja, con los pagos pendientes ya restados y sin las ventas con tarjeta: '
  + 'no es la utilidad del negocio (esa está en Finanzas).'
export const AVISO_VENTAS_SIN_PROPINAS = 'Del 28/06 al 21/07/2026 las ventas del cierre se guardaron ya sin las propinas pagadas, y esas propinas '
  + 'también están en los egresos: en esos días se restan dos veces.'

/** Los cierres sellados en otro mes que tocan a `ym` (en el que quedaron sus ventas o en el que faltan), un texto por mes del sello. */
export function avisosCierresCorridos(filas: { m: CashMovement; mes: string }[], ym: string): { mes: string; texto: string }[] {
  const r = new Map<string, string[]>()
  for (const { dia, mes } of cierresSelladosEnOtroMes(filas))
    if (mes === ym || dia.startsWith(ym)) r.set(mes, [...(r.get(mes) ?? []), formatDate(dia)])
  return [...r].map(([mes, dias]) => ({ mes, texto:
    `${dias.length === 1 ? `El cierre del ${dias[0]} se selló` : `Los cierres del ${dias.join(', ')} se sellaron`} en ${nombreMesCorto(mes)}: `
    + 'sus ventas cuentan en ese mes, igual que en Movimientos.' }))
}

/** Parte de los egresos que se cubrió con saldo a favor: la factura queda por su total y el crédito le baja lo que se transfiere. */
export function cubiertoConSaldoAFavor(movs: CashMovement[], aplicaciones: Pick<CreditApplication, 'applied_to_movement_id' | 'amount_applied' | 'reversed'>[]): number {
  const aplicado = new Map<string, number>()
  for (const a of aplicaciones) if (!a.reversed && a.applied_to_movement_id)
    aplicado.set(a.applied_to_movement_id, (aplicado.get(a.applied_to_movement_id) ?? 0) + (a.amount_applied || 0))
  return movs.filter(sumaEnEgresos).reduce((s, m) => s + (aplicado.get(m.id) ?? 0), 0)
}
