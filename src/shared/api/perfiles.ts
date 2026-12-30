import { supabase } from './supabase'

/** Nombre de una persona, si el rol puede leer ese perfil (owner y manager, todos; el resto, solo el propio). Si no, null. */
export async function nombreDePerfil(id: string | null | undefined): Promise<string | null> {
  if (!id) return null
  try {
    const { data } = await supabase.from('profiles').select('full_name').eq('id', id).maybeSingle()
    return (data as { full_name?: string | null } | null)?.full_name?.trim() || null
  } catch {
    return null
  }
}
