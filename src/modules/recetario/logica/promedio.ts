/**
 * R1 recetas — costo de un insumo de receta que se compra como varios artículos (p. ej. dos marcas, dos empaques).
 * Lógica PURA. Spec: SPEC-recetas-inventario-2026-12-10 (carril R, fila R1).
 *
 * Entrada: un elemento por artículo ligado al insumo, con su costo por unidad base del insumo y la cantidad (en esa
 * base) comprada en la ventana que elija quien llama.
 *
 *  - Hay compras (Σ cantidad > 0) ⇒ promedio PONDERADO por cantidad base comprada, solo de los artículos con compra.
 *  - Ningún artículo tiene compras pero hay costos válidos ⇒ promedio SIMPLE, marcado `estimado: true`.
 *    Elección documentada: un costo de referencia cargado es un dato real; tirarlo dejaría la ficha «incompleta» sin
 *    necesidad. La marca viaja a `costoFicha` (lista `estimados`) para que gerencia sepa que no sale de compras.
 *  - Ningún costo válido ⇒ `sin_costo` (nunca 0).
 *  - Se descartan (y se cuentan en `descartados`): costo ≤ 0 o no numérico, cantidad negativa o no numérica.
 *    Un costo 0 no se acepta: un insumo «gratis» haría pasar por completa una ficha que no lo está.
 */
import type { CostoInsumo } from './explosion'

export interface CompraArticulo { costo_base: number; cantidad_base_comprada: number }

export type ResultadoPromedio =
  | { ok: true; metodo: 'ponderado'; costo_base: number; cantidad_total: number; descartados: number }
  | { ok: true; metodo: 'simple'; estimado: true; costo_base: number; descartados: number }
  | { ok: false; motivo: 'sin_costo'; descartados: number }

const finito = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

export function costoPromedioInsumo(articulos: readonly CompraArticulo[]): ResultadoPromedio {
  const validos = articulos.filter(a => finito(a.costo_base) && a.costo_base > 0
    && finito(a.cantidad_base_comprada) && a.cantidad_base_comprada >= 0)
  const descartados = articulos.length - validos.length
  if (validos.length === 0) return { ok: false, motivo: 'sin_costo', descartados }
  const cantidad = validos.reduce((s, a) => s + a.cantidad_base_comprada, 0)
  if (cantidad > 0) {
    const plata = validos.reduce((s, a) => s + a.costo_base * a.cantidad_base_comprada, 0)
    return { ok: true, metodo: 'ponderado', costo_base: plata / cantidad, cantidad_total: cantidad, descartados }
  }
  const simple = validos.reduce((s, a) => s + a.costo_base, 0) / validos.length
  return { ok: true, metodo: 'simple', estimado: true, costo_base: simple, descartados }
}

/** Resultado del promedio → entrada de `costoFicha`. `sin_costo` ⇒ undefined (la ficha lo lista como faltante). */
export function aCostoInsumo(r: ResultadoPromedio): CostoInsumo | undefined {
  if (!r.ok) return undefined
  return r.metodo === 'simple' ? { costo_base: r.costo_base, estimado: true } : { costo_base: r.costo_base }
}
