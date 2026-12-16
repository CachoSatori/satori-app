// «Lugares y orden» en Satori Conteo (mig 270) · lógica pura: leer la respuesta de la base, el link directo y si ESTE
// aparato tiene un conteo a medias de un lugar (sin enviar o en la cola). La base frena lo que ya se contó y se envió;
// esto frena lo que todavía vive solo en la tablet (borrador o cola sin señal), que la base no puede ver.

import { esArea, type Area } from './conteoLogica'
import type { ItemCola } from './colaConteo'

export interface ProductoDelLugar { id: string; nombre: string; unidad: string; contado: boolean }
export interface LugarAparato { id: string; nombre: string; orden: number; conteoAbierto: boolean; productos: ProductoDelLugar[] }
export interface LugaresAparato { local: string; area: Area; lugares: LugarAparato[] }

const obj = (d: unknown): Record<string, unknown> => (d && typeof d === 'object' && !Array.isArray(d) ? d as Record<string, unknown> : {})
const arr = (d: unknown): unknown[] => (Array.isArray(d) ? d : [])
const txt = (x: unknown): string => (typeof x === 'string' ? x : '')

/** Respuesta de inv_aparato_lugares → pantalla. Sin local o área válidos: null (ilegible). */
export function parsearLugares(d: unknown): LugaresAparato | null {
  const r = obj(d)
  const local = txt(r.local)
  if (!local || !esArea(r.area)) return null
  return {
    local, area: r.area,
    lugares: arr(r.lugares).map(x => {
      const l = obj(x)
      return {
        id: txt(l.id), nombre: txt(l.nombre), orden: Number(l.orden) || 0, conteoAbierto: l.conteo_abierto === true,
        productos: arr(l.productos).map(y => {
          const p = obj(y)
          return { id: txt(p.id), nombre: txt(p.nombre), unidad: txt(p.unidad), contado: p.contado === true }
        }).filter(p => p.id),
      }
    }).filter(l => l.id),
  }
}

/** `#lugares`, `#lugares-barra`, `#lugares/cocina`… */
export const pideLugares = (hash: string): boolean => /^#lugares(?:[-:/](barra|cocina))?$/i.test(hash.trim())
export const areaDelLinkLugares = (hash: string): Area | null => {
  const m = /^#lugares[-:/](barra|cocina)$/i.exec(hash.trim())
  return m ? (m[1].toLowerCase() as Area) : null
}

/** Lo que el aparato guarda de un conteo: la cola de envíos y los borradores por lugar (clave de almacenAparato). */
export interface LecturaAparato { cola: readonly ItemCola[]; claves: readonly string[]; leer: (clave: string) => string | null }

/**
 * Lugares con un conteo a medias EN ESTE APARATO: un envío en la cola (sin señal, por confirmar o rechazado) o un
 * borrador con algo tecleado de una fecha de conteo que todavía se puede enviar (`desde` = ayer en CR, AAAA-MM-DD;
 * un borrador viejo que quedó olvidado no frena). Mover un producto de ahí haría que ese envío falle («un producto no
 * está en este lugar») o que se pierda lo tecleado; la pantalla lo frena y explica.
 */
export function lugaresAMedias(local: string, a: LecturaAparato, desde: string): Set<string> {
  const ids = new Set<string>()
  for (const i of a.cola) if (i.local === local && i.modo === 'aparato') ids.add(i.envio.lugar_id)
  const prefijo = `inv.conteo.borrador:aparato:${local}:`
  for (const k of a.claves) {
    if (!k.startsWith(prefijo)) continue
    const [lugar, fecha] = k.slice(prefijo.length).split(':')
    if (!lugar || !fecha || fecha < desde) continue
    try {
      const b = obj(JSON.parse(a.leer(k) ?? 'null'))
      if (Object.values(obj(b.valores)).some(v => obj(v).cantidad !== null && obj(v).cantidad !== undefined)) ids.add(lugar)
    } catch { /* borrador ilegible: no cuenta */ }
  }
  return ids
}

/** Ayer en Costa Rica (AAAA-MM-DD), a partir de hoy CR: el primer día cuyo conteo todavía se puede enviar. */
export function ayer(hoy: string): string {
  const d = new Date(`${hoy}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

/** La lectura real del aparato (localStorage). Sin storage: nada a medias. */
export function lecturaLocal(cola: readonly ItemCola[]): LecturaAparato {
  try {
    const ls = window.localStorage
    const claves: string[] = []
    for (let i = 0; i < ls.length; i++) { const k = ls.key(i); if (k) claves.push(k) }
    return { cola, claves, leer: k => ls.getItem(k) }
  } catch {
    return { cola, claves: [], leer: () => null }
  }
}
