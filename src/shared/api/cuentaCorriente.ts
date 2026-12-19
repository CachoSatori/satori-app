// ── Cuenta corriente por proveedor (mig 235, solo lectura; PR 2 de la spec) ──────────────────────────────────────────
//
// Las dos funciones públicas de la 235 validan el rol (owner y contador; el resto 42501) y no escriben nada. Acá no se
// calcula ningún saldo: se leen y se devuelven con un texto de error para la pantalla (nunca se inventa un estado).

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import {
  parsearEstadoDeCuenta, parsearMarcas, parsearSaldos, parsearServicios, serviciosSinCuenta,
  type EstadoDeCuenta, type FilaMarca, type MontoCaja, type Saldos, type Servicios,
} from '../fe/cuentaCorriente'

const sb = supabase as unknown as SupabaseClient

export type Resultado<T> = { ok: true; data: T } | { ok: false; error: string }

interface ErrorPg { code?: string; message?: string }
export function textoErrorCuenta(e: ErrorPg | null, porDefecto: string): string {
  if (!e) return porDefecto
  if (e.code === '42501') return 'Esta pantalla la ven el dueño y el contador.'
  return porDefecto
}

async function rpc<T>(fn: string, args: Record<string, unknown>, porDefecto: string, leer: (d: unknown) => T): Promise<Resultado<T>> {
  try {
    const { data, error } = await sb.rpc(fn, args)
    if (error) return { ok: false, error: textoErrorCuenta(error, porDefecto) }
    return { ok: true, data: leer(data) }
  } catch {
    return { ok: false, error: porDefecto }
  }
}

/** Lista de saldos de un local (o de todos, con null): contadores, confiables, a revisar y sin cuenta. */
export function getSaldosProveedores(local: string | null): Promise<Resultado<Saldos>> {
  return rpc('cc_proveedores_saldos', { p_local: local },
             'No se pudieron leer los saldos de proveedores. Revisá la conexión y tocá «Reintentar».', parsearSaldos)
}

/** Estado de cuenta por mes de un proveedor en un local y moneda, con cada movimiento y su fecha. */
export function getEstadoDeCuenta(proveedor: string, local: string, moneda = 'CRC'): Promise<Resultado<EstadoDeCuenta>> {
  return rpc('cc_proveedor_cuenta', { p_proveedor: proveedor, p_local: local, p_moneda: moneda },
             'No se pudo leer el estado de cuenta. Revisá la conexión y tocá «Reintentar».', parsearEstadoDeCuenta)
}

/** (276, fase 2) Servicios del local: cuentas de servicio con su estado (cc_servicios, owner y contador) + los marcados
 *  que todavía no tienen cuenta (hallazgo 2: se leen de la bitácora de marcas de la 272, que owner y contador pueden
 *  leer) + los servicios por banco sin marca. Si la bitácora no se puede leer, la lista de «sin cuenta» queda vacía:
 *  nunca se inventa un servicio. */
export async function getServicios(local: string | null): Promise<Resultado<Servicios>> {
  const porDefecto = 'No se pudieron leer los servicios. Revisá la conexión y tocá «Reintentar».'
  const [r, marcas] = await Promise.all([
    rpc('cc_servicios', { p_local: local }, porDefecto, parsearServicios),
    leerMarcas(),
  ])
  if (!r.ok) return r
  return { ok: true, data: { ...r.data, sin_cuenta: serviciosSinCuenta(r.data.marcados, marcas) } }
}

/** (Hallazgo 435) Montos guardados de los movimientos de Caja que no cuentan en una cuenta en dólares: la RPC solo trae
 *  sus colones. Lectura directa de `cash_movements` (owner por su política; contador por la 095), solo los ids pedidos.
 *  Si falla, mapa vacío: la pantalla muestra los colones o «—», nunca inventa un monto. */
export async function getMontosCaja(ids: string[]): Promise<Record<string, MontoCaja>> {
  if (!ids.length) return {}
  try {
    const { data, error } = await sb.from('cash_movements').select('id, amount_usd, amount_crc').in('id', ids)
    if (error || !Array.isArray(data)) return {}
    const r: Record<string, MontoCaja> = {}
    for (const f of data as { id: string; amount_usd: number | null; amount_crc: number | null }[]) {
      r[f.id] = { usd: Number(f.amount_usd) || 0, crc: Number(f.amount_crc) || 0 }
    }
    return r
  } catch {
    return {}
  }
}

async function leerMarcas(): Promise<FilaMarca[]> {
  try {
    const { data, error } = await sb.from('proveedor_fe_pendiente_marca')
      .select('supplier_id, activo, vigente, desde, suppliers(name, cedula)').eq('activo', true)
    if (error) return []
    return parsearMarcas(data)
  } catch {
    return []
  }
}
