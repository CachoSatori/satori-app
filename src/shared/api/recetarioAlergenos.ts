// Recetario → alérgenos (mig 311). La base decide quién ve (gerencia) y quién confirma (el dueño: es quien ya cambia un
// ingrediente del glosario). Contrato: recetarioAlergenos.contrato311.test.ts.
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { errorEnPalabras, type Res } from './recetarioPublicar'
import { parsearAlergenos, type DatosAlergenos } from '../../modules/recetario/alergenos/alergenosLogica'

const sb = supabase as unknown as SupabaseClient
const NO_LEYO = 'No se pudieron leer los alérgenos. Mientras tanto, tomalos como sin confirmar.'
const NO_GUARDO = 'No se pudo guardar. No cambió nada: probá de nuevo.'

export async function leerAlergenos(): Promise<Res<DatosAlergenos>> {
  try {
    const { data, error } = await sb.rpc('recetario_alergenos')
    if (error) { const e = errorEnPalabras(error, NO_LEYO); return { ok: false, ...e } }
    const d = parsearAlergenos(data)
    return d ? { ok: true, dato: d } : { ok: false, error: NO_LEYO }
  } catch { return { ok: false, error: NO_LEYO, red: true } }
}

/** Confirma la lista ENTERA de un ingrediente ([] = ninguno). `antes` es la que se veía: si otra persona la cambió, no entra.
 *  `confirmado` false (Deshacer) deja esa lista y vuelve a «sin confirmar». Repetir lo mismo no cambia nada. */
export async function confirmarAlergenos(id: string, alergenos: readonly string[], antes: readonly string[], confirmado = true): Promise<Res<true>> {
  try {
    const { error } = await sb.rpc('recetario_insumo_alergenos_confirmar', { p_insumo: id, p_alergenos: alergenos, p_antes: antes, p_confirmado: confirmado })
    if (!error) return { ok: true, dato: true }
    const e = errorEnPalabras(error, NO_GUARDO)
    return { ok: false, ...e }
  } catch { return { ok: false, ...errorEnPalabras(null, NO_GUARDO) } }
}
