// ── Mig 227 (ítem 42): editar un artículo, fusionar (gancho I17) y aceptar en lote con deshacer ─────────────────────
//
// Lógica pura de las pantallas (sin red). La base valida igual rol, local, nombre único y cada línea del lote
// (inv_producto_editar, inv_producto_reasignar, inv_lote_aceptar, inv_lote_deshacer).

import type { ItemAceptar } from './porFactura'
import { AREAS, CATEGORIAS } from './costos'

// ── Editar ────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Quién edita nombre y categoría (D6-bis: el manager solo completa vacíos; acá no hay vacíos). */
export const ROLES_EDITAR = ['owner', 'contador'] as const
export const puedeEditar = (rol: string) => (ROLES_EDITAR as readonly string[]).includes(rol)

export interface DatosEditables { nombre: string; area: string; categoria: string; inventariable: boolean }
/** Lo que se manda: null = no cambia (como la base). */
export interface CambiosEdicion { nombre: string | null; area: string | null; categoria: string | null; inventariable: boolean | null }

/** «  Vino   tinto » → «Vino tinto» (la misma normalización que la base). */
export const normalizarNombre = (s: string) => s.trim().replace(/\s+/g, ' ')

/**
 * Qué cambió y si se puede mandar. `otros`: nombres de los OTROS artículos del mismo local (activos o no), para avisar el
 * duplicado antes de ir a la base (la base lo vuelve a frenar).
 */
export function cambiosDeEdicion(actual: DatosEditables, nuevo: DatosEditables, otros: readonly string[]):
  { cambios: CambiosEdicion; hay: boolean; error: string | null } {
  const nombre = normalizarNombre(nuevo.nombre)
  const cambios: CambiosEdicion = {
    nombre: nombre !== actual.nombre ? nombre : null,
    area: nuevo.area !== actual.area ? nuevo.area : null,
    categoria: nuevo.categoria !== actual.categoria ? nuevo.categoria : null,
    inventariable: nuevo.inventariable !== actual.inventariable ? nuevo.inventariable : null,
  }
  const hay = Object.values(cambios).some(v => v !== null)
  let error: string | null = null
  if (nombre.length < 2 || nombre.length > 120) error = 'El nombre tiene que tener de 2 a 120 caracteres.'
  else if (cambios.nombre !== null && otros.some(o => normalizarNombre(o).toLowerCase() === nombre.toLowerCase()))
    error = 'Ya hay un producto con ese nombre en este local.'
  else if (!(AREAS as readonly string[]).includes(nuevo.area)) error = 'Elegí el área.'
  else if (!(CATEGORIAS as readonly string[]).includes(nuevo.categoria)) error = 'Elegí la categoría.'
  return { cambios, hay, error }
}

// ── Fusionar (inv_producto_reasignar) ────────────────────────────────────────────────────────────────────────────
/** I17: motivo por el que la base no deja fusionar el artículo (conteos o salidas vivas, PR 18); null si nada frena. */
export function frenoDeVista(d: unknown): string | null {
  const r = (d && typeof d === 'object' ? d : {}) as Record<string, unknown>
  return typeof r.freno === 'string' && r.freno.trim() ? r.freno.trim() : null
}

// ── Aceptar en lote ──────────────────────────────────────────────────────────────────────────────────────────────
export interface ItemLote {
  linea: number
  proveedor: string
  codigo: string | null
  cabys: string | null
  detalle: string | null
  unidad: string
  destino: 'producto' | 'cuenta' | 'nuevo'
  producto_id?: string
  factor?: number
  cuenta?: string
  nuevo?: { nombre: string; unidad: string; area: string; categoria: string; cuenta: string }
}

/**
 * Lo que está en pantalla, tal cual, para UNA llamada (`inv_lote_aceptar`): una línea por grupo (los renglones iguales
 * comparten la decisión), en el orden recibido. Todas del mismo local (una factura); si no, error y no se manda nada.
 */
export function armarLote(items: readonly ItemAceptar[]): { local: string; items: ItemLote[] } | { error: string } {
  if (items.length === 0) return { error: 'No hay líneas para aceptar.' }
  const local = items[0].linea.local
  if (items.some(it => it.linea.local !== local)) return { error: 'Las líneas son de locales distintos: aceptalas por factura.' }
  const vistos = new Set<string>()
  const out: ItemLote[] = []
  for (const it of items) {
    if (vistos.has(it.grupo)) continue
    vistos.add(it.grupo)
    const base = { linea: it.numero_linea, proveedor: it.linea.proveedor, codigo: it.linea.codigo, cabys: it.linea.cabys,
                   detalle: it.linea.detalle, unidad: it.linea.unidad }
    const d = it.decision
    if (d.tipo === 'producto') out.push({ ...base, destino: 'producto', producto_id: d.producto_id, factor: d.factor })
    else if (d.tipo === 'cuenta') out.push({ ...base, destino: 'cuenta', cuenta: d.cuenta })
    else out.push({ ...base, destino: 'nuevo', factor: d.factor,
                    nuevo: { nombre: d.nuevo.nombre.trim(), unidad: d.nuevo.unidad, area: d.nuevo.area, categoria: d.nuevo.categoria,
                             cuenta: d.nuevo.cuenta } })
  }
  if (out.length > 200) return { error: 'Son más de 200 líneas: aceptalas en partes.' }
  return { local, items: out }
}

const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0)

export interface ResultadoLote {
  /** 'aceptado' · 'ya_estaba' (reintento del mismo lote) · 'sin_cambios' (todo ya estaba así) */
  resultado: string
  id: string | null
  hechas: number
  yaEstaban: number
  creados: number
  reactivados: number
  aConfirmar: number
}
export function parsearLote(d: unknown): ResultadoLote {
  const r = (d && typeof d === 'object' ? d : {}) as Record<string, unknown>
  return {
    resultado: typeof r.resultado === 'string' ? r.resultado : '',
    id: typeof r.id === 'string' && r.id ? r.id : null,
    hechas: num(r.hechas), yaEstaban: num(r.ya_estaban), creados: num(r.creados), reactivados: num(r.reactivados),
    aConfirmar: num(r.a_confirmar),
  }
}
export function textoLote(r: ResultadoLote): string {
  if (r.resultado === 'sin_cambios') return 'Esas líneas ya estaban asociadas así: no cambió nada.'
  const partes = [`Listo: ${r.hechas} asociada(s) en un solo paso. Las facturas siguientes del mismo proveedor entran solas.`]
  if (r.creados + r.reactivados > 0) partes.push(`${r.creados + r.reactivados} artículo(s) nuevo(s).`)
  if (r.aConfirmar > 0) partes.push(`${r.aConfirmar} compra(s) quedaron «a confirmar».`)
  return partes.join(' ')
}

export interface ResultadoDeshacer {
  resultado: string
  deshechas: number
  /** líneas que NO se tocaron: cambiaron después (alguien usó «Cambiar») o su asociación anterior apunta a un inactivo */
  tocadas: { linea: number | null; motivo: string }[]
  desactivados: number
  quedanActivos: number
}
export function parsearDeshacer(d: unknown): ResultadoDeshacer {
  const r = (d && typeof d === 'object' ? d : {}) as Record<string, unknown>
  const tocadas = Array.isArray(r.tocadas) ? r.tocadas : []
  return {
    resultado: typeof r.resultado === 'string' ? r.resultado : '',
    deshechas: num(r.deshechas),
    tocadas: tocadas.map(t => {
      const x = (t && typeof t === 'object' ? t : {}) as Record<string, unknown>
      return { linea: Number.isFinite(Number(x.linea)) && x.linea !== null ? Number(x.linea) : null, motivo: typeof x.motivo === 'string' ? x.motivo : '' }
    }),
    desactivados: num(r.desactivados),
    quedanActivos: Array.isArray(r.quedan_activos) ? r.quedan_activos.length : 0,
  }
}
const MOTIVO: Record<string, string> = {
  cambio_despues: 'se cambió después',
  articulo_inactivo: 'su asociación anterior apunta a un artículo inactivo',
}
export function textoDeshacer(r: ResultadoDeshacer): string {
  if (r.resultado === 'ya_estaba') return 'Ese lote ya estaba deshecho.'
  const partes = [`Deshecho: ${r.deshechas} línea(s) volvieron a como estaban.`]
  if (r.tocadas.length > 0) {
    const lista = r.tocadas.map(t => `${t.linea !== null ? `línea ${t.linea}` : 'una línea'} (${MOTIVO[t.motivo] ?? t.motivo})`).join(', ')
    partes.push(`No se tocaron: ${lista}; quedan como están ahora.`)
  }
  if (r.desactivados > 0) partes.push(`${r.desactivados} artículo(s) creado(s) por el lote quedaron inactivos.`)
  if (r.quedanActivos > 0) partes.push(`${r.quedanActivos} artículo(s) creado(s) por el lote siguen activos porque otra asociación los usa.`)
  return partes.join(' ')
}

/** Identificador de la operación: el mismo en un reintento sin señal (la base no duplica). */
export function nuevoOp(): string {
  const c = globalThis.crypto
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  // respaldo sin crypto.randomUUID (navegadores viejos): v4 con Math.random, suficiente para idempotencia por usuario
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
    const r = Math.floor(Math.random() * 16)
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}
