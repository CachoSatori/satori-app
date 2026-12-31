// Personal (mig 327): llama a las funciones per_*. La base decide todo (rol, local, qué se ve); acá se traduce a palabras.
// Nada de esto se guarda en el aparato: son datos personales y de pago. Contrato: personal.contrato327.test.ts.
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { errorEnPalabras } from './recetarioPublicar'
import type { FichaOMisma, FichaPersona, Lista, Minimos, Relacion } from '../../modules/personal/tipos'

const sb = supabase as unknown as SupabaseClient
export type Detalle = 'cambio' | 'falta_motivo' | 'de_baja' | 'ya_pedida' | 'activa' | 'ya_tiene' | 'igual' | 'tiene_datos'
export type Res<T> = { ok: true; dato: T } | { ok: false; error: string; red: boolean; detalle?: Detalle }
const TOPE_MS = 20_000

export async function rpc<T>(fn: string, args: Record<string, unknown>, porDefecto: string): Promise<Res<T>> {
  const corte = new AbortController()
  const reloj = setTimeout(() => corte.abort(), TOPE_MS)
  try {
    const { data, error } = await sb.rpc(fn, args).abortSignal(corte.signal)
    if (error) {
      // P0001: textos de la 327 escritos para leerse
      if (error.code === 'P0001') return { ok: false, red: false, error: error.message.charAt(0).toUpperCase() + error.message.slice(1) + '.', detalle: (error.details || undefined) as Detalle | undefined }
      return { ok: false, ...errorEnPalabras(error, porDefecto) }
    }
    if (data === null || typeof data !== 'object') return { ok: false, red: false, error: porDefecto }
    return { ok: true, dato: data as T }
  } catch {
    return { ok: false, red: true, error: 'Sin señal: probá de nuevo cuando vuelva.' }
  } finally { clearTimeout(reloj) }
}
const NO = 'No se pudo guardar. No cambió nada: probá de nuevo.'

export const leerLista = (local: string) => rpc<Lista>('per_lista', { p_local: local }, 'No se pudo leer el equipo.')
export const leerFicha = (ficha: string, local: string) => rpc<FichaPersona>('per_ficha', { p_ficha: ficha, p_local: local }, 'No se pudo abrir la ficha.')

export interface Alta { ficha: string; nombre: string | null; rol: string | null; ingreso: string; empleado: string | null; telefono: string | null; documento: string | null; porHora: number | null; fijo: number | null }
/** `ficha` lo pone el aparato y se repite al reintentar: si la respuesta se perdió, no se crea dos veces. */
export const crearFicha = (local: string, a: Alta, otraPersona = false) =>
  rpc<FichaOMisma>('per_alta', { p_local: local, p_ficha: a.ficha, p_nombre: a.nombre, p_rol: a.rol, p_ingreso: a.ingreso, p_empleado: a.empleado, p_telefono: a.telefono, p_documento: a.documento, p_por_hora: a.porHora, p_fijo: a.fijo, p_otra_persona: otraPersona }, NO)
export const guardarDatos = (ficha: string, local: string, version: number, datos: Record<string, string | null>, otraPersona = false) =>
  rpc<FichaOMisma>('per_datos_guardar', { p_ficha: ficha, p_local: local, p_version: version, p_datos: datos, p_otra_persona: otraPersona }, NO)
export const guardarContrato = (ficha: string, local: string, version: number, ingreso: string, relacion: Relacion | null, motivo: string | null) =>
  rpc<FichaPersona>('per_contrato_guardar', { p_ficha: ficha, p_local: local, p_version: version, p_ingreso: ingreso, p_relacion: relacion, p_motivo: motivo }, NO)
export const guardarTarifa = (ficha: string, local: string, version: number, porHora: number | null, fijo: number | null, desde: string, puesto: string | null) =>
  rpc<FichaPersona>('per_tarifa_guardar', { p_ficha: ficha, p_local: local, p_version: version, p_por_hora: porHora, p_fijo: fijo, p_desde: desde, p_puesto: puesto }, NO)
export const guardarBanco = (ficha: string, local: string, banco: string, cuenta: string, titular: string) =>
  rpc<FichaPersona>('per_banco_guardar', { p_ficha: ficha, p_local: local, p_banco: banco, p_cuenta: cuenta, p_titular: titular }, NO)
export const confirmarBanco = (ficha: string, local: string, cuenta: string, vale: boolean) =>
  rpc<FichaPersona>('per_banco_confirmar', { p_ficha: ficha, p_local: local, p_cuenta: cuenta, p_vale: vale }, NO)
export const marcarCasilla = (ficha: string, local: string, que: 'documento' | 'seguro' | 'caja', fecha: string | null) =>
  rpc<FichaPersona>('per_confirmar', { p_ficha: ficha, p_local: local, p_que: que, p_fecha: fecha }, NO)
export const darBaja = (ficha: string, local: string, salida: string, motivo: string) =>
  rpc<FichaPersona>('per_baja', { p_ficha: ficha, p_local: local, p_salida: salida, p_motivo: motivo }, NO)
/** El encargado la pide, también con el último día por delante; hasta ese día inclusive la persona sigue activa. */
export const pedirBaja = (ficha: string, local: string, salida: string, motivo: string) =>
  rpc<FichaPersona>('per_baja_pedir', { p_ficha: ficha, p_local: local, p_salida: salida, p_motivo: motivo }, NO)
export const resolverBaja = (ficha: string, local: string, pedido: string, que: 'confirmar' | 'rechazar' | 'retirar' | 'cerrar', respuesta: string | null) =>
  rpc<FichaPersona>('per_baja_resolver', { p_ficha: ficha, p_local: local, p_pedido: pedido, p_que: que, p_respuesta: respuesta }, NO)
export const corregirBaja = (ficha: string, local: string, pedido: string, salida: string, motivo: string) =>
  rpc<FichaPersona>('per_baja_corregir', { p_ficha: ficha, p_local: local, p_pedido: pedido, p_salida: salida, p_motivo: motivo }, NO)
export const reactivar = (ficha: string, local: string, ingreso: string) => rpc<FichaPersona>('per_volver', { p_ficha: ficha, p_local: local, p_ingreso: ingreso }, NO)
export const juntar = (ficha: string, local: string, empleado: string) => rpc<FichaPersona>('per_unir', { p_ficha: ficha, p_local: local, p_empleado: empleado }, NO)
export const leerMinimos = (local: string) => rpc<Minimos>('per_minimos', { p_local: local }, 'No se pudieron leer los mínimos.')
export const guardarMinimo = (local: string, rol: string, decreto: string, porMes: number, desde: string) =>
  rpc<Minimos>('per_minimo_guardar', { p_local: local, p_rol: rol, p_decreto: decreto, p_por_mes: porMes, p_desde: desde }, NO)
