// (E11, Bandeja) ¿Este comprobante es de un pago que ya está en Caja? Una sola regla para el pendiente que se propone y para los
// que ya se resolvieron: monto en ₡ a ±2 %, mismo proveedor y a 7 días o menos. SOLO LECTURA.
import { supabase } from './supabase'
import type { CashMovement } from '../types/database'

export interface Buscado { crc: number; proveedor: string; fecha: string }
export type PagoParecido = Pick<CashMovement, 'id' | 'status' | 'amount_crc' | 'supplier_name' | 'description' | 'created_at'>

const MARGEN = 0.02, DIAS = 7
const dia = (s: string) => Date.parse(s.slice(0, 10))
const mas = (fecha: string, dias: number) => new Date(dia(fecha) + dias * 86400000).toISOString()

export function esElMismoPago(m: Pick<CashMovement, 'amount_crc' | 'supplier_name' | 'created_at'>, { crc, proveedor, fecha }: Buscado): boolean {
  const pn = proveedor.toLowerCase()
  return Math.abs((Number(m.amount_crc) || 0) - crc) <= crc * MARGEN
    && (!pn || (m.supplier_name || '').toLowerCase().includes(pn.slice(0, 4)))
    && (!fecha || Math.abs(dia(m.created_at) - dia(fecha)) <= DIAS * 86400000)
}

/** Los egresos que calzan, en cualquier estado, leídos de la base AHORA (sin caché ni cola). Lanza si no se pudo leer. */
export async function buscarPagosParecidos(b: Buscado, ms = 15000): Promise<PagoParecido[]> {
  const corte = new AbortController()
  const reloj = setTimeout(() => corte.abort(), ms)
  try {
    let q = supabase.from('cash_movements').select('id, status, amount_crc, supplier_name, description, created_at')
      .like('movement_type', 'egreso%').gte('amount_crc', b.crc * (1 - MARGEN)).lte('amount_crc', b.crc * (1 + MARGEN))
    if (b.fecha) q = q.gte('created_at', mas(b.fecha, -DIAS)).lt('created_at', mas(b.fecha, DIAS + 1))
    const { data, error } = await q.order('created_at', { ascending: false }).abortSignal(corte.signal)
    if (error) throw new Error(error.message)
    return ((data ?? []) as PagoParecido[]).filter(m => esElMismoPago(m, b))
  } finally { clearTimeout(reloj) }
}
