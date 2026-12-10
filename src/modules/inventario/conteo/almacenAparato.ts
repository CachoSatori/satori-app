// Inventario C2 · lo que el aparato guarda en su navegador (localStorage), para contar sin señal y no perder nada.
//   · credencial del aparato (la base guarda solo su huella; vence a los 180 días o a los 35 sin uso);
//   · última lista para contar por área (nombre, unidad, orden y banda: nunca stock, costo ni proveedor);
//   · borradores por lugar y fecha (lo tecleado, hasta que sale el envío completo).
// Un navegador sin storage (modo privado) cuenta igual, pero sin red no guarda: la pantalla lo avisa.

import { esArea, parsearCatalogo, type Area, type CatalogoConteo, type ValorLinea } from './conteoLogica'
import type { ModoConteo } from './colaConteo'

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
export const olvidarCredencial = () => borrar(CLAVE_CRED)

// ── Lista guardada para contar sin señal ────────────────────────────────────────────────────────────────────────────
const claveCatalogo = (modo: ModoConteo, local: string, area: Area) => `inv.conteo.catalogo:${modo}:${local}:${area}`
export function guardarCatalogo(modo: ModoConteo, c: CatalogoConteo): void {
  escribir(claveCatalogo(modo, c.local, c.area), { ...c, guardado_en: new Date().toISOString() })
}
export function leerCatalogo(modo: ModoConteo, local: string, area: Area): CatalogoConteo | null {
  // se vuelve a pasar por la lista blanca: lo guardado tampoco puede traer otra cosa
  return parsearCatalogo(leerJson<unknown>(claveCatalogo(modo, local, area)))
}

// ── Borradores ──────────────────────────────────────────────────────────────────────────────────────────────────────
export interface Borrador { empleado_id: string | null; valores: Record<string, ValorLinea>; actualizado: string }
const claveBorrador = (modo: ModoConteo, local: string, lugar: string, fecha: string) => `inv.conteo.borrador:${modo}:${local}:${lugar}:${fecha}`
export function leerBorrador(modo: ModoConteo, local: string, lugar: string, fecha: string): Borrador | null {
  const b = leerJson<Borrador>(claveBorrador(modo, local, lugar, fecha))
  return b && b.valores && typeof b.valores === 'object' ? b : null
}
export function guardarBorrador(modo: ModoConteo, local: string, lugar: string, fecha: string, b: Borrador): boolean {
  const algo = Object.values(b.valores).some(v => v && v.cantidad !== null)
  if (!algo) { borrar(claveBorrador(modo, local, lugar, fecha)); return true }
  return escribir(claveBorrador(modo, local, lugar, fecha), b)
}
export const borrarBorrador = (modo: ModoConteo, local: string, lugar: string, fecha: string) => borrar(claveBorrador(modo, local, lugar, fecha))
