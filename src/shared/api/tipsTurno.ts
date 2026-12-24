// Guardado del turno de propinas ABIERTO (E10): con red, directo y sin pisar a otro aparato (tipsGuardia.ts);
// sin red, a la cola de siempre, que al vaciarse aplica la misma guardia.
import { enqueue, pendingOps, rejectedOps } from '../offline/outbox'
import { debeEncolarAhora, LECTURA_IDB_MS, targetKey, tipKey } from '../offline/ordenEscrituras'
import { aplicarFila, aplicarPozo, type ResultadoFila, type ResultadoPozo } from './tipsGuardia'
import { type EscrituraFila, type FilaTurno, type PozoTurno } from './tipsFilas'

const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false
const NETWORK_ERR = /failed to fetch|networkerror|load failed|fetch failed|timeout de red|se cortó la conexión|aborted/i
const esDeRed = (e: unknown) => isOffline() || NETWORK_ERR.test(e instanceof Error ? e.message : String(e))

async function encolar(e: EscrituraFila, kick = false): Promise<{ estado: 'en_cola' }> {
  const client_op_id = crypto.randomUUID()
  const match = { session_id: e.session_id, employee_id: e.employee_id }
  // `row`/`match` quedan como siempre: los usan la pantalla de rechazadas y el orden de la cola (targetKey).
  await enqueue({
    client_op_id, table: 'tip_entries', op: e.ahora ? 'upsert' : 'delete', created_at: new Date().toISOString(),
    payload: e.ahora
      ? { onConflict: 'session_id,employee_id', guardia: e, row: { ...match, hours_worked: e.ahora.hours, tip_amount_crc: e.ahora.crc, tip_amount_usd: e.ahora.usd, covered_role: e.ahora.covered, client_op_id } }
      : { match, guardia: e },
  }, kick ? { kick } : undefined)
  return { estado: 'en_cola' }
}

export async function guardarFilaTurno(e: EscrituraFila): Promise<ResultadoFila | { estado: 'en_cola' }> {
  if (isOffline()) return encolar(e)
  if (await debeEncolarAhora(tipKey(e.session_id, e.employee_id))) return encolar(e, true)   // A01: detrás de la cola
  try { return await aplicarFila(e) } catch (err) {
    if (esDeRed(err)) return encolar(e)
    throw err
  }
}

/** El pozo no tiene cola: sin red falla, y la pantalla lo dice. */
export function guardarPozoTurno(sessionId: string, antes: PozoTurno, cambios: Partial<PozoTurno>): Promise<ResultadoPozo> {
  return aplicarPozo(sessionId, antes, cambios)
}

export interface EnCola { estado: 'pendiente' | 'rechazada'; fila?: FilaTurno | null }   // fila: lo último encolado

/** Lo que este aparato todavía no pudo mandar de ese turno, por persona. Sin IndexedDB no hay cola; si no contesta, lanza. */
export async function colaDelTurno(sessionId: string): Promise<Map<string, EnCola>> {
  const out = new Map<string, EnCola>()
  const pref = tipKey(sessionId, '')
  const idDe = (k: string | undefined) => (k?.startsWith(pref) ? k.slice(pref.length) : null)
  if (typeof indexedDB === 'undefined') return out
  let reloj: ReturnType<typeof setTimeout> | undefined
  const tope = new Promise<never>((_, rej) => { reloj = setTimeout(() => rej(new Error('No se pudo leer la cola de este aparato.')), LECTURA_IDB_MS) })
  try {
    const [pend, rech] = await Promise.race([Promise.all([pendingOps(), rejectedOps()]), tope])
    for (const o of pend) {
      const id = idDe(targetKey(o))
      if (!id) continue
      const r = (o.payload.row ?? null) as Record<string, unknown> | null
      out.set(id, { estado: 'pendiente', fila: o.op === 'delete' || !r ? null : {
        hours: Number(r.hours_worked) || 0, crc: Number(r.tip_amount_crc) || 0, usd: Number(r.tip_amount_usd) || 0, covered: (r.covered_role as string | null) || null,
      } })
    }
    for (const o of rech) { const id = idDe(o.target); if (id) out.set(id, { estado: 'rechazada' }) }
  } finally { clearTimeout(reloj) }
  return out
}
