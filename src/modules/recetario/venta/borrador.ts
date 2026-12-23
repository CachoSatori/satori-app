/**
 * «Ligar lo que se vende»: lo elegido y todavía no ligado, y los envíos de los que no se sabe el final, por usuario y local.
 *  · Lo elegido vive en memoria: cambiar de local, de pestaña o de módulo no lo pierde; cerrar o recargar la app sí, y ahí
 *    avisa el navegador. Al entrar otra persona se olvida.
 *  · Los envíos en duda y los cancelados se anotan además en el aparato (`envio/enElAparato.ts`), antes de mandarlos: sobreviven
 *    a cerrar la app y a que entre otra cuenta, que no los ve.
 */
import { anotarEnvio, borrarEnvio, enviosAnotados } from '../envio/enElAparato'
import type { Decision, Elecciones, Lista } from './ventaLogica'

export interface Pendiente {
  lote: string; en: number; filas: Record<string, unknown>[]; lista: Lista
  /** Lo que se mandó, como se veía. Vacío si viene de antes de cerrar la app: se arma con las filas al leer la lista. */
  decisiones: ReadonlyMap<string, Decision>
  visto: ReadonlyMap<string, string>; deOtro: string[]; conDecision: number | null
}
/** Se canceló sin saber si iba a entrar. `en`: cuándo. */
export interface Cancelado { lote: string; en: number; filas: Record<string, unknown>[]; decisiones: ReadonlyMap<string, Decision> }
export interface Borrador {
  elecciones: Elecciones
  /** El envío sin respuesta: sus filas quedan fijas hasta saber si entró. */
  pendiente: Pendiente | null
  /** Otros en duda de antes de cerrar la app (dos pestañas): también fijos; se resuelven de a uno. */
  enCola: readonly Pendiente[]
  cancelados: readonly Cancelado[]
  visto: ReadonlyMap<string, string> | null
}

const PANTALLA = 'venta'
const guardados = new Map<string, Borrador>()
const clave = (usuario: string, local: string) => JSON.stringify([usuario, local])
export const idNuevo = () => ({ lote: crypto.randomUUID(), en: Date.now() })
export const codigosDe = (x: Pick<Pendiente, 'filas'>): string[] => x.filas.map(f => String(f.codigo))

function delAparato(usuario: string, local: string): Borrador {
  const dudas: Pendiente[] = [], cancelados: Cancelado[] = []
  for (const { lote, en, valor: v } of enviosAnotados(PANTALLA, usuario, local)) {
    const filas = Array.isArray(v.filas) ? (v.filas as unknown[]).filter((f): f is Record<string, unknown> => typeof (f as { codigo?: unknown } | null)?.codigo === 'string') : []
    if (filas.length === 0) continue
    if (v.cancelado === true) cancelados.push({ lote, en, filas, decisiones: new Map() })
    else dudas.push({ lote, en, filas, lista: v.lista === 'decididos' ? 'decididos' : 'sinDecidir', decisiones: new Map(),
      visto: new Map(Array.isArray(v.visto) ? v.visto as [string, string][] : []), deOtro: [], conDecision: null })
  }
  return { elecciones: { sinDecidir: new Map(), decididos: new Map() }, pendiente: dudas[0] ?? null, enCola: dudas.slice(1), cancelados, visto: null }
}
export const leerBorrador = (usuario: string, local: string): Borrador => guardados.get(clave(usuario, local)) ?? delAparato(usuario, local)
export function guardarBorrador(usuario: string, local: string, x: Partial<Borrador>) {
  for (const k of guardados.keys()) if (JSON.parse(k)[0] !== usuario) guardados.delete(k)
  const antes = leerBorrador(usuario, local)
  const b: Borrador = { ...antes, ...x }
  if (b.pendiente === null && b.enCola.length > 0) { b.pendiente = b.enCola[0]; b.enCola = b.enCola.slice(1) }
  guardados.set(clave(usuario, local), b)
  // En el aparato, solo lo que cambió acá: otra pestaña tiene los suyos.
  const p = b.pendiente
  if (p && p.lote !== antes.pendiente?.lote && !antes.enCola.includes(p)) {
    anotarEnvio(PANTALLA, usuario, local, p.lote, p.en, { filas: p.filas, lista: p.lista, visto: codigosDe(p).flatMap(c => (p.visto.has(c) ? [[c, p.visto.get(c)]] : [])) })
  }
  for (const c of b.cancelados) if (!antes.cancelados.includes(c)) anotarEnvio(PANTALLA, usuario, local, c.lote, c.en, { cancelado: true, filas: c.filas })
  const quedan = new Set([p?.lote, ...b.enCola.map(y => y.lote), ...b.cancelados.map(y => y.lote)])
  for (const l of [antes.pendiente?.lote, ...antes.cancelados.map(y => y.lote)]) if (l && !quedan.has(l)) borrarEnvio(PANTALLA, usuario, local, l)
}
export const fijasDe = (b: Pick<Borrador, 'pendiente' | 'enCola'>): ReadonlySet<string> => new Set([...(b.pendiente ? [b.pendiente] : []), ...b.enCola].flatMap(codigosDe))
/** Qué había ligado en un código la última vez que se miró; si se acaba de abrir la app, lo que había al mandarlo. */
export const vistoDe = (b: Borrador, codigo: string): string | undefined =>
  (b.visto ?? [...(b.pendiente ? [b.pendiente] : []), ...b.enCola].find(p => codigosDe(p).includes(codigo))?.visto)?.get(codigo)
/** Lo que la persona marcó y no mandó. Lo que viene marcado solo no cuenta (vuelve igual); lo del envío en duda, tampoco. */
export function sinMandar(b: Pick<Borrador, 'elecciones' | 'pendiente' | 'enCola'>): number {
  const fijas = fijasDe(b)
  return [...b.elecciones.sinDecidir, ...b.elecciones.decididos].filter(([c, x]) => x.marca && x.decision !== null && !fijas.has(c)).length
}
/** Como cerrar la app: se va lo que está en memoria. */
export const olvidarBorradores = () => guardados.clear()
