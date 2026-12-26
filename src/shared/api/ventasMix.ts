// ── Ventas v2 · A-001: «Mix por persona» (mig 255, + postres en la 263) — SOLO LECTURA ─────────────────────────
//
// `pos_ventas_mix(local, desde, hasta)` devuelve AGREGADOS (sin facturas, mesas ni medios de pago), con el día y el
// turno de la CAJA (como «Resumen»):
//   · `turnos`   — por turno: mesas de salón, con personas, personas, con tapa, sin pax (y sin pedido), afuera
//                  (dueños, regalía total, menú cerrado) y las unidades y la neta de tapas y de comida del local.
//   · `grupos`   — por turno × tamaño de mesa × con/sin principal, SOLO mesas con personas (A1): unidades vendidas
//                  por clase (× «rinde») e incluidas por clase.
//   · `saloneros`— por login del PoS y día CR de la factura: mesas, mesas con tapa, unidades de tapa y de comida y la
//                  neta de tapas y de comida en céntimos; con la 263, al final, mesas con postre y unidades de postre.
//                  La pantalla resuelve el login a nombre como «Equipo».
//   · `cuadre`   — unidades de salón (base de `pos_ventas_productos`) por clase + incluidas: tiene que dar sus unidades.
// Owner, contador y el manager de sus locales; el resto 42501. Rango ≤ 401 días (DIAS_MAX_MIX; la base corta con 22023).

import type { SupabaseClient } from '@supabase/supabase-js'
import { ErrorDeBase } from './reintentoCorte'
import { supabase } from './supabase'

const sb = supabase as unknown as SupabaseClient

/** Las clases que entran al bloque (en este orden). `sin_clase` no entra. */
export const CLASES_MIX = ['tapa', 'roll', 'nigiri_sashimi', 'combo', 'plato', 'mediodia', 'postre'] as const
export type ClaseMix = typeof CLASES_MIX[number]
export type TurnoCaja = 'mañana' | 'noche'
export type TamanoMesa = '1' | '2' | '3-4' | '5+'

export interface TurnoMixRpc {
  turno:            TurnoCaja
  mesas:            number
  mesasConPax:      number
  personas:         number
  mesasConTapa:     number
  /** Mig 263. 0 si la base todavía no la tiene. */
  mesasConPostre:   number
  sinPax:           number
  sinPaxSinPedido:  number
  fueraDuenos:      number
  fueraRegalia:     number
  fueraMenu:        number
  inferidas:        number
  uTapa:            number
  uComida:          number
  netaTapaCts:      number
  netaComidaCts:    number
  /** Mig 263: unidades de postre vendidas (× «rinde»). */
  uPostre:          number
}

export interface GrupoMixRpc {
  turno:      TurnoCaja
  tamano:     TamanoMesa
  principal:  boolean
  mesas:      number
  personas:   number
  /** Unidades vendidas × «rinde», por clase. */
  unidades:   Record<ClaseMix, number>
  /** Unidades incluidas (₡0 o regalías), por clase. */
  incluidas:  Record<ClaseMix, number>
}

export interface SaloneroMixRpc {
  login:          string
  diaCR:          string
  mesas:          number
  mesasConTapa:   number
  uTapa:          number
  uComida:        number
  netaTapaCts:    number
  netaComidaCts:  number
  /** Mig 263 (al final del arreglo; 0 si la base todavía no la tiene). */
  mesasConPostre: number
  uPostre:        number
}

export interface VentasMixRpc {
  turnos:    TurnoMixRpc[]
  grupos:    GrupoMixRpc[]
  saloneros: SaloneroMixRpc[]
  cuadre:    Record<string, number>
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v ?? 0) || 0)
const porClase = (o: Record<string, unknown>, prefijo: string): Record<ClaseMix, number> =>
  Object.fromEntries(CLASES_MIX.map(c => [c, num(o[`${prefijo}${c}`])])) as Record<ClaseMix, number>

/** Lo que devuelve `pos_ventas_mix`. Puro: lo usan el lector y las pruebas. Tira si la forma no es la esperada. */
export function parsearVentasMix(json: unknown): VentasMixRpc {
  const fn = 'pos_ventas_mix'
  const o = json as Record<string, unknown> | null
  if (!o || typeof o !== 'object' || !Array.isArray(o.turnos) || !Array.isArray(o.grupos) || !Array.isArray(o.saloneros)) {
    throw new Error(`${fn}: respuesta con forma inesperada`)
  }
  const turnos = (o.turnos as Record<string, unknown>[]).map(t => ({
    turno: (t.turno === 'mañana' ? 'mañana' : 'noche') as TurnoCaja,
    mesas: num(t.mesas), mesasConPax: num(t.mesas_con_pax), personas: num(t.personas), mesasConTapa: num(t.mesas_con_tapa),
    mesasConPostre: num(t.mesas_con_postre), uPostre: num(t.u_postre),
    sinPax: num(t.sin_pax), sinPaxSinPedido: num(t.sin_pax_sin_pedido), fueraDuenos: num(t.fuera_duenos),
    fueraRegalia: num(t.fuera_regalia), fueraMenu: num(t.fuera_menu), inferidas: num(t.inferidas),
    uTapa: num(t.u_tapa), uComida: num(t.u_comida), netaTapaCts: num(t.neta_tapa_cts), netaComidaCts: num(t.neta_comida_cts),
  }))
  const grupos = (o.grupos as Record<string, unknown>[]).map(g => ({
    turno: (g.turno === 'mañana' ? 'mañana' : 'noche') as TurnoCaja,
    tamano: String(g.tamano) as TamanoMesa,
    principal: g.principal === true,
    mesas: num(g.mesas), personas: num(g.personas),
    unidades: porClase(g, ''),
    incluidas: porClase(g, 'i_'),
  }))
  const saloneros = (o.saloneros as unknown[]).map(s => {
    if (!Array.isArray(s)) throw new Error(`${fn}: «saloneros» con forma inesperada`)
    const [login, dia, mesas, conTapa, uTapa, uComida, nt, nc, conPostre, uPostre] = s
    return {
      login: String(login ?? ''), diaCR: String(dia ?? ''), mesas: num(mesas), mesasConTapa: num(conTapa),
      uTapa: num(uTapa), uComida: num(uComida), netaTapaCts: num(nt), netaComidaCts: num(nc),
      mesasConPostre: num(conPostre), uPostre: num(uPostre),
    }
  })
  const cuadre = Object.fromEntries(Object.entries((o.cuadre ?? {}) as Record<string, unknown>).map(([k, v]) => [k, num(v)]))
  return { turnos, grupos, saloneros, cuadre }
}

/** Días máximos de un pedido (la base corta con 22023 más allá: como la 194). */
export const DIAS_MAX_MIX = 401

/** ¿El rango entra en un pedido? */
export function rangoMixValido(desde: string, hasta: string): boolean {
  if (!desde || !hasta || hasta < desde) return false
  return (Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000 < DIAS_MAX_MIX
}

/** `pos_ventas_mix` (mig 255). Rango de días de CAJA inclusivo, hasta 401 días. */
export async function getVentasMix(local: string, desde: string, hasta: string): Promise<VentasMixRpc> {
  const { data, error } = await sb.rpc('pos_ventas_mix', { p_local: local, p_desde: desde, p_hasta: hasta })
  if (error) throw new ErrorDeBase(error)
  return parsearVentasMix(data)
}
