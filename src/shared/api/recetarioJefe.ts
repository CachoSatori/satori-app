// ── Recetario PR 4: la pantalla del jefe y la lista «Enviadas» de gerencia, sobre las funciones de la 292 ─────────────
//
// La base decide todo (jefe vigente del área en ese local, aparato habilitado, área de la ficha, forma del contenido):
// 42501 / 22023 con texto en claro. Acá no se decide nada. Contrato: recetarioJefe.contrato292.test.ts.
// La respuesta del aparato pasa por la lista blanca de `parsearDatosJefe` (sin plata, RC-7).

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { clasificarError } from '../../modules/inventario/conteo/colaConteo'
import { parsearDelJefe } from '../../modules/recetario/alergenos/alergenosLogica'
import { nombreCorto, parsearDatosJefe, type AccionJefe, type DatosJefe } from '../../modules/recetario/jefe/jefeLogica'

const sb = supabase as unknown as SupabaseClient

export type ResultadoJefe<T> = { ok: true; data: T; crudo?: unknown } | { ok: false; error: string; code?: string; red?: boolean; noHabilitado?: boolean }

/** Texto claro para lo que la base rechaza (§2.1: nunca un error crudo). */
export function textoError(code: string | undefined, m: string, porDefecto: string): string {
  if (code === '42501' && /aparato no est[aá] habilitado/i.test(m)) return 'Este aparato ya no está habilitado: avisá al gerente.'
  if (code === '42501' || code === '22023') return m ? m.charAt(0).toUpperCase() + m.slice(1) + (/[.:!?]$/.test(m) ? '' : '.') : porDefecto
  return porDefecto
}

async function rpc<T>(fn: string, args: Record<string, unknown>, porDefecto: string, leer: (d: unknown) => T): Promise<ResultadoJefe<T>> {
  try {
    const { data, error } = await sb.rpc(fn, args)
    if (error) {
      if (clasificarError(error).tipo === 'red') return { ok: false, error: 'Sin señal.', code: error.code, red: true }
      const m = error.message ?? ''
      return { ok: false, error: textoError(error.code, m, porDefecto), code: error.code, noHabilitado: error.code === '42501' && /aparato no est[aá] habilitado/i.test(m) }
    }
    return { ok: true, data: leer(data), crudo: data }
  } catch {
    return { ok: false, error: 'Sin señal.', red: true }
  }
}
const ob = (d: unknown): Record<string, unknown> => (d && typeof d === 'object' && !Array.isArray(d) ? d as Record<string, unknown> : {})

/** Quién entra: el aparato (credencial) o la sesión del jefe con usuario (local elegido). */
export type Llave = { credencial: string; local?: undefined } | { credencial: null; local: string }

const fichasSolas = (llave: Llave, area: string, empleado: string | null) =>
  rpc('recetario_jefe_fichas', { p_credencial: llave.credencial, p_area: area, p_empleado: empleado, p_local: llave.local ?? null },
    'No se pudieron leer las recetas.', d => {
      const x = parsearDatosJefe(d)
      if (!x) throw new Error('ilegible')
      return x
    }) as Promise<ResultadoJefe<DatosJefe>>

/** Las fichas y, detrás, sus alérgenos (311): siempre juntos, y los alérgenos después, para que nunca sean más viejos que la ficha.
 *  Si los alérgenos fallan, las fichas llegan igual y quedan sin leer. */
export async function jefeFichas(llave: Llave, area: string, empleado: string | null): Promise<ResultadoJefe<DatosJefe>> {
  const r = await fichasSolas(llave, area, empleado)
  if (!r.ok || !r.data.fichas) return r
  const a = await rpc('recetario_alergenos_jefe', { p_credencial: llave.credencial, p_area: area, p_empleado: empleado, p_local: llave.local ?? null }, '', parsearDelJefe)
  return { ...r, data: { ...r.data, fichas: r.data.fichas.map(f => ({ ...f, alergenos: a.ok ? a.data.get(f.id) ?? null : null })) } }
}

export interface Guardado { ok: boolean; id: string; motivo: string | null; empezo: string | null }
const leerGuardado = (d: unknown): Guardado => ({
  ok: ob(d).ok === true, id: String(ob(d).id ?? ''), motivo: typeof ob(d).motivo === 'string' ? ob(d).motivo as string : null,
  empezo: typeof ob(d).empezo === 'string' ? ob(d).empezo as string : null,
})

export const jefeGuardar = (llave: Llave, area: string, empleado: string | null, id: string, receta: string, accion: AccionJefe,
  contenido: unknown, sobreVersion: string | null) =>
  rpc('recetario_jefe_guardar', {
    p_credencial: llave.credencial, p_area: area, p_empleado: empleado, p_id: id, p_receta: receta, p_accion: accion,
    p_contenido: contenido, p_sobre_version: sobreVersion, p_local: llave.local ?? null,
  }, 'No se pudo guardar la revisión.', leerGuardado)

export const jefeEnviar = (llave: Llave, area: string, empleado: string | null, id: string) =>
  rpc('recetario_jefe_enviar', { p_credencial: llave.credencial, p_area: area, p_empleado: empleado, p_id: id, p_local: llave.local ?? null },
    'No se pudo enviar la revisión.', leerGuardado)

// ── Gerencia: lo enviado por los jefes, con de dónde vino (G-037 #437) ───────────────────────────────────────────────
export interface PropuestaGerencia {
  id: string; receta: string; area: string; ventaPct: number; estado: string; accion: string
  quien: string | null; aparato: string | null; enviadoEn: string | null
}
export function parsearPropuestas(d: unknown): PropuestaGerencia[] {
  const arr = Array.isArray(ob(d).propuestas) ? ob(d).propuestas as unknown[] : []
  return arr.map(x => {
    const p = ob(x); const r = ob(p.receta)
    const t = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : null)
    return {
      id: String(p.id ?? ''), receta: String(r.nombre ?? ''), area: String(r.area ?? ''), ventaPct: Number(p.venta_pct) || 0,
      estado: String(p.estado ?? ''), accion: String(p.accion ?? ''), quien: t(p.quien), aparato: t(p.aparato), enviadoEn: t(p.enviado_en),
    }
  }).filter(p => p.id && p.receta)
}
export const propuestasGerencia = (local: string, estado = 'enviada') =>
  rpc('recetario_propuestas', { p_local: local, p_estado: estado }, 'No se pudieron leer las revisiones de los jefes.', parsearPropuestas)

/** El nombre corto (el mismo que arma `_inv_conteo_empleados`) de quien mira (para el aviso «quien revisa no publica»). null si no tiene o no se puede leer. */
export async function miNombreEmpleado(perfil: string): Promise<string | null> {
  try {
    const { data, error } = await sb.from('employees').select('full_name').eq('profile_id', perfil).eq('is_active', true).limit(1)
    if (error || !Array.isArray(data) || data.length === 0) return null
    const full = (data[0] as { full_name?: unknown }).full_name
    return typeof full === 'string' ? nombreCorto(full) : null
  } catch { return null }
}
