/**
 * «Ligar ingredientes»: lo elegido y todavía no ligado, y el lote sin respuesta, por usuario y local. Vive en memoria (igual
 * que en «Ligar lo que se vende»): cambiar de local, de pestaña o de módulo no lo pierde; cerrar o recargar la app sí, y ahí
 * pregunta el navegador. Al entrar otro usuario se olvida lo de los demás.
 */
import type { Eleccion, Elecciones, FilaEnvio } from './ingredientesLogica'

export interface Pendiente {
  lote: string; filas: FilaEnvio[]
  /** Con este mismo id se mandaron contenidos distintos: la base se queda con el primero que llega. */
  mezcla: boolean
  /** Nombre de cada ingrediente que se mandó con este id. */
  nombres: ReadonlyMap<string, string>
  /** El «Se aprovecha» que se veía, por ingrediente y producto (`ingrediente|producto`), de lo que no se mandó escrito. */
  aprovecha: ReadonlyMap<string, number>
  visto: ReadonlyMap<string, string>
}
export interface Borrador {
  elecciones: Elecciones
  /** Ya ligados que tocó «Cambiar». */
  cambiando: ReadonlySet<string>
  pendiente: Pendiente | null
  /** Qué había ligado en la última lectura: lo elegido vale sobre eso. */
  visto: ReadonlyMap<string, string> | null
  /** El último «Se aprovecha» revisado que se vio (`ingrediente|producto`), con su lote: la base lo repone si el producto vuelve. */
  revisados: ReadonlyMap<string, { pct: number; lote: string | null }>
}
const VACIO: Borrador = { elecciones: new Map<string, Eleccion>(), cambiando: new Set(), pendiente: null, visto: null, revisados: new Map() }
const guardados = new Map<string, Borrador>()
const clave = (usuario: string, local: string) => JSON.stringify([usuario, local])
export const leerBorrador = (usuario: string, local: string): Borrador => guardados.get(clave(usuario, local)) ?? VACIO
export function guardarBorrador(usuario: string, local: string, x: Partial<Borrador>) {
  for (const k of guardados.keys()) if (JSON.parse(k)[0] !== usuario) guardados.delete(k)
  guardados.set(clave(usuario, local), { ...leerBorrador(usuario, local), ...x })
}
/** Lo que la persona decidió y no mandó. Lo que viene marcado solo no cuenta (vuelve igual); lo del lote sin respuesta, tampoco. */
export const sinMandar = (b: Pick<Borrador, 'elecciones' | 'pendiente'>): string[] =>
  [...b.elecciones].filter(([id, x]) => x.edicion !== null && !b.pendiente?.filas.some(f => f.insumo_id === id)).map(([id]) => id)
export const olvidarBorradores = () => guardados.clear()
