// El turno de propinas ABIERTO contra la base (E10): leer, guardar, cerrar y descartar.
//   · Todo pedido tiene tope de tiempo: uno que se cuelga cuenta como falta de red, no deja nada esperando.
//   · Toda escritura lleva en el filtro lo que esta pantalla vio. Si la fila ya no está así, no toca nada y devuelve lo
//     que hay (sin migración). El rol cubierto va SIEMPRE en ese filtro: dice qué significan las horas y la propina.
//   · No usa la cola de Caja (offline/outbox.ts): lo que no se pudo mandar lo guarda tips/pendientesPropinas.ts.
import type { PostgrestFilterBuilder } from '@supabase/postgrest-js'
import type { Employee, RoleTipPoints, TipEntry, TipSession } from '../types/database'
import { classifyServerError } from '../offline/outbox'
import { supabase } from './supabase'
import { CAMPOS_FILA, CAMPOS_POZO, COL_FILA, COL_POZO, filaDeEntrada, pozoDeSesion, type EscrituraFila, type FilaTurno, type PozoTurno } from './tipsFilas'

export type ResultadoFila =
  | { estado: 'guardado'; fila: FilaTurno | null }
  | { estado: 'choque'; fila: FilaTurno | null }      // no se tocó nada; `fila` = lo que hay ahora
  | { estado: 'cerrado' }
export type ResultadoPozo =
  | { estado: 'guardado' | 'choque'; pozo: PozoTurno }
  | { estado: 'cerrado' }

// ── Pedidos con tope ──────────────────────────────────────────
/** `tope`: el mismo de las lecturas de la app (cache.ts). Objeto mutable para pruebas, como `salud` en outbox.ts. */
export const TIEMPOS = { tope: 8_000, lento: 2_500, esperaMin: 4_000, esperaMax: 60_000 }

/** Rechazo de la base (o falta de respuesta) con su código, para decirlo en español y saber si vale la pena insistir. */
export class ErrorBase extends Error {
  code?: string
  status?: number
  constructor(message: string, code?: string, status?: number) { super(message); this.name = 'ErrorBase'; this.code = code; this.status = status }
}
const sinSenal = () => typeof navigator !== 'undefined' && navigator.onLine === false

/** Corre un pedido con tope. Al vencer corta también el pedido (`signal`): no puede llegar tarde a la base. */
export async function conTope<T>(pedido: (signal: AbortSignal) => PromiseLike<T>): Promise<T> {
  if (sinSenal()) throw new ErrorBase('sin conexión', undefined, 0)
  const corte = new AbortController()
  let reloj: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      pedido(corte.signal),
      new Promise<never>((_, no) => { reloj = setTimeout(() => { corte.abort(); no(new ErrorBase('timeout', undefined, 0)) }, TIEMPOS.tope) }),
    ])
  } finally { clearTimeout(reloj) }
}
type Resp = { data: unknown; error: { message: string; code?: string } | null; status?: number }
async function pedir<T>(pedido: (signal: AbortSignal) => PromiseLike<unknown>): Promise<T> {
  const r = await conTope(pedido) as Resp
  if (r.error) throw new ErrorBase(r.error.message, r.error.code || undefined, r.status)
  return r.data as T
}

/** ¿Puede salir bien más tarde sin que nadie toque nada? (red, tope vencido, sesión, 5xx). La misma vara que la cola de Caja. */
export function esPasajero(e: unknown): boolean {
  const { status, code, message, name } = (e ?? {}) as { status?: number; code?: string; message?: string; name?: string }
  return classifyServerError({ status, code, message, name }, sinSenal()).result === 'retry'
}
/** La base no escribe un turno cerrado (mig 325): lo cerraron entre que se miró y se guardó. */
const yaCerro = (e: unknown) => (e as ErrorBase)?.code === 'PC011'
// Un filtro que no encontró la fila tal como estaba, pero la fila SIGUE como estaba: la base no dejó escribir
// (RLS filtra el UPDATE sin dar error).
const sinPermiso = () => new ErrorBase('la base no dejó guardar', '42501', 403)

// ── Leer ──────────────────────────────────────────────────────
export interface LecturaTurno {
  abiertos: TipSession[]          // el más nuevo primero; puede haber más de uno
  sesion: TipSession | null       // el que se muestra: el que ya se estaba cargando, si sigue abierto
  entradas: TipEntry[]
  personas: Employee[]            // las que el usuario puede ver (cajero y contador: solo activas)
  puntos: RoleTipPoints[]
}
export const leerAbiertos = () => pedir<TipSession[]>(s =>
  supabase.from('tip_sessions').select('*').eq('status', 'open').order('created_at', { ascending: false }).abortSignal(s))
export const leerEntradas = (sessionId: string) => pedir<TipEntry[]>(s =>
  supabase.from('tip_entries').select('*').eq('session_id', sessionId).abortSignal(s))

/** ¿Este usuario ve los turnos de ese local? (la base le esconde los demás sin dar error). */
export const veLocal = async (local: string) => !!(await pedir<unknown[]>(s =>
  supabase.from('tip_sessions').select('id').eq('location_id' as 'id', local).limit(1).abortSignal(s))).length

/** Lo que hace falta para mostrar el turno, ni una lectura más. Siempre del servidor: con una copia vieja no se afirma nada. */
export async function leerTurno(actual?: string): Promise<LecturaTurno> {
  const [abiertos, personas, puntos] = await Promise.all([
    leerAbiertos(),
    pedir<Employee[]>(s => supabase.from('employees').select('*').order('full_name').abortSignal(s)),
    pedir<RoleTipPoints[]>(s => supabase.from('role_tip_points').select('*').abortSignal(s)),
  ])
  // Sin sesión de usuario la base no da error: devuelve todo vacío. Eso no es «no hay turno».
  if (!personas.length || !puntos.length) throw new ErrorBase('jwt', undefined, 401)
  const sesion = abiertos.find(x => x.id === actual) ?? abiertos[0] ?? null
  return { abiertos, sesion, entradas: sesion ? await leerEntradas(sesion.id) : [], personas, puntos }
}
/** Todos los turnos (Historial, Quincenal, Estadísticas y «ya hay un registro»). */
export const leerTurnos = () => pedir<TipSession[]>(s =>
  supabase.from('tip_sessions').select('*').order('session_date', { ascending: false }).limit(3000).abortSignal(s))

// ── Guardar ───────────────────────────────────────────────────
type Cruda = Record<string, unknown>
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Consulta = PostgrestFilterBuilder<any, any, any, any>
function siSigueAsi(q: Consulta, vista: Record<string, unknown>): Consulta {
  for (const [col, v] of Object.entries(vista)) q = v === null ? q.is(col, null) : q.eq(col, v)
  return q
}
const columnas = <K extends string>(nombres: Record<K, string>, valores: Record<K, unknown>, campos: readonly K[]) =>
  Object.fromEntries(campos.map(k => [nombres[k], valores[k]]))

export async function aplicarFila(f: EscrituraFila): Promise<ResultadoFila> {
  try { return await escribirFila(f) } catch (e) { if (yaCerro(e)) return { estado: 'cerrado' }; throw e }
}
async function escribirFila({ session_id, employee_id, antes, ahora }: EscrituraFila): Promise<ResultadoFila> {
  const ses = await pedir<{ status: string } | null>(s => supabase.from('tip_sessions').select('status').eq('id', session_id).abortSignal(s).maybeSingle())
  if (ses?.status !== 'open') return { estado: 'cerrado' }
  const comoEsta = async (): Promise<FilaTurno | null> => {
    const d = await pedir<Cruda | null>(s => supabase.from('tip_entries').select('*').eq('session_id', session_id).eq('employee_id', employee_id).abortSignal(s).maybeSingle())
    return d ? filaDeEntrada(d) : null
  }
  const igual = (a: FilaTurno | null, b: FilaTurno | null, campos = CAMPOS_FILA) => (!a || !b ? a === b : campos.every(k => a[k] === b[k]))

  if (ahora && !antes) {
    try {
      const d = await pedir<Cruda>(s => supabase.from('tip_entries').insert({ session_id, employee_id, ...columnas(COL_FILA, ahora, CAMPOS_FILA) } as never).select().abortSignal(s).single())
      return { estado: 'guardado', fila: filaDeEntrada(d) }
    } catch (e) {
      if ((e as ErrorBase).code !== '23505') throw e
      const hoy = await comoEsta()                               // ya estaba: la marcó otro aparato, o es nuestro reintento
      return { estado: igual(hoy, ahora) ? 'guardado' : 'choque', fila: hoy }
    }
  }
  if (!antes) return { estado: 'guardado', fila: null }          // nada que quitar

  const cambian = ahora ? CAMPOS_FILA.filter(k => ahora[k] !== antes[k]) : CAMPOS_FILA
  if (!cambian.length) return { estado: 'guardado', fila: ahora }
  const miro = [...new Set([...cambian, 'covered' as const])]
  const tocadas = await pedir<Cruda[] | null>(s => {
    const t = supabase.from('tip_entries')
    const q = (ahora ? t.update(columnas(COL_FILA, ahora, cambian) as never) : t.delete()) as Consulta
    return siSigueAsi(q.eq('session_id', session_id).eq('employee_id', employee_id), columnas(COL_FILA, antes, miro)).select().abortSignal(s)
  })
  if (tocadas?.length) return { estado: 'guardado', fila: ahora ? filaDeEntrada(tocadas[0]) : null }

  const hoy = await comoEsta()
  if (igual(hoy, ahora, miro)) return { estado: 'guardado', fila: hoy }     // ya estaba guardado: se había perdido la respuesta
  if (hoy && igual(hoy, antes, miro)) throw sinPermiso()
  return { estado: 'choque', fila: hoy }
}

export async function aplicarPozo(sessionId: string, antes: PozoTurno, cambios: Partial<PozoTurno>): Promise<ResultadoPozo> {
  const campos = CAMPOS_POZO.filter(k => cambios[k] !== undefined)
  const nuevo = { ...antes, ...cambios }
  const tocadas = await pedir<Cruda[] | null>(s =>
    siSigueAsi(supabase.from('tip_sessions').update(columnas(COL_POZO, nuevo, campos) as never).eq('id', sessionId).eq('status', 'open') as Consulta,
      columnas(COL_POZO, antes, campos)).select().abortSignal(s))
  if (tocadas?.length) return { estado: 'guardado', pozo: pozoDeSesion(tocadas[0]) }

  const ses = await pedir<Cruda | null>(s => supabase.from('tip_sessions').select('*').eq('id', sessionId).abortSignal(s).maybeSingle())
  if (ses?.status !== 'open') return { estado: 'cerrado' }
  const hoy = pozoDeSesion(ses)
  if (campos.every(k => hoy[k] === nuevo[k])) return { estado: 'guardado', pozo: hoy }
  if (campos.every(k => hoy[k] === antes[k])) throw sinPermiso()
  return { estado: 'choque', pozo: hoy }
}

// ── Cerrar y descartar ────────────────────────────────────────
export interface PagoPropina { id: string; vista: FilaTurno; points: number; payout_crc: number }

/**
 * Guarda el payout de cada persona y cierra. Cada paso se aplica solo si la base sigue como se repartió: si otro aparato
 * cambió algo en el medio devuelve false y el turno queda abierto (los payouts se reescriben al cerrar de nuevo).
 * El total y el cierre van en el MISMO update: Historial muestra ese total sin recalcular (mig 051).
 */
export async function cerrarTurno(sessionId: string, pozo: PozoTurno, total: number, pagos: PagoPropina[], userId: string): Promise<boolean> {
  const guardados = await Promise.all(pagos.map(p => pedir<Cruda[] | null>(s =>
    siSigueAsi(supabase.from('tip_entries').update({ points: p.points, payout_crc: p.payout_crc } as never).eq('id', p.id) as Consulta,
      columnas(COL_FILA, p.vista, CAMPOS_FILA)).select('id').abortSignal(s)).catch(e => { if (yaCerro(e)) return null; throw e })))
  if (guardados.some(g => !g?.length)) return false
  const comoQuedo = async () => (await pedir<{ status: string; closed_by: string | null } | null>(s =>
    supabase.from('tip_sessions').select('*').eq('id', sessionId).abortSignal(s).maybeSingle()))
  try {
    const r = await pedir<Cruda[] | null>(s =>
      siSigueAsi(supabase.from('tip_sessions').update({ ...columnas(COL_POZO, pozo, CAMPOS_POZO), pool_total_crc: total, status: 'closed', closed_by: userId } as never)
        .eq('id', sessionId).eq('status', 'open') as Consulta, columnas(COL_POZO, pozo, CAMPOS_POZO)).select('id').abortSignal(s))
    return !!r?.length
  } catch (e) {
    // Sin respuesta: puede que haya quedado cerrado. Se pregunta antes de decir que no.
    if (!esPasajero(e)) throw e
    const hoy = await comoQuedo().catch(() => null)
    if (hoy?.status === 'closed' && hoy.closed_by === userId) return true
    throw e
  }
}

/** Borra el turno; sus personas se van con él en la misma operación (FK con ON DELETE CASCADE, 001). */
export async function descartarTurno(sessionId: string): Promise<void> {
  const r = await pedir<Cruda[] | null>(s => supabase.from('tip_sessions').delete().eq('id', sessionId).eq('status', 'open').select('id').abortSignal(s))
  if (!r?.length) throw sinPermiso()
}
