/**
 * Mig 283 (18-dic, el dueño) · Textos del encargado del negocio.
 *
 *  · Aviso por WhatsApp al encargado (cumplió la meta del equipo / quedó en el top 3): wa.me con el texto armado, lo
 *    manda el manager u owner a mano (nada se envía solo). Lo lee el ENCARGADO (cliente del Club): «usted».
 *  · Textos de la caja y de la ficha (personal): voseo.
 */
import { waNumber } from '../cash/comprobante'
import type { AvisoEncargado } from '../../shared/api/club'

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
/** «2026-12» → «diciembre». */
export const nombreMes = (m: string) => MESES[Number(m.slice(5, 7)) - 1] ?? m
const pila = (n: string) => n.trim().split(/\s+/)[0] ?? ''
/** Fecha corta en hora CR: «17/02/2027». */
export const fechaCR = (iso: string) => new Date(iso).toLocaleDateString('es-CR', { timeZone: 'America/Costa_Rica', day: '2-digit', month: '2-digit', year: 'numeric' })

/** Texto del aviso al encargado («usted»). */
export function textoAvisoEncargado(a: AvisoEncargado): string {
  const hola = pila(a.nombre) ? `Hola, ${pila(a.nombre)}. ` : 'Hola. '
  if (a.motivo === 'meta') {
    return `${hola}¡Felicitaciones! El equipo de ${a.negocio.trim()} llegó a la meta del Club Satori de ${nombreMes(a.mes)}: ` +
      `${a.tarjetas ?? a.meta} tarjetas. Ganaron una invitación grupal: un crédito por cada integrante del equipo que venga, ` +
      `todos juntos en una misma visita${a.vence_en ? `, hasta el ${fechaCR(a.vence_en)}` : ''}. ` +
      'Para usarla, cuando vengan todos genere el código para la caja desde su portal del Club y muéstreselo al cajero. ¡Los esperamos!'
  }
  return `${hola}¡Felicitaciones! ${a.negocio.trim()} quedó en el puesto ${a.puesto} del ranking de negocios del Club Satori de ` +
    `${nombreMes(a.mes)}. Gracias a usted y a su equipo por recomendarnos: pronto le contamos su sorpresa.`
}

/** `https://wa.me/<número>?text=…` al encargado, o null si el teléfono no sirve. */
export function linkAvisoEncargado(a: AvisoEncargado): string | null {
  const n = waNumber(a.whatsapp ?? '')
  if (!n) return null
  return `https://wa.me/${n}?text=${encodeURIComponent(textoAvisoEncargado(a))}`
}

export const ESTADO_INVITACION_LABEL: Record<string, string> = { disponible: 'Disponible', usada: 'Usada', vencida: 'Vencida' }
export const MOTIVO_FIN_LABEL: Record<string, string> = { reemplazo: 'lo reemplazaron', quitado: 'lo quitaron' }
export const CONFIRMA_QUITAR = (nombre: string) =>
  `Quitar a ${nombre} como encargado: el negocio queda sin encargado (la invitación del equipo no se puede usar hasta elegir otro). Queda en el historial. ¿Seguir?`
export const CONFIRMA_CAMBIAR = (nuevo: string, anterior: string) =>
  `Cambiar el encargado: ${nuevo} reemplaza a ${anterior}. Desde ahora la invitación del equipo se usa con el código que ${nuevo} genera en su portal. Queda en el historial. ¿Seguir?`

/** Caja: la confirmación y el resultado de la invitación grupal (personal: voseo). */
export const textoConfirmaInvitacion = (n: number, negocio: string, valor: number) =>
  `Invitación grupal de ${negocio}: ${n} ${n === 1 ? 'integrante' : 'integrantes'} = ${n} ${n === 1 ? 'crédito' : 'créditos'} (₡${(n * valor).toLocaleString('de-DE')}), de una sola vez. Un solo uso: no se puede repartir en otra visita.`
export const textoInvitacionUsada = (n: number, monto: number, negocio: string) =>
  `Invitación grupal de ${negocio} registrada: ${n} ${n === 1 ? 'crédito' : 'créditos'} = ₡${monto.toLocaleString('de-DE')}. Aplicalo en el PoS como un canje.`
