// 314 · respuestas del jefe sin señal: se guardan en el aparato ANTES de mandarlas y salen solas con la cola del conteo (al entrar, al
// volver la señal y cada tanto). Una por duda: la última que tocó. Reintentar no duplica (la base contesta «repetida»). Va aparte de la
// cola de envíos: una respuesta es una nota, y no puede trabar ni un conteo ni un cierre.
import type { Area } from './conteoLogica'
import type { Causa, Duda, VerDudas } from './dudasLogica'

export interface RespuestaDuda {
  duda: string; huella: string; area: Area; empleado: string; quien: string
  /** El producto, para poder decir cuál fue si la base no la acepta cuando la tarjeta ya no está. */
  nombre: string
  causa: Causa; cantidad: number | null; otro: { id: string; nombre: string } | null
  /** Cuándo la tocó (reloj del aparato): solo para mostrarla y saber cuál es la última. */
  en: string
  /** La base no la aceptó: queda a la vista con el motivo y no se reintenta sola. */
  rechazo?: string
}
/** `cambio`: lo que contestó ya no es lo que hay (se recontó). La base la guarda en la historia; acá se vuelve a mirar. */
export type ResultadoRespuesta = { tipo: 'ok' } | { tipo: 'cambio' } | { tipo: 'red' } | { tipo: 'rechazo'; motivo: string }
export interface AlmacenRespuestas { leer(): RespuestaDuda[]; guardar(r: RespuestaDuda[]): void }

const clave = (local: string) => `inv.conteo.dudas.v1:${local}`
/** En el aparato; sin almacenamiento, en memoria (dura lo que la pantalla). */
export function almacenRespuestas(local: string): AlmacenRespuestas {
  let memoria: RespuestaDuda[] = []
  let llena = false      // no se pudo escribir: lo del aparato quedó viejo y vale la memoria
  return {
    leer() { if (llena) return memoria; try { const v: unknown = JSON.parse(globalThis.localStorage?.getItem(clave(local)) ?? 'null'); return Array.isArray(v) ? v as RespuestaDuda[] : memoria } catch { return memoria } },
    guardar(r) { memoria = r; try { if (r.length > 0) globalThis.localStorage?.setItem(clave(local), JSON.stringify(r)); else globalThis.localStorage?.removeItem(clave(local)); llena = false } catch { llena = true } },
  }
}
export const anotarRespuesta = (alm: AlmacenRespuestas, r: RespuestaDuda): void => alm.guardar([...alm.leer().filter(x => x.duda !== r.duda), r])

/** Manda lo pendiente en orden. Sin señal se frena y queda todo; lo que se cambió mientras se mandaba no se pierde. Devuelve qué pasó con cada una. */
export async function mandarRespuestas(alm: AlmacenRespuestas, mandar: (r: RespuestaDuda) => Promise<ResultadoRespuesta>): Promise<Map<string, ResultadoRespuesta>> {
  const res = new Map<string, ResultadoRespuesta>()
  for (const r of alm.leer().filter(x => !x.rechazo)) {
    let x: ResultadoRespuesta
    try { x = await mandar(r) } catch { x = { tipo: 'red' } }
    res.set(r.duda, x)
    if (x.tipo === 'red') break
    const esta = (y: RespuestaDuda) => y.duda === r.duda && y.en === r.en && y.causa === r.causa
    alm.guardar(x.tipo === 'rechazo' ? alm.leer().map(y => (esta(y) ? { ...y, rechazo: x.motivo } : y)) : alm.leer().filter(y => !esta(y)))
  }
  return res
}

/** La respuesta de este aparato a esa duda. Si contestó sobre otro número (se recontó), no vale: la tarjeta se vuelve a preguntar. */
export const respuestaDe = <T extends RespuestaDuda>(d: Duda, r: ReadonlyMap<string, T>): T | null => { const x = r.get(d.id); return x && x.huella === d.huella ? x : null }
export const sinContestar = (v: VerDudas, r: ReadonlyMap<string, RespuestaDuda>): number => v.dudas.filter(d => !d.causa && !respuestaDe(d, r)).length
