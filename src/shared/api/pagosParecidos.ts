// (E11, Bandeja) ¿Este comprobante es de un pago que ya está en Caja? Una sola regla para el pendiente que se propone y para los
// que ya se resolvieron: monto a ±2 % (en ₡ o, si se busca, en $), mismo proveedor y a 7 días o menos. SOLO LECTURA.
import { supabase } from './supabase'
import { listDocsForMovements } from './documents'
import { movementAttachments } from './facturas'
import type { CashMovement } from '../types/database'

/** `usd`: el monto en dólares, para encontrar los pagos guardados con ₡0 y el monto en $. Sin él, solo ₡. */
export interface Buscado { crc: number; usd?: number; proveedor: string; fecha: string }
export type PagoParecido = Pick<CashMovement, 'id' | 'status' | 'amount_crc' | 'amount_usd' | 'supplier_name' | 'description' | 'created_at'>
  & { foto?: boolean }   // undefined = no se pudo saber

const MARGEN = 0.02, DIAS = 7
const dia = (s: string) => Date.parse(s.slice(0, 10))
const mas = (fecha: string, dias: number) => new Date(dia(fecha) + dias * 86400000).toISOString()

export function esElMismoPago(m: Pick<CashMovement, 'amount_crc' | 'supplier_name' | 'created_at'> & { amount_usd?: number | null }, { crc, usd = 0, proveedor, fecha }: Buscado): boolean {
  const pn = proveedor.toLowerCase()
  const cerca = (v: unknown, x: number) => Math.abs((Number(v) || 0) - x) <= x * MARGEN
  return (cerca(m.amount_crc, crc) || (usd > 0 && cerca(m.amount_usd, usd)))
    && (!pn || (m.supplier_name || '').toLowerCase().includes(pn.slice(0, 4)))
    && (!fecha || Math.abs(dia(m.created_at) - dia(fecha)) <= DIAS * 86400000)
}

/** Los egresos que calzan, en cualquier estado, leídos de la base AHORA (sin caché ni cola). Lanza si no se pudo leer. */
export async function buscarPagosParecidos(b: Buscado, ms = 15000): Promise<PagoParecido[]> {
  const corte = new AbortController()
  const reloj = setTimeout(() => corte.abort(), ms)
  try {
    const entre = (col: string, x: number) => `and(${col}.gte.${x * (1 - MARGEN)},${col}.lte.${x * (1 + MARGEN)})`
    let q = supabase.from('cash_movements').select('id, status, amount_crc, amount_usd, supplier_name, description, created_at, attachments')
      .like('movement_type', 'egreso%').or([entre('amount_crc', b.crc), ...(b.usd ? [entre('amount_usd', b.usd)] : [])].join(','))
    if (b.fecha) q = q.gte('created_at', mas(b.fecha, -DIAS)).lt('created_at', mas(b.fecha, DIAS + 1))
    const { data, error } = await q.order('created_at', { ascending: false }).abortSignal(corte.signal)
    if (error) throw new Error(error.message)
    const iguales = ((data ?? []) as (PagoParecido & { attachments: unknown })[]).filter(m => esElMismoPago(m, b))
    // La foto ayuda a distinguir dos facturas iguales. Si no se pudo leer, no se dice nada: el aviso sale igual.
    const conDoc = iguales.length ? await listDocsForMovements(iguales.map(m => m.id)).then(ds => new Set(ds.map(d => d.linked_movement_id)), () => null) : null
    return iguales.map(({ attachments, ...m }) => ({ ...m, foto: movementAttachments({ attachments }).length > 0 || conDoc?.has(m.id) }))
  } finally { clearTimeout(reloj) }
}
