// Reglas puras del guardado del turno abierto (E10): qué cambió la persona, qué se puede guardar y qué pasa cuando
// otro aparato guardó algo en el medio. Sin React ni base. No toca el reparto (tipCalculations.ts).
import type { FilaTurno, PozoTurno } from '../../shared/api/tipsFilas'
import { montoGuardable } from './validarTurno'

type Num = number | ''
/** Lo que se ve en pantalla de una persona marcada ('' = cuadro vacío, NaN = ilegible). null = sin marcar. */
export interface FilaLocal { hours: Num; crc: Num; usd: Num; covered: string | null }
export type PozoLocal = { [K in keyof PozoTurno]: Num }

export const CAMPOS_POZO: (keyof PozoTurno)[] = ['efectivoCRC', 'efectivoUSD', 'barraCRC', 'barraElecCRC']
export const NOMBRE_POZO: Record<keyof PozoTurno, string> = {
  efectivoCRC: '💵 Efectivo ₡', efectivoUSD: '💵 Efectivo $', barraCRC: '🍸 Barra efectivo', barraElecCRC: '🍸 Barra electrónico',
}
const CAMPOS_FILA: (keyof FilaLocal)[] = ['hours', 'crc', 'usd', 'covered']

/** La base guarda dos decimales: se compara y se manda así (NaN nunca es igual a nada). */
const cent = (v: unknown): number => (v === '' ? 0 : Math.round(Number(v) * 100) / 100)
const mismo = (k: string, a: unknown, b: unknown) =>
  k === 'covered' ? (a || null) === (b || null) : k === 'hours' && (a === '') !== (b === '') ? false : cent(a) === cent(b)

export function igualFila(a: FilaLocal | null, b: FilaLocal | null): boolean {
  if (!a || !b) return a === b
  return CAMPOS_FILA.every(k => mismo(k, a[k], b[k]))
}
/** Horas > 0 (la base rechaza 0) y montos que son números ≥ 0. */
export const filaGuardable = (f: FilaLocal) => Number(f.hours) > 0 && montoGuardable(f.crc) && montoGuardable(f.usd)
export const filaParaBase = (f: FilaLocal): FilaTurno => ({ hours: cent(f.hours), crc: cent(f.crc), usd: cent(f.usd), covered: f.covered || null })

/** Campos del pozo que la persona cambió y se pueden guardar. Nada cambiado = {} = 0 escrituras. */
export function cambiosPozo(local: PozoLocal, base: PozoTurno): Partial<PozoTurno> {
  const out: Partial<PozoTurno> = {}
  for (const k of CAMPOS_POZO) if (!mismo(k, local[k], base[k]) && montoGuardable(local[k])) out[k] = cent(local[k])
  return out
}
export const igualPozo = (a: PozoLocal, b: PozoLocal) => CAMPOS_POZO.every(k => mismo(k, a[k], b[k]))

/**
 * Junta tres versiones campo por campo: lo de la pantalla, lo que la base tenía cuando se editó (`base`) y lo que
 * tiene ahora (`serv`). Lo que la persona no tocó toma lo nuevo; lo que tocó se conserva. Si los dos tocaron el mismo
 * campo con valores distintos, `choca`: se conserva lo de la pantalla y la base vieja, para que nadie pise en silencio.
 */
function fusionarCampos<L extends object, B extends object>(campos: (keyof L & keyof B & string)[], local: L, base: B, serv: B) {
  const l = { ...local }, b = { ...base }
  let choca = false
  for (const k of campos) {
    const sinTocar = mismo(k, local[k], base[k])
    if (!sinTocar && mismo(k, serv[k], base[k])) continue
    if (!sinTocar && !mismo(k, serv[k], local[k])) { choca = true; continue }
    b[k] = serv[k]
    if (!mismo(k, local[k], serv[k])) l[k] = serv[k] as unknown as L[typeof k]   // si vale lo mismo, el cuadro no se toca
  }
  return { local: l, base: b, choca }
}

export function fusionarFila(local: FilaLocal | null, base: FilaTurno | null, serv: FilaTurno | null):
  { local: FilaLocal | null; base: FilaTurno | null; choca: boolean } {
  if (igualFila(local, base)) return { local: serv && local ? conservar(local, serv) : serv, base: serv, choca: false }
  if (igualFila(local, serv)) return { local, base: serv, choca: false }
  if (local && base && serv) return fusionarCampos<FilaLocal, FilaTurno>(CAMPOS_FILA, local, base, serv)
  // Recién marcada acá, sin nada escrito, y otro aparato ya le cargó las horas: vale lo del otro.
  if (local && !base && serv && local.hours === '' && !cent(local.crc) && !cent(local.usd) && !local.covered) return { local: serv, base: serv, choca: false }
  return { local, base, choca: !igualFila(base, serv) }
}
/** Toma `serv`, pero sin reescribir un cuadro que ya vale lo mismo ('' y 0). */
const conservar = (local: FilaLocal, serv: FilaTurno): FilaLocal => {
  const out: FilaLocal = { ...serv }
  if (mismo('crc', local.crc, serv.crc)) out.crc = local.crc
  if (mismo('usd', local.usd, serv.usd)) out.usd = local.usd
  return out
}

/** El pozo ilegible (NaN) no se conserva: la recarga vuelve a montar el cuadro y se vería distinto de lo validado. */
export function fusionarPozo(local: PozoLocal, base: PozoTurno, serv: PozoTurno) {
  const l = { ...local }
  for (const k of CAMPOS_POZO) if (Number.isNaN(l[k])) l[k] = serv[k] || ''
  return fusionarCampos<PozoLocal, PozoTurno>(CAMPOS_POZO, l, base, serv)
}

// ── Motivos en español ────────────────────────────────────────
/** Texto nuestro, listo para la pantalla: pasa tal cual por `motivoEnEspanol`. */
export class AvisoTurno extends Error {}

/** Por qué la base no aceptó algo, sin el texto crudo en inglés. */
export function motivoEnEspanol(e: unknown): string {
  if (e instanceof AvisoTurno) return e.message
  const { code = '', message = '', status } = (e ?? {}) as { code?: string; message?: string; status?: number }
  if ((typeof navigator !== 'undefined' && navigator.onLine === false) || status === 0
    || /failed to fetch|networkerror|load failed|fetch failed|timeout|se cortó la conexión|aborted/i.test(message)) return 'no hay conexión con el servidor.'
  if (status === 401 || /jwt|token/i.test(message)) return 'la sesión venció: volvé a entrar.'
  if (/hours_worked_check/.test(message)) return 'las horas tienen que ser mayores que 0.'
  if (code === '42501' || /row-level security|permission denied/i.test(message)) return 'tu usuario no tiene permiso para guardar esto.'
  if (code === '22003' || /numeric field overflow/i.test(message)) return 'el número es demasiado grande.'
  if (code === '23503' || /foreign key/i.test(message)) return 'el turno o la persona ya no existen.'
  if (code === '23505' || /duplicate key/i.test(message)) return 'ya existe un registro igual.'
  if (code === '23514' || /check constraint/i.test(message)) return 'un dato no cumple una regla de la base.'
  return 'el servidor no lo aceptó. Probá de nuevo; si sigue, avisá al owner.'
}
