// ── Mi Rendimiento: MIS días en promedios (mig 261) — SOLO LECTURA ───────────────────────────────────────────────
//
// Decisión del dueño (12-dic, «pantalla + base»): el personal no recibe su venta total. `pos_mi_dias` le devuelve, por
// día, personas, unidades y PROMEDIOS redondeados a ₡100 (venta de salón por persona; por ítem solo los días sin
// personas; ticket por ítem; prom/plato; prom/bebida) y los productos en unidades. Ningún monto sin dividir.
// `empleadoId` = «Ver como» (solo el owner): la base devuelve exactamente lo que recibiría ese empleado.

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'

const sb = supabase as unknown as SupabaseClient

/** Una fila de `pos_mi_dias`. Los nombres son los de la 261. */
export interface MiDiaFila {
  dia:        string
  pax:        number
  icom:       number
  ibeb:       number
  /** Venta de salón ÷ personas (₡100). null sin personas. */
  salon_pax:  number | null
  /** Venta de salón ÷ unidades (₡100), SOLO en días sin personas. */
  salon_item: number | null
  /** Venta ÷ unidades (ticket por ítem, ₡100). */
  total_item: number | null
  plato:      number | null
  bebida:     number | null
  /** [producto, unidades, familia]: nunca montos. */
  prods:      [string, number, number | null][]
}

/** Las columnas que la pantalla espera: si la base devolviera otra (p. ej. un total), la prueba de contrato cae. */
export const COLUMNAS_MI_DIA: readonly (keyof MiDiaFila)[] =
  ['dia', 'pax', 'icom', 'ibeb', 'salon_pax', 'salon_item', 'total_item', 'plato', 'bebida', 'prods']

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v))

/** Mis días en `[desde, hasta]` (días CR, inclusivos). Lanza si la función falla (la pantalla lo dice). */
export async function getMisDias(local: string, desde: string, hasta: string, empleadoId?: string | null): Promise<MiDiaFila[]> {
  const { data, error } = await sb.rpc('pos_mi_dias', {
    p_local: local, p_desde: desde, p_hasta: hasta, p_empleado: empleadoId ?? null,
  })
  if (error) throw error
  return ((data ?? []) as Record<string, unknown>[]).map(r => ({
    dia:        String(r.dia),
    pax:        num(r.pax) ?? 0,
    icom:       num(r.icom) ?? 0,
    ibeb:       num(r.ibeb) ?? 0,
    salon_pax:  num(r.salon_pax),
    salon_item: num(r.salon_item),
    total_item: num(r.total_item),
    plato:      num(r.plato),
    bebida:     num(r.bebida),
    prods:      Array.isArray(r.prods) ? (r.prods as [string, number, number | null][]) : [],
  }))
}
