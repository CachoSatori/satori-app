// ── «Recetas · lo que falta» (mig 280): lo que le falta a cada ficha, respondido por el jefe del área en Satori Conteo ──
//
// La base valida aparato, área, interruptor, jefe vigente, pregunta y valor en cada función (42501 / 22023); acá no se
// decide nada. Las respuestas NO tocan las fichas: quedan para el owner. Contrato: recetasEncuesta.contrato280.test.ts.
// Lista blanca: la lista del aparato no trae costos, precios ni montos (solo porcentajes de la venta).

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { clasificarError } from '../../modules/inventario/conteo/colaConteo'
import type { Area } from '../../modules/inventario/conteo/conteoLogica'
import { parsearEncuestaRecetas, type EncuestaRecetas, type RespuestaReceta } from '../../modules/recetario/encuesta/encuestaRecetasLogica'
import type { ItemPrioridad, RecetaParaPareja } from '../../modules/recetario/encuesta/prioridad'

const sb = supabase as unknown as SupabaseClient

export type ResultadoRecetas<T> = { ok: true; data: T } | { ok: false; error: string; code?: string; red?: boolean }

async function rpc<T>(fn: string, args: Record<string, unknown>, porDefecto: string, leer: (d: unknown) => T, corte?: AbortSignal): Promise<ResultadoRecetas<T>> {
  try {
    const pedido = sb.rpc(fn, args)
    const { data, error } = await (corte ? pedido.abortSignal(corte) : pedido)
    if (error) {
      if (clasificarError(error).tipo === 'red') return { ok: false, error: 'Sin señal: probá de nuevo en un rato.', code: error.code, red: true }
      const m = error.message ?? ''
      const texto = m && ['42501', '22023'].includes(error.code ?? '')
        ? m.charAt(0).toUpperCase() + m.slice(1) + (/[.:!?]$/.test(m) ? '' : '.')
        : porDefecto
      return { ok: false, error: texto, code: error.code }
    }
    return { ok: true, data: leer(data) }
  } catch {
    return { ok: false, error: 'Sin señal: probá de nuevo en un rato.', red: true }
  }
}
const o = (d: unknown): Record<string, unknown> => (d && typeof d === 'object' && !Array.isArray(d) ? d as Record<string, unknown> : {})

// ── Aparato (sin sesión; la credencial es la llave) ──────────────────────────────────────────────────────────────────
/** Las preguntas abiertas del área (por la venta que destraban), los jefes del área y el glosario. */
export const recetasAbrir = (credencial: string, area: Area) =>
  rpc('recetario_encuesta', { p_credencial: credencial, p_area: area }, 'No se pudo abrir la lista de recetas.', d => {
    const e = parsearEncuestaRecetas(d)
    if (!e) throw new Error('ilegible')
    return e
  }) as Promise<ResultadoRecetas<EncuestaRecetas>>

export interface RespondidoReceta { ok: boolean; yaNoEsta: boolean; repetida: boolean }
/** Guarda la respuesta. `idCliente` es del envío: el mismo id otra vez (reintento) no duplica. */
export const recetasResponder = (credencial: string, area: Area, pregunta: string, empleado: string, idCliente: string, r: RespuestaReceta) =>
  rpc('recetario_encuesta_responder', {
    p_credencial: credencial, p_area: area, p_pregunta: pregunta, p_empleado: empleado, p_id_cliente: idCliente, p_tipo: r.tipo,
    p_cantidad: r.tipo === 'cantidad' ? r.cantidad : null, p_unidad: r.tipo === 'cantidad' ? r.unidad : null,
    p_insumo: r.tipo === 'insumo' ? r.insumo : null, p_opcion: r.tipo === 'opcion' ? r.opcion : null,
  }, 'No se pudo guardar la respuesta.', (d): RespondidoReceta => ({ ok: o(d).ok === true, yaNoEsta: o(d).ya_no_esta === true, repetida: o(d).repetida === true }))

/** «Saltar»: la pregunta pasa al final de la lista (vuelve la próxima vez). */
export const recetasSaltar = (credencial: string, area: Area, pregunta: string, empleado: string) =>
  rpc('recetario_encuesta_saltar', { p_credencial: credencial, p_area: area, p_pregunta: pregunta, p_empleado: empleado },
    'No se pudo saltar.', d => o(d).ok === true)

// ── Owner (con sesión) ───────────────────────────────────────────────────────────────────────────────────────────────
export interface RespuestaGerencia {
  tipo: string; cantidad: number | null; unidad: string | null; insumo: string | null; opcion: string | null
  quien: string | null; aparato: string | null; en: string; corregida: boolean; veces: number
}
export interface PreguntaGerencia {
  id: string; receta: string; area: string; tipo: string; texto: string; contexto: string | null
  opciones: { v: string; t: string }[]; estado: string; ventaPct: number; respuesta: RespuestaGerencia | null
}
export interface RespuestasGerencia {
  activa: boolean; prioridadEn: string | null
  resumen: { pendientes: number; salteadas: number; respondidas: number; noSe: number; anuladas: number }
  preguntas: PreguntaGerencia[]
}
const n = (x: unknown) => { const v = Number(x); return Number.isFinite(v) ? v : 0 }
const t = (x: unknown) => (typeof x === 'string' ? x : null)
export function parsearRespuestasGerencia(d: unknown): RespuestasGerencia {
  const r = o(d); const s = o(r.resumen)
  return {
    activa: r.activa === true, prioridadEn: t(r.prioridad_en),
    resumen: { pendientes: n(s.pendientes), salteadas: n(s.salteadas), respondidas: n(s.respondidas), noSe: n(s.no_se), anuladas: n(s.anuladas) },
    preguntas: (Array.isArray(r.preguntas) ? r.preguntas : []).map(x => {
      const p = o(x); const a = p.respuesta ? o(p.respuesta) : null
      return {
        id: String(p.id ?? ''), receta: String(p.receta ?? ''), area: String(p.area ?? ''), tipo: String(p.tipo ?? ''),
        texto: String(p.texto ?? ''), contexto: t(p.contexto),
        opciones: (Array.isArray(p.opciones) ? p.opciones : []).map(y => ({ v: String(o(y).v ?? ''), t: String(o(y).t ?? '') })),
        estado: String(p.estado ?? ''), ventaPct: n(p.venta_pct),
        respuesta: a ? {
          tipo: String(a.tipo ?? ''), cantidad: a.cantidad == null ? null : n(a.cantidad), unidad: t(a.unidad), insumo: t(a.insumo),
          opcion: t(a.opcion), quien: t(a.quien), aparato: t(a.aparato), en: String(a.en ?? ''), corregida: a.corregida === true, veces: n(a.veces),
        } : null,
      }
    }),
  }
}

export const recetasRespuestas = (local: string) =>
  rpc('recetario_encuesta_respuestas', { p_local: local }, 'No se pudieron leer las respuestas.', parsearRespuestasGerencia)
export const recetasActivar = (local: string, activa: boolean) =>
  rpc('recetario_encuesta_activar', { p_local: local, p_activa: activa }, 'No se pudo cambiar.', d => o(d).activa === true)
export const recetasGenerar = () =>
  rpc('recetario_preguntas_generar', {}, 'No se pudieron armar las preguntas.', d => ({ nuevas: n(o(d).nuevas), abiertas: n(o(d).abiertas), anuladas: n(o(d).anuladas), total: n(o(d).total) }))
export const recetasPrioridad = (local: string, items: ItemPrioridad[], corte?: AbortSignal) =>
  rpc('recetario_preguntas_prioridad', { p_local: local, p_items: items }, 'No se pudo guardar la prioridad.', d => n(o(d).recetas), corte)

/** Las fichas para emparejar con el PoS (el owner las lee por RLS de la 246). */
export async function recetasParaPareja(): Promise<ResultadoRecetas<RecetaParaPareja[]>> {
  try {
    const { data, error } = await sb.from('inv_recetas').select('id, nombre, tipo, activa')
    if (error) return { ok: false, error: 'No se pudieron leer las fichas.', code: error.code }
    return { ok: true, data: (data ?? []) as RecetaParaPareja[] }
  } catch {
    return { ok: false, error: 'Sin señal: probá de nuevo en un rato.', red: true }
  }
}
