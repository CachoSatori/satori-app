// ── Módulo /proveedores (Proveedores PR 5): lecturas ──────────────────────────────────────────────────────────────────
//
// Solo LEE. Ninguna escritura nueva: editar y desactivar siguen siendo `updateSupplier` / `deactivateSupplier` (cash.ts),
// el alta `proveedor_alta` (proveedores.ts), el pago y la foto los de Caja. Nada escribe `cash_movements` ni `suppliers`.
//
// Quién recibe qué lo decide `src/modules/proveedores/datosProveedores.ts` (permisos por rol): acá solo están las
// consultas, cada una con las columnas mínimas. Al cajero (D-7 a) se le piden los proveedores SIN la cuenta ni el correo
// (`COLUMNAS_PROVEEDOR_CAJERO`) y solo pagos aprobados; las funciones de saldos, facturas y cruce no se le llaman.
// Lo que la base sigue sirviendo al cajero por otra vía (Caja lee `suppliers` con `*`) es un pendiente de esquema.

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import type { CashMovement, CreditApplication, Supplier, SupplierCredit } from '../types/database'

const sb = supabase as unknown as SupabaseClient
const PAGINA = 500

/** Columnas del proveedor que recibe el cajero: sin `cuenta_iban` ni `email` (destino del pago). El WhatsApp queda porque
 *  el cajero reenvía el comprobante por WhatsApp «igual que hoy» (D-7 a); no se muestra en la ficha. */
export const COLUMNAS_PROVEEDOR_CAJERO = [
  'id', 'name', 'category', 'contact', 'moneda', 'ciclo_pago', 'metodo_pago', 'is_active', 'whatsapp', 'notificar_pago',
  'aliases', 'cedula', 'razon_social', 'emite_fe', 'sin_fe_motivo', 'sin_fe_confirmado_en', 'fusionado_en', 'created_at', 'updated_at',
] as const

/** Proveedores (activos e inactivos), con las columnas pedidas. `*` para owner, contador y manager. */
export async function leerProveedores(columnas: readonly string[] | '*'): Promise<Supplier[]> {
  const { data, error } = await sb.from('suppliers')
    .select(columnas === '*' ? '*' : columnas.join(','))
    .order('name')
  if (error) throw new Error('No se pudieron leer los proveedores. Revisá la conexión y tocá «Reintentar».')
  return (data ?? []) as unknown as Supplier[]
}

/** Pagos a proveedores (`egreso_mercaderia` con proveedor), paginados con desempate único. La RLS (091) ya deja solo los
 *  de mis locales. `soloAprobados`: el cajero no recibe lo pendiente (eso lo paga desde Caja → Pendientes). */
export async function leerPagosProveedores(soloAprobados: boolean): Promise<CashMovement[]> {
  const filas: CashMovement[] = []
  for (let desde = 0; ; desde += PAGINA) {
    let q = sb.from('cash_movements').select('*')
      .eq('movement_type', 'egreso_mercaderia')
      .not('supplier_id', 'is', null)
    if (soloAprobados) q = q.eq('status', 'aprobado')
    const { data, error } = await q
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(desde, desde + PAGINA - 1)
    if (error) throw new Error('No se pudieron leer los pagos. Revisá la conexión y tocá «Reintentar».')
    const lote = (data ?? []) as CashMovement[]
    filas.push(...lote)
    if (lote.length < PAGINA) return filas
    if (filas.length > 200_000) throw new Error('Demasiados pagos para leer de una vez.')
  }
}

/** Créditos a favor (053). Null-safe como en Caja: ante error, lista vacía. */
export async function leerCreditos(): Promise<SupplierCredit[]> {
  try {
    const { data, error } = await sb.from('supplier_credits').select('*')
    return error ? [] : ((data ?? []) as SupplierCredit[])
  } catch { return [] }
}

/** Aplicaciones de crédito (053): las usa el comprobante del pago. Null-safe. */
export async function leerAplicaciones(): Promise<CreditApplication[]> {
  try {
    const { data, error } = await sb.from('credit_applications').select('*')
    return error ? [] : ((data ?? []) as CreditApplication[])
  } catch { return [] }
}

export interface ConfigLocal { supplier_id: string; location_id: string }
/** Proveedor ↔ local (207): owner y contador todo; manager, sus locales (RLS). Null-safe. */
export async function leerConfigLocales(): Promise<ConfigLocal[]> {
  try {
    const { data, error } = await sb.from('proveedor_compras_config').select('supplier_id, location_id')
    return error ? [] : ((data ?? []) as ConfigLocal[])
  } catch { return [] }
}

/** Los locales del usuario (`club_mis_locales`, 243; sin asignación, ninguno). null = no se pudo leer. */
export async function leerMisLocales(): Promise<string[] | null> {
  try {
    const { data, error } = await sb.rpc('club_mis_locales', {})
    if (error) return null
    return Array.isArray(data) ? (data as string[]) : []
  } catch { return null }
}

export interface FilaBitacora { id: string; en: string; accion: string; columna: string; antes: string | null; despues: string | null; rol: string | null }
/** Historial de cambios de UN proveedor (bitácora 215; la lee owner y contador por su RLS). IBAN ya enmascarado. */
export async function leerBitacoraProveedor(supplierId: string): Promise<FilaBitacora[]> {
  const { data, error } = await sb.from('suppliers_bitacora')
    .select('id,en,accion,columna,antes,despues,rol')
    .eq('supplier_id', supplierId)
    .order('en', { ascending: false })
    .order('id', { ascending: false })
    .limit(100)
  if (error) throw new Error('No se pudo leer el historial de cambios.')
  return (data ?? []) as FilaBitacora[]
}

/** Fecha de cada turno (solo id y día), para que el comprobante reenviado lleve la fecha del turno como en Caja. */
export async function leerFechasTurnos(): Promise<{ id: string; session_date: string }[]> {
  try {
    const { data, error } = await sb.from('cash_sessions').select('id, session_date')
    return error ? [] : ((data ?? []) as { id: string; session_date: string }[])
  } catch { return [] }
}
