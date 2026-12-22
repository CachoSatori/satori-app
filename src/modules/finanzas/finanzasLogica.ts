// Finanzas (P&L) · qué se muestra y de qué color. Lógica pura: no calcula el real ni el presupuesto (eso es `shared/api/finance`).
import type { FinanceAccount, FinanceCell } from '../../shared/api/finance'

export const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'] as const
const PRIMER_ANIO = 2023
export const VERDE = '#4a7c59', ROJO = '#c23b22', GRIS = '#6b6250'

/** Años para elegir: del actual (hoy de Costa Rica, AAAA-MM-DD) hasta 2023. El 1-ene aparece solo el año nuevo. */
export function aniosDisponibles(hoyCR: string): number[] {
  const actual = Math.max(Number(hoyCR.slice(0, 4)), PRIMER_ANIO)
  return Array.from({ length: actual - PRIMER_ANIO + 1 }, (_, i) => actual - i)
}

/** «Año 2026» · «Dic 2026» (mes 0 = todo el año). */
export const periodoTexto = (year: number, month: number): string => (month === 0 ? `Año ${year}` : `${MESES[month - 1]} ${year}`)

/** Meses del período que ya empezaron, según el día de Costa Rica. Vacío = el período todavía no empezó. */
export function mesesEmpezados(year: number, month: number, hoyCR: string): number[] {
  const [a, m] = hoyCR.split('-').map(Number)
  const tope = year < a ? 12 : year > a ? 0 : m
  return (month === 0 ? Array.from({ length: 12 }, (_, i) => i + 1) : [month]).filter(x => x <= tope)
}

/** ¿El período todavía corre? Entonces el real llega hasta hoy y el presupuesto es del período completo: no se comparan. */
export function periodoEnCurso(year: number, month: number, hoyCR: string): boolean {
  const [a, m] = hoyCR.split('-').map(Number)
  return year === a && (month === 0 || month === m)
}

/** «Presupuesto»; si el período corre, «Presupuesto del año completo» o «del mes completo». */
export const rotuloPresupuesto = (year: number, month: number, hoyCR: string): string =>
  (periodoEnCurso(year, month, hoyCR) ? `Presupuesto del ${month === 0 ? 'año' : 'mes'} completo` : 'Presupuesto')

/** Rótulo del real: si el período todavía corre, dice hasta qué día llega («Real al 21-dic»). */
export function rotuloReal(year: number, month: number, hoyCR: string): string {
  const [, m, d] = hoyCR.split('-').map(Number)
  return periodoEnCurso(year, month, hoyCR) ? `Real al ${d}-${MESES[m - 1].toLowerCase()}` : 'Real'
}

/** Color de la variación (real − presupuesto): vender de más es bueno; gastar de más, malo. Sin sección conocida, neutro. */
export function colorVariacion(section: string | null, variacion: number): string {
  if (variacion === 0) return GRIS
  if (section === 'income') return variacion > 0 ? VERDE : ROJO
  if (section === 'cogs' || section === 'expenses') return variacion > 0 ? ROJO : VERDE
  return GRIS
}

type Montos = Readonly<Record<string, number>>
/** Lo propio de la cuenta más lo de todas sus hijas. Un encabezado también puede tener monto propio (la caja usa la 7100). */
export function valorConHijas(id: string, hijasDe: Readonly<Record<string, readonly FinanceAccount[]>>, montos: Montos): number {
  return (hijasDe[id] ?? []).reduce((s, h) => s + valorConHijas(h.id, hijasDe, montos), montos[id] ?? 0)
}
/** Total de la sección: lo propio de cada cuenta, una sola vez, sea hoja o encabezado. */
export const totalSeccion = (accounts: readonly FinanceAccount[], section: string, montos: Montos): number =>
  accounts.reduce((s, a) => s + (a.section === section ? montos[a.id] ?? 0 : 0), 0)

export interface GastoSinReal { cuenta: FinanceAccount; desde: number }
/**
 * Cuentas de costo o gasto con presupuesto y sin real en algún mes ya empezado del período. Mientras haya una, la utilidad real
 * saldría más alta de lo que es: no se muestra. `desde` = el primer mes al que le falta.
 */
export function gastosSinReal(accounts: readonly FinanceAccount[], budget: readonly FinanceCell[], actuals: readonly FinanceCell[],
  meses: readonly number[]): GastoSinReal[] {
  const clave = (c: { account_id: string; month: number }) => `${c.account_id}|${c.month}`
  const conMonto = (cells: readonly FinanceCell[]) => new Set(cells.filter(c => Number(c.amount)).map(clave))
  const bud = conMonto(budget), act = conMonto(actuals)
  return accounts.filter(a => a.section === 'cogs' || a.section === 'expenses').flatMap(cuenta => {
    const desde = meses.find(month => { const k = clave({ account_id: cuenta.id, month }); return bud.has(k) && !act.has(k) })
    return desde === undefined ? [] : [{ cuenta, desde }]
  })
}
