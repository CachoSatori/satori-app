/**
 * Mig 280 · «Recetas · lo que falta»: prioridad de cada ficha por la VENTA que destraba. Lógica PURA.
 *
 *  · La venta es la neta de los últimos 30 días del PoS por código (`pos_ventas_productos`, la misma fuente de Ventas
 *    v2): solo líneas cuya familia es venta (`esLineaDeVenta`, la firmada), sobre la neta del período (`neta_cts`).
 *  · Con códigos ya ligados a su ficha (298) manda eso (`parejasLigadas`); el nombre queda para un local sin nada ligado.
 *  · Cada código se empareja con UNA ficha de plato o reventa por nombre, con la similitud que ya existe
 *    (`similitud` de src/shared/fe/sugerencias.ts, Dice sobre palabras). Por debajo del umbral no hay pareja.
 *  · El emparejamiento SOLO ORDENA la encuesta: no liga la ficha al código del PoS (eso es otro paso).
 *  · A la base viaja solo la fracción de la venta (0–1) por ficha: nunca montos. La base de las partes es la suma de los
 *    códigos con venta positiva (no la neta del período): un código en negativo no rompe la prioridad.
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

/** Las parejas de lo ya ligado (298): nada se adivina por el nombre. Un código sin ligar o que «no gasta producto» queda sin
 *  ficha, pero su venta sigue en la base. */
export const parejasLigadas = (codigos: readonly CodigoVenta[], ligado: ReadonlyMap<string, string | null>): Pareja[] =>
  codigos.map(c => { const id = ligado.get(c.codigo) ?? null; return { ...c, recetaId: id, similitud: id ? 1 : 0 } })

/** Base de las partes: la suma de las ventas POSITIVAS por código. Un código con venta neta negativa (devoluciones,
 *  ajustes) no entra ni achica la base: no puede dar partes negativas ni hacer que la suma pase de 1. */
export function baseVenta(parejas: readonly Pick<Pareja, 'cts'>[]): number {
  return parejas.reduce((s, p) => s + (p.cts > 0 ? p.cts : 0), 0)
}

/** Lo que se guarda: parte de la venta por ficha sobre la base de positivos (redondeada hacia abajo a 6 decimales: la
 *  suma nunca pasa de 1). Solo códigos con venta positiva. */
export function itemsPrioridad(parejas: readonly Pareja[]): ItemPrioridad[] {
  const base = baseVenta(parejas)
  if (!(base > 0)) return []
  const acc = new Map<string, { cts: number; codigos: number }>()
  for (const p of parejas) {
    if (!p.recetaId || !(p.cts > 0)) continue
    const a = acc.get(p.recetaId) ?? { cts: 0, codigos: 0 }
    a.cts += p.cts; a.codigos += 1
    acc.set(p.recetaId, a)
  }
  return [...acc.entries()]
    .map(([receta_id, a]) => ({ receta_id, venta_pct: Math.min(1, Math.floor((a.cts / base) * 1e6) / 1e6), codigos: a.codigos }))
    .filter(i => i.venta_pct > 0)
    .sort((a, b) => b.venta_pct - a.venta_pct || a.receta_id.localeCompare(b.receta_id))
}

/** Para mostrar: cuántos códigos hacen el 80 % de la venta (base de positivos), qué parte tiene ficha emparejada (en %) y
 *  cuántos de esos códigos no tienen ficha parecida. */
export function resumenParejas(parejas: readonly Pareja[]): { codigos80: number; codigos: number; conFichaPct: number; sinPareja80: number } {
  const pos = parejas.filter(p => p.cts > 0).slice().sort((a, b) => b.cts - a.cts)
  const base = baseVenta(pos)
  if (!(base > 0)) return { codigos80: 0, codigos: pos.length, conFichaPct: 0, sinPareja80: 0 }
  let acum = 0; let codigos80 = 0; let sinPareja80 = 0
  for (const p of pos) {
    if (acum >= 0.8 * base) break
    acum += p.cts; codigos80 += 1
    if (!p.recetaId) sinPareja80 += 1
  }
  const con = pos.reduce((s, p) => s + (p.recetaId ? p.cts : 0), 0)
  return { codigos80, codigos: pos.length, conFichaPct: Math.round((con / base) * 1000) / 10, sinPareja80 }
}
