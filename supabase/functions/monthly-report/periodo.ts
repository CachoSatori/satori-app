// ─────────────────────────────────────────────────────────────────────────────────────────────
//  Período del reporte — qué rango se reporta, contra qué se compara y cómo se titula el correo.
//
//  Decisión del dueño (15-dic-2026; reemplaza la del 16-nov de «1 al 14»): los correos quincenales cubren
//  QUINCENAS REALES, en hora CR:
//    · Q1 (`q1`): del 1 al 15.
//    · Q2 (`q2`): del 16 al último día del mes (28, 29, 30 o 31; febrero bisiesto incluido).
//  Cada una se compara con la MISMA quincena del mes anterior (Q2 de diciembre vs Q2 de noviembre). Como la Q2
//  tiene de 13 a 16 días, la variación del correo de ventas de una quincena se mide por PROMEDIO POR DÍA
//  (plantilla.ts), no por el total.
//  El mensual (día 1) sigue mandando el mes anterior completo, comparado con el mes previo.
//
//  Cómo lo distingue la Edge: por parámetros EXPLÍCITOS del body:
//    · `periodo: "mes" | "quincena"` (sin parámetro = "mes", como siempre: cron del día 1 y botón de Admin);
//    · `quincena?: "q1" | "q2"` y `month?: "YYYY-MM"` (solo con periodo "quincena").
//  Sin `quincena` ni `month`: la ÚLTIMA QUINCENA COMPLETA en CR (día 16–fin → Q1 del mes en curso; día 1–15 → Q2
//  del mes anterior). Así UN solo cron (jobid 4, días 1 y 16 a las 02:00 CR, body {"periodo":"quincena"})
//  manda la quincena recién cerrada, y un re-intento tardío (el 2 o el 17) manda la misma.
//  Con `month` sin `quincena`: la última quincena completa de ESE mes. Con `quincena` sin `month`: la última
//  completa de ese número. Una quincena que todavía no terminó en CR → 400 `quincena_incompleta`.
//
//  Todo puro (sin red ni reloj propio): `ahora` entra como parámetro, así se prueba.
// ─────────────────────────────────────────────────────────────────────────────────────────────

import { rangoMes, diasDelMes, mesAnterior, mesActualCR, mesPorDefectoCR, type RangoMes } from './fechas.ts'

export type Periodo = 'mes' | 'quincena'
export type NumeroQuincena = 'q1' | 'q2'

/** Último día (inclusive) de la 1.ª quincena; la 2.ª va del 16 al último día real del mes. */
export const ULTIMO_DIA_Q1 = 15

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

const CR_OFFSET_MS = 6 * 60 * 60 * 1000
const dos = (n: number) => String(n).padStart(2, '0')

/** Día del mes en Costa Rica (UTC-6 fijo) para un instante. */
export function diaActualCR(ahora: Date): number {
  return new Date(ahora.getTime() - CR_OFFSET_MS).getUTCDate()
}

/** Rango de una quincena: Q1 = `YYYY-MM-01` … `YYYY-MM-15`; Q2 = `YYYY-MM-16` … último día real. */
export function rangoQuincena(ym: string, q: NumeroQuincena): RangoMes {
  const ultimo = diasDelMes(ym) // valida el formato (tira si es inválido)
  return q === 'q1'
    ? { desde: `${ym}-01`, hasta: `${ym}-${dos(ULTIMO_DIA_Q1)}` }
    : { desde: `${ym}-${dos(ULTIMO_DIA_Q1 + 1)}`, hasta: `${ym}-${dos(ultimo)}` }
}

/** Días de calendario de un rango `YYYY-MM-DD` del mismo mes (ambos inclusive). */
export function diasDelRango(r: RangoMes): number {
  return Number(r.hasta.slice(8, 10)) - Number(r.desde.slice(8, 10)) + 1
}

/** ¿La quincena `q` de `ym` ya terminó en CR? Q1: mes pasado o mes en curso desde el 16. Q2: solo meses pasados. */
export function quincenaCompleta(ym: string, q: NumeroQuincena, ahora: Date): boolean {
  const actual = mesActualCR(ahora)
  if (ym < actual) return true
  return ym === actual && q === 'q1' && diaActualCR(ahora) > ULTIMO_DIA_Q1
}

/** Última quincena completa en CR: del 16 a fin de mes → Q1 del mes en curso; del 1 al 15 → Q2 del mes anterior. */
export function quincenaPorDefectoCR(ahora: Date): { ym: string; q: NumeroQuincena } {
  const actual = mesActualCR(ahora)
  return diaActualCR(ahora) > ULTIMO_DIA_Q1 ? { ym: actual, q: 'q1' } : { ym: mesAnterior(actual), q: 'q2' }
}

/** «1.ª quincena (1–15)» · «2.ª quincena (16–31)» (el último día real del mes). */
export function nombreQuincena(ym: string, q: NumeroQuincena): string {
  const r = rangoQuincena(ym, q)
  return `${q === 'q1' ? '1.ª' : '2.ª'} quincena (${Number(r.desde.slice(8, 10))}–${Number(r.hasta.slice(8, 10))})`
}

/** Nombre del mes en minúscula + año: «noviembre de 2026». */
export function mesLargo(ym: string): string {
  const [y, m] = ym.split('-')
  return `${MESES[Number(m) - 1]} de ${y}`
}

export interface PlanReporte {
  periodo: Periodo
  /** Solo en periodo «quincena». */
  quincena?: NumeroQuincena
  ym: string
  rango: RangoMes
  /** Días de calendario del período y del comparado (Q2 de 13 a 16; mes de 28 a 31). */
  dias: number
  diasComparado: number
  /** Mismo período del mes anterior (para «vs …»). */
  rangoComparado: RangoMes
  /** «Reporte mensual de octubre de 2026» · «Reporte 2.ª quincena (16–30) de noviembre de 2026». */
  titulo: string
  /** Etiqueta corta para encabezado y pie: «octubre de 2026» · «1.ª quincena (1–15) de diciembre de 2026». */
  etiqueta: string
  /** Texto de la comparación: «vs mes anterior (septiembre)» · «vs 2.ª quincena (16–31) de octubre»; en enero, con el año
   *  («vs 1.ª quincena (1–15) de diciembre de 2026»). */
  comparacion: string
  asuntoVentas: string
  asuntoPropinas: string
}

export function planReporte(periodo: 'mes', ym: string): PlanReporte
export function planReporte(periodo: 'quincena', ym: string, q: NumeroQuincena): PlanReporte
export function planReporte(periodo: Periodo, ym: string, q?: NumeroQuincena): PlanReporte {
  const prev = mesAnterior(ym)
  // (16-dic, menor de #556) Enero se compara con diciembre del AÑO ANTERIOR: ahí la comparación lleva el año
  // («vs mes anterior (diciembre de 2026)»), para que no se lea como diciembre del año del reporte.
  const mesPrev = prev.slice(0, 4) === ym.slice(0, 4) ? MESES[Number(prev.slice(5, 7)) - 1] : mesLargo(prev)
  if (periodo === 'quincena') {
    const nq = q ?? 'q1'
    const rango = rangoQuincena(ym, nq)
    const rangoComparado = rangoQuincena(prev, nq)
    const etiqueta = `${nombreQuincena(ym, nq)} de ${mesLargo(ym)}`
    const titulo = `Reporte ${etiqueta}`
    return {
      periodo, quincena: nq, ym, rango, rangoComparado,
      dias: diasDelRango(rango), diasComparado: diasDelRango(rangoComparado),
      titulo, etiqueta,
      comparacion: `vs ${nombreQuincena(prev, nq)} de ${mesPrev}`,
      asuntoVentas: `📈 Satori — Ventas · ${titulo}`,
      asuntoPropinas: `💰 Satori — Propinas · ${titulo}`,
    }
  }
  const rango = rangoMes(ym), rangoComparado = rangoMes(prev)
  const titulo = `Reporte mensual de ${mesLargo(ym)}`
  return {
    periodo, ym, rango, rangoComparado,
    dias: diasDelRango(rango), diasComparado: diasDelRango(rangoComparado),
    titulo,
    etiqueta: mesLargo(ym),
    comparacion: `vs mes anterior (${mesPrev})`,
    asuntoVentas: `📈 Satori — Ventas · ${titulo}`,
    asuntoPropinas: `💰 Satori — Propinas · ${titulo}`,
  }
}

export type ResultadoPeriodo =
  | { ok: true; plan: PlanReporte }
  | { ok: false; code: 'periodo' | 'quincena' | 'quincena_incompleta'; error: string }

const vacio = (v: unknown) => v === undefined || v === null || v === ''

/**
 * Elige el período a partir del body ya validado en `month` (`ym` = '' si no vino).
 * `periodo` ausente/nulo/vacío = 'mes' (comportamiento de siempre: cron del 1 y botón de Admin).
 * `quincena` ('q1' | 'q2') solo vale con periodo 'quincena'.
 */
export function elegirPeriodo(periodoBody: unknown, ym: string, ahora: Date, quincenaBody?: unknown): ResultadoPeriodo {
  const p = vacio(periodoBody) ? 'mes' : periodoBody
  if (p !== 'mes' && p !== 'quincena') return { ok: false, code: 'periodo', error: 'Período inválido (mes o quincena)' }
  if (!vacio(quincenaBody) && quincenaBody !== 'q1' && quincenaBody !== 'q2') {
    return { ok: false, code: 'quincena', error: 'Quincena inválida (q1 o q2)' }
  }
  if (p === 'mes') {
    if (!vacio(quincenaBody)) return { ok: false, code: 'quincena', error: 'La quincena va solo con periodo «quincena»' }
    return { ok: true, plan: planReporte('mes', ym || mesPorDefectoCR(ahora)) }
  }
  let mes: string, q: NumeroQuincena
  if (vacio(quincenaBody)) {
    if (!ym) ({ ym: mes, q } = quincenaPorDefectoCR(ahora))
    else { mes = ym; q = quincenaCompleta(ym, 'q2', ahora) ? 'q2' : 'q1' }   // la última completa de ese mes
  } else {
    q = quincenaBody as NumeroQuincena
    if (ym) mes = ym
    else {   // la última completa con ese número
      const actual = mesActualCR(ahora)
      mes = quincenaCompleta(actual, q, ahora) ? actual : mesAnterior(actual)
    }
  }
  if (!quincenaCompleta(mes, q, ahora)) {
    return { ok: false, code: 'quincena_incompleta', error: 'Esa quincena todavía no terminó' }
  }
  return { ok: true, plan: planReporte('quincena', mes, q) }
}
