// Mig 239 — medidor «Cobertura de fotos» (solo lectura, solo owner). La base valida el rol (42501) y la ventana (22023).

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { parsearCobertura, type SemanaCobertura } from '../fe/cobertura'

const sb = supabase as unknown as SupabaseClient

export type ResultadoCobertura = { ok: true; semanas: SemanaCobertura[] } | { ok: false; error: string }

/** Semanas de la ventana [desde, hasta) — hasta es exclusivo —, de un local o de todos (null). */
export async function getCoberturaFotos(desde: string, hasta: string, local: string | null): Promise<ResultadoCobertura> {
  const porDefecto = 'No se pudo leer la cobertura de fotos.'
  try {
    const { data, error } = await sb.rpc('fe_cobertura_fotos', { p_desde: desde, p_hasta: hasta, p_local: local })
    if (error) {
      if (error.code === '42501') return { ok: false, error: 'Solo el dueño ve la cobertura de fotos.' }
      if (error.code === '22023' && error.message) return { ok: false, error: error.message }
      return { ok: false, error: porDefecto }
    }
    return { ok: true, semanas: parsearCobertura(data) }
  } catch {
    return { ok: false, error: porDefecto }
  }
}
