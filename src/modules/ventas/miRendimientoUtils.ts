/**
 * miRendimientoUtils — lógica PURA y testeable para la "casa del empleado"
 * (Mi Rendimiento). NO toca esquema ni sagrados; solo agrega/filtra datos que
 * ya existen (ventas por salonero desde los XLS + propinas cobradas del pool).
 *
 * Todo null-safe (lección del hotfix del buscador): cualquier fecha, campo o
 * mapa puede venir vacío/NULL sin reventar.
 */
import type { DiasMap, ProductMap } from '../../shared/types/ventas'
import { aggSalonero, aggGeneral, dayOfWeek } from './ventasUtils'

// ── Date helpers (TZ-safe, mismo patrón T12:00:00 que el resto del módulo) ──
export function addDays(dateStr: string, n: number): string {
  if (!dateStr) return ''
  const d = new Date(dateStr + 'T12:00:00')
  if (isNaN(d.getTime())) return ''
  d.setDate(d.getDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Lunes (ISO) de la semana que contiene `dateStr`. */
export function mondayOf(dateStr: string): string {
  if (!dateStr) return ''
  const d = new Date(dateStr + 'T12:00:00')
  if (isNaN(d.getTime())) return ''
  const dow = d.getDay()                 // 0=Dom … 6=Sáb
  return addDays(dateStr, -(dow === 0 ? 6 : dow - 1))
}

// ── Período global ───────────────────────────────────────────
export type PeriodKind = 'hoy' | 'semana' | 'mes' | 'rango'

export interface Period {
  kind:  PeriodKind
  from:  string   // YYYY-MM-DD inclusive
  to:    string   // YYYY-MM-DD inclusive
  label: string
}

const MONTHS_LONG = ['Enero','Febrero','Marzo','Abril','Mayo','Junio',
  'Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre']

/**
 * Resuelve el período global a un rango [from,to] concreto.
 * Reemplaza el fijo-60-días: gobierna TODAS las sub-vistas.
 * `today` se inyecta (todayCR) para que sea pura/testeable.
 */
export function resolvePeriod(
  kind: PeriodKind,
  today: string,
  custom?: { from?: string | null; to?: string | null },
): Period {
  const t = today || ''
  switch (kind) {
    case 'hoy':
      return { kind, from: t, to: t, label: 'Hoy' }
    case 'semana': {
      const from = mondayOf(t)
      return { kind, from, to: t, label: 'Esta semana' }
    }
    case 'mes': {
      const from = t ? t.slice(0, 7) + '-01' : ''
      return { kind, from, to: t, label: 'Este mes' }
    }
    case 'rango': {
      // Null-safe: si falta un extremo, se usa el otro (o hoy). Se ordena.
      let from = custom?.from || custom?.to || t
      let to   = custom?.to   || custom?.from || t
      if (from && to && from > to) { const tmp = from; from = to; to = tmp }
      return { kind, from, to, label: `${from} → ${to}` }
    }
    default:
      return { kind: 'hoy', from: t, to: t, label: 'Hoy' }
  }
}

/** Fechas activas dentro del período (inclusive). Null-safe ante fechas vacías. */
export function datesInPeriod(allDates: string[] | null | undefined, p: Period): string[] {
  if (!allDates || !p) return []
  const { from, to } = p
  return allDates.filter(d => !!d && (!from || d >= from) && (!to || d <= to))
}

/**
 * Última fecha ≤ `today` en `dates` donde `name` trabajó (aggSalonero(...).days > 0).
 * '' si no trabajó ningún día. Sirve para que "Hoy" caiga al último día real cuando
 * el empleado aún no tiene turno cargado hoy. Null-safe (lista/fechas/nombre vacíos).
 */
export function lastWorkedDate(
  name: string,
  dates: string[] | null | undefined,
  dias: DiasMap,
  pm: ProductMap,
  today: string,
): string {
  if (!name || !dates) return ''
  // De mayor a menor: la primera fecha con turno trabajado es la respuesta.
  const candidates = dates
    .filter(d => !!d && (!today || d <= today))
    .sort((a, b) => b.localeCompare(a))
  for (const d of candidates) {
    if (aggSalonero(name, [d], dias, pm).days > 0) return d
  }
  return ''
}

/**
 * Serie diaria de Prom/PAX del empleado, del primer día trabajado hasta `today`.
 * Un punto por día TRABAJADO (aggSalonero(name,[d]).days > 0), ordenado ascendente.
 * [] si nunca trabajó. Null-safe (name/dates/dias vacíos). El "primer día trabajado"
 * es el primer elemento del array. Alimenta el gráfico de línea de la pestaña Semana.
 */
export function dailyPromPaxSeries(
  name: string,
  dates: string[] | null | undefined,
  dias: DiasMap,
  pm: ProductMap,
  today: string,
): { date: string; promPax: number }[] {
  if (!name || !dates) return []
  const out: { date: string; promPax: number }[] = []
  const sorted = dates
    .filter(d => !!d && (!today || d <= today))
    .sort((a, b) => a.localeCompare(b))
  for (const d of sorted) {
    const agg = aggSalonero(name, [d], dias, pm)
    if (agg.days > 0) out.push({ date: d, promPax: agg.promPax })
  }
  return out
}

/**
 * Promedio móvil TRAILING de `values` con ventana `window` (línea de tendencia).
 * Para cada índice i promedia los últimos min(window, i+1) valores (i-window+1 … i).
 * Ignora valores no finitos. Null-safe: lista vacía/nula → []; window ≤ 0 → copia.
 */
export function movingAverage(values: number[] | null | undefined, window: number): number[] {
  if (!values || values.length === 0) return []
  if (!window || window <= 0) return [...values]
  const out: number[] = []
  for (let i = 0; i < values.length; i++) {
    const start = Math.max(0, i - window + 1)
    let sum = 0, cnt = 0
    for (let j = start; j <= i; j++) {
      const v = values[j]
      if (typeof v === 'number' && isFinite(v)) { sum += v; cnt++ }
    }
    out.push(cnt > 0 ? sum / cnt : 0)
  }
  return out
}

// ── Agregación por día de la semana (yo vs resto del restaurante) ──
export interface DowStat {
  days:    number
  total:   number
  pax:     number
  promPax: number
  bebPax:  number
  ratioCB: number
}

export interface DowRow {
  dow:  number   // 0=Dom … 6=Sáb
  days: number   // días TRABAJADOS por el empleado en ese día de semana
  mine: DowStat  // el empleado
  rest: DowStat  // el restaurante (general) en esos mismos días
}

function emptyStat(): DowStat {
  return { days: 0, total: 0, pax: 0, promPax: 0, bebPax: 0, ratioCB: 0 }
}

/**
 * Desglosa las ventas del empleado por día de la semana sobre `dates`.
 * Devuelve SIEMPRE 7 filas (dow 0..6) — la UI decide cuáles mostrar.
 * `mine` = el empleado; `rest` = el general del restaurante en esos días
 * (mismo benchmark que usa el resto de Mi Rendimiento: "vs general").
 */
export function dowBreakdown(
  name: string,
  dates: string[] | null | undefined,
  dias: DiasMap,
  pm: ProductMap,
): DowRow[] {
  // Agrupar fechas por día de semana (null-safe)
  const byDow: Record<number, string[]> = { 0:[],1:[],2:[],3:[],4:[],5:[],6:[] }
  for (const d of (dates ?? [])) {
    if (!d) continue
    const dow = dayOfWeek(d)
    if (dow >= 0 && dow <= 6) byDow[dow].push(d)
  }

  const rows: DowRow[] = []
  for (let dow = 0; dow <= 6; dow++) {
    const ds = byDow[dow]
    if (!name || ds.length === 0) {
      rows.push({ dow, days: 0, mine: emptyStat(), rest: emptyStat() })
      continue
    }
    const s = aggSalonero(name, ds, dias, pm)
    const g = aggGeneral(ds, dias, pm)
    rows.push({
      dow,
      days: s.days,
      mine: {
        days:    s.days,
        total:   s.total,
        pax:     s.pax,
        promPax: s.promPax,
        bebPax:  s.bebPax,
        ratioCB: s.ratioCB,
      },
      rest: {
        days:    ds.length,
        total:   g.total,
        pax:     g.pax,
        promPax: g.promPax,
        bebPax:  g.bebPax,
        ratioCB: g.ratioCB,
      },
    })
  }
  return rows
}

/** Índice del día de semana con mejor Prom/PAX del empleado (días>0). -1 si ninguno. */
export function bestDowIndex(rows: DowRow[] | null | undefined): number {
  if (!rows || rows.length === 0) return -1
  let best = -1, bestVal = -Infinity
  for (const r of rows) {
    if (r.days > 0 && r.mine.promPax > bestVal) { bestVal = r.mine.promPax; best = r.dow }
  }
  return best
}

// ── ICP electrónico (Índice de Conversión de Propina) ────────
// El numerador es la propina ELECTRÓNICA GENERADA por el empleado (tip_amount_crc +
// tip_amount_usd×TC) — lo que registra al lado de sus horas —, NO el reparto del pool
// (payout_crc). En un sistema pooled el payout mide take-home, no eficiencia de propina;
// lo generado sí. Read-only/agregación (no toca la matemática del pool, sagrado intacto).

// Propina electrónica generada por UNA fila, en CRC. USD×TC con el TC de la sesión.
// Null-safe: tip_amount_* y exchange_rate pueden venir 0/NULL.
export function electronicTipCrc(row: { tip_amount_crc?: number | null; tip_amount_usd?: number | null; exchange_rate?: number | null } | null | undefined): number {
  if (!row) return 0
  const crc  = row.tip_amount_crc ?? 0
  const usd  = row.tip_amount_usd ?? 0
  const rate = row.exchange_rate ?? 0
  const v = crc + usd * rate
  return isFinite(v) ? v : 0
}

// Σ propina electrónica generada sobre un conjunto de filas. Null-safe.
export function sumElectronicTips(
  rows: Array<{ tip_amount_crc?: number | null; tip_amount_usd?: number | null; exchange_rate?: number | null }> | null | undefined,
): number {
  if (!rows) return 0
  return rows.reduce((s, r) => s + electronicTipCrc(r), 0)
}

// ICP = numerador / ventas × 100. El numerador es propina electrónica GENERADA.
export function computeICP(propinaGenerada: number | null | undefined, ventas: number | null | undefined): number {
  const p = propinaGenerada ?? 0
  const v = ventas ?? 0
  if (!v || v <= 0 || isNaN(p) || isNaN(v)) return 0
  return (p / v) * 100
}

/**
 * El ICP del EQUIPO de un mes: Σ propina electrónica de todas las filas del mes / Σ ventas de
 * los saloneros (`aggGeneral`, sin caja). Es el benchmark de Mi Rendimiento y el «ICP
 * restaurante» de la pestaña ICP: una sola fórmula para que las dos pantallas den lo mismo.
 */
export function icpEquipoDelMes(
  filasDelMes: Array<{ tip_amount_crc?: number | null; tip_amount_usd?: number | null; exchange_rate?: number | null }>,
  monthDates: string[],
  dias: DiasMap,
  pm: ProductMap,
): { gen: number; ventas: number; icp: number } {
  const gen    = sumElectronicTips(filasDelMes)
  const ventas = aggGeneral(monthDates, dias, pm).total
  return { gen, ventas, icp: computeICP(gen, ventas) }
}

export interface IcpResult {
  mine: number   // ICP del empleado (%)
  team: number   // ICP del equipo/restaurante (%)
  diff: number   // mine - team (puntos porcentuales)
}

/**
 * ICP electrónico del empleado vs benchmark del equipo. Ambos numeradores son
 * propina electrónica GENERADA: Σ generado equipo / Σ ventas del restaurante.
 */
export function icpVsTeam(
  myGen: number | null | undefined,
  myVentas: number | null | undefined,
  teamGen: number | null | undefined,
  teamVentas: number | null | undefined,
): IcpResult {
  const mine = computeICP(myGen, myVentas)
  const team = computeICP(teamGen, teamVentas)
  return { mine, team, diff: mine - team }
}

// ── Navegación de meses (selector de Mis Propinas) ───────────
/** Suma `delta` meses a un 'YYYY-MM'. Null-safe. */
export function shiftMonth(ym: string, delta: number): string {
  if (!ym || ym.length < 7) return ym || ''
  const y = Number(ym.slice(0, 4))
  const m = Number(ym.slice(5, 7))
  if (isNaN(y) || isNaN(m)) return ym
  const total = y * 12 + (m - 1) + delta
  const ny = Math.floor(total / 12)
  const nm = (total % 12) + 1
  return `${ny}-${String(nm).padStart(2, '0')}`
}

export function monthLabelLong(ym: string): string {
  if (!ym || ym.length < 7) return ym || ''
  const [y, m] = ym.split('-')
  const idx = Number(m) - 1
  return `${MONTHS_LONG[idx] ?? m} ${y}`
}

/** Roles que leen las ventas del PoS de todo el equipo (mig 191). El resto ve solo lo suyo y el equipo agregado (192). */
export const ROLES_CON_EQUIPO: readonly string[] = ['owner', 'manager', 'contador']

/** Días de calendario de `desde` a `hasta` (YYYY-MM-DD), los dos incluidos. 1 si vienen al revés o vacíos. */
export function diasEntre(desde: string, hasta: string): number {
  const a = Date.parse(`${desde}T12:00:00Z`), b = Date.parse(`${hasta}T12:00:00Z`)
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return 1
  return Math.round((b - a) / 86_400_000) + 1
}

/**
 * El lugar en el ranking del período (mig 261). `pos`/`of` null = no llegó a la muestra mínima (`muestraMin` personas):
 * la pantalla muestra el aviso en vez de la posición.
 */
export interface RankingPeriodo { pos: number | null; of: number | null; muestraMin: number }

/**
 * Ranking por VENTA POR PERSONA (decisión del dueño 12-dic; antes, por venta total), la misma regla que la 261 en la
 * base: entran quienes tienen venta y llegan a `muestraMin` personas en el período; a igual venta por persona, el
 * empate favorece (1 + cuántos tienen MÁS). `null` si la persona no vendió en el período.
 */
export function rankingVentaPorPersona(
  nombre: string,
  aggs: readonly { nombre: string; total: number; pax: number; promPax: number }[],
  muestraMin: number,
): RankingPeriodo | null {
  const yo = aggs.find(a => a.nombre === nombre && a.total > 0)
  if (!yo) return null
  if (yo.pax < muestraMin || yo.pax <= 0) return { pos: null, of: null, muestraMin }
  const elegibles = aggs.filter(a => a.total > 0 && a.pax >= muestraMin && a.pax > 0)
  return { pos: 1 + elegibles.filter(a => a.nombre !== nombre && a.promPax > yo.promPax).length, of: elegibles.length, muestraMin }
}
