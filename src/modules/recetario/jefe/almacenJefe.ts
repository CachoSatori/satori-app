/**
 * Recetario PR 4 · lo que la pantalla del jefe guarda en el aparato (localStorage), para leer y corregir sin señal (§2.8):
 *   · la última lista de fichas por local, área y jefe (YA pasada por la lista blanca de `parsearDatosJefe`: sin plata y
 *     sin texto con montos), con su hora;
 *   · la revisión que el jefe está corrigiendo, por ficha, con el id de la propuesta (un reintento manda el MISMO id:
 *     la base no duplica) y si quedó «sin enviar».
 * Nada se da por enviado sin la respuesta de la base. Todo se borra al revocar el aparato (`borrarTodo`).
 */
import { parsearDatosJefe, type AccionJefe, type DatosJefe, type Revision } from './jefeLogica'

const PREFIJO = 'rec.jefe.'
const ls = (): Storage | null => { try { return globalThis.localStorage ?? null } catch { return null } }
const leer = <T>(k: string): T | null => { try { const v = ls()?.getItem(k); return v ? JSON.parse(v) as T : null } catch { return null } }
const escribir = (k: string, v: unknown): boolean => { try { const x = ls(); if (!x) return false; x.setItem(k, JSON.stringify(v)); return true } catch { return false } }
const borrar = (k: string) => { try { ls()?.removeItem(k) } catch { /* nada */ } }

export type Modo = 'aparato' | 'sesion'
const claveLista = (modo: Modo, local: string, area: string, jefe: string) => `${PREFIJO}lista:${modo}:${local}:${area}:${jefe}`
const claveRev = (modo: Modo, local: string, area: string, receta: string) => `${PREFIJO}rev:${modo}:${local}:${area}:${receta}`

/** Guarda la última lista (ya en lista blanca). La cruda del servidor nunca se guarda. */
export function guardarLista(modo: Modo, jefe: string, crudo: unknown): void {
  const d = parsearDatosJefe(crudo)
  if (!d || d.fichas === null) return
  escribir(claveLista(modo, d.local, d.area, jefe), { datos: crudo, guardado_en: new Date().toISOString() })
}
export function leerLista(modo: Modo, local: string, area: string, jefe: string): { datos: DatosJefe; guardadoEn: string } | null {
  const x = leer<{ datos: unknown; guardado_en: string }>(claveLista(modo, local, area, jefe))
  // se vuelve a pasar por la lista blanca: lo guardado tampoco puede traer otra cosa
  const d = x ? parsearDatosJefe(x.datos) : null
  return d && d.fichas ? { datos: d, guardadoEn: x!.guardado_en } : null
}

export interface RevGuardada {
  id: string
  accion: AccionJefe
  rev: Revision
  sobreVersion: string | null
  sinEnviar: boolean
  actualizado: string
}
export function leerRev(modo: Modo, local: string, area: string, receta: string): RevGuardada | null {
  const r = leer<RevGuardada>(claveRev(modo, local, area, receta))
  return r && typeof r.id === 'string' && r.rev && Array.isArray(r.rev.lineas) ? r : null
}
export const guardarRev = (modo: Modo, local: string, area: string, receta: string, r: RevGuardada): boolean =>
  escribir(claveRev(modo, local, area, receta), r)
export const borrarRev = (modo: Modo, local: string, area: string, receta: string) => borrar(claveRev(modo, local, area, receta))

/** El último jefe que revisó en este aparato (para abrir la lista guardada sin señal). */
const claveUltimo = (modo: Modo, local: string, area: string) => `${PREFIJO}ultimo:${modo}:${local}:${area}`
export const guardarUltimoJefe = (modo: Modo, local: string, area: string, jefe: string) => { if (jefe) escribir(claveUltimo(modo, local, area), jefe) }
export const leerUltimoJefe = (modo: Modo, local: string, area: string): string | null => {
  const j = leer<unknown>(claveUltimo(modo, local, area))
  return typeof j === 'string' && j ? j : null
}

/** Las fichas con algo sin enviar en este aparato. */
export function recetasSinEnviar(modo: Modo, local: string, area: string): Set<string> {
  const out = new Set<string>()
  const x = ls(); if (!x) return out
  const pre = `${PREFIJO}rev:${modo}:${local}:${area}:`
  for (let i = 0; i < x.length; i++) {
    const k = x.key(i)
    if (k && k.startsWith(pre) && leer<RevGuardada>(k)?.sinEnviar) out.add(k.slice(pre.length))
  }
  return out
}

/** Al revocar el aparato (o cerrar sesión): las recetas son secreto del negocio (§3.6). */
export function borrarTodo(): void {
  const x = ls(); if (!x) return
  const ks: string[] = []
  for (let i = 0; i < x.length; i++) { const k = x.key(i); if (k && k.startsWith(PREFIJO)) ks.push(k) }
  ks.forEach(borrar)
}
