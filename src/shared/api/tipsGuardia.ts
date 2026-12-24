// Escrituras del turno de propinas abierto que no pisan a otro aparato (E10). Sin migración: cada UPDATE/DELETE
// lleva en el filtro lo que esta pantalla vio (`antes`); si la fila ya no está así, no toca nada y se avisa.
// Lo usan tipsTurno.ts (con red) y offline/outbox.ts (al vaciar la cola): la misma regla en los dos caminos.
import { supabase } from './supabase'
import { CAMPOS_FILA, CAMPOS_POZO, COL_FILA, COL_POZO, filaDeEntrada, pozoDeSesion, type EscrituraFila, type FilaTurno, type PozoTurno } from './tipsFilas'

export type ResultadoFila =
  | { estado: 'guardado'; fila: FilaTurno | null }
  | { estado: 'choque'; servidor: FilaTurno | null }
  | { estado: 'cerrado' }
export type ResultadoPozo =
  | { estado: 'guardado'; pozo: PozoTurno }
  | { estado: 'choque'; servidor: PozoTurno }
  | { estado: 'cerrado' }

export const MOTIVO_CHOQUE = 'otro aparato cambió a esta persona mientras tanto: revisala en el turno'
export const MOTIVO_TURNO_CERRADO = 'el turno ya se había cerrado o descartado'

/** Rechazo de la base con su código, para decirlo en español y para que la cola lo clasifique. */
export class ErrorBase extends Error {
  code?: string
  status?: number
  constructor(message: string, code?: string, status?: number) { super(message); this.name = 'ErrorBase'; this.code = code; this.status = status }
}

type Cruda = Record<string, unknown>
const aFila = (f: FilaTurno, campos: (keyof FilaTurno)[]) => Object.fromEntries(campos.map(k => [COL_FILA[k], f[k]]))

type Resp<T> = { data: T; error: { message: string; code?: string } | null; status?: number }
function exigir<T>(r: Resp<T>): T {
  if (r.error) throw new ErrorBase(r.error.message, r.error.code || undefined, r.status)
  return r.data
}
// Un filtro que no encontró la fila tal como estaba, pero la fila SIGUE como estaba: la base no dejó escribir
// (RLS filtra el UPDATE sin dar error). Antes esto pasaba por «guardado».
const sinPermiso = () => new ErrorBase('la base no dejó guardar', '42501', 403)

/** Sin `signal` corre igual; la cola le pasa el suyo para cortar un pedido colgado. */
export async function aplicarFila(e: EscrituraFila, clientOpId?: string, signal: AbortSignal = new AbortController().signal): Promise<ResultadoFila> {
  const { session_id, employee_id, antes, ahora } = e
  const ses = exigir(await supabase.from('tip_sessions').select('status').eq('id', session_id).abortSignal(signal).maybeSingle() as Resp<{ status: string } | null>)
  if (ses?.status !== 'open') return { estado: 'cerrado' }

  const releer = async (): Promise<FilaTurno | null> => {
    const d = exigir(await supabase.from('tip_entries').select('*').eq('session_id', session_id).eq('employee_id', employee_id)
      .abortSignal(signal).maybeSingle() as Resp<Cruda | null>)
    return d ? filaDeEntrada(d) : null
  }

  if (ahora && !antes) {
    const r = await supabase.from('tip_entries')
      .insert({ session_id, employee_id, ...aFila(ahora, CAMPOS_FILA), ...(clientOpId ? { client_op_id: clientOpId } : {}) } as never)
      .select().abortSignal(signal).single() as Resp<Cruda>
    if (r.error?.code !== '23505') return { estado: 'guardado', fila: filaDeEntrada(exigir(r)) }
    const hoy = await releer()                                   // ya estaba: la marcó otro aparato, o es nuestro reintento
    return hoy && CAMPOS_FILA.every(k => hoy[k] === ahora[k]) ? { estado: 'guardado', fila: hoy } : { estado: 'choque', servidor: hoy }
  }
  if (!antes) return { estado: 'guardado', fila: null }          // nada que quitar

  const campos = ahora ? CAMPOS_FILA.filter(k => ahora[k] !== antes[k]) : CAMPOS_FILA
  if (ahora && !campos.length) return { estado: 'guardado', fila: ahora }
  const base = supabase.from('tip_entries')
  let q = ahora ? base.update(aFila(ahora, campos) as never) : base.delete()
  q = q.eq('session_id', session_id).eq('employee_id', employee_id)
  for (const k of campos) q = antes[k] === null ? q.is(COL_FILA[k], null) : q.eq(COL_FILA[k], antes[k] as never)
  const tocadas = exigir(await q.select().abortSignal(signal) as Resp<Cruda[] | null>) ?? []
  if (tocadas.length) return { estado: 'guardado', fila: ahora ? filaDeEntrada(tocadas[0]) : null }

  const hoy = await releer()
  if (!ahora) {
    if (!hoy) return { estado: 'guardado', fila: null }
  } else if (hoy && campos.every(k => hoy[k] === ahora[k])) return { estado: 'guardado', fila: hoy }
  if (hoy && campos.every(k => hoy[k] === antes[k])) throw sinPermiso()
  return { estado: 'choque', servidor: hoy }
}

export async function aplicarPozo(sessionId: string, antes: PozoTurno, cambios: Partial<PozoTurno>): Promise<ResultadoPozo> {
  const campos = CAMPOS_POZO.filter(k => cambios[k] !== undefined)
  let q = supabase.from('tip_sessions').update(Object.fromEntries(campos.map(k => [COL_POZO[k], cambios[k]])) as never)
    .eq('id', sessionId).eq('status', 'open')
  for (const k of campos) q = q.eq(COL_POZO[k], antes[k])
  const tocadas = exigir(await q.select() as Resp<Cruda[] | null>) ?? []
  if (tocadas.length) return { estado: 'guardado', pozo: pozoDeSesion(tocadas[0]) }

  const ses = exigir(await supabase.from('tip_sessions').select('*').eq('id', sessionId).maybeSingle() as Resp<Cruda | null>)
  if (ses?.status !== 'open') return { estado: 'cerrado' }
  const hoy = pozoDeSesion(ses)
  if (campos.every(k => hoy[k] === cambios[k])) return { estado: 'guardado', pozo: hoy }
  if (campos.every(k => hoy[k] === antes[k])) throw sinPermiso()
  return { estado: 'choque', servidor: hoy }
}
