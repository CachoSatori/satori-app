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
export interface TurnoPendiente { turno: string; filas: Record<string, FilaPendiente>; pozo?: PozoPendiente }
type Todo = Record<string, TurnoPendiente>

export function leerPendientes(): Todo {
  try {
    // Un cuadro ilegible (NaN) viaja como null: vuelve vacío.
    return JSON.parse(localStorage.getItem(CLAVE) ?? '{}', (k, v) => (v === null && /^(hours|crc|usd|efectivoCRC|efectivoUSD|barraCRC|barraElecCRC)$/.test(k) ? '' : v)) as Todo
  } catch { return {} }
}
function guardar(t: Todo) {
  try { if (Object.keys(t).length) localStorage.setItem(CLAVE, JSON.stringify(t)); else localStorage.removeItem(CLAVE) } catch { /* sin copia en el aparato: queda lo de la pantalla */ }
  window.dispatchEvent(new Event(EVENTO_PENDIENTES))
}
export const hayPendientes = () => Object.keys(leerPendientes()).length > 0

function cambiar(sesionId: string, turno: string, fn: (t: TurnoPendiente) => void) {
  const todo = leerPendientes(), antes = JSON.stringify(todo)
  const t = todo[sesionId] ?? { turno, filas: {} }
  fn(t)
  if (Object.keys(t.filas).length || t.pozo) todo[sesionId] = t; else delete todo[sesionId]
  if (JSON.stringify(todo) !== antes) guardar(todo)
}
/** null = ya está guardado: se borra la anotación. */
export const anotarFila = (sesionId: string, turno: string, id: string, f: FilaPendiente | null) =>
  cambiar(sesionId, turno, t => { if (f) t.filas[id] = f; else delete t.filas[id] })
export const anotarPozo = (sesionId: string, turno: string, p: PozoPendiente | null) =>
  cambiar(sesionId, turno, t => { if (p) t.pozo = p; else delete t.pozo })
export function olvidarTurno(sesionId: string) {
  const todo = leerPendientes()
  if (todo[sesionId]) { delete todo[sesionId]; guardar(todo) }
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
export async function mandarPendientes(): Promise<boolean> {
  let quedan = false
  const intentar = async (fn: () => Promise<{ estado: string }>) => {
    // «Cerrado» puede ser también que todavía nadie entró con su usuario: se sigue probando, de a ratos.
    try { if ((await fn()).estado === 'cerrado') quedan = true } catch (e) { if (esPasajero(e)) quedan = true }
  }
  for (const [sesionId, t] of Object.entries(leerPendientes())) {
    for (const [id, f] of Object.entries(t.filas)) {
      if (f.mandar === undefined) continue
      await intentar(async () => {
        const r = await aplicarFila({ session_id: sesionId, employee_id: id, antes: f.base, ahora: f.mandar! })
        // Mientras viajaba, la pantalla pudo anotar otra cosa de esta persona: vale lo último.
        if (r.estado !== 'guardado' || JSON.stringify(leerPendientes()[sesionId]?.filas[id]) !== JSON.stringify(f)) return r
        const e = fusionarFila({ local: f.local, base: f.mandar!, choques: f.choques }, r.fila)
        anotarFila(sesionId, t.turno, id, filaSinGuardar(e) ? { ...e, nombre: f.nombre } : null)
        return r
      })
    }
    const p = t.pozo
    if (p?.mandar) await intentar(async () => {
      const r = await aplicarPozo(sesionId, p.base, p.mandar!)
      if (r.estado !== 'guardado' || JSON.stringify(leerPendientes()[sesionId]?.pozo) !== JSON.stringify(p)) return r
      const e = fusionarPozo({ local: p.local, base: { ...p.base, ...p.mandar }, choques: p.choques }, r.pozo)
      anotarPozo(sesionId, t.turno, pozoSinGuardar(e) ? e : null)
      return r
    })
  }
  return quedan
}
