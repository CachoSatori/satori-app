// ── Tasting de Año Nuevo (mig 352) — SOLO LECTURA ──────────────────────────────────────────────────────────────────
//
// `pos_ventas_tasting(local, desde, hasta)`: las mesas con tasting de esas JORNADAS (la del cierre de caja: una cuenta de
// las 00:10 es de la noche anterior), de todos los canales. Owner, contador y el manager de sus locales; el resto 42501.
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'

const sb = supabase as unknown as SupabaseClient

export const MOTIVOS_TASTING = {
  sin_pax_con_carta:  'Pax a revisar: pidió platos de carta y no tiene PAX cargado',
  impar:              'Tasting en número impar',
  mas_tasting_que_pax: 'Más tasting que PAX',
  cuenta_dividida:    'Cuenta dividida: otra cuenta de la mesa tiene el PAX y puede haber personas de más',
} as const

export interface MesaARevisar {
  jornada: string; factura: string; mesa: string | null; canal: string
  tasting: number; pax: number; personas: number; motivos: string[]
}
export interface VentasTasting {
  mesas: number; tasting: number; menus: number; personas: number
  /** Venta neta de esas mesas, con lo que pidieron de carta. */
  netaCts: number
  netaTastingCts: number
  incluidos: { codigo: string; nombre: string; unidades: number }[]
  revisar: MesaARevisar[]
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v ?? 0) || 0)

/** null = no hubo tasting en esas jornadas. Tira si la forma no es la esperada. */
export function parsearVentasTasting(json: unknown): VentasTasting | null {
  const o = json as Record<string, unknown> | null
  if (!o || typeof o !== 'object' || typeof o.hay !== 'boolean') throw new Error('pos_ventas_tasting: respuesta con forma inesperada')
  if (!o.hay) return null
  if (!Array.isArray(o.incluidos) || !Array.isArray(o.revisar)) throw new Error('pos_ventas_tasting: respuesta con forma inesperada')
  return {
    mesas: num(o.mesas), tasting: num(o.tasting), menus: num(o.menus), personas: num(o.personas),
    netaCts: num(o.neta_cts), netaTastingCts: num(o.neta_tasting_cts),
    incluidos: (o.incluidos as unknown[][]).map(([codigo, nombre, unidades]) => ({
      codigo: String(codigo), nombre: String(nombre ?? codigo), unidades: num(unidades),
    })),
    revisar: (o.revisar as Record<string, unknown>[]).map(r => ({
      jornada: String(r.jornada), factura: String(r.factura), mesa: r.mesa === null || r.mesa === undefined ? null : String(r.mesa),
      canal: String(r.canal ?? ''), tasting: num(r.tasting), pax: num(r.pax), personas: num(r.personas),
      motivos: Array.isArray(r.motivos) ? r.motivos.map(String) : [],
    })),
  }
}

/** Los códigos con que la API dice que la función no existe (base sin la 352). */
const SIN_FUNCION = ['PGRST202', '42883']

/** Rango de jornadas inclusivo, hasta 401 días. null = no hubo tasting, o la base todavía no tiene la 352. */
export async function getVentasTasting(local: string, desde: string, hasta: string): Promise<VentasTasting | null> {
  const { data, error } = await sb.rpc('pos_ventas_tasting', { p_local: local, p_desde: desde, p_hasta: hasta })
  if (error) {
    if (SIN_FUNCION.includes(error.code)) return null
    throw new Error(error.message)
  }
  return parsearVentasTasting(data)
}
