/**
 * Confirmar con qué producto se hace cada ingrediente: lo elegido y todavía no confirmado, y los envíos de los que no se sabe el final, por usuario y local.
 *  · Lo elegido vive en memoria (igual que en «Ligar lo que se vende»): cambiar de local, de pestaña o de módulo no lo pierde;
 *    cerrar o recargar la app sí, y ahí pregunta el navegador. Al entrar otro usuario se olvida lo de los demás.
 *  · Los envíos en duda y los cancelados se anotan además en el aparato (`envio/enElAparato.ts`), antes de mandarlos: sobreviven
 *    a cerrar la app y a que entre otra cuenta, que no los ve.
 */
import { anotarEnvio, borrarEnvio, enviosAnotados } from '../envio/enElAparato'
import type { Edicion, Eleccion, Elecciones, FilaEnvio } from './ingredientesLogica'

export interface Envio {
  /** `en`: cuándo se mandó, o cuándo se canceló. */
  lote: string; en: number; filas: FilaEnvio[]
  /** Lo que se mandó, como se veía. */
  ediciones: ReadonlyMap<string, Edicion>
}
export interface Borrador {
  elecciones: Elecciones
  /** Ya ligados que tocó «Cambiar». */
  cambiando: ReadonlySet<string>
  /** El envío sin respuesta: sus filas quedan fijas hasta saber si entró. */
  envio: Envio | null
  /** Otros en duda de antes de cerrar la app (dos pestañas): también fijos; se resuelven de a uno. */
  enCola: readonly Envio[]
  /** Los que se cancelaron sin saber: si igual llegan tarde, se dice. */
  cancelados: readonly Envio[]
  /** Qué había ligado en la última lectura: lo elegido vale sobre eso. Recién abierta la app, lo que había al mandar lo que está en duda. */
  visto: ReadonlyMap<string, string> | null
  /** El último «Se aprovecha» revisado que se vio (`ingrediente|producto`), con su lote: la base lo repone si el producto vuelve. */
  revisados: ReadonlyMap<string, { pct: number; lote: string | null }>
}
const PANTALLA = 'ingredientes'
const guardados = new Map<string, Borrador>()
const clave = (usuario: string, local: string) => JSON.stringify([usuario, local])
export const idNuevo = () => ({ lote: crypto.randomUUID(), en: Date.now() })
const idsDe = (x: Pick<Envio, 'filas'>) => x.filas.map(f => f.insumo_id)

const pares = <T>(x: unknown, sirve: (v: unknown) => boolean): [string, T][] =>
  (Array.isArray(x) ? x : []).filter((p): p is [string, T] => Array.isArray(p) && typeof p[0] === 'string' && sirve(p[1]))
/** Lo que quedó anotado: lo que está en duda vuelve como se veía al mandarlo. */
function delAparato(usuario: string, local: string): Borrador {
  const dudas: Envio[] = [], cancelados: Envio[] = []
  const elecciones = new Map<string, Eleccion>(), visto = new Map<string, string>()
  for (const { lote, en, valor: v } of enviosAnotados(PANTALLA, usuario, local)) {
    const filas = (Array.isArray(v.filas) ? v.filas as unknown[] : []).filter((f): f is FilaEnvio => typeof (f as FilaEnvio | null)?.insumo_id === 'string')
    if (filas.length === 0) continue
    const x: Envio = { lote, en, filas, ediciones: new Map(pares<Edicion>(v.ediciones, e => Array.isArray((e as Edicion | null)?.productos))) }
    if (v.cancelado === true) { cancelados.push(x); continue }
    dudas.push(x)
    for (const id of idsDe(x)) elecciones.set(id, { edicion: x.ediciones.get(id) ?? null })
    for (const [id, h] of pares<string>(v.visto, h => typeof h === 'string')) visto.set(id, h)
  }
  // los que ya estaban ligados se estaban cambiando: siguen a la vista aunque se cancele
  return { elecciones, cambiando: new Set(visto.keys()), envio: dudas[0] ?? null, enCola: dudas.slice(1), cancelados, visto: dudas.length > 0 ? visto : null, revisados: new Map() }
}
export const leerBorrador = (usuario: string, local: string): Borrador => guardados.get(clave(usuario, local)) ?? delAparato(usuario, local)
export function guardarBorrador(usuario: string, local: string, x: Partial<Borrador>) {
  for (const k of guardados.keys()) if (JSON.parse(k)[0] !== usuario) guardados.delete(k)
  const antes = leerBorrador(usuario, local)
  const b: Borrador = { ...antes, ...x }
  if (b.envio === null && b.enCola.length > 0) { b.envio = b.enCola[0]; b.enCola = b.enCola.slice(1) }
  guardados.set(clave(usuario, local), b)
  // En el aparato, solo lo que cambió acá: otra pestaña tiene los suyos.
  const lotes = (y: Borrador) => [...(y.envio ? [y.envio] : []), ...y.enCola].map(e => e.lote)
  const anotar = (e: Envio, mas: Record<string, unknown>) => anotarEnvio(PANTALLA, usuario, local, e.lote, e.en, { filas: e.filas, ediciones: [...e.ediciones], ...mas })
  if (b.envio && !lotes(antes).includes(b.envio.lote)) anotar(b.envio, { visto: idsDe(b.envio).flatMap(id => (b.visto?.has(id) ? [[id, b.visto.get(id)]] : [])) })
  const cancelados = (y: Borrador) => y.cancelados.map(c => c.lote)
  for (const c of b.cancelados) if (!cancelados(antes).includes(c.lote)) anotar(c, { cancelado: true })
  const quedan = [...lotes(b), ...cancelados(b)]
  for (const l of [...lotes(antes), ...cancelados(antes)]) if (!quedan.includes(l)) borrarEnvio(PANTALLA, usuario, local, l)
}
export const fijasDe = (b: Pick<Borrador, 'envio' | 'enCola'>): ReadonlySet<string> => new Set([...(b.envio ? [b.envio] : []), ...b.enCola].flatMap(idsDe))
/** Lo que la persona decidió y no mandó. Una propuesta sin tocar no cuenta (vuelve igual); lo del envío en duda, tampoco. */
export function sinMandar(b: Pick<Borrador, 'elecciones' | 'envio' | 'enCola'>): string[] {
  const fijas = fijasDe(b)
  return [...b.elecciones].filter(([id, x]) => x.edicion !== null && !fijas.has(id)).map(([id]) => id)
}
/** Como cerrar la app: se va lo que está en memoria. */
export const olvidarBorradores = () => guardados.clear()
