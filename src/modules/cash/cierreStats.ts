// Tolerancias del cierre. La regla de si cuadró (₡ y US$) y la lista de sobrantes y faltantes viven en `cuadro.ts`.
// Misma tolerancia que el gate de ajuste del cierre (CashCierre: Math.abs(dif) < 500).
// Bajo la tolerancia se considera que el día CUADRÓ (no generó ajuste).
export const OVER_SHORT_TOL = 500
// Tolerancia en dólares (CashCierre: cuadraUSD = |difUSD| < 1). Solo la leen los carteles.
export const OVER_SHORT_TOL_USD = 1

export type OverShortEstado = 'sobrante' | 'faltante' | 'cuadro'

export function overShortEstado(dif: number): OverShortEstado {
  if (dif >= OVER_SHORT_TOL) return 'sobrante'
  if (dif <= -OVER_SHORT_TOL) return 'faltante'
  return 'cuadro'
}
