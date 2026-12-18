/**
 * Mig 280 · «Recetas · lo que falta»: prioridad de cada ficha por la VENTA que destraba. Lógica PURA.
 *
 *  · La venta es la neta de los últimos 30 días del PoS por código (`pos_ventas_productos`, la misma fuente de Ventas
 *    v2): solo líneas cuya familia es venta (`esLineaDeVenta`, la firmada), sobre la neta del período (`neta_cts`).
 *  · Cada código se empareja con UNA ficha de plato o reventa por nombre, con la similitud que ya existe
 *    (`similitud` de src/shared/fe/sugerencias.ts, Dice sobre palabras). Por debajo del umbral no hay pareja.
 *  · El emparejamiento SOLO ORDENA la encuesta: no liga la ficha al código del PoS (eso es otro paso).
 *  · A la base viaja solo la fracción de la venta (0–1) por ficha: nunca montos.
 */
import { similitud } from '../../../shared/fe/sugerencias'
import { esLineaDeVenta } from '../../ventas/netaVenta'
import type { VentasProductosRpc } from '../../../shared/api/posNdf'

/** Similitud mínima para emparejar un código con una ficha (la misma que «se parece» en sugerencias.ts). */
export const UMBRAL_PAREJA = 0.5
/** Tipos de ficha que se venden (una preparación no tiene código del PoS). */
const TIPOS_VENTA = new Set(['plato', 'reventa'])

export interface CodigoVenta { codigo: string; nombre: string; cts: number }
export interface RecetaParaPareja { id: string; nombre: string; tipo: string; activa?: boolean }
export interface Pareja { codigo: string; nombre: string; cts: number; recetaId: string | null; similitud: number }
export interface ItemPrioridad { receta_id: string; venta_pct: number; codigos: number }

/** Venta por código (solo familias de venta; cts > 0), de mayor a menor, y la neta del período. */
export function ventaPorCodigo(rpc: Pick<VentasProductosRpc, 'productos' | 'catalogo' | 'netaCts'>): { codigos: CodigoVenta[]; netaCts: number } {
  const nombreCat = new Map(rpc.catalogo.map(c => [c.codigo, c.nombre]))
  const acc = new Map<string, CodigoVenta>()
  for (const f of rpc.productos) {
    if (f.codigo === null || !esLineaDeVenta(f.familia)) continue
    const c = acc.get(f.codigo) ?? { codigo: f.codigo, nombre: nombreCat.get(f.codigo) ?? f.nombre ?? f.codigo, cts: 0 }
    c.cts += f.montoCts
    acc.set(f.codigo, c)
  }
  const codigos = [...acc.values()].filter(c => c.cts > 0)
    .sort((a, b) => b.cts - a.cts || a.codigo.localeCompare(b.codigo))
  return { codigos, netaCts: rpc.netaCts }
}

/** La mejor ficha (plato o reventa, activa) para cada código: mayor similitud; empate → nombre y id. */
export function emparejar(codigos: readonly CodigoVenta[], recetas: readonly RecetaParaPareja[]): Pareja[] {
  const candidatas = recetas.filter(r => TIPOS_VENTA.has(r.tipo) && r.activa !== false)
    .slice().sort((a, b) => a.nombre.localeCompare(b.nombre, 'es') || a.id.localeCompare(b.id))
  return codigos.map(c => {
    let mejor: RecetaParaPareja | null = null
    let s = 0
    for (const r of candidatas) {
      const x = similitud(c.nombre, r.nombre)
      if (x > s) { s = x; mejor = r }
    }
    return { ...c, recetaId: mejor && s >= UMBRAL_PAREJA ? mejor.id : null, similitud: Math.round(s * 1000) / 1000 }
  })
}

/** Lo que se guarda: parte de la venta por ficha (redondeada hacia abajo a 6 decimales: la suma nunca pasa de 1). */
export function itemsPrioridad(parejas: readonly Pareja[], netaCts: number): ItemPrioridad[] {
  if (!(netaCts > 0)) return []
  const acc = new Map<string, { cts: number; codigos: number }>()
  for (const p of parejas) {
    if (!p.recetaId) continue
    const a = acc.get(p.recetaId) ?? { cts: 0, codigos: 0 }
    a.cts += p.cts; a.codigos += 1
    acc.set(p.recetaId, a)
  }
  return [...acc.entries()]
    .map(([receta_id, a]) => ({ receta_id, venta_pct: Math.min(1, Math.floor((a.cts / netaCts) * 1e6) / 1e6), codigos: a.codigos }))
    .filter(i => i.venta_pct > 0)
    .sort((a, b) => b.venta_pct - a.venta_pct || a.receta_id.localeCompare(b.receta_id))
}

/** Para mostrar: cuántos códigos hacen el 80 % de la venta y qué parte de la venta tiene ficha emparejada (en %). */
export function resumenParejas(parejas: readonly Pareja[], netaCts: number): { codigos80: number; codigos: number; conFichaPct: number; sinPareja80: number } {
  if (!(netaCts > 0)) return { codigos80: 0, codigos: parejas.length, conFichaPct: 0, sinPareja80: 0 }
  let acum = 0; let codigos80 = 0; let sinPareja80 = 0
  for (const p of parejas) {
    if (acum >= 0.8 * netaCts) break
    acum += p.cts; codigos80 += 1
    if (!p.recetaId) sinPareja80 += 1
  }
  const con = parejas.reduce((s, p) => s + (p.recetaId ? p.cts : 0), 0)
  return { codigos80, codigos: parejas.length, conFichaPct: Math.round((con / netaCts) * 1000) / 10, sinPareja80 }
}
