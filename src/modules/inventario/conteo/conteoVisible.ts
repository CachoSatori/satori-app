// Inventario C2 · ¿se ve /conteo? Mientras «📊 Stock y conteos» (pestaña `dashboard`) esté en pausa, solo el owner con el interruptor
// «Ver pantallas en pausa» prendido en algún local (Admin → Locales). No es un permiso: la base decide cada acción.
import { estaEnPausa, leerVerPausa, puedeVerPausa } from '../../../shared/pantallasPausa'

export function conteoVisible(rol: string, usuario: string | undefined, localesConInterruptor: readonly string[]): boolean {
  if (!rol || rol === 'proveedor') return false
  if (!estaEnPausa('dashboard')) return true
  return puedeVerPausa(rol) && localesConInterruptor.some(l => leerVerPausa(rol, usuario, l))
}
