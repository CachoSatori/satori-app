/**
 * «Ligar lo que se vende»: lo elegido y todavía no ligado, y el envío que quedó sin respuesta, por usuario y local. Vive en
 * memoria (no en el aparato): cambiar de local, de pestaña o de módulo no lo pierde; cerrar o recargar la app sí, y ahí
 * avisa el navegador. Nadie ve lo de otro usuario: al entrar uno se olvida lo de los demás.
 * Única excepción, en el aparato por un día: el id de los envíos cancelados (sin nombres ni decisiones), para poder avisar
 * también después de cerrar la app que uno llegó tarde.
 */
import type { Decision, Elecciones, Lista } from './ventaLogica'

export interface Pendiente {
  lote: string; filas: Record<string, unknown>[]; lista: Lista
  /** Lo que se mandó, como se veía. */
  decisiones: ReadonlyMap<string, Decision>
  visto: ReadonlyMap<string, string>; deOtro: string[]; conDecision: number
}
/** Se canceló sin saber si iba a entrar. `en`: cuándo. `decisiones` vacío si viene de antes de cerrar la app. */
export interface Cancelado { lote: string; en: number; decisiones: ReadonlyMap<string, Decision> }
export interface Borrador {
  elecciones: Elecciones
  /** El envío sin respuesta: sus filas quedan fijas hasta saber si entró. */
  pendiente: Pendiente | null
  cancelados: readonly Cancelado[]
  visto: ReadonlyMap<string, string> | null
}

const UN_DIA = 86_400_000
const EN_EL_APARATO = 'satori.recetario.cancelados'
const guardados = new Map<string, Borrador>()
const clave = (usuario: string, local: string) => JSON.stringify([usuario, local])
type Anotado = { k: string; lote: string; en: number }
function anotados(): Anotado[] {
  try {
    const x: unknown = JSON.parse(localStorage.getItem(EN_EL_APARATO) ?? '[]')
    return Array.isArray(x) ? (x as Anotado[]).filter(a => typeof a?.k === 'string' && typeof a.lote === 'string' && typeof a.en === 'number' && Date.now() - a.en < UN_DIA) : []
  } catch { return [] }
}
function anotar(k: string, cs: readonly Cancelado[]) {
  try { localStorage.setItem(EN_EL_APARATO, JSON.stringify([...anotados().filter(a => a.k !== k), ...cs.map(({ lote, en }) => ({ k, lote, en }))])) } catch { /* sin lugar o bloqueado: queda en memoria */ }
}
export function leerBorrador(usuario: string, local: string): Borrador {
  const k = clave(usuario, local)
  return guardados.get(k) ?? { elecciones: { sinDecidir: new Map(), decididos: new Map() }, pendiente: null, visto: null,
    cancelados: anotados().filter(a => a.k === k).map(({ lote, en }) => ({ lote, en, decisiones: new Map() })) }
}
export function guardarBorrador(usuario: string, local: string, x: Partial<Borrador>) {
  for (const k of guardados.keys()) if (JSON.parse(k)[0] !== usuario) guardados.delete(k)
  const k = clave(usuario, local)
  guardados.set(k, { ...leerBorrador(usuario, local), ...x })
  if (x.cancelados) anotar(k, x.cancelados)
}
export const fijasDe = (b: Pick<Borrador, 'pendiente'>): ReadonlySet<string> => new Set(b.pendiente?.decisiones.keys())
/** Lo que la persona marcó y no mandó. Lo que viene marcado solo no cuenta (vuelve igual); lo del envío en duda, tampoco. */
export function sinMandar(b: Pick<Borrador, 'elecciones' | 'pendiente'>): number {
  const fijas = fijasDe(b)
  return [...b.elecciones.sinDecidir, ...b.elecciones.decididos].filter(([c, x]) => x.marca && x.decision !== null && !fijas.has(c)).length
}
/** Como cerrar la app: se va lo que está en memoria. */
export const olvidarBorradores = () => guardados.clear()
