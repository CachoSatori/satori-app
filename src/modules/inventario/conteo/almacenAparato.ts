// Inventario C2 · lo que el aparato guarda en su navegador (localStorage), para contar sin señal y no perder nada.
//   · credencial del aparato (la base guarda solo su huella; vence a los 180 días o a los 35 sin uso);
//   · última lista para contar por área (nombre, unidad, orden y banda: nunca stock, costo ni proveedor);
//   · borradores por lugar y fecha (lo tecleado, hasta que sale el envío completo).
// Un navegador sin storage (modo privado) cuenta igual, pero sin red no guarda: la pantalla lo avisa.

import { esArea, parsearCatalogo, resuelto, type Area, type CatalogoConteo, type LugarConteo, type ValorLinea } from './conteoLogica'
import type { AvisoDescarte, ModoConteo } from './colaConteo'
import { todayCR } from '../../../shared/utils'

const ls = (): Storage | null => { try { return globalThis.localStorage ?? null } catch { return null } }
const leerJson = <T>(k: string): T | null => { try { const v = ls()?.getItem(k); return v ? JSON.parse(v) as T : null } catch { return null } }
const escribir = (k: string, v: unknown): boolean => { try { const s = ls(); if (!s) return false; s.setItem(k, JSON.stringify(v)); return true } catch { return false } }
const borrar = (k: string) => { try { ls()?.removeItem(k) } catch { /* nada */ } }
export const hayStorage = (): boolean => { try { const s = ls(); if (!s) return false; s.setItem('inv.prueba', '1'); s.removeItem('inv.prueba'); return true } catch { return false } }

// ── Credencial ──────────────────────────────────────────────────────────────────────────────────────────────────────
export interface CredencialAparato { credencial: string; local: string; areas: Area[]; nombre: string; vence_en: string }
const CLAVE_CRED = 'inv.aparato.credencial.v1'
export function leerCredencial(): CredencialAparato | null {
  const c = leerJson<CredencialAparato>(CLAVE_CRED)
  if (!c || typeof c.credencial !== 'string' || c.credencial.length < 32 || !c.local || !Array.isArray(c.areas)) return null
  return { ...c, areas: c.areas.filter(esArea) }
}
export const guardarCredencial = (c: CredencialAparato): boolean => escribir(CLAVE_CRED, c)

// ── Lista guardada para contar sin señal ────────────────────────────────────────────────────────────────────────────
const claveCatalogo = (modo: ModoConteo, local: string, area: Area) => `inv.conteo.catalogo:${modo}:${local}:${area}`
export function guardarCatalogo(modo: ModoConteo, c: CatalogoConteo): void {
  escribir(claveCatalogo(modo, c.local, c.area), { ...c, guardado_en: new Date().toISOString() })
}
export function leerCatalogo(modo: ModoConteo, local: string, area: Area): CatalogoConteo | null {
  // se vuelve a pasar por la lista blanca: lo guardado tampoco puede traer otra cosa
  // 339: sin señal, «hoy» es el del aparato (hora de Costa Rica): si ya llegó la fecha que sigue, vale lo que la base dijo para esa
  return parsearCatalogo(leerJson<unknown>(claveCatalogo(modo, local, area)), todayCR())
}

// ── Borradores ──────────────────────────────────────────────────────────────────────────────────────────────────────
// 267 (A1): el borrador guarda SOLO lo tecleado en este aparato que todavía no se guardó («Guardar y seguir» lo vacía:
// pasa a la cola). Antes guardaba toda la pantalla: lo ya enviado quedaba «tecleado» y, si otro aparato lo corregía, este
// lo volvía a mandar viejo (A1), o un borrador de las 13:42 salía de nuevo a las 14:30 (A3, prod 14-dic). `v: 2` marca el
// formato nuevo; uno viejo (sin `v`) solo se usa si la base no tiene nada de ese lugar hoy (no puede tapar nada).
export interface Borrador { empleado_id: string | null; valores: Record<string, ValorLinea>; actualizado: string; v?: 2 }
const claveBorrador = (modo: ModoConteo, local: string, lugar: string, fecha: string) => `inv.conteo.borrador:${modo}:${local}:${lugar}:${fecha}`
export function leerBorrador(modo: ModoConteo, local: string, lugar: string, fecha: string): Borrador | null {
  const b = leerJson<Borrador>(claveBorrador(modo, local, lugar, fecha))
  return b && b.valores && typeof b.valores === 'object' ? b : null
}
export function guardarBorrador(modo: ModoConteo, local: string, lugar: string, fecha: string, b: Borrador): boolean {
  const algo = Object.values(b.valores).some(resuelto)
  if (!algo) { borrar(claveBorrador(modo, local, lugar, fecha)); return true }
  return escribir(claveBorrador(modo, local, lugar, fecha), b)
}
export const borrarBorrador = (modo: ModoConteo, local: string, lugar: string, fecha: string) => borrar(claveBorrador(modo, local, lugar, fecha))

/** 323: lo tecleado en un reconteo va aparte de lo tecleado en el lugar: es de ESE pedido y no se mezcla. */
export const claveRecontar = (lugar: string, pedido: string) => `${lugar}#${pedido}`
/** 323: saca del borrador del lugar unos productos (los mandaron a recontar, o ya se recontaron): lo demás queda. */
export function soltarBorrador(modo: ModoConteo, local: string, lugar: string, fecha: string, productos: readonly string[]): void {
  const b = leerBorrador(modo, local, lugar, fecha)
  if (b && productos.some(p => p in b.valores)) guardarBorrador(modo, local, lugar, fecha, { ...b, valores: Object.fromEntries(Object.entries(b.valores).filter(([p]) => !productos.includes(p))) })
}

/** El borrador que vale para abrir el lugar: el del formato nuevo, o uno viejo si la base no tiene nada del lugar hoy. */
export function leerBorradorVigente(modo: ModoConteo, local: string, lugar: LugarConteo, fecha: string): Borrador | null {
  const b = leerBorrador(modo, local, lugar.id, fecha)
  if (!b) return null
  if (b.v === 2) return b
  const algoEnBase = !!lugar.envio && !lugar.envio.aprobado && (lugar.envio.lineas?.length ?? 0) + (lugar.envio.no_esta?.length ?? 0) > 0
  return algoEnBase ? null : b
}

// ── Avisos «había un dato más nuevo» (267) ──────────────────────────────────────────────────────────────────────────
// Lo que la base no guardó porque ya tenía algo más nuevo. Queda guardado hasta que alguien toque «Entendido»: si el
// envío salió solo (cola, sin nadie mirando) o se cerró la app, el aviso sigue al volver a abrir.
const claveDescartes = (modo: ModoConteo) => `inv.conteo.descartes:${modo}`
export function leerDescartes(modo: ModoConteo): AvisoDescarte[] {
  const v = leerJson<unknown>(claveDescartes(modo))
  return Array.isArray(v) ? (v as AvisoDescarte[]).filter(x => x && typeof x.id === 'string' && Array.isArray(x.productos)) : []
}
export function guardarDescartes(modo: ModoConteo, avisos: AvisoDescarte[]): void {
  if (avisos.length === 0) borrar(claveDescartes(modo)); else escribir(claveDescartes(modo), avisos)
}

// ── Área terminada (B3) ─────────────────────────────────────────────────────────────────────────────────────────────
// «Terminar conteo de <área>» deja el área terminada ese día EN ESTE APARATO (se ve; corregir va por «Pedir reconteo»).
const claveTerminada = (modo: ModoConteo, local: string, area: Area, fecha: string) => `inv.conteo.terminada:${modo}:${local}:${area}:${fecha}`
export const leerTerminada = (modo: ModoConteo, local: string, area: Area, fecha: string): boolean =>
  !!leerJson<{ en: string }>(claveTerminada(modo, local, area, fecha))?.en
export const guardarTerminada = (modo: ModoConteo, local: string, area: Area, fecha: string): boolean =>
  escribir(claveTerminada(modo, local, area, fecha), { en: new Date().toISOString() })
