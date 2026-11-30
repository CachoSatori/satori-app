// ── Pulso · qué foto (o qué fondo) lleva cada post — PURO ───────────────────────────────────────────────────────────
//
// Orden «BARAJA» (decisión del dueño, 30-nov 10:10): el set se mezcla con una permutación aleatoria FIJA (semilla
// constante) y cada post toma la SIGUIENTE foto de esa secuencia, continua a lo largo de todo el feed (días incluidos).
// Así no se repite ninguna hasta usarlas todas. Al terminar la vuelta viene otra permutación (otra semilla) que NO
// empieza con la última foto usada. Funciona con cualquier cantidad de fotos (si se suman, cambia la mezcla).
// Estable al volver a abrir: la posición del primer post sale de la fecha del Pulso (`posicionInicial`), no del reloj.
// Sin fotos en el set (o si una no carga), queda el RESPALDO: un fondo liso de la paleta de los SOP.

/** FNV-1a de 32 bits: rápido, sin dependencias y el mismo en todos los navegadores. */
export function hashTexto(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

/** La semilla de un post (para el color de respaldo): el día del Pulso y la tarjeta. */
export const semillaPost = (D: string, id: string): string => `${D}|${id}`

/** Semilla constante de la baraja: cambiarla cambia el orden de todas las fotos. */
export const SEMILLA_BARAJA = 0x5a70a1

/** mulberry32: generador chico, determinista y el mismo en todos los navegadores. */
function generador(semilla: number): () => number {
  let a = semilla >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Fisher–Yates con la semilla de la vuelta. */
function mezcla(n: number, vuelta: number): number[] {
  const r = generador((SEMILLA_BARAJA ^ Math.imul(vuelta + 1, 0x9e3779b1)) >>> 0)
  const p = Array.from({ length: n }, (_, i) => i)
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1))
    ;[p[i], p[j]] = [p[j], p[i]]
  }
  return p
}

const cacheVueltas = new Map<number, number[][]>()

/**
 * La permutación de la vuelta `v` para un set de `n` fotos. Desde la vuelta 1, si empieza con la última foto de la
 * vuelta anterior, se cambian las dos primeras: nunca la misma foto dos veces seguidas en el borde.
 */
export function permutacionDeVuelta(n: number, v: number): readonly number[] {
  let vueltas = cacheVueltas.get(n)
  if (!vueltas) { vueltas = []; cacheVueltas.set(n, vueltas) }
  for (let i = vueltas.length; i <= v; i++) {
    const p = mezcla(n, i)
    const anterior = i > 0 ? vueltas[i - 1] : null
    if (anterior && n > 1 && p[0] === anterior[n - 1]) [p[0], p[1]] = [p[1], p[0]]
    vueltas.push(p)
  }
  return vueltas[v]
}

/** El índice (en el set) de la foto que va en la posición `k` de la secuencia. */
export function indiceEnSecuencia(n: number, k: number): number {
  const v = Math.floor(k / n)
  return permutacionDeVuelta(n, v)[k - v * n]
}

/** La foto de la posición `k` de la secuencia, o `null` si el set está vacío. */
export function fotoEnSecuencia(fotos: readonly string[], k: number): string | null {
  if (fotos.length === 0 || k < 0 || !Number.isFinite(k)) return null
  return fotos[indiceEnSecuencia(fotos.length, Math.floor(k))]
}

/** Días desde esta fecha para `posicionInicial` (cualquier fecha fija sirve: solo tiene que no cambiar). */
const EPOCA = Date.UTC(2026, 0, 1)
/** Lugares por día en la secuencia: el tope de tarjetas (12). */
export const LUGARES_POR_DIA = 12

/**
 * Dónde arranca la secuencia el primer post del feed de la fecha `hoyPulso`. Sale de la fecha (no del reloj ni del
 * azar): al volver a abrir el mismo día empieza igual, y cada día arranca más adelante, así la primera foto no es
 * siempre la misma.
 */
export function posicionInicial(hoyPulso: string): number {
  const dias = Math.round((Date.parse(`${hoyPulso}T00:00:00Z`) - EPOCA) / 86_400_000)
  return Math.max(0, dias) * LUGARES_POR_DIA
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
