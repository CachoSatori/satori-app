/**
 * Tabla ÚNICA de conversiones de medida para compras (AUD-296). `sugerencias.ts` (la tabla de §2.2 desde `UnidadMedida`
 * y el tamaño del nombre) y `contenidoDelDetalle.ts` (lo que dice la descripción) leen de acá: antes cada uno tenía la
 * suya y la onza no era gemela (28,35 en una, 28,3495 en la otra). Contrato en `conversiones.test.ts`.
 * Lógica PURA, sin base: la base no tiene una tabla gemela (lo aceptado llega con el factor ya calculado).
 */

/** Gramos en un kilo. */
export const G_POR_KG = 1000
/** Gramos en una libra (avoirdupois, 453,59237 g; 6 cifras como lo escribe la tabla de contrato). */
export const G_POR_LB = 453.592
/** Gramos en una onza (avoirdupois, 28,349523 g). */
export const G_POR_OZ = 28.3495
/** Mililitros en un litro. */
export const ML_POR_L = 1000
/** Mililitros en un centilitro («75cl» = 750 ml). */
export const ML_POR_CL = 10
/** Mililitros en una onza LÍQUIDA (EE. UU., 29,5735 ml): solo para comparar una onza contra un contenido en ml
 * («12oz» contra «355 ml»); la §2.2 y la descripción siguen leyendo la onza como peso. */
export const ML_POR_OZ_LIQUIDA = 29.5735
/** Mililitros en un galón (EE. UU.; 3,785 L, el mismo de la tabla de §2.2). */
export const ML_POR_GALON = 3785

export type BaseMedida = 'g' | 'ml'
/** Cada medida en su base: g o ml. Una sola fila por medida; los alias apuntan a ella. */
export const MEDIDA_BASE: Readonly<Record<'kg' | 'g' | 'lb' | 'oz' | 'l' | 'cl' | 'ml' | 'gal', { base: BaseMedida; mult: number }>> = {
  kg: { base: 'g', mult: G_POR_KG },
  g: { base: 'g', mult: 1 },
  lb: { base: 'g', mult: G_POR_LB },
  oz: { base: 'g', mult: G_POR_OZ },
  l: { base: 'ml', mult: ML_POR_L },
  cl: { base: 'ml', mult: ML_POR_CL },
  ml: { base: 'ml', mult: 1 },
  gal: { base: 'ml', mult: ML_POR_GALON },
}
