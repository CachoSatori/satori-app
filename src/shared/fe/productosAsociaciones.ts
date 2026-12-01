/**
 * «🧮 Líneas y costos» → «Productos» (sin migración): lógica PURA para ver el catálogo y corregir una asociación ya
 * aceptada (línea del proveedor → producto). Spec: SPEC-lineas-y-costos-v2 §5 «Corregir», caso 1 («desde el producto →
 * Cambiar»). La corrección va por `inv_linea_resolver` (208), que deja la regla vieja no vigente (reemplazado_por/en) y
 * resincroniza: las compras de esa línea quedan «reemplazado» y entran de nuevo con el producto y el factor nuevos.
 *
 *  · `lineaDeRegla`: arma lo que espera el resolver desde la regla guardada. La regla guarda `codigo_comercial` y `cabys`
 *    recortados, `detalle_norm` = `_inv_norm(detalle)` y `unidad` ya normalizada; `_inv_norm` es idempotente, así que la
 *    base recalcula la MISMA llave. Igual se comprueba con la gemela `llave` de TS: si no da la guardada, no se ofrece
 *    «Cambiar» (nunca se crea una regla nueva con otra llave por error).
 *  · `filtrarProductos`: buscador por nombre (sin acentos ni mayúsculas, todas las palabras).
 *  · `textoConfirmacion`: «Las N compras de esta línea pasan de X a Y y se recalcula el costo».
 */
import { llave, normalizar, type NuevoProducto } from './sugerencias'
import type { LlaveResolver } from './porFactura'

/** Una regla vigente de `inv_linea_producto`, tal como la lee la pantalla por RLS. */
export interface Asociacion {
  id: string
  location_id: string
  proveedor: string
  llave: string
  codigo_comercial: string | null
  cabys: string | null
  detalle_norm: string | null
  unidad: string
  producto_id: string
  factor: number
  creado_en: string
  creado_rol: string
}

/** Una compra del producto (`inv_movimientos`). */
export interface CompraProducto {
  id: string
  fecha: string
  proveedor: string
  proveedor_nombre: string | null
  cantidad: number
  cantidad_original: number | null
  unidad_original: string | null
  costo_crc: number | null
  factor_usado: number
  estado: string
  regla_id: string | null
  origen: string
}

/** Lo que espera `inv_linea_resolver` para la misma llave; null si la gemela no reproduce la llave guardada. */
export function lineaDeRegla(a: Asociacion): LlaveResolver | null {
  const l: LlaveResolver = { local: a.location_id, proveedor: a.proveedor, codigo: a.codigo_comercial, cabys: a.cabys, detalle: a.detalle_norm, unidad: a.unidad }
  return llave(l.codigo, l.cabys, l.detalle, normalizar(l.unidad) ?? 's/u') === a.llave ? l : null
}

/** Buscador: cada palabra tiene que estar en el nombre (sin acentos ni mayúsculas). Vacío → todos. */
export function filtrarProductos<T extends { nombre: string }>(lista: readonly T[], q: string): T[] {
  const palabras = (normalizar(q) ?? '').split(' ').filter(Boolean)
  if (!palabras.length) return [...lista]
  return lista.filter(p => { const n = normalizar(p.nombre) ?? ''; return palabras.every(w => n.includes(w)) })
}

export type Destino =
  | { tipo: 'producto'; nombre: string; factor: number }
  | { tipo: 'nuevo'; nuevo: NuevoProducto; factor: number }
  | { tipo: 'cuenta'; nombre: string }

const fx = (v: number) => String(v).replace('.', ',')

/** El texto de la confirmación antes de guardar. */
export function textoConfirmacion(n: number, desde: { nombre: string; factor: number }, a: Destino): string {
  const x = `«${desde.nombre}» (× ${fx(desde.factor)})`
  const y = a.tipo === 'producto' ? `«${a.nombre}» (× ${fx(a.factor)})`
    : a.tipo === 'nuevo' ? `el producto nuevo «${a.nuevo.nombre.trim()}» (× ${fx(a.factor)})`
      : `la cuenta «${a.nombre}» (salen del inventario)`
  const quien = n === 0 ? 'Esta línea no tiene compras contadas todavía: las que lleguen van'
    : n === 1 ? 'La 1 compra de esta línea pasa' : `Las ${n} compras de esta línea pasan`
  return `${quien} de ${x} a ${y} y se recalcula el costo. La asociación vieja queda reemplazada (no se borra). ¿Seguimos?`
}
