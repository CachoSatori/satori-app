// Recetario → «Fichas» (PR 1 de SPEC-recetario-consumo-por-producto §5): lectura, SIN migración nueva. Lee con la
// sesión de quien mira, así que la RLS de la 246 y de la 248 decide qué vuelve:
//   · 246 (recetas, versiones, líneas, glosario): owner y contador todo; manager su local y la base (borradores incl.).
//   · 248 (`inv_receta_importacion`, la ficha de origen): solo owner y contador. Al manager no se le pide: para él lo
//     que no entró es «no se sabe» (null), nunca «nada».
// Columnas en lista blanca (ninguna tabla tiene plata; igual se nombra cada columna y se controla en las pruebas).

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { leerTodo } from './invCompras'
import { leerAlergenos } from './recetarioAlergenos'
import {
  armarFichas, clavesDePlata,
  type FichaVista, type ImportacionFila, type InsumoFila, type LineaFila, type RecetaFila, type VersionFila,
} from '../../modules/recetario/fichas/fichasLogica'

const sb = supabase as unknown as SupabaseClient

export const COLS_RECETAS = 'id, nombre, area, tipo, activa, id_origen, categoria_id'
export const COLS_CATEGORIAS = 'id, nombre'
export const COLS_VERSIONES =
  'id, receta_id, location_id, numero, estado, vigente_desde, rinde_cantidad, rinde_unidad, porcion_texto, pasos, alergenos, actualizado_en'
export const COLS_LINEAS = 'version_id, orden, insumo_id, subreceta_id, cantidad, unidad, nota'
export const COLS_INSUMOS = 'id, nombre, unidad_base'
// De la ficha de origen solo las líneas, la carpeta y el estado que decía la ficha (la cabecera no hace falta).
export const COLS_IMPORTACION =
  'receta_id, referida, estado, resultado, corrida_id, actualizado_en, version_id, dudas, ' +
  'carpeta:fuente->>carpeta, estado_fuente:fuente->>estado_fuente, lineas_origen:fuente->lineas'

/** Los roles que leen la ficha de origen (política de la 248). */
export const ROLES_ORIGEN = ['owner', 'contador'] as const
export const puedeVerOrigen = (rol: string) => (ROLES_ORIGEN as readonly string[]).includes(rol)

export type Resultado<T> = { ok: true; dato: T } | { ok: false; error: string }

const ERROR = 'No se pudieron leer las fichas. Probá de nuevo en un rato.'

export async function getFichas(rol: string): Promise<Resultado<FichaVista[]>> {
  try {
    const [recetas, categorias, versiones, lineas, insumos, importacion, alergenos] = await Promise.all([
      leerTodo((d, h) => sb.from('inv_recetas').select(COLS_RECETAS).order('id').range(d, h)),
      leerTodo((d, h) => sb.from('inv_receta_categorias').select(COLS_CATEGORIAS).order('id').range(d, h)),
      leerTodo((d, h) => sb.from('inv_receta_versiones').select(COLS_VERSIONES).is('location_id', null).order('id').range(d, h)),
      leerTodo((d, h) => sb.from('inv_receta_lineas').select(COLS_LINEAS).order('version_id').order('orden').range(d, h)),
      leerTodo((d, h) => sb.from('inv_receta_insumos').select(COLS_INSUMOS).order('id').range(d, h)),
      puedeVerOrigen(rol)
        ? leerTodo((d, h) => sb.from('inv_receta_importacion').select(COLS_IMPORTACION).order('receta_id').range(d, h))
        : Promise.resolve(null),
      leerAlergenos(),   // si falla, las fichas se ven igual y dicen «falta confirmar»
    ])
    if (!recetas || !categorias || !versiones || !lineas || !insumos || (puedeVerOrigen(rol) && !importacion)) {
      return { ok: false, error: ERROR }
    }
    // Ninguna clave de plata en lo que volvió (RC-7, criterio del PR 1): si apareciera una, no se muestra nada.
    const plata = clavesDePlata({ recetas, categorias, versiones, lineas, insumos, importacion })
    if (plata.length > 0) return { ok: false, error: 'La respuesta trajo un dato que esta pantalla no debe mostrar. Avisá al coordinador.' }
    const cat = new Map(categorias.map(c => [String(c.id), String(c.nombre)]))
    const recetasF: RecetaFila[] = recetas.map(r => ({
      id: String(r.id), nombre: String(r.nombre), area: r.area as RecetaFila['area'], tipo: r.tipo as RecetaFila['tipo'],
      activa: r.activa !== false, id_origen: (r.id_origen as string | null) ?? null,
      categoria: r.categoria_id ? cat.get(String(r.categoria_id)) ?? null : null,
    }))
    return {
      ok: true,
      dato: armarFichas({
        recetas: recetasF,
        versiones: versiones as unknown as VersionFila[],
        lineas: lineas as unknown as LineaFila[],
        insumos: insumos as unknown as InsumoFila[],
        importacion: importacion as unknown as ImportacionFila[] | null,
        alergenos: alergenos.ok ? alergenos.dato.fichas : null,
      }),
    }
  } catch {
    return { ok: false, error: ERROR }
  }
}
