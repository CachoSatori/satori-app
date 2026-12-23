// Recetario → alérgenos (mig 311). La base decide quién ve (gerencia) y quién suma (el dueño). Contrato: recetarioAlergenos.contrato311.test.ts.
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { errorEnPalabras, type Res } from './recetarioPublicar'
import { parsearAlergenos, type DatosAlergenos, type ItemAlergenos } from '../../modules/recetario/alergenos/alergenosLogica'

const sb = supabase as unknown as SupabaseClient
const NO_LEYO = 'No se pudieron leer los alérgenos.'
const NO_GUARDO = 'No se pudo guardar. No cambió nada: probá de nuevo.'
type Item = Pick<ItemAlergenos, 'tipo' | 'id' | 'huella'>

export async function leerAlergenos(): Promise<Res<DatosAlergenos>> {
  try {
    const { data, error } = await sb.rpc('recetario_alergenos')
    const d = error ? null : parsearAlergenos(data)
    return d ? { ok: true, dato: d } : { ok: false, error: NO_LEYO }
  } catch { return { ok: false, error: NO_LEYO, red: true } }
}

async function guardar(fn: string, args: Record<string, unknown>): Promise<Res<true>> {
  try {
    const { error } = await sb.rpc(fn, args)
    return error ? { ok: false, ...errorEnPalabras(error, NO_GUARDO) } : { ok: true, dato: true }
  } catch { return { ok: false, ...errorEnPalabras(null, NO_GUARDO) } }
}
export const sumarAlergenos = (x: Item, alergenos: string[]) => guardar('recetario_alergenos_sumar', { p_tipo: x.tipo, p_id: x.id, p_alergenos: alergenos })
/** Saca uno que se sumó a mano: dice cuál y manda lo que se estaba viendo. Si algo cambió, la base lo rechaza. */
export const quitarAlergeno = (x: Item, sumado: { id: number; alergeno: string }) =>
  guardar('recetario_alergenos_quitar', { p_sumado: sumado.id, p_alergeno: sumado.alergeno, p_huella: x.huella })
export const marcarRevisado = (x: Item) => guardar('recetario_alergenos_revisar', { p_tipo: x.tipo, p_id: x.id, p_huella: x.huella })
