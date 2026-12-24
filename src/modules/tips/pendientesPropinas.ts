// Lo que este aparato todavía no pudo guardar del turno de propinas (E10): sobrevive a cerrar la app y se manda solo.
// Se anota ANTES de mandar y se borra cuando la base lo confirma. Reemplaza a la cola de Caja para el turno abierto: ahí un
// choque terminaba en «rechazadas» (solo gerencia) y un movimiento de Caja trabado frenaba las propinas.
// Vive en localStorage: si el navegador no lo deja usar, se sigue igual, sin copia.
import { aplicarFila, aplicarPozo, esPasajero } from '../../shared/api/tipsTurno'
import type { FilaTurno, PozoTurno } from '../../shared/api/tipsFilas'
import { filaSinGuardar, filaTxt, fusionarFila, fusionarPozo, pozoSinGuardar, pozoTxt, tienePropia, type EstadoFila, type EstadoPozo } from './guardadoTurno'

const CLAVE = 'satori:propinas-sin-guardar'
export const EVENTO_PENDIENTES = 'satori:propinas-sin-guardar'

/** `mandar` = lo que ya se puede mandar sin preguntar nada (null = desmarcar). Sin `mandar`, espera a la persona. */
export type FilaPendiente = EstadoFila & { nombre: string; mandar?: FilaTurno | null }
export type PozoPendiente = EstadoPozo & { mandar?: Partial<PozoTurno> }
export interface TurnoPendiente { turno: string; local?: string; filas: Record<string, FilaPendiente>; pozo?: PozoPendiente }
type Todo = Record<string, TurnoPendiente>
type Pieza = FilaPendiente | PozoPendiente
export const POZO = 'pozo'
/** De qué turno es: su nombre para los avisos y su local. */
export interface DatosTurno { turno: string; local?: string }

// Cada pantalla de Propinas (pestaña) anota en SU clave y solo borra ahí: dos pestañas no se pisan lo anotado. Lo que dejó una
// que ya se cerró lo toma la siguiente que abre (`tomar`).
const claveDe = (dueno: string) => `${CLAVE}:${dueno}`
function claves(): string[] {
  try { return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '').filter(k => k.startsWith(CLAVE)).sort() } catch { return [] }
}
function leerDe(clave: string): Todo {
  try {
    // Un cuadro ilegible (NaN) viaja como null: vuelve vacío.
    return JSON.parse(localStorage.getItem(clave) ?? '{}', (k, v) => (v === null && /^(hours|crc|usd|efectivoCRC|efectivoUSD|barraCRC|barraElecCRC)$/.test(k) ? '' : v)) as Todo
  } catch { return {} }
}
/** Todo lo anotado en el aparato, por pestaña y turno. */
export const anotado = () => claves().flatMap(clave => Object.entries(leerDe(clave)).map(([sesionId, t]) => ({ clave, sesionId, t })))
export const hayPendientes = () => anotado().length > 0
export const propias = (dueno: string, sesionId: string): TurnoPendiente | undefined => leerDe(claveDe(dueno))[sesionId]

function escribir(clave: string, t: Todo): boolean {
  try { if (Object.keys(t).length) localStorage.setItem(clave, JSON.stringify(t)); else localStorage.removeItem(clave); return true } catch { return false }
}
const piezaDe = (t: TurnoPendiente | undefined, id: string): Pieza | undefined => (id === POZO ? t?.pozo : t?.filas[id])
function con(todo: Todo, sesionId: string, datos: DatosTurno, id: string, pieza: Pieza | null): Todo {
  const t: TurnoPendiente = { ...datos, ...todo[sesionId], filas: { ...todo[sesionId]?.filas } }
  if (id === POZO) { if (pieza) t.pozo = pieza as PozoPendiente; else delete t.pozo }
  else if (pieza) t.filas[id] = pieza as FilaPendiente
  else delete t.filas[id]
  const n = { ...todo, [sesionId]: t }
  if (!Object.keys(t.filas).length && !t.pozo) delete n[sesionId]
  return n
}
/** null = ya está guardado: se borra. Devuelve false si no hubo lugar: entonces tampoco queda la anotación VIEJA, que se mandaría como buena. */
function poner(clave: string, sesionId: string, datos: DatosTurno, id: string, pieza: Pieza | null): boolean {
  const antes = leerDe(clave), nuevo = con(antes, sesionId, datos, id, pieza)
  if (JSON.stringify(nuevo) === JSON.stringify(antes)) return true
  let ok = escribir(clave, nuevo)
  if (!ok) {
    escribir(clave, {})                                          // libera lo que ocupaba y prueba otra vez
    ok = escribir(clave, nuevo)
    if (!ok) escribir(clave, con(antes, sesionId, datos, id, null))
  }
  window.dispatchEvent(new Event(EVENTO_PENDIENTES))
  return ok
}
export const anotarPieza = (dueno: string, sesionId: string, datos: DatosTurno, id: string, pieza: Pieza | null) => poner(claveDe(dueno), sesionId, datos, id, pieza)
export function olvidarTurno(clave: string, sesionId: string) {
  const todo = leerDe(clave); delete todo[sesionId]
  escribir(clave, todo); window.dispatchEvent(new Event(EVENTO_PENDIENTES))
}
export const olvidarPropias = (dueno: string, sesionId: string) => olvidarTurno(claveDe(dueno), sesionId)

/** Lo que ya estaba anotado cuando esta pantalla abrió. Se toma una sola vez. */
export interface Suelta { clave: string; sesionId: string; id: string }
export const sueltas = (): Suelta[] => anotado().flatMap(({ clave, sesionId, t }) =>
  [...Object.keys(t.filas), ...(t.pozo ? [POZO] : [])].map(id => ({ clave, sesionId, id })))
/** Pasa a nombre de `dueno` lo suelto de ese turno. `libre` = esta pantalla no tiene nada propio sin guardar ahí: si no, espera. */
export function tomar(dueno: string, sesionId: string, lista: Suelta[], libre: (id: string) => boolean): { quedan: Suelta[]; piezas: Record<string, Pieza> } {
  const piezas: Record<string, Pieza> = {}
  const quedan = lista.filter(x => {
    if (x.sesionId !== sesionId) return true
    if (piezas[x.id] || !libre(x.id)) return true
    const t = leerDe(x.clave)[sesionId], pieza = piezaDe(t, x.id)
    if (!pieza) return false
    piezas[x.id] = pieza
    poner(x.clave, sesionId, t, x.id, null)
    poner(claveDe(dueno), sesionId, { turno: t.turno, local: t.local }, x.id, pieza)
    return false
  })
  return { quedan, piezas }
}

/** «Ana Sala: 5 h · ₡40.000»: qué quedó sin guardar, de quién y cuánto. Una casilla marcada sin nada escrito no cuenta. */
export const detallePendiente = (t: TurnoPendiente): string[] => [
  ...Object.values(t.filas).filter(f => !f.local || f.local.hours !== '' || tienePropia(f.local)).map(f => `${f.nombre}: ${f.local ? filaTxt(f.local) : 'sacarla del turno'}`),
  ...(t.pozo ? [`el pozo: ${pozoTxt(t.pozo)}`] : []),
]

/**
 * Manda lo anotado con la pantalla de Propinas cerrada. Lo que choca, lo que la base rechaza y lo de un turno que ya se
 * cerró queda anotado: se resuelve en Propinas. Devuelve true si vale la pena volver a probar.
 */
export async function mandarPendientes(sigue: () => boolean = () => true): Promise<boolean> {
  let quedan = false
  for (const { clave, sesionId, t } of anotado()) for (const id of [...Object.keys(t.filas), ...(t.pozo ? [POZO] : [])]) {
    const p = piezaDe(t, id)!
    if (p.mandar === undefined) continue
    if (!sigue()) return false                                   // cambió la sesión o se abrió Propinas
    try {
      const r = id === POZO ? await aplicarPozo(sesionId, t.pozo!.base, t.pozo!.mandar!)
        : await aplicarFila({ session_id: sesionId, employee_id: id, antes: t.filas[id].base, ahora: t.filas[id].mandar! })
      // «Cerrado» puede ser también un turno que este usuario no ve (otro local): se sigue probando, de a ratos.
      if (r.estado === 'cerrado') quedan = true
      // Mientras viajaba se pudo anotar otra cosa ahí: vale lo último.
      if (r.estado !== 'guardado' || JSON.stringify(piezaDe(leerDe(clave)[sesionId], id)) !== JSON.stringify(p)) continue
      let resto: Pieza | null
      if ('pozo' in r) {
        const e = fusionarPozo({ local: t.pozo!.local, base: { ...t.pozo!.base, ...t.pozo!.mandar }, choques: t.pozo!.choques }, r.pozo)
        resto = pozoSinGuardar(e) ? e : null
      } else {
        const f = t.filas[id], e = fusionarFila({ local: f.local, base: f.mandar!, choques: f.choques }, r.fila)
        resto = filaSinGuardar(e) ? { ...e, nombre: f.nombre } : null
      }
      poner(clave, sesionId, t, id, resto)
    } catch (e) { if (esPasajero(e)) quedan = true }
  }
  return quedan
}
