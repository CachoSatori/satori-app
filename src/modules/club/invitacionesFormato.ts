/**
 * Mig 290 · La invitación grupal (meta del equipo de un negocio, mig 283) en el Tablero y en el reporte mensual del Club.
 * Es una línea PROPIA: no está en «Créditos canjeados» (no crea movimiento) ni se suma al costo total ni a la tasa del
 * Tablero. Su venta puede estar ya en la «venta respaldada» por otro motivo (socio, tarjeta, cupón o canje en la misma factura):
 * esa parte se dice aparte para no sumarla dos veces. Pantalla del personal: voseo. Solo totales, sin nombres.
 */
import type { InvitacionesMes } from '../../shared/api/club'

const n0 = (n: number | null | undefined) => Number(n ?? 0).toLocaleString('de-DE', { maximumFractionDigits: 1 })
const crc = (n: number | null | undefined) => `₡${Math.round(Number(n ?? 0)).toLocaleString('de-DE')}`
const pl = (n: number, uno: string, varios: string) => `${n0(n)} ${n === 1 ? uno : varios}`

export interface LineasInvitacion { titulo: string; uso: string; venta: string; nota: string; avisos: string[]; vacio: boolean }

/** Las líneas que muestran el Tablero y el reporte. `vacio`: ni ganadas ni usos (ni deshechos) en el mes. */
export function lineasInvitacion(i: InvitacionesMes): LineasInvitacion {
  const vacio = i.ganadas === 0 && i.usados === 0 && i.deshechos === 0
  const nueva = Math.max(0, i.venta_respaldada_crc - i.venta_ya_en_club_crc)
  const avisos: string[] = []
  if (i.usos_sin_factura > 0) avisos.push(`${pl(i.usos_sin_factura, 'uso todavía sin factura cruzada', 'usos todavía sin factura cruzada')}: su venta no está sumada.`)
  if (i.deshechos > 0) avisos.push(`${pl(i.deshechos, 'uso deshecho', 'usos deshechos')} por el owner: no cuenta.`)
  return {
    titulo: `Invitaciones grupales: ${crc(i.monto_crc)}`,
    uso: `${pl(i.ganadas, 'ganada', 'ganadas')} con la meta del mes · ${pl(i.usados, 'usada', 'usadas')} · ${pl(i.personas, 'persona', 'personas')} · ${pl(i.creditos, 'crédito', 'créditos')}`,
    venta: i.facturas === 0
      ? 'Sin facturas cruzadas todavía.'
      : `Venta respaldada de sus facturas: ${crc(i.venta_respaldada_crc)} en ${pl(i.facturas, 'factura', 'facturas')}`
        + (i.facturas_ya_en_club > 0
          ? ` · ${crc(i.venta_ya_en_club_crc)} (${pl(i.facturas_ya_en_club, 'factura', 'facturas')}) ya están en la venta respaldada del Club; suma ${crc(nueva)} nueva.`
          : '.'),
    nota: 'Aparte: no está en «Créditos canjeados» ni en el costo total ni en la tasa de arriba (no descuenta saldo de nadie). '
      + 'Cada invitación es de un solo uso: 1 crédito por integrante, al valor del crédito del día.',
    avisos,
    vacio,
  }
}
