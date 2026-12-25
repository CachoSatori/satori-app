// Mig 318: el movimiento «Ajuste de propinas» nace de corregir una propina de un día ya cerrado. Textos para Caja.
import type { CashMovement } from '../../shared/types/database'
import type { TipPayoutSummary } from '../../shared/api/tips'
import { fi } from '../../shared/utils'

export const SUBCAT_AJUSTE_PROPINA = 'Ajuste de propinas'

/** Lo que se agrega a la confirmación de rechazar o borrar, si entre lo elegido hay un ajuste de propinas. '' = no hay. */
export function avisoQuitarAjuste(movs: readonly (Pick<CashMovement, 'subcategory' | 'movement_type'> | undefined)[]): string {
  const ajustes = movs.filter(m => m?.subcategory === SUBCAT_AJUSTE_PROPINA)
  if (!ajustes.length) return ''
  const que = ajustes.some(m => m!.movement_type !== 'ingreso') ? 'Es plata que se le debe al equipo por una propina corregida: si seguís, se le sigue debiendo.'
    : 'Es plata que el equipo devolvió por una propina corregida: si seguís, deja de figurar como devuelta.'
  return `\n\n⚠ ${que} Después abrí ese turno en Propinas → Historial → «✏ Editar» y resolvé la diferencia.`
}

/** «Propinas por pagar»: por qué el monto no es todo el electrónico. */
export const notaAjustado = (p: Pick<TipPayoutSummary, 'ajustado_crc'>): string =>
  !p.ajustado_crc ? '' : p.ajustado_crc > 0 ? `ya se ajustaron ${fi(p.ajustado_crc)} aparte` : `incluye ${fi(-p.ajustado_crc)} de una corrección anterior`
