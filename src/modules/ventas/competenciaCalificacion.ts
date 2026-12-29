/**
 * Competencias de Ventas: puntos, unidades y quién CALIFICA. Una sola cuenta para las dos pantallas (gerencia en
 * `VentasCompetencias` y cada salonero en `MiRendimiento`). Puro: sin I/O ni reloj.
 *
 * Reglas del dueño (28-dic):
 *   · Dos mínimos opcionales por competencia: puntos y unidades (sumando todos los productos que participan; un shot
 *     cuenta 1, igual que una botella). Se califica llegando a los que estén cargados; justo en el mínimo, califica.
 *   · El ranking se ordena por puntos, como siempre: calificar no cambia el orden.
 *   · Gana quien tiene más puntos ENTRE LOS QUE CALIFICAN. Si nadie califica, no hay premio. Si dos o más empatan en
 *     puntos, la app dice «Empate» y define gerencia: acá no se elige.
 *   · Sin mínimos no se dice nada de calificar ni de ganador.
 *
 * Los nombres de producto se comparan como en la base (`pos_mi_competencia`): en mayúsculas y sin espacios en las puntas.
 */
import type { Comp, DiasMap, ProductMap } from '../../shared/types/ventas'
import { aggSalonero, datesInRange, allDates } from './ventasUtils'

/** Un producto de la competencia. Las más viejas guardaban solo el nombre (vale 1 punto). */
type ProdComp = string | { name: string; pts?: number | null }

export interface Minimos { puntos: number | null; unidades: number | null }
export interface FilaCompetencia { sal: string; pts: number; uds: number }
export interface Calificacion { califica: boolean; faltanPuntos: number; faltanUnidades: number }
export type ResultadoCompetencia =
  | { tipo: 'ganador'; fila: FilaCompetencia }
  | { tipo: 'empate'; filas: FilaCompetencia[] }
  | { tipo: 'nadie' }

/** `upper(btrim(x))` de la base: `btrim` saca solo espacios comunes. */
export const claveProducto = (n: string): string => n.replace(/^ +| +$/g, '').toUpperCase()

/** Vacío, 0, negativo o ilegible = sin mínimo. La base (313) lo lee con la misma regla. */
function minimo(v: unknown): number | null {
  if ((typeof v !== 'number' && typeof v !== 'string') || !/^\d+(\.\d+)?$/.test(String(v))) return null
  return Number(v) > 0 ? Number(v) : null
}

export const minimosDe = (c: Pick<Comp, 'minPuntos' | 'minUnidades'>): Minimos =>
  ({ puntos: minimo(c.minPuntos), unidades: minimo(c.minUnidades) })

export const tieneMinimos = (m: Minimos): boolean => m.puntos !== null || m.unidades !== null

/**
 * Puntos y unidades de una persona. Un producto repetido en la lista suma puntos cada vez (así lo hacen las dos
 * pantallas y la base desde siempre), pero sus unidades se cuentan UNA vez: se vendieron una vez.
 */
export function contarVentas(prods: readonly ProdComp[], vendidos: Record<string, { q: number }>): { pts: number; uds: number } {
  const porClave = new Map<string, number>()
  for (const [n, v] of Object.entries(vendidos)) porClave.set(claveProducto(n), (porClave.get(claveProducto(n)) ?? 0) + v.q)
  let pts = 0, uds = 0
  const contados = new Set<string>()
  for (const p of prods) {
    const clave = claveProducto(typeof p === 'string' ? p : p.name)
    const q = clave ? porClave.get(clave) ?? 0 : 0
    pts += q * (typeof p === 'string' ? 1 : p.pts ?? 1)
    if (!contados.has(clave)) { uds += q; contados.add(clave) }
  }
  return { pts, uds }
}

/** ¿Está en la lista de participantes? Sin contar los espacios en las puntas, igual que la base. */
export const participa = (c: Pick<Comp, 'parts'>, nombre: string): boolean =>
  !!nombre && (c.parts ?? []).some(n => n.trim() === nombre.trim())

/** El ranking de siempre: por puntos, de mayor a menor (sin tocar el orden por calificar). Cada participante, una vez. */
export function rankingCompetencia(c: Comp, dias: DiasMap, pm: ProductMap): FilaCompetencia[] {
  const fechas = datesInRange(allDates(dias), c.inicio, c.fin)
  return [...new Set((c.parts ?? []).map(n => n.trim()).filter(Boolean))]
    .map(sal => ({ sal, ...contarVentas(c.prods ?? [], aggSalonero(sal, fechas, dias, pm).prods) }))
    .sort((a, b) => b.pts - a.pts)
}

export function calificar(f: { pts: number; uds: number }, m: Minimos): Calificacion {
  const faltanPuntos   = Math.max(0, (m.puntos ?? 0) - f.pts)
  const faltanUnidades = Math.max(0, (m.unidades ?? 0) - f.uds)
  return { califica: faltanPuntos === 0 && faltanUnidades === 0, faltanPuntos, faltanUnidades }
}

/** Quién gana, para una competencia TERMINADA. `null` si no tiene mínimos (la app no dice nada, como antes). */
export function resultadoCompetencia(filas: readonly FilaCompetencia[], m: Minimos): ResultadoCompetencia | null {
  if (!tieneMinimos(m)) return null
  const califican = filas.filter(f => calificar(f, m).califica)
  if (califican.length === 0) return { tipo: 'nadie' }
  const mejor = Math.max(...califican.map(f => f.pts))
  const arriba = califican.filter(f => f.pts === mejor)
  return arriba.length === 1 ? { tipo: 'ganador', fila: arriba[0] } : { tipo: 'empate', filas: arriba }
}

/**
 * ¿Están leídas las ventas del local desde el primer día? La historia vieja llega después (y puede fallar): con la
 * mitad de los días, «Ganó…» o «Nadie calificó» sería falso.
 */
export function ventasDesdeElInicio(c: Pick<Comp, 'inicio'>, dias: DiasMap): boolean {
  const primera = allDates(dias)[0]
  return primera !== undefined && primera <= c.inicio
}

// ── Textos ──────────────────────────────────────────────────────────────────────────────────────

const SIN_TILDE: Record<string, string> = { á: 'a', é: 'e', í: 'i', ó: 'o', ú: 'u' }

function pluralPalabra(p: string): string {
  if (/z$/.test(p)) return p.replace(/z$/, 'ces')
  if (/[áéíóú][ns]$/.test(p)) return p.replace(/([áéíóú])([ns])$/, (_t, v: string, c: string) => `${SIN_TILDE[v]}${c}es`)
  if (/[sx]$/.test(p)) return p
  if (/([lrdj]|[aeiou]n)$/.test(p) && !/ll$/.test(p)) return `${p}es`
  return `${p}s`
}

/** «sake» → «sakes», «copa de vino» → «copas de vino», «cóctel» → «cócteles». Gerencia ve el plural al crearla. */
export function plural(nombre: string): string {
  const palabras = nombre.split(' ')
  const corte = palabras.findIndex((p, i) => i > 0 && /^(de|del|con|sin|al|a|para|por)$/.test(p))
  return palabras.map((p, i) => (corte === -1 || i < corte ? pluralPalabra(p) : p)).join(' ')
}

const cuantos = (n: number, uno: string) => `${n} ${n === 1 ? uno : plural(uno)}`
export const textoPuntos = (n: number): string => cuantos(n, 'punto')
/** «1 sake», «3 sakes»; sin nombre cargado, «productos». */
export function textoUnidades(n: number, c: Pick<Comp, 'nombreUnidad'>): string {
  return cuantos(n, (c.nombreUnidad ?? '').trim().replace(/\s+/g, ' ').toLowerCase() || 'producto')
}

const unir = (partes: string[]) => partes.join(' y ')

/** «al menos 30 puntos y 3 sakes». */
export const textoMinimos = (c: Comp, m: Minimos = minimosDe(c)): string => `al menos ${unir([
  ...(m.puntos   !== null ? [textoPuntos(m.puntos)] : []),
  ...(m.unidades !== null ? [textoUnidades(m.unidades, c)] : []),
])}`

/** «falta 1 sake», «faltan 10 puntos y 2 sakes»; terminada, «faltó» / «faltaron». */
export function textoFalta(cal: Calificacion, c: Pick<Comp, 'nombreUnidad'>, terminada: boolean): string {
  const partes = [
    ...(cal.faltanPuntos   > 0 ? [textoPuntos(cal.faltanPuntos)] : []),
    ...(cal.faltanUnidades > 0 ? [textoUnidades(cal.faltanUnidades, c)] : []),
  ]
  const uno = partes.length === 1 && cal.faltanPuntos + cal.faltanUnidades === 1
  return `${terminada ? (uno ? 'faltó' : 'faltaron') : (uno ? 'falta' : 'faltan')} ${unir(partes)}`
}

/** Lo que lee cada salonero: «36 puntos · te falta 1 sake para calificar». */
export function textoMiEstado(f: { pts: number; uds: number }, c: Comp, terminada: boolean): string {
  const cal = calificar(f, minimosDe(c))
  return `${textoPuntos(f.pts)} · ${cal.califica
    ? (terminada ? 'calificaste' : 'ya calificás')
    : `te ${textoFalta(cal, c, terminada)} para calificar`}`
}

/** Al lado del nombre de quien no llegó. */
export const textoNoCalifica = (terminada: boolean): string => (terminada ? 'no calificó' : 'todavía no califica')
