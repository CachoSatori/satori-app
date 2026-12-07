/** Mig 236: textos y regla de pantalla de «Sumar como socio» (ver SumarSocio.tsx). */
import type { SumarSocio as Respuesta } from '../../shared/api/club'
import { fmtFechaHora } from './estilos'

/** Rol del usuario que ve el botón (la base igual lo exige). */
export const puedeSumarSocio = (rol: string | null | undefined) => rol === 'owner' || rol === 'manager'

/** El aviso al terminar: provisional, quién confirma y qué pasa con el link del portal. */
export function textoSumarSocio(nombre: string, r: Respuesta): string {
  return `${nombre} ya es también socio del Local Club (activo provisional hasta el ${fmtFechaHora(r.provisional_hasta)}). ` +
    'Ya tiene el beneficio; lo confirma otro manager u owner en «Altas por confirmar». Su rol de anfitrión y sus créditos no cambiaron. ' +
    (r.link_portal_cambia
      ? 'Su link del portal cambió: mandale el nuevo desde Miembros («⎘ Link del portal»).'
      : 'Su link del portal es el mismo de siempre: ahí ve también su parte de socio.') +
    (r.solicitudes_atendidas > 0 ? ' Su solicitud quedó atendida.' : '')
}


/** ¿La ficha muestra «Sumar como socio»? Persona activa, con un rol de anfitrión activo y sin rol de socio vigente
 *  (sin rol, o dado de baja). Pendiente (autoalta) va por «Validar socio». La base lo vuelve a chequear. */
export function fichaPideSumarSocio(estadoPersona: string, roles: ReadonlyArray<{ rol: string; estado: string }>): boolean {
  return estadoPersona === 'activo'
    && roles.some(r => r.rol !== 'socio' && r.estado === 'activo')
    && !roles.some(r => r.rol === 'socio' && r.estado !== 'baja')
}
