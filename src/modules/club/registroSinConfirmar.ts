/**
 * E14 · Un registro del cupón o de la tarjeta vieja que se envió y no tuvo respuesta: no se sabe si quedó. Se anota ANTES
 * de enviar y se borra con la respuesta. Si se cierra la ficha, se cambia de pestaña o se recarga, al volver a escanear la
 * misma tarjeta se ofrece ESE registro, con su misma operación (la base no lo duplica). No es una cola: nunca se envía
 * solo. Queda en la sesión del navegador, por usuario, sin nombres.
 */
import type { PosRef } from '../../shared/api/club'
import type { BeneficioCaja } from './beneficioCaja'

export interface RegistroSinConfirmar { op: string; personas: number; pos: PosRef; pax: number | null; hora: string; repetida?: boolean }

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

/**
 * ¿Está PROBADO que no quedó registrado? La duda es la regla: sin prueba se conserva la operación y se reintenta la misma.
 * Ningún texto alcanza como prueba. Solo cuentan los dos códigos que lanzan `club_cupon_usar` y `club_tarjeta_manual`
 * (ninguna atrapa excepciones, así que al lanzarlos Postgres deshace la transacción entera):
 *  · P0001 (`raise exception`): la función dijo que no DESPUÉS de buscar la operación y no encontrarla: ni este envío ni uno
 *    anterior quedaron. Una excepción: «Esta operación ya se usó…» también sale con P0001 y dice lo contrario, que la
 *    operación SÍ entró. La separa `operacionYaEntro`, que quien llama mira además de esto.
 *  · 42501 (sin permiso): prueba que ESTE envío no quedó, pero se contesta antes de buscar la operación: si ya había un envío
 *    sin respuesta, no dice nada de aquel y la duda sigue.
 * Todo lo demás es duda: la red, un 5xx o una respuesta sin código, PGRST… (sesión vencida, sin conexión a la base) y los
 * demás SQLSTATE (p. ej. 57014, tiempo agotado). Reintentar la misma operación lo resuelve sin duplicar.
 */
export const rechazoProbado = (pg: string | null, habiaDuda: boolean): boolean =>
  pg === 'P0001' || (pg === '42501' && !habiaDuda)

/**
 * La base encontró la operación guardada con otros datos: un envío anterior entró, así que es duda aunque venga con P0001. La
 * función usa el mismo código para todo, y hoy solo el texto la distingue (un código propio pide una migración). El texto
 * acá solo puede SUMAR duda, nunca descartar una operación.
 */
export const operacionYaEntro = (mensaje: string): boolean => /operaci[oó]n ya se us[oó]/i.test(mensaje)
/** `ClubError.codigo` de una duda con motivo de la base (sesión vencida, permiso…): el cartel lo muestra. */
export const SIN_COMPROBAR = 'SIN_COMPROBAR'

/** El rechazo es definitivo cuando la misma base manda a cobrar la cuenta normal (cupón usado o vencido, anfitrión de baja…). */
export const esRechazoFinal = (mensaje: string) => /cuenta (normal|sin cr[eé]dito)/i.test(mensaje)
