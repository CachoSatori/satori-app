/**
 * Recetario PR 4 · lo que la pantalla del jefe guarda en el aparato (localStorage), para leer y corregir sin señal (§2.8):
 *   · la última lista de fichas por dueño (la tablet o el usuario), local y área, YA pasada por la lista blanca de
 *     `parsearDatosJefe`: la respuesta cruda (que puede traer texto con montos) nunca se guarda;
 *   · lo que el jefe hizo con cada ficha (`RevGuardada`): qué confirmó (la acción), con qué contenido, SOBRE QUÉ estado de
 *     la base lo hizo y si está sin enviar o ya enviado. Las decisiones con eso viven en `revisionLocal.ts`.
 * Las claves llevan de quién es («tablet» o el id del usuario): en un equipo compartido nadie ve lo de otro.
 * Al revocar el aparato o cerrar sesión se borra lo suyo (§3.6); lo que estaba sin enviar se informa, nunca en silencio.
 */
import type { AccionJefe, DatosJefe, FichaJefe, Revision } from './jefeLogica'

const PREFIJO = 'rec.jefe.'
const ls = (): Storage | null => { try { return globalThis.localStorage ?? null } catch { return null } }
const leer = <T>(k: string): T | null => { try { const v = ls()?.getItem(k); return v ? JSON.parse(v) as T : null } catch { return null } }
const escribir = (k: string, v: unknown): boolean => { try { const x = ls(); if (!x) return false; x.setItem(k, JSON.stringify(v)); return true } catch { return false } }
const borrar = (k: string) => { try { ls()?.removeItem(k) } catch { /* nada */ } }
const claves = (): string[] => {
  try { const x = ls(); return x ? Array.from({ length: x.length }, (_, i) => x.key(i)).filter((k): k is string => !!k && k.startsWith(PREFIJO)) : [] } catch { return [] }
}

export type Modo = 'aparato' | 'sesion'
/** De quién y de qué es lo guardado. `quien`: «tablet» (aparato) o el id del usuario (sesión). */
export interface Donde { modo: Modo; quien: string; local: string; area: string }
const clave = (que: string, d: Donde) => `${PREFIJO}${que}:${d.modo}:${d.quien}:${d.local}:${d.area}`
const claveRev = (d: Donde, receta: string) => `${clave('rev', d)}:${receta}`

// ── La lista para leer sin señal ─────────────────────────────────────────────────────────────────────────────────────
/** Guarda la última lista (lo ya filtrado). `false` = no entró en el aparato. */
export function guardarLista(d: Donde, datos: DatosJefe): boolean {
  return datos.fichas !== null && escribir(clave('lista', d), { v: 2, datos, guardado_en: new Date().toISOString() })
}
export function leerLista(d: Donde): { datos: DatosJefe & { fichas: FichaJefe[] }; guardadoEn: string } | null {
  const x = leer<{ v?: number; datos?: DatosJefe; guardado_en?: string }>(clave('lista', d))
  return x?.v === 2 && x.datos && Array.isArray(x.datos.fichas) ? { datos: x.datos as DatosJefe & { fichas: FichaJefe[] }, guardadoEn: x.guardado_en ?? '' } : null
}

// ── Lo que el jefe hizo con una ficha ────────────────────────────────────────────────────────────────────────────────
export interface RevGuardada {
  v: 2
  /** Id de la propuesta: un reintento manda el MISMO (la base no duplica). */
  id: string
  /** Nombre de la ficha (para poder decir qué quedó sin enviar aunque la ficha ya no esté en la lista). */
  nombre: string
  /** borrador = corrigió y no tocó Enviar · sin_enviar = tocó Enviar y la base no lo confirmó · enviada = la base lo confirmó. */
  estado: 'borrador' | 'sin_enviar' | 'enviada'
  /** Quedó sin enviar por falta de señal (y no por un rechazo de la base). */
  porSenal: boolean
  /** Lo que confirmó: el reintento manda ESTA acción. */
  accion: AccionJefe
  rev: Revision
  /** Sobre qué estado de la base se hizo (`sello`): si la base cambió, no se pisa sin mostrarlo. */
  base: string
  /** Huellas de lo que esta tablet ya mandó con este id: si se perdió la respuesta, reconoce lo suyo. */
  intentos: string[]
  actualizado: string
}
const valida = (r: RevGuardada | null): RevGuardada | null =>
  r && r.v === 2 && typeof r.id === 'string' && typeof r.accion === 'string' && r.rev && Array.isArray(r.rev.lineas) && Array.isArray(r.intentos) ? r : null

/** Lo que no entró en el aparato (memoria llena): vive mientras la app esté abierta, y la pantalla lo dice. */
const enMemoria = new Map<string, RevGuardada>()

export const leerRev = (d: Donde, receta: string): RevGuardada | null => {
  const k = claveRev(d, receta)
  return enMemoria.get(k) ?? valida(leer<RevGuardada>(k))
}
/** `false` = NO quedó guardada en el aparato (solo mientras la app siga abierta). */
export function guardarRev(d: Donde, receta: string, r: RevGuardada): boolean {
  const k = claveRev(d, receta)
  if (escribir(k, r)) { enMemoria.delete(k); return true }
  enMemoria.set(k, r)
  // ya enviada: lo viejo «sin enviar» no puede volver a aparecer
  if (r.estado === 'enviada') borrar(k)
  return false
}
export const borrarRev = (d: Donde, receta: string) => { const k = claveRev(d, receta); enMemoria.delete(k); borrar(k) }
export const soloEnMemoria = (d: Donde, receta: string) => enMemoria.has(claveRev(d, receta))

/** Todo lo guardado de fichas de ese local y área, por id de ficha. */
export function revsGuardadas(d: Donde): Map<string, RevGuardada> {
  const pre = `${clave('rev', d)}:`
  const out = new Map<string, RevGuardada>()
  for (const k of new Set([...claves(), ...enMemoria.keys()])) {
    if (!k.startsWith(pre)) continue
    const receta = k.slice(pre.length); const r = leerRev(d, receta)
    if (r) out.set(receta, r)
  }
  return out
}

/** El último jefe que revisó en este aparato (para abrir la lista guardada sin señal). */
export const guardarUltimoJefe = (d: Donde, jefe: string) => { if (jefe) escribir(clave('ultimo', d), jefe) }
export const leerUltimoJefe = (d: Donde): string | null => {
  const j = leer<unknown>(clave('ultimo', d))
  return typeof j === 'string' && j ? j : null
}

/** Los puestos de jefe del usuario (para llegar a la lista guardada sin señal). */
export const guardarPuestos = (usuario: string, p: unknown) => { escribir(`${PREFIJO}puestos:sesion:${usuario}`, p) }
export const leerPuestos = (usuario: string): unknown => leer<unknown>(`${PREFIJO}puestos:sesion:${usuario}`)

// ── Respuestas a las «Preguntas de gerencia» (PR 8) ──────────────────────────────────────────────────────────────────
// Van con el mismo prefijo: al revocar el aparato o cerrar sesión se borran igual, y lo que no se envió se nombra.
export interface RespuestaGuardada {
  v: 1
  /** Id de la pregunta: el reintento contesta la MISMA (la base no duplica). */
  id: string
  /** Quién contestó (tablet). null = la sesión del jefe. */
  empleado: string | null
  productos?: string[]; numero?: number; noSe?: boolean
  /** La pregunta y la respuesta, en palabras. */
  pregunta: string; dice: string
  porSenal: boolean
  /** La base no la aceptó: el motivo. */
  error: string | null
  /** Ya no hay nada que mandar (la contestó otro o gerencia la retiró): se dice una vez y se borra con «Entendido». */
  cerrada: boolean
}
const PREG = `${PREFIJO}preg:`
const respMemoria = new Map<string, RespuestaGuardada>()
const claveResp = (d: Donde, id: string) => `${clave('preg', d)}:${id}`
const leerResp = (k: string): RespuestaGuardada | null => {
  const r = respMemoria.get(k) ?? leer<RespuestaGuardada>(k)
  return r?.v === 1 && typeof r.id === 'string' && typeof r.pregunta === 'string' ? r : null
}
/** `false` = no entró en el aparato: vive mientras la app esté abierta, y la pantalla lo dice. */
export function guardarRespuesta(d: Donde, r: RespuestaGuardada): boolean {
  const k = claveResp(d, r.id)
  if (escribir(k, r)) { respMemoria.delete(k); return true }
  respMemoria.set(k, r)
  return false
}
export const borrarRespuesta = (d: Donde, id: string) => { const k = claveResp(d, id); respMemoria.delete(k); borrar(k) }
export function respuestasGuardadas(d: Donde): RespuestaGuardada[] {
  const pre = `${clave('preg', d)}:`
  return [...new Set([...claves(), ...respMemoria.keys()])].filter(k => k.startsWith(pre)).sort().map(leerResp).filter((r): r is RespuestaGuardada => !!r)
}
/** La última lista de preguntas (lista blanca: nombres y medidas), para leerla sin señal. */
export const guardarPreguntas = (d: Donde, x: unknown) => escribir(clave('preglista', d), x)
export const leerPreguntasGuardadas = (d: Donde): unknown => leer<unknown>(clave('preglista', d))

// ── Borrar (§3.6: las recetas son secreto del negocio) ───────────────────────────────────────────────────────────────
const deQuien = (k: string, modo: Modo, quien: string | null) => {
  const [, m, q] = k.slice(PREFIJO.length).split(':')
  return m === modo && (quien === null || q === quien)
}
const todas = (modo: Modo, quien: string | null) => [...new Set([...claves(), ...enMemoria.keys(), ...respMemoria.keys()])].filter(k => deQuien(k, modo, quien))
const esRev = (k: string) => k.startsWith(`${PREFIJO}rev:`)
/** Nombres de las fichas con algo que el jefe corrigió o confirmó y la base todavía no tiene como enviado. */
function pendientes(modo: Modo, quien: string | null): string[] {
  return todas(modo, quien).filter(esRev).map(k => enMemoria.get(k) ?? valida(leer<RevGuardada>(k)))
    .filter((r): r is RevGuardada => !!r && r.estado !== 'enviada').map(r => r.nombre).sort()
    .concat(todas(modo, quien).filter(sinMandar).map(k => `la respuesta a «${leerResp(k)!.pregunta}»`))
}
/** Una respuesta a gerencia que la base todavía no tiene. */
const sinMandar = (k: string) => k.startsWith(PREG) && leerResp(k)?.cerrada === false
const borrarDe = (modo: Modo, quien: string | null) => todas(modo, quien).forEach(k => { enMemoria.delete(k); respMemoria.delete(k); borrar(k) })

/** Al revocar el aparato: se borra todo lo de la tablet. Devuelve qué fichas tenían algo sin enviar (para decirlo). */
export function borrarAparato(): string[] { const p = pendientes('aparato', null); borrarDe('aparato', null); return p }
/** Antes de cerrar sesión: qué fichas tiene ese usuario sin enviar en este equipo. */
export const pendientesDeUsuario = (usuario: string) => pendientes('sesion', usuario)
/** Al cerrar sesión a propósito: se borra todo lo de ese usuario. */
export const borrarUsuario = (usuario: string) => borrarDe('sesion', usuario)
/** La sesión se cerró sola (venció): se borran las recetas guardadas para leer; lo sin enviar queda para cuando ese usuario vuelva. */
export function borrarLecturaSesion(): void {
  todas('sesion', null).filter(k => !sinMandar(k)).filter(k => !esRev(k) || (enMemoria.get(k) ?? valida(leer<RevGuardada>(k)))?.estado === 'enviada')
    .forEach(k => { enMemoria.delete(k); respMemoria.delete(k); borrar(k) })
}
/** El aviso antes de cerrar sesión con algo sin enviar. */
export const avisoCerrarSesion = (nombres: string[]) =>
  `Tenés ${nombres.some(n => n.startsWith('la respuesta a ')) ? (nombres.length === 1 ? 'una respuesta' : `${nombres.length} cosas`) : nombres.length === 1 ? 'una receta corregida' : `${nombres.length} recetas corregidas`} sin enviar en este equipo: ${nombres.slice(0, 5).join(', ')}${nombres.length > 5 ? '…' : ''}.\n\nSi cerrás sesión, se borra${nombres.length === 1 ? '' : 'n'}. ¿Cerrar sesión igual?`
