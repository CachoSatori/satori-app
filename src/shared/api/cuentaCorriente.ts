// ── Cuenta corriente por proveedor (mig 235, solo lectura; PR 2 de la spec) ──────────────────────────────────────────
//
// Las dos funciones públicas de la 235 validan el rol (owner y contador; el resto 42501) y no escriben nada. Acá no se
// calcula ningún saldo: se leen y se devuelven con un texto de error para la pantalla (nunca se inventa un estado).

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { parsearEstadoDeCuenta, parsearSaldos, type EstadoDeCuenta, type Saldos } from '../fe/cuentaCorriente'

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
