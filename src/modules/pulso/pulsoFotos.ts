// ── Pulso · qué foto (o qué fondo) lleva cada post — PURO ───────────────────────────────────────────────────────────
//
// «Al azar» pero ESTABLE (decisión del dueño, 30-nov): la foto sale de un hash de la tarjeta y la fecha del Pulso, así
// que al volver a abrir el mismo día se ve la misma foto, y dos tarjetas del mismo día suelen tener fotos distintas.
// Sin fotos en el set (o si una no carga), queda el RESPALDO: un fondo liso de la paleta de los SOP, elegido igual.

/** FNV-1a de 32 bits: rápido, sin dependencias y el mismo en todos los navegadores. */
export function hashTexto(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

/** La semilla de un post: el día del Pulso y la tarjeta. */
export const semillaPost = (D: string, id: string): string => `${D}|${id}`

/** La foto del post, o `null` si el set está vacío. */
export function elegirFoto(fotos: readonly string[], semilla: string): string | null {
  return fotos.length === 0 ? null : fotos[hashTexto(semilla) % fotos.length]
}

/**
 * Fondos de respaldo: tonos oscuros de la paleta (sobre ellos la tarjeta crema se lee bien). Sin laca, que en la línea
 * de los SOP quiere decir «malo».
 */
export const FONDOS_RESPALDO = ['var(--c-tinta)', 'var(--c-azul)', 'var(--c-musgo)', 'var(--c-oro-texto)'] as const

export function fondoRespaldo(semilla: string): string {
  // Otro hash que el de la foto (prefijo) para que el color no quede atado a la foto elegida.
  return FONDOS_RESPALDO[hashTexto(`fondo|${semilla}`) % FONDOS_RESPALDO.length]
}
