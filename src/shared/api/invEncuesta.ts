// ── Encuesta de ubicación (mig 269): dónde va cada producto sin lugar, respondido desde Satori Conteo ───────────────
//
// La base valida aparato, área, empleado, lugares y producto en cada función (42501 / 22023); acá no se decide nada.
// Las respuestas NO aplican nada: quedan como propuestas (borrador → pendiente) para que el coordinador las aplique con
// firma. Contrato de nombres y argumentos: encuestaLogica.contrato269.test.ts (lee la migración).
// Lista blanca: del producto solo id, nombre, unidad y contenido (nunca stock, costo ni proveedor).

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { clasificarError } from '../../modules/inventario/conteo/colaConteo'
import type { Area } from '../../modules/inventario/conteo/conteoLogica'
import { parsearEncuesta, type EncuestaUbicacion, type Respuesta } from '../../modules/inventario/conteo/encuestaLogica'

const sb = supabase as unknown as SupabaseClient

export type ResultadoEncuesta<T> = { ok: true; data: T } | { ok: false; error: string; code?: string; red?: boolean }

async function rpc<T>(fn: string, args: Record<string, unknown>, porDefecto: string, leer: (d: unknown) => T): Promise<ResultadoEncuesta<T>> {
  try {
    const { data, error } = await sb.rpc(fn, args)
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

/** La lista de la encuesta del área: productos sin lugar, lugares de Barra y Cocina, personal y el borrador del aparato. */
export const encuestaAbrir = (credencial: string, area: Area) =>
  rpc('inv_encuesta_ubicacion', { p_credencial: credencial, p_area: area }, 'No se pudo abrir la encuesta.', d => {
    const e = parsearEncuesta(d)
    if (!e) throw new Error('ilegible')
    return e
  }) as Promise<ResultadoEncuesta<EncuestaUbicacion>>

export interface Respondido { ok: boolean; yaNoEsta: boolean }
/** Guarda (o corrige) la respuesta como borrador del aparato. `yaNoEsta`: el producto ya tiene lugar; no se guardó. */
export const encuestaResponder = (credencial: string, area: Area, producto: string, empleado: string, r: Respuesta) =>
  rpc('inv_encuesta_responder', {
    p_credencial: credencial, p_area: area, p_producto: producto, p_empleado: empleado,
    p_area_elegida: r.tipo === 'lugar' ? r.area : null, p_lugares: r.tipo === 'lugar' ? r.lugares : [],
    p_no_se_usa: r.tipo === 'no_se_usa', p_no_se: r.tipo === 'no_se',
    p_presentacion: r.tipo === 'lugar' ? r.presentacion?.texto ?? null : null,
    p_presentacion_otra: r.tipo === 'lugar' ? r.presentacion?.otra === true : false,
  }, 'No se pudo guardar la respuesta.', (d): Respondido => ({ ok: o(d).ok === true, yaNoEsta: o(d).ya_no_esta === true }))

/** «Enviar»: los borradores del aparato en esa área pasan a pendientes (los ve el coordinador). */
export const encuestaEnviar = (credencial: string, area: Area, empleado: string) =>
  rpc('inv_encuesta_enviar', { p_credencial: credencial, p_area: area, p_empleado: empleado }, 'No se pudo enviar.',
    d => Number(o(d).enviadas) || 0)
