// ── «Lugares y orden» desde Satori Conteo (mig 270): el jefe del área, con el código del aparato ────────────────────
//
// La base decide todo (aparato, área, local, jefe, conteo abierto) y responde 42501 / 22023 / P0001 con un texto para
// el personal; acá solo se traduce a una frase. Contrato de nombres y argumentos: invLugaresAparato.contrato270.test.ts
// (lee la migración). Lista blanca: del producto solo id, nombre, unidad, orden y si ya se contó hoy (nunca stock,
// costo ni proveedor). Las de la app completa (inv_lugar_guardar & cía.) siguen en invConteo.ts, sin cambios.

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { clasificarError } from '../../modules/inventario/conteo/colaConteo'
import type { Area } from '../../modules/inventario/conteo/conteoLogica'
import { parsearLugares, type LugaresAparato } from '../../modules/inventario/conteo/lugaresLogica'

const sb = supabase as unknown as SupabaseClient

export type ResultadoLugares<T> = { ok: true; data: T } | { ok: false; error: string; code?: string; red?: boolean }

/** Errores que la base manda con un texto para el personal (permiso, dato inválido, regla del conteo). */
const CON_TEXTO = ['42501', '22023', 'P0001']

async function rpc<T>(fn: string, args: Record<string, unknown>, porDefecto: string, leer: (d: unknown) => T): Promise<ResultadoLugares<T>> {
  try {
    const { data, error } = await sb.rpc(fn, args)
    if (error) {
      if (clasificarError(error).tipo === 'red') return { ok: false, error: 'Sin señal: probá de nuevo en un rato.', code: error.code, red: true }
      const m = error.message ?? ''
      const texto = m && CON_TEXTO.includes(error.code ?? '')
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
const s = (x: unknown): string => (typeof x === 'string' ? x : '')

/** Lugares del área (del aparato) con sus productos en orden. Si el que eligió su nombre no es el jefe: 42501. */
export const lugaresAparatoLeer = (credencial: string, area: Area, empleado: string) =>
  rpc('inv_aparato_lugares', { p_credencial: credencial, p_area: area, p_empleado: empleado }, 'No se pudieron leer los lugares.', d => {
    const l = parsearLugares(d)
    if (!l) throw new Error('ilegible')
    return l
  }) as Promise<ResultadoLugares<LugaresAparato>>

/** Crear (lugar null) o renombrar. Devuelve el id del lugar. */
export const lugarAparatoGuardar = (credencial: string, area: Area, empleado: string, lugar: string | null, nombre: string) =>
  rpc('inv_aparato_lugar_guardar', { p_credencial: credencial, p_area: area, p_empleado: empleado, p_lugar: lugar, p_nombre: nombre },
    'No se pudo guardar el lugar.', d => s(o(d).id))

/** Orden de los lugares: la lista ENTERA del área (si cambió mientras tanto, la base pide actualizar). */
export const lugaresAparatoOrdenar = (credencial: string, area: Area, empleado: string, lugares: string[]) =>
  rpc('inv_aparato_lugares_ordenar', { p_credencial: credencial, p_area: area, p_empleado: empleado, p_lugares: lugares },
    'No se pudo guardar el orden de los lugares.', d => Number(o(d).cambiados) || 0)

/** Baja: solo un lugar vacío y sin conteo abierto (lo decide la base). */
export const lugarAparatoBaja = (credencial: string, area: Area, empleado: string, lugar: string) =>
  rpc('inv_aparato_lugar_baja', { p_credencial: credencial, p_area: area, p_empleado: empleado, p_lugar: lugar },
    'No se pudo dar de baja el lugar.', () => true)

/** Orden de los productos de un lugar: los MISMOS productos, en otro orden. */
export const lugarAparatoOrdenar = (credencial: string, area: Area, empleado: string, lugar: string, productos: string[]) =>
  rpc('inv_aparato_lugar_ordenar', { p_credencial: credencial, p_area: area, p_empleado: empleado, p_lugar: lugar, p_productos: productos },
    'No se pudo guardar el orden.', () => true)

/** Sacar un producto del lugar (destino null) o pasarlo a otro lugar del área (queda al final). */
export const lugarAparatoSacar = (credencial: string, area: Area, empleado: string, lugar: string, producto: string, destino: string | null) =>
  rpc('inv_aparato_lugar_sacar', {
    p_credencial: credencial, p_area: area, p_empleado: empleado, p_lugar: lugar, p_producto: producto, p_destino: destino,
  }, destino ? 'No se pudo pasar el producto.' : 'No se pudo sacar el producto.', d => ({ yaEstaba: o(d).ya_estaba === true }))
