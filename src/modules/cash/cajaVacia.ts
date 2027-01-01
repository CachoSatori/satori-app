// ¿La Caja Diaria abierta está vacía de verdad? (ronda 2 del #730) Solo para el aviso, nunca para borrar: la base y lo que
// este aparato tiene sin enviar, en la cola y en rechazadas. Lo sin enviar de OTRO aparato no se puede ver desde acá.
import { pendingOps, rejectedOps } from '../../shared/offline/outbox'
import { puertoApertura } from '../../shared/api/cajaApertura'

type Op = { table: string; payload: Record<string, unknown> }

/** ¿Alguna operación de caja sin enviar es de ese turno? (alta con su `session_id`, o edición que lo pone ahí) */
export function hayEnCola(ops: readonly Op[], sessionId: string): boolean {
  return ops.some(o => {
    if (o.table !== 'cash_movements') return false
    const updates = o.payload.updates as { session_id?: unknown } | undefined
    return o.payload.session_id === sessionId || updates?.session_id === sessionId
  })
}

/** Lanza si algo no se pudo leer: «no sé» nunca es «vacía». */
export async function cajaEstaVacia(sessionId: string): Promise<boolean> {
  const [cola, rechazadas, enBase] = await Promise.all([pendingOps(), rejectedOps(), puertoApertura.tieneMovimientos(sessionId)])
  return !enBase && !hayEnCola(cola, sessionId) && !hayEnCola(rechazadas, sessionId)
}
