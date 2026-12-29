// Mig 332 · Qué se cuenta y cada cuánto. Lógica pura, sin red ni DOM.
//   · Sin nada guardado, un producto es semanal (lo de siempre).
//   · `ahora` es lo que rige hoy; `proxima`, lo último decidido que todavía no rige. En la lista manda la última decisión.
import { fechaLarga } from './conteoLogica'

export const FRECUENCIAS = ['semanal', 'mensual', 'nunca'] as const
export type Frecuencia = typeof FRECUENCIAS[number]
export const FRECUENCIA_TEXTO: Record<Frecuencia, string> = { semanal: 'Semanal', mensual: 'Mensual', nunca: 'No se cuenta' }
export const FRECUENCIA_CUANDO: Record<Frecuencia, string> = { semanal: 'cada lunes y el día 1', mensual: 'solo el día 1', nunca: 'ningún día' }

export interface Decision { frecuencia: Frecuencia; desde: string; motivo: string; en: string; por: string }
export interface FrecuenciaProducto { ahora: Decision | null; proxima: Decision | null }
export interface Frecuencias { puedeCambiar: boolean; productos: ReadonlyMap<string, FrecuenciaProducto> }
export interface Fijado { cambiados: number; yaEstaban: number; desde: { fecha: string; productos: number }[] }

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {})
const txt = (x: unknown): string => (typeof x === 'string' ? x : '')
const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0)
const esFrecuencia = (x: unknown): x is Frecuencia => FRECUENCIAS.includes(x as Frecuencia)

function decision(x: unknown): Decision | null {
  const o = obj(x)
  return esFrecuencia(o.frecuencia) ? { frecuencia: o.frecuencia, desde: txt(o.desde), motivo: txt(o.motivo), en: txt(o.en), por: txt(o.por) } : null
}

export function parsearFrecuencias(d: unknown): Frecuencias {
  const o = obj(d)
  const productos = new Map<string, FrecuenciaProducto>()
  for (const x of Array.isArray(o.productos) ? o.productos : []) {
    const p = obj(x)
    if (txt(p.producto_id)) productos.set(txt(p.producto_id), { ahora: decision(p.ahora), proxima: decision(p.proxima) })
  }
  return { puedeCambiar: o.puede_cambiar === true, productos }
}

export function parsearFijado(d: unknown): Fijado {
  const o = obj(d)
  return { cambiados: num(o.cambiados), yaEstaban: num(o.ya_estaban),
    desde: (Array.isArray(o.desde) ? o.desde : []).map(x => ({ fecha: txt(obj(x).fecha), productos: num(obj(x).productos) })).filter(x => x.fecha) }
}

/** La última decisión: lo que viene, si hay; si no, lo que rige. */
export const decididaDe = (f: FrecuenciaProducto | undefined): Frecuencia => (f?.proxima ?? f?.ahora)?.frecuencia ?? 'semanal'

/** «Desde el viernes 1 de enero; hasta entonces, semanal». Vacío si ya rige. */
export function textoProxima(f: FrecuenciaProducto | undefined): string {
  if (!f?.proxima) return ''
  return `Desde el ${diaTexto(f.proxima.desde)}; hasta entonces, ${FRECUENCIA_TEXTO[f.ahora?.frecuencia ?? 'semanal'].toLowerCase()}`
}

/** «viernes 1 de enero»: para el medio de una frase. */
export const diaTexto = (iso: string): string => { const t = fechaLarga(iso); return t.charAt(0).toLowerCase() + t.slice(1) }

/** «1-ene»: al lado del nombre de la frecuencia. */
export const diaCorto = (iso: string): string => {
  const [, m, d] = iso.split('-').map(Number)
  return `${d}-${['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'set', 'oct', 'nov', 'dic'][m - 1] ?? ''}`
}

/** Parte 1: nadie lee la regla todavía. Sale fijo y después de guardar, para que nadie le avise a cocina antes de tiempo. Se saca con la tablet nueva (parte 4). */
export const AVISO_SIGUE_TODO = 'Todavía hay que contar todo: la tablet lo sigue pidiendo.'
export const AVISO_ANOTADO = `${AVISO_SIGUE_TODO} «Se cuenta» por ahora solo queda anotado; el stock y el consumo tampoco cambian.`

const cuantos = (n: number) => (n === 1 ? '1 producto' : `${n} productos`)

/** Lo que se dice después de guardar. Con varios locales, uno detrás del otro. */
export function textoFijado(frecuencia: Frecuencia, partes: readonly Fijado[]): string {
  const cambiados = partes.reduce((s, p) => s + p.cambiados, 0)
  const ya = partes.reduce((s, p) => s + p.yaEstaban, 0)
  const nombre = `«${FRECUENCIA_TEXTO[frecuencia]}»`
  if (cambiados === 0) return `Nada que cambiar: ${ya === 1 ? 'ya estaba' : `los ${ya} ya estaban`} en ${nombre}. ${AVISO_SIGUE_TODO}`
  const fechas = new Map<string, number>()
  for (const d of partes.flatMap(p => p.desde)) fechas.set(d.fecha, (fechas.get(d.fecha) ?? 0) + d.productos)
  const orden = [...fechas].sort(([a], [b]) => a.localeCompare(b))
  const cuando = orden.length === 1 ? `desde el ${diaTexto(orden[0][0])}`
    : orden.map(([f, n]) => `${n} desde el ${diaTexto(f)}`).join(' y ')
  return `Listo, quedó anotado: ${cuantos(cambiados)} en ${nombre}, ${cuando}.${ya > 0 ? ` ${ya === 1 ? '1 ya estaba' : `${ya} ya estaban`} así.` : ''} ${AVISO_SIGUE_TODO}`
}

export const MOTIVO_MIN = 3
export const MOTIVO_MAX = 200
export const motivoValido = (m: string): boolean => { const n = [...m.trim()].length; return n >= MOTIVO_MIN && n <= MOTIVO_MAX }
