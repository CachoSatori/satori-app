/**
 * R3 — ayudantes puros para leer celdas de planilla (Grilla). Sin base, sin archivos.
 */
import type { Grilla } from './tipos'

/** Texto de comparación: sin acentos, minúsculas, espacios simples. «Almíbar  Simple» → «almibar simple». */
export function clave(texto: unknown): string {
  return String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

/** Texto limpio o null si la celda está vacía. */
export function texto(v: unknown): string | null {
  if (v == null || v instanceof Date) return v instanceof Date ? v.toISOString().slice(0, 10) : null
  const t = String(v).replace(/\s+/g, ' ').trim()
  return t === '' ? null : t
}

const FRACCION: Readonly<Record<string, number>> = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3 }

/**
 * Cantidad de una celda. Número finito > 0 ⇒ ese número. Texto: «45», «2,5», «1 ½», «1 1/2», «½», «3/4».
 * Una FECHA nunca es cantidad (la planilla vuelve «1/2» una fecha): null. Cualquier otra cosa: null (nunca se adivina).
 */
export function cantidad(v: unknown): number | null {
  if (v instanceof Date) return null
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : null
  if (typeof v !== 'string') return null
  const t = v.trim()
  let m = /^(\d+(?:[.,]\d+)?)$/.exec(t)
  if (m) return positivo(Number(m[1].replace(',', '.')))
  m = /^(?:(\d+)\s+)?([½¼¾⅓⅔])$/.exec(t)
  if (m) return positivo((m[1] ? Number(m[1]) : 0) + FRACCION[m[2]])
  m = /^(?:(\d+)\s+)?(\d+)\/(\d+)$/.exec(t)
  if (m && Number(m[3]) > 0) return positivo((m[1] ? Number(m[1]) : 0) + Number(m[2]) / Number(m[3]))
  return null
}

function positivo(n: number): number | null {
  return Number.isFinite(n) && n > 0 ? n : null
}

/** Valor de la celda (fila, col) con índices desde 0; fuera de rango = undefined. */
export function celda(g: Grilla, fila: number, col: number): unknown {
  return g[fila]?.[col]
}

/** Primera fila (desde `desde`) cuya columna `col` dice exactamente `etiqueta` (comparando con `clave`). -1 si no. */
export function buscarFila(g: Grilla, col: number, etiqueta: string, desde = 0): number {
  const k = clave(etiqueta)
  for (let f = desde; f < g.length; f++) if (clave(celda(g, f, col)) === k) return f
  return -1
}

/** Primera fila cuya columna `col` EMPIEZA con `prefijo`. -1 si no. */
export function buscarFilaPrefijo(g: Grilla, col: number, prefijo: string, desde = 0): number {
  const k = clave(prefijo)
  for (let f = desde; f < g.length; f++) if (clave(celda(g, f, col)).startsWith(k)) return f
  return -1
}
