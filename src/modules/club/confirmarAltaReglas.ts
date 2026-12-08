/**
 * Reglas puras de «Confirmar alta ahora» en Escanear (decisión del dueño, 7-dic, opción b). La pantalla está en
 * ConfirmarAltaEscaneo.tsx; la base (club_socio_confirmar) manda igual: solo owner o manager de su local, distinto de
 * quien cargó el alta.
 */
import type { SocioPorConfirmar } from '../../shared/api/club'

/** Roles que pueden confirmar un alta provisional (la base lo exige igual). */
export const gestionaAltas = (rol: string | null | undefined): boolean => rol === 'owner' || rol === 'manager'

/** ¿Se ofrece «Confirmar alta ahora»? Manager u owner, con el alta en su lista y que NO la haya cargado él. */
export const ofreceConfirmarEnEscaneo = (rol: string | null | undefined, fila: SocioPorConfirmar | null | undefined): boolean =>
  gestionaAltas(rol) && !!fila && fila.puedo_confirmar

/** Nota que queda en la auditoría de la confirmación (sin datos personales). */
export const NOTA_CONFIRMAR_ESCANEO = 'Confirmada al escanear el QR del socio'
