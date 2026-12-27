// ─────────────────────────────────────────────────────────────────────────────────────────────
//  Resumen de propinas de un período (correo de propinas de monthly-report) — PURO, sin red.
//
//  Es el cálculo que antes vivía dentro de `calcPropinas` (index.ts), movido TAL CUAL a una función pura
//  para poder calcular dos períodos con la misma lógica (la quincena y la misma quincena del mes anterior,
//  decisión del dueño 15-dic) y para probarlo contra el sagrado. index.ts solo lee las filas y llama acá.
//
//  El pozo de cada sesión es el GUARDADO al cerrar (`pool_total_crc`, regla 16 de ESTADO): lo que se repartió, lo mismo que
//  muestra la app. Solo si faltara, sale de `poolTotalSesion` (pool.ts), la réplica de calcTurno.totalPool del sagrado
//  `tipCalculations.ts`, atada al peso por pool.test.ts y, para la suma del período, por propinas.test.ts
//  (igualdad contra calcHistory). Este archivo NO cambia la fórmula del pozo: solo suma sesiones.
// ─────────────────────────────────────────────────────────────────────────────────────────────

import { poolTotalSesion, type PoolEntry } from './pool.ts'

export interface SesionFila {
  id: string
  /** El pozo guardado al cerrar el turno; null = no quedó guardado. */
  pool_total_crc: number | null
  pool_efectivo_crc: number | null
  pool_efectivo_usd: number | null
  pool_barra_crc: number | null
  pool_barra_electronico_crc: number | null
  exchange_rate: number | null
  shift_type: string
  session_date: string
}
export interface EntryFila {
  employee_id: string
  session_id: string
  payout_crc: number | null
  tip_amount_crc: number | null
  tip_amount_usd: number | null
  covered_role: string | null
}
export interface EmpleadoFila { id: string; full_name: string; role: string }

export interface EmpPropina {
  nombre: string; take: number; dias: number; rol: string; prom: number; constancia: number
}
export interface PropinasCalc {
  pool: number; barra: number; turnos: number
  amCount: number; pmCount: number; amPool: number; pmPool: number
  topProp: EmpPropina[]
  sectores: Array<{ rol: string; total: number; pct: number }>
  semanas: Array<{ sem: string; total: number; avg: number; count: number }>
  diasSem: Array<{ dia: string; avg: number; count: number }>
  /** Fechas `YYYY-MM-DD` (ordenadas, sin repetir) con al menos un turno cerrado: «días con registro». */
  fechasConRegistro: string[]
}

/** Lo que el correo quincenal necesita del período comparado: pozo, días con registro y total por sector. */
export interface ComparadoPropinas {
  pool: number
  dias: number
  sectores: Array<{ rol: string; total: number }>
}

export const PROPINAS_VACIO: PropinasCalc = {
  pool: 0, barra: 0, turnos: 0, amCount: 0, pmCount: 0, amPool: 0, pmPool: 0,
  topProp: [], sectores: [], semanas: [], diasSem: [], fechasConRegistro: [],
}

const DAYS_ES: Record<number, string> = { 0: 'Domingo', 1: 'Lunes', 2: 'Martes', 3: 'Miércoles', 4: 'Jueves', 5: 'Viernes', 6: 'Sábado' }

/**
 * Resumen del período a partir de las sesiones CERRADAS del rango, sus entries y los empleados.
 * El pozo es el guardado al cerrar; lo demás, la misma lógica del `calcPropinas` original.
 */
export function resumenPropinas(sesiones: readonly SesionFila[], entries: readonly EntryFila[], emps: readonly EmpleadoFila[]): PropinasCalc {
  if (!sesiones.length) return { ...PROPINAS_VACIO, topProp: [], sectores: [], semanas: [], diasSem: [], fechasConRegistro: [] }

  const empInfo: Record<string, { name: string; role: string }> = {}
  for (const e of emps) empInfo[e.id] = { name: e.full_name, role: e.role }

  // Rol EFECTIVO = covered_role ?? rol base (canónico, igual que calcHistory del sagrado).
  const entriesBySesion: Record<string, PoolEntry[]> = {}
  for (const e of entries) {
    const effectiveRole = e.covered_role ?? empInfo[e.employee_id]?.role ?? ''
    ;(entriesBySesion[e.session_id] ??= []).push({ role: effectiveRole, tip_amount_crc: e.tip_amount_crc, tip_amount_usd: e.tip_amount_usd })
  }

  let pool = 0, barra = 0, amCount = 0, pmCount = 0, amPool = 0, pmPool = 0
  const semMap: Record<string, number[]> = {}
  const dowMap: Record<string, number[]> = {}
  const fechas = new Set<string>()

  for (const s of sesiones) {
    // El guardado manda, también si es 0; sin guardado, el recálculo (nunca 0 por no estar).
    const p = s.pool_total_crc ?? poolTotalSesion(s, entriesBySesion[s.id] ?? [])
    pool += p; barra += (s.pool_barra_crc ?? 0) + (s.pool_barra_electronico_crc ?? 0)
    const isAM = s.shift_type === 'AM' || s.shift_type === 'Mediodía'
    if (isAM) { amCount++; amPool += p } else { pmCount++; pmPool += p }
    const dNum = Number(s.session_date.slice(8, 10))
    const sem = dNum <= 7 ? '1' : dNum <= 14 ? '2' : dNum <= 21 ? '3' : dNum <= 28 ? '4' : '5'
    if (!semMap[sem]) semMap[sem] = []; semMap[sem].push(p)
    const dow = DAYS_ES[new Date(s.session_date + 'T12:00:00').getDay()] ?? ''
    if (!dowMap[dow]) dowMap[dow] = []; dowMap[dow].push(p)
    fechas.add(s.session_date.slice(0, 10))
  }

  const empMap: Record<string, { take: number; dias: number; rol: string }> = {}
  for (const e of entries) {
    const info = empInfo[e.employee_id]
    if (!info) continue
    const k = info.name.toUpperCase().trim()
    if (!empMap[k]) empMap[k] = { take: 0, dias: 0, rol: info.role }
    empMap[k].take += e.payout_crc ?? 0
    empMap[k].dias++
  }

  // Sectores (por rol base; barback va con barra).
  const sectBruto: Record<string, number> = {}
  for (const e of Object.values(empMap)) {
    const sec = e.rol === 'barback' ? 'barman' : e.rol
    sectBruto[sec] = (sectBruto[sec] ?? 0) + e.take
  }

  const totalTurnos = sesiones.length
  const topProp = Object.entries(empMap)
    .map(([nombre, d]) => ({ nombre, ...d, prom: d.dias > 0 ? d.take / d.dias : 0, constancia: totalTurnos > 0 ? Math.round(d.dias / totalTurnos * 100) : 0 }))
    .sort((a, b) => b.take - a.take).slice(0, 8)
  const sectores = Object.entries(sectBruto)
    .map(([rol, total]) => ({ rol, total, pct: pool > 0 ? total / pool * 100 : 0 }))
    .sort((a, b) => b.total - a.total)
  const semanas = Object.entries(semMap).sort()
    .map(([sem, v]) => ({ sem, total: v.reduce((a, b) => a + b, 0), avg: Math.round(v.reduce((a, b) => a + b, 0) / v.length), count: v.length }))
  const diasSem = Object.entries(dowMap)
    .map(([dia, v]) => ({ dia, avg: Math.round(v.reduce((a, b) => a + b, 0) / v.length), count: v.length }))
    .sort((a, b) => b.avg - a.avg)

  return { pool, barra, turnos: totalTurnos, amCount, pmCount, amPool, pmPool, topProp, sectores, semanas, diasSem, fechasConRegistro: [...fechas].sort() }
}

/** Lo que se lleva el correo del período comparado (sin nombres ni montos por persona). */
export function comparadoDe(p: PropinasCalc): ComparadoPropinas {
  return { pool: p.pool, dias: p.fechasConRegistro.length, sectores: p.sectores.map(({ rol, total }) => ({ rol, total })) }
}
