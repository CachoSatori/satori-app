// Recetario → alérgenos (mig 311). La base decide quién ve (gerencia) y quién confirma (el dueño: es quien ya cambia un
// ingrediente del glosario). Contrato: recetarioAlergenos.contrato311.test.ts.
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { errorEnPalabras, type Res } from './recetarioPublicar'
import { parsearAlergenos, parsearFicha, type DatosAlergenos, type FichaParaDeclarar } from '../../modules/recetario/alergenos/alergenosLogica'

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

async function guardar(fn: string, args: Record<string, unknown>): Promise<Res<true>> {
  try {
    const { error } = await sb.rpc(fn, args)
    return error ? { ok: false, ...errorEnPalabras(error, NO_GUARDO) } : { ok: true, dato: true }
  } catch { return { ok: false, ...errorEnPalabras(null, NO_GUARDO) } }
}

/** Confirma la lista ENTERA de un ingrediente ([] = ninguno). `visto` es el nombre y la lista que se veían: si otra persona cambió algo,
 *  no entra. `confirmado` false (Deshacer) deja esa lista y vuelve a «sin confirmar». Repetir lo mismo no cambia nada. */
export const confirmarAlergenos = (id: string, alergenos: readonly string[], visto: { nombre: string; alergenos: readonly string[] }, confirmado = true) =>
  guardar('recetario_insumo_alergenos_confirmar', { p_insumo: id, p_alergenos: alergenos, p_antes: visto.alergenos, p_nombre: visto.nombre, p_confirmado: confirmado })

/** Una ficha con todo lo escrito, para declararla. */
export async function leerFichaAlergenos(receta: string): Promise<Res<FichaParaDeclarar>> {
  try {
    const { data, error } = await sb.rpc('recetario_alergenos_ficha', { p_receta: receta })
    if (error) return { ok: false, ...errorEnPalabras(error, 'No se pudo leer la ficha.') }
    const f = parsearFicha(data)
    return f ? { ok: true, dato: f } : { ok: false, error: 'No se pudo leer la ficha entera: así no se declara. Avisá al coordinador.' }
  } catch { return { ok: false, ...errorEnPalabras(null, 'No se pudo leer la ficha.') } }
}

/** El dueño declara los alérgenos de ESA versión ([] = ninguno). Si algo cambió mientras la miraba, la base no lo guarda. */
export const declararFicha = (f: Pick<FichaParaDeclarar, 'receta' | 'version' | 'huella'>, alergenos: readonly string[], textoVisto: readonly string[], dudas: readonly string[]) =>
  guardar('recetario_alergenos_declarar', { p_receta: f.receta, p_version: f.version, p_huella: f.huella, p_alergenos: alergenos, p_texto_visto: textoVisto, p_dudas: dudas })

export const quitarDeclaracion = (receta: string) => guardar('recetario_alergenos_declaracion_quitar', { p_receta: receta })
