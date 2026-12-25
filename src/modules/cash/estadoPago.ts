// (E11, regla en Movimientos y Bandeja) Qué se dice cuando un cambio de estado no entró, o ya estaba hecho. Puro. Misma regla
// que el resultado de Pendientes (resultadoPago.ts): solo lo que se leyó de la base, sin culpar a otro sin poder probarlo.
import { PENDIENTE_CAMBIO, PENDIENTE_CORTE, PENDIENTE_SIN_PERMISO, type ResultadoEstado } from '../../shared/api/cash'
import type { CashMovement, MovementStatus } from '../../shared/types/database'
import { textoProblema } from './resultadoPago'

export type NoCambio = Exclude<ResultadoEstado, { estado: 'hecho' }>
/** Lo que se dice en Movimientos: `m` = la fila como se veía; `a` = lo que se pidió. */
export interface AvisoEstado { m: CashMovement; a: MovementStatus; res: NoCambio }
const ES: Record<MovementStatus, string> = { aprobado: 'pagado', pendiente: 'pendiente', rechazado: 'rechazado' }

/** `de` = como se veía; `a` = lo que se pidió. `tipo` 'atencion' cuando ya está como se pidió: no es una falla. */
export function textoCambioEstado(de: MovementStatus, a: MovementStatus, res: NoCambio): { tipo: 'atencion' | 'error'; titulo: string; texto: string } {
  switch (res.estado) {
    case 'ya_resuelto': {
      const { quedo, avisado } = res
      if (quedo === a) return { tipo: 'atencion', titulo: 'Ya está hecho', texto: quedo === 'aprobado'
        ? textoProblema('pagar', { row: null, res: { estado: 'ya_resuelto', quedo, avisado } }, false)
        : `Ya figura ${ES[quedo]}: pudo ser este mismo aparato, si se cortó la señal, u otro. No hace falta cambiarlo de nuevo.` }
      if (quedo === 'borrado') return { tipo: 'error', titulo: 'No se cambió nada',
        texto: textoProblema('pagar', { row: null, res: { estado: 'ya_resuelto', quedo, avisado } }, false) }
      return { tipo: 'error', titulo: 'No se cambió nada',
        texto: `Se veía ${ES[de]}, pero ahora figura ${ES[quedo]}. ${a === 'aprobado' ? 'No se pagó.' : 'Quedó como está.'}` }
    }
    case 'sin_confirmar':
      return { tipo: 'error', titulo: 'No sabemos si entró',
        texto: 'Se cortó la señal. Cuando vuelva, fijate cómo quedó antes de tocarlo de nuevo: si ya entró, la app no lo cambia dos veces.' }
    case 'fallo':
      return { tipo: 'error', titulo: 'No se cambió nada', texto:
        res.motivo === PENDIENTE_CORTE ? `Se cortó la señal y sigue ${ES[de]}.`
        : res.motivo === PENDIENTE_SIN_PERMISO ? `Sigue ${ES[de]}: tu usuario no tiene permiso para cambiarlo.`
        : res.motivo === PENDIENTE_CAMBIO ? 'Lo cambiaron justo en ese momento. Fijate cómo quedó y volvé a intentarlo.'
        : res.motivo }
  }
}
