/**
 * Reglas puras de «Sumar como socio» (mig 236). La pantalla está en SumarSocio.tsx; la base (club_socio_sumar_rol) manda.
 */
import type { EdadSocio } from '../../shared/api/club'

/** Roles que pueden sumar (los mismos que validan o dan de alta un socio en caja). La base lo exige igual. */
export const puedeSumarSocio = (rol: string | null | undefined): boolean => rol === 'owner' || rol === 'manager' || rol === 'cajero'

/** ¿Se le ofrece «Sumar como socio»? Solo si no es socio, o si su rol de socio está de baja. undefined = no se pudo leer. */
export const ofreceSumarSocio = (edad: EdadSocio | null | undefined): boolean => edad === null || edad?.estado === 'baja'

/** Texto del resultado: ya tiene el beneficio y el link del portal es el mismo. */
export function textoSumado(nombre: string): string {
  return `${nombre} ahora también es socio del Local Club: ` +
    'ya tiene el beneficio. Sus créditos y su rol de anfitrión siguen igual. ' +
    'El link de su portal no cambia: es el mismo de siempre y ahora también muestra «Mi Club».'
}

export const MSG_SUMAR_AYUDA = 'Ya está en el Club con otro rol. Sumale el rol de socio sin crear otra ficha: ' +
  'no toca sus créditos ni su portal (el link sigue igual).'

/** En «Solicitudes para atender en caja»: «socio: sin rol de socio» o «socio: baja» (la base dice si tiene otro rol). */
export const ofreceSumarDesdeSolicitud = (estadoSocio: string): boolean => estadoSocio === 'sin rol de socio' || estadoSocio === 'baja'
