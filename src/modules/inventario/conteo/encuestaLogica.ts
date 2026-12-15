// Encuesta de ubicación (mig 269) · lógica pura: leer la lista, la respuesta de cada producto, el avance, el borrador en
// el aparato (para retomar donde quedó) y el resumen. Nada de acá aplica una ubicación: solo junta respuestas.
//
// Borrador en DOS lados: la base guarda cada «Aceptar» (borrador del aparato) y el aparato guarda lo mismo en
// localStorage, con la lista de lo que todavía no subió (sin señal). Al abrir, se juntan: lo que no subió manda sobre
// lo de la base; lo que ya no está en la lista (lo ubicaron mientras tanto) se cae.

import { esArea, type Area } from './conteoLogica'

/** «¿En qué presentación lo guardan?» (solo productos configurados en inv_encuesta_presentacion). */
export interface Presentacion { texto: string; otra: boolean }
export type Respuesta =
  | { tipo: 'lugar'; area: Area; lugares: string[]; presentacion?: Presentacion | null }
  | { tipo: 'no_se_usa' }
  | { tipo: 'no_se' }

export interface ProductoEncuesta {
  id: string; nombre: string; unidad: string; contenido: number | null; unidadBase: string | null
  /** Opciones de «¿En qué presentación lo guardan?»; null = este producto no pregunta. */
  presentaciones: string[] | null
}
export interface LugarEncuesta { id: string; nombre: string; area: Area }
export interface EmpleadoEncuesta { id: string; nombre: string }
export interface BorradorBase { productoId: string; respuesta: Respuesta; empleadoId: string | null }
export interface EncuestaUbicacion {
  local: string; area: Area
  productos: ProductoEncuesta[]; lugares: LugarEncuesta[]; empleados: EmpleadoEncuesta[]; borrador: BorradorBase[]
}

const obj = (d: unknown): Record<string, unknown> => (d && typeof d === 'object' && !Array.isArray(d) ? d as Record<string, unknown> : {})
const arr = (d: unknown): unknown[] => (Array.isArray(d) ? d : [])
const txt = (x: unknown): string => (typeof x === 'string' ? x : '')
const num = (x: unknown): number | null => { const n = typeof x === 'number' ? x : x == null ? NaN : Number(x); return Number.isFinite(n) ? n : null }

/** Lee una respuesta (de la base o del aparato). Lo que no cumple la regla de «una sola respuesta» no pasa. */
export function parsearRespuesta(d: unknown): Respuesta | null {
  const r = obj(d)
  if (r.tipo === 'no_se_usa' || r.no_se_usa === true) return { tipo: 'no_se_usa' }
  if (r.tipo === 'no_se' || r.no_se === true) return { tipo: 'no_se' }
  const lugares = [...new Set(arr(r.lugares).map(txt).filter(Boolean))]
  if (!esArea(r.area) || lugares.length === 0) return null
  const pres = obj(r.presentacion)
  const texto = typeof r.presentacion === 'string' ? r.presentacion.trim() : txt(pres.texto).trim()
  const otra = typeof r.presentacion === 'string' ? r.presentacion_otra === true : pres.otra === true
  return texto ? { tipo: 'lugar', area: r.area, lugares, presentacion: { texto, otra } } : { tipo: 'lugar', area: r.area, lugares }
}

/** Lista blanca de lo que manda inv_encuesta_ubicacion. null = ilegible. */
export function parsearEncuesta(d: unknown): EncuestaUbicacion | null {
  const r = obj(d)
  if (!esArea(r.area) || !txt(r.local)) return null
  return {
    local: txt(r.local), area: r.area,
    productos: arr(r.productos).map(x => { const p = obj(x); return { id: txt(p.id), nombre: txt(p.nombre), unidad: txt(p.unidad),
      contenido: num(p.contenido), unidadBase: txt(p.unidad_base) || null,
      presentaciones: Array.isArray(p.presentaciones) && p.presentaciones.length > 0 ? p.presentaciones.map(txt).filter(Boolean) : null } })
      .filter(p => p.id && p.nombre),
    lugares: arr(r.lugares).map(x => { const l = obj(x); return { id: txt(l.id), nombre: txt(l.nombre), area: l.area as Area } })
      .filter(l => l.id && esArea(l.area)),
    empleados: arr(r.empleados).map(x => { const e = obj(x); return { id: txt(e.id), nombre: txt(e.nombre) } }).filter(e => e.id),
    borrador: arr(r.borrador).flatMap(x => {
      const b = obj(x); const respuesta = parsearRespuesta(b)
      return txt(b.producto_id) && respuesta ? [{ productoId: txt(b.producto_id), respuesta, empleadoId: txt(b.empleado_id) || null }] : []
    }),
  }
}

// ── Presentación ────────────────────────────────────────────────────────────────────────────────────────────────────
const UNIDAD: Record<string, string> = {
  g: 'gramos', ud: 'unidad', botella: 'botella', paquete: 'paquete', litro: 'litro', galon: 'galón', cubeta: 'cubeta', orden: 'orden',
}
const BASE: Record<string, string> = { g: 'g', ml: 'ml', ud: 'unidades' }
/** «botella · 750 ml», «paquete · 12 unidades», «gramos». */
export function presentacion(p: Pick<ProductoEncuesta, 'unidad' | 'contenido' | 'unidadBase'>): string {
  const u = UNIDAD[p.unidad] ?? p.unidad
  if (p.contenido === null || !p.unidadBase || p.unidad === 'g') return u
  const c = Number.isInteger(p.contenido) ? String(p.contenido) : p.contenido.toLocaleString('es-CR')
  return `${u} · ${c} ${BASE[p.unidadBase] ?? p.unidadBase}`
}

// ── Estado de la encuesta en el aparato ─────────────────────────────────────────────────────────────────────────────
export interface EstadoEncuesta {
  empleadoId: string | null
  respuestas: Record<string, Respuesta>
  /** Respondidos que todavía no subieron a la base (sin señal). */
  sinSubir: string[]
}
export const ESTADO_VACIO: EstadoEncuesta = { empleadoId: null, respuestas: {}, sinSubir: [] }

/** Junta el borrador de la base con el del aparato. Solo quedan productos de la lista; lo sin subir manda. */
export function juntar(enc: EncuestaUbicacion, local: EstadoEncuesta | null): EstadoEncuesta {
  const enLista = new Set(enc.productos.map(p => p.id))
  const respuestas: Record<string, Respuesta> = {}
  for (const b of enc.borrador) if (enLista.has(b.productoId)) respuestas[b.productoId] = b.respuesta
  const sinSubir: string[] = []
  for (const id of local?.sinSubir ?? []) {
    const r = local?.respuestas[id]
    if (r && enLista.has(id)) { respuestas[id] = r; sinSubir.push(id) }
  }
  const empleados = new Set(enc.empleados.map(e => e.id))
  const candidato = local?.empleadoId ?? enc.borrador.find(b => b.empleadoId)?.empleadoId ?? null
  return { empleadoId: candidato && empleados.has(candidato) ? candidato : null, respuestas, sinSubir }
}

/** Dónde retomar: el primer producto sin responder; si están todos, el resumen (= productos.length). */
export function primeroSinResponder(productos: readonly ProductoEncuesta[], respuestas: Record<string, Respuesta>): number {
  const i = productos.findIndex(p => !respuestas[p.id])
  return i === -1 ? productos.length : i
}

/** «12 de 40»: la posición que se está mirando (1..n) y el total. */
export const textoAvance = (i: number, total: number): string => `${Math.min(i + 1, total)} de ${total}`

export interface Resumen { ubicados: number; noSeUsa: number; noSe: number; sinResponder: number }
export function resumir(productos: readonly ProductoEncuesta[], respuestas: Record<string, Respuesta>): Resumen {
  const r: Resumen = { ubicados: 0, noSeUsa: 0, noSe: 0, sinResponder: 0 }
  for (const p of productos) {
    const x = respuestas[p.id]
    if (!x) r.sinResponder++
    else if (x.tipo === 'lugar') r.ubicados++
    else if (x.tipo === 'no_se_usa') r.noSeUsa++
    else r.noSe++
  }
  return r
}

/** Texto corto de una respuesta para el resumen: «Barra · Estante + Heladera», «No lo usamos», «No sé». */
export function textoRespuesta(r: Respuesta | undefined, lugares: readonly LugarEncuesta[]): string {
  if (!r) return 'Sin responder'
  if (r.tipo === 'no_se_usa') return 'No lo usamos'
  if (r.tipo === 'no_se') return 'No sé'
  const nombres = r.lugares.map(id => lugares.find(l => l.id === id)?.nombre).filter(Boolean)
  const pres = r.presentacion ? ` · ${r.presentacion.texto}` : ''
  return `${r.area === 'barra' ? 'Barra' : 'Cocina'} · ${nombres.join(' + ') || '¿?'}${pres}`
}

/** ¿La respuesta con lugares está completa? Si el producto pregunta presentación, hace falta una (u «Otra» con texto). */
export function presentacionLista(p: Pick<ProductoEncuesta, 'presentaciones'>, pres: Presentacion | null | undefined): boolean {
  if (!p.presentaciones) return !pres
  if (!pres || !pres.texto.trim()) return false
  return pres.otra ? pres.texto.trim().length <= 60 : p.presentaciones.includes(pres.texto)
}

// ── Guardado en el aparato ──────────────────────────────────────────────────────────────────────────────────────────
const clave = (local: string, area: Area) => `inv.encuesta.ubicacion:${local}:${area}`
export function leerEstadoLocal(local: string, area: Area): EstadoEncuesta | null {
  try {
    const v = globalThis.localStorage?.getItem(clave(local, area))
    if (!v) return null
    const o = obj(JSON.parse(v))
    const respuestas: Record<string, Respuesta> = {}
    for (const [k, x] of Object.entries(obj(o.respuestas))) { const r = parsearRespuesta(x); if (r) respuestas[k] = r }
    return { empleadoId: txt(o.empleadoId) || null, respuestas, sinSubir: arr(o.sinSubir).map(txt).filter(id => !!respuestas[id]) }
  } catch { return null }
}
export function guardarEstadoLocal(local: string, area: Area, e: EstadoEncuesta): boolean {
  try { globalThis.localStorage?.setItem(clave(local, area), JSON.stringify(e)); return true } catch { return false }
}
export function borrarEstadoLocal(local: string, area: Area): void {
  try { globalThis.localStorage?.removeItem(clave(local, area)) } catch { /* nada */ }
}

/** `#encuesta` en el link abre la encuesta directo (link para mandarle al jefe). */
export const pideEncuesta = (hash: string): boolean => /^#encuesta(?:[-:/](barra|cocina))?$/i.test(hash.trim())
export const areaDelLink = (hash: string): Area | null => {
  const m = /^#encuesta[-:/](barra|cocina)$/i.exec(hash.trim())
  return m ? (m[1].toLowerCase() as Area) : null
}
