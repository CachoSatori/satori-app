/**
 * E14 · Un registro del cupón o de la tarjeta vieja que se envió y no tuvo respuesta: no se sabe si quedó. Se anota ANTES
 * de enviar y se borra con la respuesta. Si se cierra la ficha, se cambia de pestaña o se recarga, al volver a escanear la
 * misma tarjeta se ofrece ESE registro, con su misma operación (la base no lo duplica). No es una cola: nunca se envía
 * solo. Queda en la sesión del navegador, por usuario, sin nombres.
 */
import type { PosRef } from '../../shared/api/club'
import type { BeneficioCaja } from './beneficioCaja'

export interface RegistroSinConfirmar { op: string; personas: number; pos: PosRef; pax: number | null; hora: string }

const clave = (usuario: string, b: BeneficioCaja, id: string) => `satori-club-sin-confirmar:${usuario}:${b}:${id}`

export function anotarSinConfirmar(usuario: string, b: BeneficioCaja, id: string, r: RegistroSinConfirmar): void {
  try { sessionStorage.setItem(clave(usuario, b, id), JSON.stringify(r)) } catch { /* sin storage: queda solo en la pantalla */ }
}
export function leerSinConfirmar(usuario: string, b: BeneficioCaja, id: string): RegistroSinConfirmar | null {
  try {
    const r = JSON.parse(sessionStorage.getItem(clave(usuario, b, id)) ?? 'null') as RegistroSinConfirmar | null
    return r?.op && r.pos && r.personas > 0 ? r : null
  } catch { return null }
}
export function borrarSinConfirmar(usuario: string, b: BeneficioCaja, id: string): void {
  try { sessionStorage.removeItem(clave(usuario, b, id)) } catch { /* nada que borrar */ }
}

/** ¿El error deja la duda de si quedó? La red, o un servidor intermedio que contestó por la base (502, 503, 504…). */
export const dejaDuda = (esRed: boolean, mensaje: string) =>
  esRed || !mensaje.trim() || /^\s*<|bad gateway|service unavailable|gateway time|internal server error|error code: 5\d\d/i.test(mensaje)

/**
 * Después de un envío sin respuesta, solo un «no» de la propia función prueba que aquel no entró: antes de rechazar busca la
 * operación. Una sesión vencida o un permiso se contestan ANTES de buscarla: la duda sigue.
 */
export const pruebaQueNoEntro = (codigo: string | null) => codigo === 'P0001' || codigo === 'REFERENTE_INACTIVO'
/** `ClubError.codigo` de una duda que no fue por la red: el cartel muestra el motivo. */
export const SIN_COMPROBAR = 'SIN_COMPROBAR'

/** El rechazo es definitivo cuando la misma base manda a cobrar la cuenta normal (cupón usado o vencido, anfitrión de baja…). */
export const esRechazoFinal = (mensaje: string) => /cuenta (normal|sin cr[eé]dito)/i.test(mensaje)
