/**
 * «Ligar lo que se vende»: lo elegido y todavía no ligado, y el lote que quedó sin respuesta, por usuario y local. Vive en
 * memoria (no en el aparato): cambiar de local, de pestaña o de módulo no lo pierde; cerrar o recargar la app sí, y ahí
 * avisa el navegador. Nadie ve lo de otro usuario: al entrar uno se olvida lo de los demás.
 */
import type { Elecciones } from './ventaLogica'

export interface Pendiente {
  lote: string; filas: Record<string, unknown>[]
  /** Con este mismo id se mandaron contenidos distintos: la base se queda con el primero que llega. */
  mezcla: boolean
  lista: 'sinDecidir' | 'decididos'
  visto: ReadonlyMap<string, string>; deOtro: string[]; conDecision: number
}
export interface Borrador { elecciones: Elecciones; pendiente: Pendiente | null; visto: ReadonlyMap<string, string> | null }

const VACIO: Borrador = { elecciones: { sinDecidir: new Map(), decididos: new Map() }, pendiente: null, visto: null }
const guardados = new Map<string, Borrador>()
const clave = (usuario: string, local: string) => JSON.stringify([usuario, local])
export const leerBorrador = (usuario: string, local: string): Borrador => guardados.get(clave(usuario, local)) ?? VACIO
export function guardarBorrador(usuario: string, local: string, x: Partial<Borrador>) {
  for (const k of guardados.keys()) if (JSON.parse(k)[0] !== usuario) guardados.delete(k)
  guardados.set(clave(usuario, local), { ...leerBorrador(usuario, local), ...x })
}
/** Lo que la persona marcó y no mandó. Lo que viene marcado solo no cuenta: vuelve igual. */
export const sinMandar = (e: Elecciones) => [...e.sinDecidir.values(), ...e.decididos.values()].filter(x => x.marca && x.decision !== null).length
export const olvidarBorradores = () => guardados.clear()
