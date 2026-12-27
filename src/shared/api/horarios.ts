// Horarios del personal (mig 324): llama a las funciones hor_*. La base decide todo (rol, local, choques, versión, motivo); acá se
// traduce a palabras. `red` = no contestó la base: no se sabe si entró. `detalle` = el motivo que la pantalla sabe resolver.
// Contrato: horarios.contrato324.test.ts.
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { errorEnPalabras } from './recetarioPublicar'
import { ordenarLocales } from '../utils/ordenLocales'
import type { Ajustes, Curva, FilaPlantilla, Op, ResultadoOp, Temporada, Vaciado, Vista } from '../../modules/horarios/tipos'

const sb = supabase as unknown as SupabaseClient
export type Detalle = 'falta_motivo' | 'cambio' | 'ya_hay' | 'publicada' | 'sin_anterior' | 'vacia' | 'sin_semana'
export type Res<T> = { ok: true; dato: T } | { ok: false; error: string; red: boolean; detalle?: Detalle }
export const TOPE_MS = 20_000

async function rpc<T>(fn: string, args: Record<string, unknown>, porDefecto: string): Promise<Res<T>> {
  const corte = new AbortController()
  const reloj = setTimeout(() => corte.abort(), TOPE_MS)
  try {
    const { data, error } = await sb.rpc(fn, args).abortSignal(corte.signal)
    if (error) {
      // P0001: textos de la 324 escritos para leerse
      if (error.code === 'P0001') return { ok: false, red: false, error: error.message.charAt(0).toUpperCase() + error.message.slice(1) + '.', detalle: (error.details || undefined) as Detalle | undefined }
      if (error.code === '23505') return { ok: false, red: false, error: 'Ya hay uno con ese nombre.' }
      return { ok: false, ...errorEnPalabras(error, porDefecto) }
    }
    if (data === null || typeof data !== 'object') return { ok: false, red: false, error: porDefecto }
    return { ok: true, dato: data as T }
  } catch {
    return { ok: false, red: true, error: 'Sin señal: probá de nuevo cuando vuelva.' }
  } finally { clearTimeout(reloj) }
}

const NO_GUARDO = 'No se pudo guardar. No cambió nada: probá de nuevo.'

export const leerSemana = (local: string, lunes: string | null) =>
  rpc<Vista>('hor_semana', { p_local: local, p_lunes: lunes }, 'No se pudo leer el horario. Probá de nuevo en un rato.')
/** `reemplazar` = la revisión que se vio, si la semana ya tenía turnos y se confirmó rehacerla. */
export const armarSemana = (local: string, lunes: string, modo: 'plantilla' | 'copiar', temporada: Temporada, reemplazar: number | null = null) =>
  rpc<Vista & { vaciados: Vaciado[] }>('hor_semana_armar', { p_local: local, p_lunes: lunes, p_modo: modo, p_temporada: temporada, p_reemplazar_revision: reemplazar }, 'No se pudo armar la semana. Probá de nuevo.')
export const editarSemana = (local: string, lunes: string, ops: readonly Op[], motivo: string | null) =>
  rpc<Vista & { resultados: ResultadoOp[] }>('hor_editar', { p_local: local, p_lunes: lunes, p_ops: ops, p_motivo: motivo }, NO_GUARDO)
export const publicarSemana = (local: string, lunes: string, revision: number, motivo: string | null) =>
  rpc<Vista>('hor_publicar', { p_local: local, p_lunes: lunes, p_revision: revision, p_motivo: motivo }, 'No se pudo publicar. Probá de nuevo.')
export const leerCurva = (local: string) => rpc<Curva>('hor_curva', { p_local: local }, 'No se pudo leer la venta por hora.')

export const leerAjustes = (local: string) => rpc<Ajustes>('hor_ajustes', { p_local: local }, 'No se pudieron leer las plantillas.')
/** Crea los puestos y las tres plantillas si el local todavía no tiene; si ya tiene, solo lee. */
export const prepararLocal = (local: string) => rpc<Ajustes>('hor_preparar', { p_local: local }, 'No se pudieron leer las plantillas.')
export const guardarPlantilla = (local: string, temporada: Temporada, version: number, turnos: FilaPlantilla[], maxTurnos: number, maxDobles: number) =>
  rpc<Ajustes>('hor_plantilla_guardar', { p_local: local, p_temporada: temporada, p_version: version, p_turnos: turnos, p_max_turnos: maxTurnos, p_max_dobles: maxDobles }, NO_GUARDO)
export const guardarPuesto = (local: string, puesto: string | null, nombre: string, area: string, activo = true) =>
  rpc<Ajustes>('hor_puesto_guardar', { p_local: local, p_puesto: puesto, p_nombre: nombre, p_area: area, p_activo: activo }, NO_GUARDO)
export const guardarPuestosDe = (local: string, empleado: string, puestos: string[]) =>
  rpc<Ajustes>('hor_empleado_puestos_guardar', { p_local: local, p_empleado: empleado, p_puestos: puestos }, NO_GUARDO)

export interface LocalHorario { id: string; nombre: string }
/** Los locales activos que ve quien entra (`mis_locales_estricto`: sin local asignado, ninguno). */
export async function localesDeHorarios(): Promise<LocalHorario[]> {
  const [l, m] = await Promise.all([sb.from('locations').select('id, name').eq('is_active', true), sb.rpc('mis_locales_estricto')])
  if (l.error) throw new Error(l.error.message)
  if (m.error) throw new Error(m.error.message)
  const mios = new Set((m.data ?? []) as string[])
  return ordenarLocales(((l.data ?? []) as { id: string; name: string }[]).filter(x => mios.has(x.id)).map(x => ({ id: x.id, nombre: x.name })))
}
