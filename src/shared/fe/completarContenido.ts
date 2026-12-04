/**
 * Contenido por unidad, PIEZA 4 (docs/specs/SPEC-contenido-por-unidad.md §4 y §6 fila 4): «Completar contenido». Lógica
 * PURA de la lista: lee la respuesta de `inv_contenido_pendientes` (mig 222), arma una fila por artículo con la propuesta
 * de la pieza 1 (`proponerContenido`), la ordena (§4.3), filtra los botones por rol (D6-bis) y traduce cada botón u
 * «Otro…» a lo que recibe `inv_producto_contenido` (base, contenido, origen). No escribe nada: la base valida rol, local,
 * forma y D6-bis de nuevo (42501 / 22023).
 *
 *  · D6-bis (ajuste del dueño del 3-dic, PASE-222 §1): owner y contador, todo; el manager de su local completa vacíos
 *    (sugerencia de la factura o del nombre, botones habituales, «Se usa por unidad», «Otro…») y deshace lo que él cargó;
 *    «No va en recetas» y corregir lo cargado por otro, solo owner y contador.
 *  · Solo artículos ACTIVOS de conteo sin contenido (lo filtra la base).
 *  · «Al revés» de la guarda (§4.2, última viñeta): si el contenido elegido contradice lo que dicen sus facturas de 90
 *    días, se avisa antes de guardar con la MISMA guarda (`guardaContenido`, hallazgo 312): ninguna comparación propia.
 */
import {
  baseDeUnidad, DIAS_LECTURAS, guardaContenido, proponerContenido, textoContenido,
  type ArticuloContenido, type BaseUso, type Boton, type LineaArticulo, type OrigenContenido, type PropuestaContenido,
} from './contenidoArticulo'
import { redondearBase } from './contenidoDelDetalle'
import { G_POR_KG, G_POR_LB, G_POR_OZ, ML_POR_L, ML_POR_OZ_LIQUIDA } from './conversiones'

// ── Lectura de la respuesta ───────────────────────────────────────────────────────────────────────────────────────
const num = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v)
  return null
}
const txt = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})

export interface LineaPendiente extends LineaArticulo {
  fe_comprobante_id: string | null
  numero_linea: number | null
}
export interface ArticuloPendiente {
  id: string
  location_id: string
  nombre: string
  unidad: string
  area: string
  categoria: string
  /** solo para ordenar (§4.3); la pantalla no lo muestra */
  monto_30d: number
  lineas: LineaPendiente[]
}
export interface Pendientes { hoy: string | null; rol: string | null; faltan: number; productos: ArticuloPendiente[] }

/** La respuesta de `inv_contenido_pendientes` sin inventar nada (lo que no es número, null; sin factor, la línea no se usa). */
export function parsearPendientes(d: unknown): Pendientes {
  const r = obj(d)
  const productos = arr(r.productos).map((x): ArticuloPendiente => {
    const p = obj(x)
    return {
      id: txt(p.id) ?? '', location_id: txt(p.location_id) ?? '', nombre: txt(p.nombre) ?? '', unidad: txt(p.unidad) ?? '',
      area: txt(p.area) ?? '', categoria: txt(p.categoria) ?? '', monto_30d: num(p.monto_30d) ?? 0,
      lineas: arr(p.lineas).map((y): LineaPendiente | null => {
        const l = obj(y)
        const factor = num(l.factor)
        const fecha = txt(l.fecha)
        if (factor === null || !fecha) return null
        return {
          fe_comprobante_id: txt(l.fe_comprobante_id), numero_linea: num(l.numero_linea), fecha: fecha.slice(0, 10),
          proveedor: txt(l.proveedor) ?? '', llave: txt(l.llave) ?? '', factor, detalle: txt(l.detalle), codigo: txt(l.codigo),
          unidad: txt(l.unidad), unidad_comercial: txt(l.unidad_comercial), cabys: txt(l.cabys),
        }
      }).filter((l): l is LineaPendiente => l !== null),
    }
  }).filter(p => p.id)
  return { hoy: txt(r.hoy), rol: txt(r.rol), faltan: num(r.faltan) ?? productos.length, productos }
}

// ── Permisos (D6-bis) ────────────────────────────────────────────────────────────────────────────────────────────
export const ROLES_COMPLETAR = ['owner', 'contador', 'manager'] as const
export const ROLES_CORREGIR = ['owner', 'contador'] as const
export const puedeCompletar = (rol: string | null | undefined) => (ROLES_COMPLETAR as readonly string[]).includes(rol ?? '')
/** Corregir un contenido ya cargado, quitarlo o marcar «No va en recetas»: owner y contador. */
export const puedeCorregir = (rol: string | null | undefined) => (ROLES_CORREGIR as readonly string[]).includes(rol ?? '')

/** Los botones que ve este rol (en el orden de la propuesta). El manager no ve «No va en recetas». */
export function botonesDeRol(botones: readonly Boton[], rol: string | null | undefined): Boton[] {
  if (!puedeCompletar(rol)) return []
  return botones.filter(b => b.accion !== 'no_va' || puedeCorregir(rol))
}

// ── Filas y orden (§4.3) ────────────────────────────────────────────────────────────────────────────────────────
/** §4.3: alimentos → bebidas sin alcohol → licores → vinos → cervezas → insumos (el mismo orden que la base). */
export const ORDEN_CATEGORIAS = ['alimentos', 'bebidas_sin_alcohol', 'licores', 'vinos', 'cervezas', 'insumos'] as const
const posCategoria = (c: string) => { const i = (ORDEN_CATEGORIAS as readonly string[]).indexOf(c); return i < 0 ? ORDEN_CATEGORIAS.length : i }

export interface FilaContenido {
  articulo: ArticuloPendiente
  propuesta: PropuestaContenido
  /** «de la factura del 2026-11-28 (hace 6 días)» · «del nombre del artículo» · null sin sugerencia */
  desde: string | null
  /** D7: insumos (la categoría o un CABYS no alimentario): van plegados */
  insumo: boolean
}

const diasEntre = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000)
const hace = (d: number) => (d <= 0 ? 'hoy' : d === 1 ? 'hace 1 día' : `hace ${d} días`)

/** De dónde sale la sugerencia, en una frase corta. */
export function desdeDe(p: PropuestaContenido, hoy: string): string | null {
  if (p.contenido === null || p.fuente === null) return null
  if (p.fuente === 'nombre') return 'del nombre del artículo'
  const l = p.lecturas.find(x => x.fuente === p.fuente && x.base === p.base && x.contenido !== null && x.fecha)
  if (!l?.fecha) return null
  const que = p.fuente === 'unidad_comercial' ? 'de la unidad comercial de la factura' : 'de la factura'
  return `${que} del ${l.fecha} (${hace(diasEntre(l.fecha, hoy))})`
}

const comoArticulo = (a: ArticuloPendiente): ArticuloContenido => ({ nombre: a.nombre, unidad: a.unidad, categoria: a.categoria })

/**
 * Una fila por artículo, en el orden de §4.3: categoría → monto comprado en 30 días (mayor primero) → con sugerencia
 * antes que sin → nombre. Los artículos de medida (no deberían venir) quedan afuera.
 */
export function armarFilas(p: Pendientes, hoy: string): FilaContenido[] {
  const filas = p.productos.filter(a => !baseDeUnidad(a.unidad)).map((a): FilaContenido => {
    const propuesta = proponerContenido(comoArticulo(a), a.lineas, hoy)
    return { articulo: a, propuesta, desde: desdeDe(propuesta, hoy), insumo: propuesta.botones[0]?.accion === 'no_va' }
  })
  return filas.sort((x, y) =>
    posCategoria(x.articulo.categoria) - posCategoria(y.articulo.categoria)
    || y.articulo.monto_30d - x.articulo.monto_30d
    || Number(y.propuesta.contenido !== null) - Number(x.propuesta.contenido !== null)
    || x.articulo.nombre.localeCompare(y.articulo.nombre, 'es')
    || (x.articulo.id < y.articulo.id ? -1 : x.articulo.id > y.articulo.id ? 1 : 0))
}

// ── Lo que se guarda ───────────────────────────────────────────────────────────────────────────────────────────
export interface Guardar { base: BaseUso | null; contenido: number | null; origen: OrigenContenido | null; lectura: string | null }

/**
 * Un botón → lo que recibe `inv_producto_contenido`. «Sí, N» = origen `factura` (o `nombre` si salió del nombre) ·
 * habituales = `habitual` · «Se usa por unidad» = base ud, 1, origen `habitual` · «No va en recetas» = `no_aplica`.
 * null para «Otro…» (lo arma `desdeOtro`) y para «Se usa por unidad» en un PAQUETE (hay que decir cuántas trae: «Otro…»).
 */
export function guardarDeBoton(b: Boton, articulo: Pick<ArticuloPendiente, 'unidad'>, p: PropuestaContenido): Guardar | null {
  const lectura = p.contenido !== null ? p.porque.slice(0, 300) : null
  switch (b.accion) {
    case 'aceptar':
      if (!b.base || !b.contenido) return null
      return { base: b.base, contenido: b.contenido, origen: p.fuente === 'nombre' ? 'nombre' : 'factura', lectura }
    case 'habitual':
      if (!b.base || !b.contenido) return null
      return { base: b.base, contenido: b.contenido, origen: 'habitual', lectura }
    case 'por_unidad':
      return articulo.unidad === 'paquete' ? null : { base: 'ud', contenido: 1, origen: 'habitual', lectura }
    case 'no_va':
      return { base: null, contenido: null, origen: 'no_aplica', lectura }
    default:
      return null
  }
}

/** Unidades de «Otro…» (§4.2). */
export const UNIDADES_OTRO = ['g', 'kg', 'ml', 'L', 'oz', 'lb', 'ud'] as const
export type UnidadOtro = typeof UNIDADES_OTRO[number]
const BEBIDAS = new Set(['bebidas_sin_alcohol', 'cervezas', 'licores', 'vinos'])

/**
 * «Otro…»: número + unidad → base y contenido por UNA unidad de stock, con la tabla única (`conversiones.ts`). La onza de
 * una bebida es onza líquida (como en la guarda). Devuelve el error en una frase, o lo que se guarda (origen `manual`).
 */
export function desdeOtro(n: number | null, u: UnidadOtro, articulo: Pick<ArticuloPendiente, 'unidad' | 'categoria'>):
  { ok: true; guardar: Guardar; texto: string } | { ok: false; error: string } {
  if (n === null || !Number.isFinite(n) || !(n > 0)) return { ok: false, error: 'Escribí un número mayor que cero.' }
  let base: BaseUso
  let c: number
  if (u === 'ud') {
    if (n !== Math.trunc(n)) return { ok: false, error: 'En unidades, el contenido es un número entero.' }
    base = 'ud'; c = n
  } else if (u === 'g' || u === 'kg' || u === 'lb') {
    base = 'g'; c = n * (u === 'kg' ? G_POR_KG : u === 'lb' ? G_POR_LB : 1)
  } else if (u === 'ml' || u === 'L') {
    base = 'ml'; c = n * (u === 'L' ? ML_POR_L : 1)
  } else if (BEBIDAS.has(articulo.categoria)) {
    base = 'ml'; c = n * ML_POR_OZ_LIQUIDA
  } else {
    base = 'g'; c = n * G_POR_OZ
  }
  c = base === 'ud' ? c : redondearBase(c)
  if (!(c > 0) || c > 1_000_000) return { ok: false, error: 'El contenido tiene que ser mayor que cero y hasta 1 000 000.' }
  if (articulo.unidad === 'ud' && base === 'ud' && c !== 1) {
    return { ok: false, error: 'Un artículo que se compra por unidad y se usa por unidad trae 1.' }
  }
  return { ok: true, guardar: { base, contenido: c, origen: 'manual', lectura: null }, texto: textoUnaUnidad(articulo.unidad, base, c) }
}

const STOCK_TEXTO: Record<string, string> = { g: 'gramo', litro: 'litro', galon: 'galón', ud: 'unidad', botella: 'botella', paquete: 'paquete', cubeta: 'cubeta', orden: 'orden' }
/** «1 botella = 1,8 L». */
export const textoUnaUnidad = (unidad: string, base: BaseUso, c: number) => `1 ${STOCK_TEXTO[unidad] ?? unidad} = ${textoContenido(base, c)}`

/**
 * §4.2 «al revés»: ¿el contenido elegido contradice alguna factura de los últimos 90 días? El porqué (de la guarda única),
 * o null. Sin contenido («No va en recetas») no compara.
 */
export function contradiceFacturas(a: ArticuloPendiente, g: Pick<Guardar, 'base' | 'contenido'>, hoy: string): string | null {
  if (!g.base || !g.contenido) return null
  const articulo: ArticuloContenido = { ...comoArticulo(a), unidad_base: g.base, contenido_base: g.contenido }
  for (const l of a.lineas) {
    const d = diasEntre(l.fecha, hoy)
    if (d < 0 || d >= DIAS_LECTURAS) continue
    const porque = guardaContenido(l, l.factor, articulo)
    if (porque) return porque
  }
  return null
}

/** Lo que cambió en la lista después de un toque (guardar saca el artículo; deshacer lo devuelve). */
export type CambioContenido = { tipo: 'guardado'; id: string } | { tipo: 'deshecho'; articulo: ArticuloPendiente }
/** La lista con el cambio aplicado en el lugar, sin volver a pedirla a la base (el orden lo vuelve a poner `armarFilas`). */
export function aplicarCambio(p: Pendientes, c: CambioContenido): Pendientes {
  const productos = c.tipo === 'guardado'
    ? p.productos.filter(a => a.id !== c.id)
    : p.productos.some(a => a.id === c.articulo.id) ? p.productos : [...p.productos, c.articulo]
  return { ...p, productos, faltan: productos.length }
}

/** Cuánto dura «Deshacer» después de un toque. */
export const DESHACER_MS = 10_000
