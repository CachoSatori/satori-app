// (14-dic, decisión del dueño «Aviso al cargar el pago y en Pendientes») Posible pago repetido: otro egreso no rechazado
// del MISMO proveedor, MISMO monto (₡ a ±1, $ exacto) y MISMO día CR. El día es el del turno del movimiento (regla 11);
// sin turno (pagos a nivel día de la Bandeja), el día CR en que se registró. Misma regla que la 266 en la base
// (caja_pagos_repetidos). No bloquea: avisa y, si el cajero dice «Sí, es otro pago», queda la marca de confirmación.
import type { CashMovement, CashSession } from '../../shared/types/database'
import { dateCR } from '../../shared/utils'

export interface PagoNuevo {
  supplier_id: string
  crc: number
  usd: number
  dia: string          // YYYY-MM-DD CR (el del turno abierto)
}

/** Día CR del movimiento: el de su turno; sin turno, el día CR del registro (regla 11). */
export function diaCRDe(m: Pick<CashMovement, 'session_id' | 'created_at'>, sessions: Pick<CashSession, 'id' | 'session_date'>[]): string {
  if (m.session_id) {
    const s = sessions.find(x => x.id === m.session_id)
    if (s) return s.session_date
  }
  return dateCR(m.created_at)
}

const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0 }

/** ¿Mismo monto? ₡ a ±1 y $ exacto (a centavos, para no caer en errores de coma flotante). */
export function mismoMonto(aCrc: unknown, aUsd: unknown, bCrc: unknown, bUsd: unknown): boolean {
  return Math.abs(num(aCrc) - num(bCrc)) <= 1 && Math.round(num(aUsd) * 100) === Math.round(num(bUsd) * 100)
}

/** Pagos ya cargados iguales al que se está por cargar (más viejo primero). `excluir`: ids a no contar (el mismo pago). */
export function pagosIguales(nuevo: PagoNuevo, movs: CashMovement[], sessions: Pick<CashSession, 'id' | 'session_date'>[],
                             excluir: ReadonlySet<string> = new Set()): CashMovement[] {
  if (!nuevo.supplier_id || (num(nuevo.crc) <= 0 && num(nuevo.usd) <= 0)) return []
  const vistos = new Set<string>()
  return movs
    .filter(m => {
      if (vistos.has(m.id) || excluir.has(m.id)) return false
      vistos.add(m.id)
      return m.supplier_id === nuevo.supplier_id
        && String(m.movement_type).startsWith('egreso')
        && m.status !== 'rechazado'
        && mismoMonto(m.amount_crc, m.amount_usd, nuevo.crc, nuevo.usd)
        && diaCRDe(m, sessions) === nuevo.dia
    })
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
}

/** Hora CR corta (HH:MM) para el aviso. */
export function horaCR(iso: string): string {
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
}

// ── Base (mig 266). Sin la 266 (o sin red), la marca persistente no está: se sigue sin error. ─────────────────────────

export interface ParRepetido {
  mov_a: string
  mov_b: string
  supplier_id: string
  proveedor: string | null
  location_id: string
  dia: string
  amount_crc: number
  amount_usd: number
  a: { hora: string; referencia: string | null; metodo: string | null; estado: string | null; quien: string | null }
  b: { hora: string; referencia: string | null; metodo: string | null; estado: string | null; quien: string | null }
}

type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>
// El cliente se importa recién al usarlo: así Pendientes y /proveedores no cargan supabase solo por este módulo.
const rpc = async (): Promise<Rpc | null> => {
  const { supabase } = await import('../../shared/api/supabase')
  const f = (supabase as unknown as { rpc?: Rpc }).rpc
  return typeof f === 'function' ? f.bind(supabase) as Rpc : null
}

/** Pares sin confirmar (owner, manager, contador, cajero; la base filtra por local). [] si la 266 no está o falla. */
export async function getPagosRepetidos(local?: string | null): Promise<ParRepetido[]> {
  try {
    const r = await rpc()
    if (!r) return []
    const { data, error } = await r('caja_pagos_repetidos', { p_local: local ?? null, p_desde: null })
    if (error || !Array.isArray(data)) return []
    return data as ParRepetido[]
  } catch { return [] }
}

/** «Sí, es otro pago»: deja la marca (quién, rol, cuándo) en la base. false si no se pudo (sin la 266 o sin red). */
export async function confirmarPagoRepetido(pago: string, otros: string[], nota?: string): Promise<boolean> {
  if (!pago || otros.length === 0) return false
  try {
    const r = await rpc()
    if (!r) return false
    const { error } = await r('caja_pago_repetido_confirmar', { p_mov: pago, p_otros: otros, p_nota: nota ?? null })
    return !error
  } catch { return false }
}

/** Ids de pago con un par sin confirmar → para marcar filas. */
export function idsConRepetido(pares: ParRepetido[]): Set<string> {
  const s = new Set<string>()
  for (const p of pares) { s.add(p.mov_a); s.add(p.mov_b) }
  return s
}
