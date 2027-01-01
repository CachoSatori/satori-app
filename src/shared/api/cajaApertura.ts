// Lecturas y escrituras de la apertura de la Caja Diaria (la lógica y el porqué: modules/cash/aperturaCaja.ts).
// Requiere conexión: abrir nunca se encola. (`location_id`, mig 091, no está en los tipos generados de estas tablas: de ahí el cast.)
import { supabase } from './supabase'
import type { CashSession } from '../types/database'
import type { Database } from '../types/supabase.gen'
import { abrirCaja, type CajaLeida, type DatosApertura, type PuertoApertura } from '../../modules/cash/aperturaCaja'

const ESPERA_MS = 12_000

/** Corre una consulta con tope de tiempo (corta también el pedido) y convierte `error` en excepción. */
async function pedir<T>(run: (s: AbortSignal) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>): Promise<T> {
  const c = new AbortController()
  const t = setTimeout(() => c.abort(), ESPERA_MS)
  try {
    const { data, error } = await run(c.signal)
    if (error) {
      if (c.signal.aborted) throw new Error('La operación tardó demasiado. Reintentá.')
      throw Object.assign(new Error(error.message), { code: error.code })
    }
    return data as T
  } finally { clearTimeout(t) }
}

export const puertoApertura: PuertoApertura = {
  leerCajas: (local, fecha) => pedir<CajaLeida[]>(s => supabase.from('cash_sessions')
    .select('id, session_date, status').eq('location_id' as 'id', local)
    .or(`status.eq.open,session_date.eq.${fecha}`).abortSignal(s)),
  tieneCierreCompleto: async (local, fecha) => (await pedir<unknown[]>(s => supabase.from('cash_cierres_dia')
    .select('id').eq('location_id' as 'id', local).eq('session_date', fecha).eq('tipo', 'completo').limit(1).abortSignal(s))).length > 0,
  insertar: async (id, local, d) => {
    const fila = {
      ...d, id, location_id: local, status: 'open',
      initial_service_crc: d.initial_cash_crc,   // espejo del campo viejo
      notes: null,
    }
    try {
      return await pedir<CashSession>(s => supabase.from('cash_sessions')
        .insert(fila as unknown as Database['public']['Tables']['cash_sessions']['Insert']).select().abortSignal(s).single())
    } catch (e) {
      if ((e as { code?: string }).code === '23505') return 'choque'
      throw e
    }
  },
  leerPorId: id => pedir<CashSession | null>(s => supabase.from('cash_sessions').select('*').eq('id', id).abortSignal(s).maybeSingle()),
  tieneMovimientos: async id => (await pedir<unknown[]>(s => supabase.from('cash_movements')
    .select('id').eq('session_id', id).limit(1).abortSignal(s))).length > 0,
  borrar: async id => {
    const filas = await pedir<unknown[]>(s => supabase.from('cash_sessions').delete().eq('id', id).select('id').abortSignal(s))
    if (filas.length !== 1) throw new Error('No se pudo deshacer la caja')
  },
}

export async function abrirCajaDiaria(local: string, d: DatosApertura): Promise<CashSession> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('Abrir la Caja Diaria requiere conexión. Reintentá cuando vuelva la señal.')
  return abrirCaja(puertoApertura, local, d)
}
