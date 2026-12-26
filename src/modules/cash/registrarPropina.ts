// La ÚNICA puerta para registrar una propina por pagar (pagarla o dejarla pendiente), desde la Caja Diaria y desde el Cierre del día.
// «No está pagada» no se decide con lo que hay en el aparato: los movimientos pueden venir de una copia guardada sin un pago que
// ya se hizo. Justo antes de registrar se le pregunta al servidor si ese turno ya tiene pago y cuánto corresponde hoy.
// Queda abierto: dos aparatos que registran en el mismo segundo pueden recibir los dos «no está» (cerrarlo pide que la base lo impida).
import { propinaRegistradaEnServidor } from '../../shared/api/cash'
import { getTipPayoutsSince, type TipPayoutSummary } from '../../shared/api/tips'
import { fi } from '../../shared/utils'
import { propKey } from './propinaPago'
import { TOPE_PROPINAS } from './usePropinasPorPagar'

export const YA_REGISTRADA = 'Esa propina ya estaba registrada en Caja. No se registró otra vez.'
export const SIN_TURNO = 'Ese turno de propinas ya no existe. No se registró nada.'
/** Mientras se registra una propina no se sella ni se cierra: quedaría cerrado sin ese pago. */
export const REGISTRANDO = 'Se está registrando una propina: esperá a que termine.'
export const SIN_PREGUNTAR = 'No se registró: no se pudo comprobar con el servidor si esa propina ya estaba pagada. Probá de nuevo cuando haya señal.'
export const montoCambio = (antes: number, ahora: number) => ahora > 0
  ? `No se registró: el monto cambió de ${fi(antes)} a ${fi(ahora)}. Revisalo y confirmá de nuevo.`
  : `No se registró: antes eran ${fi(antes)} y ahora ese turno ya no tiene nada por pagar.`

/** null = quedó registrada. Si no: por qué no, y si lo que se ve quedó viejo y hay que releerlo. */
export type NoRegistrada = { aviso: string; releer: boolean } | null

export async function registrarPropina(p: TipPayoutSummary, registrar: () => Promise<unknown>): Promise<NoRegistrada> {
  let como: Awaited<ReturnType<typeof propinaRegistradaEnServidor>>, ahora: number
  let reloj: ReturnType<typeof setTimeout> | undefined
  try {
    const [resp, turnos] = await Promise.race([
      Promise.all([propinaRegistradaEnServidor(p.session_id, propKey(p)), getTipPayoutsSince(p.session_date)]),
      new Promise<never>((_, no) => { reloj = setTimeout(() => no(new Error('sin respuesta')), TOPE_PROPINAS.ms) }),
    ])
    como = resp
    ahora = turnos.find(t => t.session_id === p.session_id)?.total_electronico_crc ?? 0
  } catch { return { aviso: SIN_PREGUNTAR, releer: false } } finally { clearTimeout(reloj) }
  if (como === 'sin_turno') return { aviso: SIN_TURNO, releer: true }
  if (como !== 'libre') return { aviso: YA_REGISTRADA, releer: true }
  if (Math.abs(ahora - p.total_electronico_crc) >= 0.005) return { aviso: montoCambio(p.total_electronico_crc, ahora), releer: true }
  await registrar()
  return null
}
