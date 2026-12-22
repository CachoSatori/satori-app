// Mig 304 · Productos que se cuentan en Barra y en Cocina: leer la lista y marcar o desmarcar uno.
// La base decide todo: marca solo el owner (`inv_producto_compartir`) y la lista la lee solo la gerencia del local
// (`inv_compartidos_lista`; al jefe de área le contesta 42501). Sin cantidades ni costos. Contrato: invCompartidos.contrato304.test.ts.
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { clasificarError } from '../../modules/inventario/conteo/colaConteo'
import { parsearCompartidos, type Compartido } from '../../modules/inventario/conteo/compartidosLogica'
import type { Resultado } from './invConteo'

const sb = supabase as unknown as SupabaseClient
const SIN_SENAL = 'Sin señal: probá de nuevo en un rato.'

/** Los marcados y los que alguna vez estuvieron en las dos áreas. Una base sin la 304 no tiene ninguno: lista vacía. */
export async function compartidosLeer(local: string): Promise<Resultado<Compartido[]>> {
  try {
    const { data, error } = await sb.rpc('inv_compartidos_lista', { p_local: local })
    if (!error) return { ok: true, data: parsearCompartidos(data) }
    if (error.code === 'PGRST202' || error.code === '42883') return { ok: true, data: [] }
    const red = clasificarError(error).tipo === 'red'
    return { ok: false, code: error.code, red, error: red ? SIN_SENAL : 'No se pudo leer qué productos se cuentan en Barra y en Cocina.' }
  } catch {
    return { ok: false, error: SIN_SENAL, red: true }
  }
}

export async function compartirProducto(local: string, producto: string, compartido: boolean): Promise<Resultado<true>> {
  try {
    const { error } = await sb.rpc('inv_producto_compartir', { p_local: local, p_producto: producto, p_compartido: compartido })
    if (!error) return { ok: true, data: true }
    const red = clasificarError(error).tipo === 'red'
    // los motivos de la 304 están escritos en español para la pantalla
    const claro = ['42501', '22023', 'P0001'].includes(error.code ?? '') && error.message
      ? `${error.message.charAt(0).toUpperCase()}${error.message.slice(1)}.` : null
    return { ok: false, code: error.code, red, error: red ? SIN_SENAL
      : error.code === 'PGRST202' ? 'Esta función todavía no está en la base.' : claro ?? 'No se pudo guardar. Probá de nuevo.' }
  } catch {
    return { ok: false, error: SIN_SENAL, red: true }
  }
}
