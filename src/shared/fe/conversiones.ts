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
/** Mililitros en un galón (EE. UU.; 3,785 L, el mismo de la tabla de §2.2). */
export const ML_POR_GALON = 3785

export type BaseMedida = 'g' | 'ml'
/** Cada medida en su base: g o ml. Una sola fila por medida; los alias apuntan a ella. */
export const MEDIDA_BASE: Readonly<Record<'kg' | 'g' | 'lb' | 'oz' | 'l' | 'ml' | 'gal', { base: BaseMedida; mult: number }>> = {
  kg: { base: 'g', mult: G_POR_KG },
  g: { base: 'g', mult: 1 },
  lb: { base: 'g', mult: G_POR_LB },
  oz: { base: 'g', mult: G_POR_OZ },
  l: { base: 'ml', mult: ML_POR_L },
  ml: { base: 'ml', mult: 1 },
  gal: { base: 'ml', mult: ML_POR_GALON },
}
