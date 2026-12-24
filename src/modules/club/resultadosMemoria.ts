/**
 * Lecturas de Club → Resultados, una sola vez. `club_reporte_mes`, `club_tablero_mes` y `club_invitaciones_grupales_mes` dejan
 * una fila en `club_auditoria` por cada lectura: el resumen, «Detalle para el contador» y «Reporte del mes» comparten la misma.
 *  · Vive mientras el Club está abierto y vale 5 minutos (lo mismo que la cuenta del Inicio). La pantalla dice de qué hora es
 *    y ofrece «Actualizar».
 *  · Una lectura que falló no se guarda: «Reintentar» vuelve a pedir solo lo que falló.
 *  · Dos pedidos a la vez de lo mismo son uno solo (se guarda la promesa, no el resultado).
 */
import type { InvitacionesMes, ReporteMes, TableroMes } from '../../shared/api/club'
import { MEMORIA_MS } from '../../shared/fe/sueltas'

export interface LectoresClub {
  reporte: (mes: string, local: string) => Promise<ReporteMes>
  tablero: (mes: string, local: string) => Promise<TableroMes>
  invitaciones: (mes: string, local: string) => Promise<InvitacionesMes>
}
type Que = keyof LectoresClub
interface Guardada { p: Promise<unknown>; en: number }

export interface MemoriaClub extends LectoresClub {
  /** Para «Actualizar» (todo) o después de un cambio (p. ej. el % de las cortesías: solo el tablero). */
  olvidar: (mes: string, local: string, que?: Que) => void
  /** El reporte que devolvió «Cerrar el mes»: ya es el nuevo, no hace falta volver a leerlo. */
  ponerReporte: (mes: string, local: string, r: ReporteMes) => void
}

/** `mes` = «AAAA-MM». */
export function crearMemoria(leer: LectoresClub, ahora: () => number = Date.now): MemoriaClub {
  const m = new Map<string, Guardada>()
  const clave = (que: Que, mes: string, local: string) => JSON.stringify([que, mes, local])
  function pedir<T>(que: Que, mes: string, local: string, fn: () => Promise<T>): Promise<T> {
    const k = clave(que, mes, local)
    const g = m.get(k)
    if (g && ahora() - g.en < MEMORIA_MS) return g.p as Promise<T>
    const p = fn()
    m.set(k, { p, en: ahora() })
    p.catch(() => { if (m.get(k)?.p === p) m.delete(k) })
    return p
  }
  return {
    reporte: (mes, local) => pedir('reporte', mes, local, () => leer.reporte(mes, local)),
    tablero: (mes, local) => pedir('tablero', mes, local, () => leer.tablero(mes, local)),
    invitaciones: (mes, local) => pedir('invitaciones', mes, local, () => leer.invitaciones(mes, local)),
    olvidar: (mes, local, que) => {
      for (const q of que ? [que] : (['reporte', 'tablero', 'invitaciones'] as Que[])) m.delete(clave(q, mes, local))
    },
    ponerReporte: (mes, local, r) => { m.set(clave('reporte', mes, local), { p: Promise.resolve(r), en: ahora() }) },
  }
}
