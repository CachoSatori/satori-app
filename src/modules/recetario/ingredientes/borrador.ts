/**
 * «Ligar ingredientes»: lo elegido y todavía no ligado, y el envío sin respuesta, por usuario y local. Vive en memoria (igual
 * que en «Ligar lo que se vende»): cambiar de local, de pestaña o de módulo no lo pierde; cerrar o recargar la app sí, y ahí
 * pregunta el navegador. Al entrar otro usuario se olvida lo de los demás.
 */
import type { Edicion, Eleccion, Elecciones, FilaEnvio } from './ingredientesLogica'

export interface Envio {
  lote: string; filas: FilaEnvio[]
  /** Lo que se mandó, como se veía. */
  ediciones: ReadonlyMap<string, Edicion>
  nombres: ReadonlyMap<string, string>
}
export interface Borrador {
  elecciones: Elecciones
  /** Ya ligados que tocó «Cambiar». */
  cambiando: ReadonlySet<string>
  /** El envío sin respuesta: sus filas quedan fijas hasta saber si entró. */
  envio: Envio | null
  /** Los que se cancelaron sin saber: si igual llegan tarde, se dice. */
  cancelados: readonly Envio[]
  /** Qué había ligado en la última lectura: lo elegido vale sobre eso. */
  visto: ReadonlyMap<string, string> | null
  /** El último «Se aprovecha» revisado que se vio (`ingrediente|producto`), con su lote: la base lo repone si el producto vuelve. */
  revisados: ReadonlyMap<string, { pct: number; lote: string | null }>
}
const VACIO: Borrador = { elecciones: new Map<string, Eleccion>(), cambiando: new Set(), envio: null, cancelados: [], visto: null, revisados: new Map() }
const guardados = new Map<string, Borrador>()
const clave = (usuario: string, local: string) => JSON.stringify([usuario, local])
export const leerBorrador = (usuario: string, local: string): Borrador => guardados.get(clave(usuario, local)) ?? VACIO
export function guardarBorrador(usuario: string, local: string, x: Partial<Borrador>) {
  for (const k of guardados.keys()) if (JSON.parse(k)[0] !== usuario) guardados.delete(k)
  guardados.set(clave(usuario, local), { ...leerBorrador(usuario, local), ...x })
}
export const fijasDe = (b: Pick<Borrador, 'envio'>): ReadonlySet<string> => new Set(b.envio?.filas.map(f => f.insumo_id))
/** Lo que la persona decidió y no mandó. Lo que viene marcado solo no cuenta (vuelve igual); lo del envío en duda, tampoco. */
export const sinMandar = (b: Pick<Borrador, 'elecciones' | 'envio'>): string[] =>
  [...b.elecciones].filter(([id, x]) => x.edicion !== null && !fijasDe(b).has(id)).map(([id]) => id)
export const olvidarBorradores = () => guardados.clear()
