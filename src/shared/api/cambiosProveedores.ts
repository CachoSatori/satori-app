// Hallazgo 297: lectura de los cambios de nombre y alias de proveedores para el Inicio (owner y contador), y el «Visto»
// sincronizado entre aparatos (mig 220, decisión del dueño del 3-dic).
// La bitácora se lee con los permisos que ya da la 215 (`suppliers_bitacora_lee`: owner y contador).
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { COLUMNAS_AVISO, DIAS_AVISO_PROVEEDORES, MAX_CAMBIOS_AVISO, ROLES_SIN_AVISO, type FilaBitacoraProveedor }
  from '../utils/cambiosProveedores'

// `suppliers_bitacora` (215) y `aviso_visto` (220) no están en los tipos generados: cliente sin tipos de tabla
// (como `equipoPropinas.ts`).
const sb = supabase as unknown as SupabaseClient

/** Clave del aviso en `aviso_visto` (lista cerrada en la 220). */
export const AVISO_CAMBIOS_PROVEEDORES = 'cambios_proveedores'

export interface CambiosProveedores {
  /** Los MÁS VIEJOS sin ver, hasta `MAX_CAMBIOS_AVISO` (Grok 325: con más, «Visto» trae los siguientes sin esconder ninguno). */
  filas:   FilaBitacoraProveedor[]
  /** Hay más cambios (más nuevos) que los que se muestran. */
  hayMas:  boolean
  /** `en` del primer cambio que quedó afuera (null si no hay más): «Visto» marca solo lo anterior a eso. */
  siguienteEn: string | null
  /** uid → nombre. Solo el owner puede leer los perfiles de otros: al contador le queda vacío y se muestra el rol. */
  nombres: Record<string, string>
}

/**
 * Cambios que avisan, más nuevos que `visto` (si hay) y de los últimos 7 días. Pide los MÁS VIEJOS primero (`en` y, si
 * empatan, `id`: R06) y uno de más para saber si hay más. Grok 325: con más de 50, pedir los más nuevos y marcar «Visto»
 * escondía para siempre los más viejos sin ver; así, «Visto» marca hasta lo que se mostró y los siguientes aparecen.
 * La pantalla los ordena del más nuevo al más viejo (`cambiosParaAvisar`).
 */
export async function leerCambiosProveedores(visto: string | null = null, ahora: Date = new Date()): Promise<CambiosProveedores> {
  const desde = new Date(ahora.getTime() - DIAS_AVISO_PROVEEDORES * 86_400_000).toISOString()
  let q = sb.from('suppliers_bitacora')
    .select('id,en,proveedor,columna,antes,despues,por,rol')
    .eq('accion', 'cambio')
    .in('columna', [...COLUMNAS_AVISO])
    .not('rol', 'in', `(${ROLES_SIN_AVISO.join(',')})`)
    .gte('en', desde)
  if (visto) q = q.gt('en', visto)
  const { data, error } = await q
    .order('en', { ascending: true })
    .order('id', { ascending: true })
    .limit(MAX_CAMBIOS_AVISO + 1)
  if (error) throw new Error(error.message)
  const todas = (data ?? []) as FilaBitacoraProveedor[]
  const filas = todas.slice(0, MAX_CAMBIOS_AVISO)

  const ids = [...new Set(filas.map(f => f.por).filter((x): x is string => !!x))]
  const nombres: Record<string, string> = {}
  if (ids.length) {
    // Si no se puede leer (contador, sin señal), no frena el aviso: queda el rol.
    const { data: perfiles } = await sb.from('profiles').select('id,full_name').in('id', ids)
    for (const p of (perfiles ?? []) as Array<{ id: string; full_name: string | null }>) {
      if (p.full_name) nombres[p.id] = p.full_name
    }
  }
  const hayMas = todas.length > MAX_CAMBIOS_AVISO
  return { filas, hayMas, siguienteEn: hayMas ? todas[MAX_CAMBIOS_AVISO].en : null, nombres }
}

/** «Visto hasta» del usuario guardado en la base (mig 220; la RLS devuelve solo la fila propia). null = nunca. */
export async function leerVistoRemoto(usuario: string): Promise<string | null> {
  const { data, error } = await sb.from('aviso_visto').select('visto_hasta')
    .eq('usuario', usuario).eq('aviso', AVISO_CAMBIOS_PROVEEDORES).maybeSingle()
  if (error) throw new Error(error.message)
  return (data as { visto_hasta: string } | null)?.visto_hasta ?? null
}

/** Guarda el «visto hasta» en la base (nunca retrocede ni pasa de ahora: lo aseguran la 220 y la 228). */
export async function marcarVistoRemoto(hasta: string): Promise<void> {
  const { error } = await sb.rpc('aviso_marcar_visto', { p_aviso: AVISO_CAMBIOS_PROVEEDORES, p_hasta: hasta })
  if (error) throw new Error(error.message)
}
