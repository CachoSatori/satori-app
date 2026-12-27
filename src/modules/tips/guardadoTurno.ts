// Reglas puras del guardado del turno abierto (E10): qué cambió la persona, qué se puede mandar y qué pasa cuando otro
// aparato guardó algo en el medio. Sin React ni base. No toca el reparto (tipCalculations.ts).
//
// UNA regla para el choque, igual para una persona y para el pozo, con red y sin red:
//   · `base` es siempre lo último que se sabe de la base; `local`, lo que se ve en la pantalla.
//   · El cuadro que esta persona no tocó toma lo de la base. El que tocó se conserva.
//   · Si los dos cambiaron el MISMO cuadro con valores distintos, ese cuadro queda en `choques`: no se manda hasta que
//     quien está cargando elija. Los demás siguen su camino.
//   · El rol cubierto dice qué significan las horas y la propina: si el otro lo cambió mientras acá se cargaba algo de
//     esa persona, se pregunta siempre, y hasta que se elija no se manda nada de ella.
import type { FilaTurno, PozoTurno } from '../../shared/api/tipsFilas'
import { BAR_ROLES, formatCRC, ROL_LABELS } from '../../shared/utils/tipCalculations'
import type { UserRole } from '../../shared/types/database'
import { montoGuardable } from './validarTurno'

type Num = number | ''
/** Lo que se ve en pantalla de una persona marcada ('' = cuadro vacío, NaN = ilegible). null = sin marcar. */
export interface FilaLocal { hours: Num; crc: Num; usd: Num; covered: string | null }
export type PozoLocal = { [K in keyof PozoTurno]: Num }

/** 'fila' = uno la marcó o la cambió y el otro la desmarcó. */
export type ChoqueFila = keyof FilaTurno | 'fila'
export interface EstadoFila { local: FilaLocal | null; base: FilaTurno | null; choques: ChoqueFila[] }
export interface EstadoPozo { local: PozoLocal; base: PozoTurno; choques: (keyof PozoTurno)[] }

/** Por qué algo no quedó guardado. `sola` = se reintenta sin que nadie toque nada. */
export interface Falla { motivo: string; sola: boolean }

export const CAMPOS_POZO: (keyof PozoTurno)[] = ['efectivoCRC', 'efectivoUSD', 'barraCRC', 'barraElecCRC']
export const NOMBRE_POZO: Record<keyof PozoTurno, string> = {
  efectivoCRC: '💵 Efectivo ₡', efectivoUSD: '💵 Efectivo $', barraCRC: '🍸 Barra efectivo', barraElecCRC: '🍸 Barra electrónico',
}
const CAMPOS_FILA: (keyof FilaTurno)[] = ['hours', 'crc', 'usd', 'covered']
export const FILA_SIN_MARCAR: EstadoFila = { local: null, base: null, choques: [] }
/** Contra qué se compara a quien marcaron los dos a la vez: nada escrito y ningún rol elegido (marcarla ya es elegir uno). */
const FILA_VACIA: FilaLocal = { hours: '', crc: '', usd: '', covered: 'ninguno' }

/** La base guarda dos decimales: se compara y se manda así (NaN nunca es igual a nada). */
const cent = (v: unknown): number => (v === '' ? 0 : Math.round(Number(v) * 100) / 100)
const mismo = (k: string, a: unknown, b: unknown) =>
  k === 'covered' ? (a || null) === (b || null) : k === 'hours' && (a === '') !== (b === '') ? false : cent(a) === cent(b)

export function igualFila(a: FilaLocal | null, b: FilaLocal | null): boolean {
  if (!a || !b) return a === b
  return CAMPOS_FILA.every(k => mismo(k, a[k], b[k]))
}
export const igualPozo = (a: PozoLocal, b: PozoLocal) => CAMPOS_POZO.every(k => mismo(k, a[k], b[k]))
export const filaSinGuardar = (e: EstadoFila) => !igualFila(e.local, e.base)
export const pozoSinGuardar = (e: EstadoPozo) => !igualPozo(e.local, e.base)

/** Junta lo de la pantalla con lo que la base tiene ahora, cuadro por cuadro (la regla de arriba). */
function fusionarCampos<K extends string>(
  campos: readonly K[], local: Record<K, unknown>, base: Record<K, unknown>, serv: Record<K, unknown>, choques: readonly string[], rol?: K,
) {
  const l = { ...local }, chocan: K[] = []
  const mios = new Set<K>(campos.filter(k => choques.includes(k) || !mismo(k, local[k], base[k])))
  if (rol && mios.size) mios.add(rol)
  for (const k of campos) {
    // Vale lo mismo: queda lo que guardó la base (dos decimales), salvo un cuadro vacío, que no se reescribe a 0.
    if (mismo(k, local[k], serv[k])) { if (local[k] !== '') l[k] = serv[k] }
    else if (!mios.has(k)) l[k] = serv[k]
    else if (choques.includes(k) || !mismo(k, serv[k], base[k])) chocan.push(k)
  }
  return { l, chocan }
}

export function fusionarFila({ local, base, choques }: EstadoFila, serv: FilaTurno | null): EstadoFila {
  if (!local || !serv) {
    if (igualFila(local, serv)) return FILA_SIN_MARCAR
    const sinTocar = !choques.length && igualFila(local, base)
    return sinTocar ? { local: serv, base: serv, choques: [] }
      : { local, base: serv, choques: choques.includes('fila') || !igualFila(base, serv) ? ['fila'] : [] }
  }
  // Marcada en los dos aparatos a la vez (acá no se conocía nada de la base): se compara contra una fila vacía.
  const { l, chocan } = fusionarCampos(CAMPOS_FILA, { ...local }, { ...(base ?? FILA_VACIA) }, { ...serv }, choques, 'covered')
  return { local: l as unknown as FilaLocal, base: serv, choques: chocan }
}

export function fusionarPozo({ local, base, choques }: EstadoPozo, serv: PozoTurno): EstadoPozo {
  const { l, chocan } = fusionarCampos(CAMPOS_POZO, local, base, serv, choques)
  return { local: l as PozoLocal, base: serv, choques: chocan }
}

/** Lo que cambia una persona en la pantalla. `nueva` = la marcó (casilla o cobertura). */
export function editarFila(e: EstadoFila, local: FilaLocal | null): EstadoFila {
  // La había desmarcado y el otro aparato le cargó algo que acá no se vio: volver a marcarla no puede taparlo.
  if (local && !e.local && e.choques.includes('fila')) return fusionarFila({ local, base: null, choques: [] }, e.base)
  return { ...e, local }
}

/** Quita de la pregunta lo que ya quedó igual (la persona escribió a mano el mismo valor que el otro). */
export function limpiarFila(e: EstadoFila): EstadoFila {
  const choques = e.choques.filter(k => (k === 'fila' ? filaSinGuardar(e) : !!e.local && !!e.base && !mismo(k, e.local[k], e.base[k])))
  return choques.length === e.choques.length ? e : { ...e, choques }
}
export function limpiarPozo(e: EstadoPozo): EstadoPozo {
  const choques = e.choques.filter(k => !mismo(k, e.local[k], e.base[k]))
  return choques.length === e.choques.length ? e : { ...e, choques }
}

/** La persona eligió en UN cuadro. Ningún otro cambia. */
export function resolverFila(e: EstadoFila, k: ChoqueFila, mio: boolean): EstadoFila {
  const choques = e.choques.filter(x => x !== k)
  if (mio || (k !== 'fila' && !e.local)) return { ...e, choques }
  if (k === 'fila') return { local: e.base, base: e.base, choques: [] }
  return { ...e, choques, local: { ...e.local!, [k]: e.base?.[k] ?? null } }
}
export function resolverPozo(e: EstadoPozo, k: keyof PozoTurno, mio: boolean): EstadoPozo {
  const choques = e.choques.filter(x => x !== k)
  return mio ? { ...e, choques } : { ...e, choques, local: { ...e.local, [k]: e.base[k] || '' } }
}

// ── Propina propia en un rol que no la suma ───────────────────
const hay = (v: Num) => v !== '' && v !== 0
/** Tiene algo escrito en ₡ o $ (también algo ilegible). */
export const tienePropia = (f: { crc: Num; usd: Num } | null | undefined): boolean => !!f && (hay(f.crc) || hay(f.usd))
/** calcTurno suma la propina propia de todos menos la de barra: en barra, ese monto no lo cobraría nadie. */
export const noSumaPropia = (f: FilaLocal | null, rolNatural: string): boolean =>
  tienePropia(f) && BAR_ROLES.includes((f!.covered ?? rolNatural) as UserRole)

// ── Qué se manda ──────────────────────────────────────────────
/**
 * Cómo tiene que quedar la persona en la base con lo que se puede mandar AHORA. null = desmarcarla; undefined = nada.
 * No van: los cuadros en choque, los ilegibles o negativos, las horas vacías o en 0, ni una propina en un rol que no la suma.
 */
export function paraMandar({ local, base, choques }: EstadoFila, rolNatural: string): FilaTurno | null | undefined {
  if (choques.includes('fila') || choques.includes('covered')) return undefined
  if (!local) return base ? null : undefined
  const noSuma = noSumaPropia(local, rolNatural)
  const out: FilaTurno = base ? { ...base } : { hours: 0, crc: 0, usd: 0, covered: null }
  let falta = false
  for (const k of CAMPOS_FILA) {
    if (base && mismo(k, local[k], base[k])) continue
    if (choques.includes(k) || (noSuma && k !== 'hours') || (k === 'hours' && !(Number(local.hours) > 0)) || (k !== 'covered' && !montoGuardable(local[k]))) falta = true
    else if (k === 'covered') out.covered = local.covered || null
    else out[k] = cent(local[k])
  }
  if (!base) return falta ? undefined : out          // el alta va entera o no va
  return igualFila(out, base) ? undefined : out
}

/** Cuadros del pozo que cambiaron y se pueden mandar. Nada cambiado = {} = 0 escrituras. */
export function pozoParaMandar({ local, base, choques }: EstadoPozo): Partial<PozoTurno> {
  const out: Partial<PozoTurno> = {}
  for (const k of CAMPOS_POZO) if (!choques.includes(k) && !mismo(k, local[k], base[k]) && montoGuardable(local[k])) out[k] = cent(local[k])
  return out
}

// ── Textos ────────────────────────────────────────────────────
/** «₡18.000», «₡18.000,50»: los céntimos se ven solo si los hay. */
export function plata(v: unknown, dolares = false): string {
  if (typeof v === 'number' && Number.isNaN(v)) return 'algo que no se puede leer'
  const n = cent(v), dec = Math.abs(Math.round((n - Math.trunc(n)) * 100))
  const txt = formatCRC(Math.trunc(n)) + (dec ? `,${String(dec).padStart(2, '0')}` : '')
  return dolares ? txt.replace('₡', '$') : txt
}
export const rolTxt = (rol: string) => ROL_LABELS[rol as UserRole] ?? rol
export const platasDe = (f: FilaLocal | null) => (!f ? '' : [hay(f.crc) && plata(f.crc), hay(f.usd) && plata(f.usd, true)].filter(Boolean).join(' y '))
export const horasTxt = (h: Num) => (h === '' ? 'sin horas' : Number.isNaN(h) ? 'algo que no se puede leer' : `${h} h`)
/** «7 h · ₡45.000 · cubre Barman»: todo lo que tiene cargado una persona. */
export const filaTxt = (f: FilaLocal | null) => (!f ? 'sin marcar'
  : [horasTxt(f.hours), platasDe(f), f.covered && `cubre ${rolTxt(f.covered)}`].filter(Boolean).join(' · '))
export const pozoTxt = (e: EstadoPozo) =>
  CAMPOS_POZO.filter(k => !mismo(k, e.local[k], e.base[k])).map(k => `${NOMBRE_POZO[k]} ${plata(e.local[k], k === 'efectivoUSD')}`).join(', ')

/** Texto nuestro, listo para la pantalla: pasa tal cual por `motivoEnEspanol`. */
export class AvisoTurno extends Error {}

/** Por qué la base no aceptó algo, sin el texto crudo en inglés. */
export function motivoEnEspanol(e: unknown): string {
  if (e instanceof AvisoTurno) return e.message
  const { code = '', message = '', status } = (e ?? {}) as { code?: string; message?: string; status?: number }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'no hay conexión.'
  if (/timeout/i.test(message)) return 'el servidor no contestó.'
  if (status === 0 || /failed to fetch|networkerror|load failed|fetch failed|se cortó la conexión|aborted/i.test(message)) return 'no hay conexión con el servidor.'
  if (status === 401 || /jwt|token/i.test(message)) return 'la sesión venció: volvé a entrar.'
  if (/hours_worked_check/.test(message)) return 'las horas tienen que ser mayores que 0.'
  if (code === 'PC011') return 'ese turno ya está cerrado. Se corrige en «Historial».'
  if (code === '42501' || /row-level security|permission denied/i.test(message)) return 'tu usuario no tiene permiso para guardar esto. Avisá al owner.'
  if (code === '22003' || /numeric field overflow/i.test(message)) return 'el número es demasiado grande.'
  if (code === '23503' || /foreign key/i.test(message)) return 'el turno o la persona ya no existen.'
  if (code === '23505' || /duplicate key/i.test(message)) return 'ya existe un registro igual.'
  if (code === '23514' || /check constraint/i.test(message)) return 'un dato no cumple una regla de la base.'
  return 'el servidor no lo aceptó. Probá de nuevo; si sigue, avisá al owner.'
}
