/**
 * Contenido por unidad, PIEZA 2 (docs/specs/SPEC-contenido-por-unidad.md §3.3, §3.4, §6 fila 2): las guardas en la ingesta.
 *
 * Adaptador DELGADO entre las pantallas y `guardaPresentacion` (la única guarda, pieza 1, hallazgo 312): arma la entrada
 * con lo que tiene cada pantalla (la línea, el artículo elegido y el factor) y decide si la línea entra en un lote. No
 * compara nada por su cuenta: todo lo que avisa sale de `guardaPresentacion`.
 *
 *  · `guardaDeLinea`: la guarda para un artículo EXISTENTE elegido (cualquier punto de entrada). null si no hay artículo.
 *  · `motivoFueraDeLote`: por qué una propuesta NO entra en «Aceptar las N sugeridas» (la misma regla para la pantalla y
 *    para la medición de `scripts/contenido/medirIngesta.ts`).
 *  · `lineaFe`: la llave de la línea para «Asociar igual» (`fe:<clave>:<n.º de línea>`, el formato de
 *    `inv_movimientos.origen_linea`).
 */
import { guardaPresentacion, type LineaGuarda, type PuntoDeEntrada, type ResultadoGuarda } from './contenidoArticulo'
import type { ProductoCat } from './costos'
import {
  aConfirmarPorDescripcion, aConfirmarPorEmpaque, aConfirmarPorFactor, alternativaPendiente, type LineaFe, type Propuesta,
} from './sugerencias'

/** El aviso que se pasó por alto con «Asociar igual» (columna `aviso` de la bitácora de la 222, D10). */
export type AvisoPasado = 'otro_contenido' | 'nombre' | 'ambos'
export interface GuardaLinea extends ResultadoGuarda {
  /** null si no hay aviso */
  aviso: AvisoPasado | null
}

/** Lo que la guarda necesita del artículo: `ProductoCat` con `unidad_base` y `contenido_base` (pieza 4: `conContenido` los trae de `inv_costos`). */
export type ArticuloGuarda = Pick<ProductoCat, 'nombre' | 'unidad' | 'categoria'>
  & { unidad_base?: 'g' | 'ml' | 'ud' | null; contenido_base?: number | null }

/** La guarda para una línea y un artículo EXISTENTE. Sin artículo, null (no hay a qué asociar). */
export function guardaDeLinea(punto: PuntoDeEntrada, linea: LineaGuarda, articulo: ArticuloGuarda | null | undefined, factor: number | null): GuardaLinea | null {
  if (!articulo) return null
  const r = guardaPresentacion({
    punto, linea, factor,
    articulo: { nombre: articulo.nombre, unidad: articulo.unidad, categoria: articulo.categoria,
                unidad_base: articulo.unidad_base ?? null, contenido_base: articulo.contenido_base ?? null },
  })
  const aviso: AvisoPasado | null = r.contenido && r.nombre ? 'ambos' : r.contenido ? 'otro_contenido' : r.nombre ? 'nombre' : null
  return { ...r, aviso }
}

/**
 * La guarda de una PROPUESTA de la pantalla «Por factura»: solo si propone un artículo existente. El punto de entrada sale
 * del origen: lo elegido a mano es `a_mano`; lo que propone la cascada (código, CABYS, nombre), `por_factura`.
 */
export function guardaDePropuesta(l: LineaGuarda, p: Propuesta, articuloDe: (id: string) => ArticuloGuarda | null | undefined): GuardaLinea | null {
  if (p.tipo !== 'producto' || !p.producto_id) return null
  return guardaDeLinea(p.origen === 'manual' ? 'a_mano' : 'por_factura', l, articuloDe(p.producto_id), p.factor)
}

/** «La factura dice 1 kg y este artículo se usa por unidad.» · «El nombre de la factura no se parece a “X”.» */
export function textosGuarda(g: Pick<ResultadoGuarda, 'contenido' | 'nombre'>): string[] {
  const frase = (s: string) => `${s[0].toUpperCase()}${s.slice(1)}.`
  return [g.contenido, g.nombre].filter((s): s is string => !!s).map(frase)
}

export type MotivoLote = 'solo_uno' | 'factor' | 'descripcion' | 'empaque' | 'alternativa' | 'guarda' | 'codigo' | 'nuevo'
/**
 * Ronda 2 del #482: el artículo se propuso SOLO por el nombre limpio y al limpiarlo se quitó un código de modelo («Filtro
 * 88B3» → «Filtro», «Pila CR2032» → «Pila»): puede ser otro producto. El porqué, o null si no aplica.
 */
export function aConfirmarPorCodigo(p: Propuesta): string | null {
  if (p.tipo === 'producto' && p.origen === 'nombre' && p.codigoQuitado) return `se quitó un código del nombre («${p.codigoQuitado}»): ¿es el mismo producto?`
  // menores del #482: el detalle era solo un código («88B3»): el nombre propuesto es ese código; hay que ponerle nombre
  if (p.tipo === 'nuevo' && p.origen === 'nuevo' && p.soloCodigo) return `el detalle es solo un código («${p.soloCodigo}»): ¿cómo se llama el producto?`
  return null
}
/**
 * Por qué una propuesta COMPLETA no entra en el lote (el primero que aplica), o null si entra. Lo de antes de la pieza 2
 * (solo uno por uno, factor contra la descripción, factor leído con confianza media o baja, «¿o es X?» sin resolver) más
 * el empaque con factor 1 (hallazgos 403 y 286), la guarda de presentación y (ronda 2 del #482) el código de modelo
 * quitado del nombre. La guarda reemplaza a la «otra presentación» de AUD-286 en las pantallas: su parte de contenido
 * compara lo mismo contra el nombre cuando el artículo no tiene contenido (medido en
 * `scripts/contenido/medirIngesta.ts`).
 */
export function motivoFueraDeLote(l: LineaFe, p: Propuesta, unidadDe: (productoId: string) => string | null | undefined, g: GuardaLinea | null): MotivoLote | null {
  if ((p.tipo === 'producto' || p.tipo === 'cuenta') && p.soloUnoPorUno) return 'solo_uno'
  if (aConfirmarPorFactor(l, p, unidadDe)) return 'factor'
  if (aConfirmarPorDescripcion(p)) return 'descripcion'
  // hallazgos 403 y 286: «Unid» con unidad comercial de empaque (CJ…), artículo de conteo, factor 1, sin multipack
  if (aConfirmarPorEmpaque(l, p, unidadDe)) return 'empaque'
  if (alternativaPendiente(p)) return 'alternativa'
  if (g?.fueraDeLote) return 'guarda'
  if (aConfirmarPorCodigo(p)) return 'codigo'
  // 28-dic: un producto NUEVO nunca va en lote, tampoco si lo eligió una persona. Repitiendo las decisiones viejas con este motor
  // (27-dic, prod en solo lectura): existente, 91 de 95; gasto, 17 de 20; nuevo, 33 de 93.
  if (p.tipo === 'nuevo') return 'nuevo'
  return null
}

/** La línea de FE para la fila de «Asociar igual» (D10): `fe:<clave>:<n.º de línea>`, como `inv_movimientos.origen_linea`. */
export const lineaFe = (clave: string, numeroLinea: number) => `fe:${clave}:${numeroLinea}`
