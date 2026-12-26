// Lo que «Productos» recibió del «Mix» viejo cuando se retiró (rediseño de usabilidad, dic-2026, PR 9): ticket por ítem, total de
// unidades y la parte de cada producto en su sección.
//
// No lee ni redefine nada: suma y divide lo que `mixDelPeriodo` ya entrega, con la definición de ítem y de unidad de la tabla
// «Mix por categoría», menos la categoría «pax» (la fila «Pax»): el artículo de personas y el empaque, que el PoS carga en la misma
// familia. No son productos vendidos. El total de unidades es la suma de la columna «Unidades» (también las de ₡0); el ticket por ítem es su
// «Precio por ítem» para todas las categorías juntas (vendidas × rinde, sin las de ₡0). Sin datos es `null`, nunca 0.
import type { CategoriaV2, MixV2, ProductoV2 } from './productosV2'

export interface ItemsDelMix {
  unidades:     number | null
  unidadesCero: number
  /** Céntimos por ítem vendido. La venta de las facturas sin detalle no entra: no se sabe cuántos ítems son. */
  ticketCts:    number | null
}

export function itemsDelMix(mix: MixV2 | null): ItemsDelMix {
  const cats = (mix?.categorias ?? []).filter(c => c.categoria !== 'pax')
  const suma = (de: (c: CategoriaV2) => number) => cats.reduce((s, c) => s + de(c), 0)
  const items = suma(c => c.itemsVendidos)
  return {
    unidades: cats.length > 0 ? suma(c => c.unidades) : null,
    unidadesCero: suma(c => c.unidadesCero),
    ticketCts: items > 0 ? Math.round(suma(c => c.montoCts) / items) : null,
  }
}

/** Qué parte (0–1) de la venta de su sección es un producto. `null` si la sección no vendió. */
export const parteDeSeccion = (montoCts: number, seccionCts: number): number | null => (seccionCts > 0 ? montoCts / seccionCts : null)

/** Lo mismo en la base, y el cambio en puntos. `null` si la sección no vendió en alguno de los dos períodos. */
export function cambioDeSeccion(p: ProductoV2, c: CategoriaV2, base: MixV2 | null): number | null {
  const cb = base?.categorias.find(x => x.categoria === c.categoria)
  if (!cb) return null
  // La clave es la del producto en el PoS: la familia pudo cambiar entre los dos períodos.
  const pb = cb.familias.flatMap(f => f.productos).find(x => x.clave === p.clave)
  const ahora = parteDeSeccion(p.montoCts, c.montoCts), antes = parteDeSeccion(pb?.montoCts ?? 0, cb.montoCts)
  return ahora === null || antes === null ? null : (ahora - antes) * 100
}
