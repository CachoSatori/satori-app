// Hallazgo 297: lectura de los cambios de nombre y alias de proveedores para el Inicio (owner y contador).
// Solo lectura, con los permisos que ya da la 215 (`suppliers_bitacora_lee`: owner y contador). Sin esquema nuevo.
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { COLUMNAS_AVISO, DIAS_AVISO_PROVEEDORES, ROLES_SIN_AVISO, type FilaBitacoraProveedor } from '../utils/cambiosProveedores'

// `suppliers_bitacora` (215) no está en los tipos generados: cliente sin tipos de tabla (como `equipoPropinas.ts`).
const sb = supabase as unknown as SupabaseClient

export interface CambiosProveedores {
  filas:   FilaBitacoraProveedor[]
  /** uid → nombre. Solo el owner puede leer los perfiles de otros: al contador le queda vacío y se muestra el rol. */
  nombres: Record<string, string>
}

export async function leerCambiosProveedores(ahora: Date = new Date()): Promise<CambiosProveedores> {
  const desde = new Date(ahora.getTime() - DIAS_AVISO_PROVEEDORES * 86_400_000).toISOString()
  const { data, error } = await sb.from('suppliers_bitacora')
    .select('en,proveedor,columna,antes,despues,por,rol')
    .eq('accion', 'cambio')
    .in('columna', [...COLUMNAS_AVISO])
    .not('rol', 'in', `(${ROLES_SIN_AVISO.join(',')})`)
    .gte('en', desde)
    .order('en', { ascending: false })
    .limit(50)
  if (error) throw new Error(error.message)
  const filas = (data ?? []) as FilaBitacoraProveedor[]

  const ids = [...new Set(filas.map(f => f.por).filter((x): x is string => !!x))]
  const nombres: Record<string, string> = {}
  if (ids.length) {
    // Si no se puede leer (contador, sin señal), no frena el aviso: queda el rol.
    const { data: perfiles } = await sb.from('profiles').select('id,full_name').in('id', ids)
    for (const p of (perfiles ?? []) as Array<{ id: string; full_name: string | null }>) {
      if (p.full_name) nombres[p.id] = p.full_name
    }
  }
  return { filas, nombres }
}
