// (E11) Textos del resultado de pagar o rechazar pendientes. Puro: dice solo lo que la base confirmó.
import type { ResultadoPendiente } from '../../shared/api/cash'

export type Accion = 'pagar' | 'rechazar'
type NoHecho = Exclude<ResultadoPendiente, { estado: 'hecho' }>
export interface Problema<F> { row: F; res: NoHecho }

export const seReintenta = ({ res }: Problema<unknown>): boolean =>
  res.estado === 'fallo' || (res.estado === 'sin_confirmar' && res.quedo === null)

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

/** «4 pagados · 1 falló», «1 pagado · 1 ya estaba resuelto», «0 pagados · 1 sin confirmar». */
export function tituloResultado(accion: Accion, hechos: number, problemas: Problema<unknown>[]): string {
  const n = (e: NoHecho['estado']) => problemas.filter(p => p.res.estado === e).length
  const partes = [accion === 'pagar' ? plural(hechos, 'pagado', 'pagados') : plural(hechos, 'rechazado', 'rechazados')]
  if (n('fallo')) partes.push(plural(n('fallo'), 'falló', 'fallaron'))
  if (n('ya_resuelto')) partes.push(plural(n('ya_resuelto'), 'ya estaba resuelto', 'ya estaban resueltos'))
  if (n('sin_confirmar')) partes.push(`${n('sin_confirmar')} sin confirmar`)
  return partes.join(' · ')
}

const QUEDO = { aprobado: 'está pagado', rechazado: 'está rechazado', borrado: 'ya no está en la lista de pagos' } as const

/** `avisaPorCorreo`: el proveedor recibe comprobante por correo → decir que este no salió. */
export function textoProblema(accion: Accion, res: NoHecho, avisaPorCorreo: boolean): string {
  const correo = accion === 'pagar' && avisaPorCorreo
  switch (res.estado) {
    case 'ya_resuelto':
      return `Otro aparato ya lo resolvió: ${QUEDO[res.quedo]}. Acá no se cambió nada${correo ? ' ni se mandó correo' : ''}.`
    case 'sin_confirmar':
      return res.quedo === null
        ? `Se cortó la señal y no sabemos si entró. Con «Reintentar» no se ${accion === 'pagar' ? 'paga' : 'rechaza'} dos veces.`
        : `Se cortó la señal, pero ya ${QUEDO[res.quedo]}. No hace falta repetirlo.${correo
          ? ' El correo al proveedor no salió: si hace falta, reenvialo desde Proveedores.' : ''}`
    case 'fallo':
      return res.motivo
  }
}
