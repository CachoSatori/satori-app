// Mig 304 · Un producto que se cuenta en Barra y en Cocina («compartido»). Lógica pura, sin red ni DOM.
//   · La marca del dueño solo deja ponerlo en lugares de las dos áreas; los números miran los lugares reales.
//   · Una compra no dice a qué área fue: ningún número «por área» de un compartido se puede saber. Va «—» con el motivo.
import { AREAS, NOMBRE_AREA, type Area } from './conteoLogica'

export interface LugarCompartido { id: string; nombre: string; area: Area }
export interface Compartido {
  productoId: string
  nombre: string
  /** Marcado hoy por el dueño. false: ya no, pero hubo fechas en que se contó en las dos. */
  marcado: boolean
  lugares: LugarCompartido[]
  /** Primer y último día (CR) en que tuvo lugar en las dos áreas; hasta null = sigue; desde null = nunca. */
  juntosDesde: string | null
  juntosHasta: string | null
}

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {})
const txt = (x: unknown): string => (typeof x === 'string' ? x : '')

export function parsearCompartidos(d: unknown): Compartido[] {
  return (Array.isArray(d) ? d : []).map(x => {
    const o = obj(x)
    return {
      productoId: txt(o.producto_id), nombre: txt(o.nombre), marcado: o.marcado === true,
      juntosDesde: txt(o.juntos_desde) || null, juntosHasta: txt(o.juntos_hasta) || null,
      lugares: (Array.isArray(o.lugares) ? o.lugares : []).map(y => { const l = obj(y); return { id: txt(l.id), nombre: txt(l.nombre), area: l.area as Area } })
        .filter(l => l.id && AREAS.includes(l.area)),
    }
  }).filter(c => c.productoId)
}

export const otraArea = (a: Area): Area => (a === 'barra' ? 'cocina' : 'barra')
export const enLasDos = (ls: readonly { area: Area }[]): boolean => AREAS.every(a => ls.some(l => l.area === a))
export const marcadosDe = (cs: readonly Compartido[]): ReadonlySet<string> => new Set(cs.filter(c => c.marcado).map(c => c.productoId))
/** «Cámara (Cocina), Estante (Cocina)». */
export const lugaresConArea = (ls: readonly { nombre: string; area: Area }[]): string => ls.map(l => `${l.nombre} (${NOMBRE_AREA[l.area]})`).join(', ')

/** Productos que estuvieron en las dos áreas en algún día entre las dos fechas de un detalle: ahí no se hace la cuenta. */
export function compartidosEntre(cs: readonly Compartido[], desde: string | null, hasta: string): ReadonlySet<string> {
  return new Set(cs.filter(c => c.juntosDesde !== null && c.juntosDesde <= hasta && (c.juntosHasta === null || c.juntosHasta >= (desde ?? hasta)))
    .map(c => c.productoId))
}

// ── Catálogo: el interruptor del dueño ──────────────────────────────────────────────────────────────────────────────
export const TEXTO_COMPARTIR = 'Cada área cuenta lo suyo. El gasto sale en una línea aparte, «Compartidos», y no suma en el total de Barra ni en el de Cocina.'
/** Por qué el interruptor está apagado; null = se puede tocar. */
export function frenoCompartir(p: { area: string; activo: boolean }, c: Compartido | null): string | null {
  if (c?.marcado) {
    return enLasDos(c.lugares) ? `No se puede quitar: hoy se cuenta en las dos áreas (${lugaresConArea(c.lugares)}). Primero sacalo de una, en «Lugares».` : null
  }
  if (!p.activo) return 'El artículo está inactivo.'
  if (p.area !== 'general') return 'Para contarlo en las dos áreas, su área tiene que ser «General». Se cambia en «Editar artículo…».'
  return null
}

// ── Sacarlo de un área ──────────────────────────────────────────────────────────────────────────────────────────────
export const avisoSacar = (area: Area): string =>
  `Es un producto compartido: lo que queda en ${NOMBRE_AREA[area]} cuenta como gastado. Primero contá o pasá lo que queda.`
/** ¿Con estos lugares en el área, el compartido se queda sin ninguno acá mientras sigue en la otra? */
export const saleDelArea = (lugares: readonly { id: string; area: Area }[], area: Area, quedan: readonly string[]): boolean =>
  enLasDos(lugares) && !lugares.some(l => l.area === area && quedan.includes(l.id))
