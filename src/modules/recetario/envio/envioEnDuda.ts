/**
 * Un envío que quedó sin respuesta (señal cortada o tope de espera): no se sabe si entró. La regla es una sola y la usan
 * las pantallas que ligan en lote con id del cliente (298: la base acepta un id una sola vez y al repetirlo contesta qué pasó):
 *   · mientras no se sabe, sus filas quedan fijas y no se manda nada más;
 *   · el único paso es comprobarlo: entró (se cuenta con su resultado) o no entró (se manda LO MISMO con el mismo id, o se cancela).
 */
import type { Res } from '../../../shared/api/recetarioPublicar'

export type Duda = 'sin_saber' | 'no_entro'
export type Resuelto<R> = { que: 'entro'; r: R } | { que: 'rechazado'; error: string } | { que: Duda }
export interface Envio<R> {
  lote: string
  /** Relee y devuelve los ids de los últimos lotes. null = no se pudo leer. */
  lotes: () => Promise<readonly string[] | null>
  /** Manda las mismas filas con el mismo id. */
  mandar: () => Promise<Res<R>>
}
export async function comprobarEnvio<R>(e: Envio<R>): Promise<Resuelto<R>> {
  const ids = await e.lotes()
  if (!ids) return { que: 'sin_saber' }
  if (!ids.includes(e.lote)) return { que: 'no_entro' }
  const r = await e.mandar()   // ya entró: no liga de nuevo, contesta qué pasó con cada fila
  return r.ok ? { que: 'entro', r: r.dato } : r.red ? { que: 'sin_saber' } : { que: 'rechazado', error: `Lo que mandaste llegó, pero no se pudo leer qué pasó: mirá los últimos, abajo. ${r.error}` }
}
export async function mandarEnvio<R>(e: Envio<R>): Promise<Resuelto<R>> {
  const r = await e.mandar()
  return r.ok ? { que: 'entro', r: r.dato } : r.red ? comprobarEnvio(e) : { que: 'rechazado', error: r.error }
}
