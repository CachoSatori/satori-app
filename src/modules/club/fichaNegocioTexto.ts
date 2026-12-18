/** Mig 279 (ronda 2) · textos de la ficha del negocio para los intentos con un WhatsApp que ya estaba en el Club. */
import type { FichaNegocio as Ficha } from '../../shared/api/club'

type Intento = NonNullable<Ficha['intentos']>[number]
/** Qué pasó con cada intento de un WhatsApp que ya estaba en el Club (ronda 2, decisión del dueño). */
export function textoIntento(r: Pick<Intento, 'resultado' | 'negocio_anterior' | 'deshecho_en'>): string {
  switch (r.resultado) {
    case 'reasignado':
      return r.deshecho_en ? `se deshizo: volvió a ${r.negocio_anterior ?? 'sin negocio'}` : `pasó a este negocio · viene de ${r.negocio_anterior ?? 'sin negocio'}`
    case 'nombre_no_coincide': return 'el nombre no coincide con el del Club: no se movió (revisalo y asignalo a mano si corresponde)'
    case 'ya_era_de_este_negocio': return 'ya era de este negocio'
    case 'socio_pendiente_doble_rol': return 'Ya es socio del Club: pendiente de doble rol'
    case 'inactivo': return 'está dado de baja: no se movió'
    case 'otro_local': return 'es de otro local: no se movió'
    default: return 'otro tipo de cuenta: no se movió'
  }
}
export const CONFIRMA_DESHACER = (nombre: string, antes: string | null) =>
  `¿Deshacer? ${nombre} vuelve a ${antes ?? 'no tener negocio'} (sus créditos no cambian).`

