/** Estados de la 248 en el orden en que la pantalla «Importar fichas» los muestra. Los `conflicto_*` se suman en «conflicto». */
export const ESTADOS_RESULTADO = ['creada', 'actualizada', 'sin_cambios', 'publicada', 'conflicto', 'error', 'rechazada'] as const

export function agruparResultados(r: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [k, n] of Object.entries(r)) {
    const g = k.startsWith('conflicto') ? 'conflicto' : k
    out[g] = (out[g] ?? 0) + n
  }
  return out
}
