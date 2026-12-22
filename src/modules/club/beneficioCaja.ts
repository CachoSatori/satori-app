/**
 * E14 · Qué descuento va en el PoS con cada tipo de beneficio del Club, y hasta cuántas personas se cargan.
 * ÚNICO lugar del módulo con el porcentaje del cupón y de la tarjeta vieja: es la banda «Tarjeta de referente» de los
 * descuentos del PoS (`TIPO_BANDA`) y el % esperado del marcador de la promo, que el cajero no puede leer de la base.
 * El del socio no va acá: lo dice la base en cada visita («Qué aplicar»).
 */
import type { Banda } from '../../shared/api/descuentos'

export type BeneficioCaja = 'cupon' | 'tarjeta'
const TARJETA_DE_REFERENTE: Banda = '10'
export const PCT_BENEFICIO: Record<BeneficioCaja, string> = { cupon: TARJETA_DE_REFERENTE, tarjeta: TARJETA_DE_REFERENTE }

export const textoAplicar = (b: BeneficioCaja) => `Aplicá el ${PCT_BENEFICIO[b]} % en el PoS`
/** Artículo del PoS que deja la marca (vale ₡0): el mismo con el cupón y con la tarjeta vieja (decisión del dueño, 16-nov). */
export const MARCA_PROMO = `«PROMO CLUB ${TARJETA_DE_REFERENTE} %»`

/** Tope por registro que exige la base (`club_cupon_usar`, `club_tarjeta_manual`). */
export const MAX_PERSONAS = 30
export const nPersonasTxt = (n: number | string) => `${n} ${Number(n) === 1 ? 'persona' : 'personas'}`

/** El pax del pedido, o null si no vino o es 0 (no se inventa: se pide). */
export const paxValido = (pax: number | null | undefined): number | null =>
  typeof pax === 'number' && Number.isInteger(pax) && pax > 0 ? pax : null

export interface LimitePersonas { max: number; porque: string }
/**
 * Hasta cuántas personas se pueden cargar, y por qué. Son los topes de la base, mostrados antes de confirmar: el pax del
 * pedido, 30 por registro y, en la tarjeta vieja, el tope diario del anfitrión (`tarjeta_manual_tope_dia`). Lo que ya se
 * cargó hoy no se sabe acá: eso lo controla la base al confirmar.
 */
export function limitePersonas(b: BeneficioCaja, pax: number | null, topeDia: number | null): LimitePersonas {
  const conTopeDia = b === 'tarjeta' && topeDia !== null && topeDia < MAX_PERSONAS
  const tope = conTopeDia ? topeDia : MAX_PERSONAS
  if (pax !== null && pax <= tope) return { max: pax, porque: `Máximo ${pax}: las personas que tiene el pedido en el PoS.` }
  const regla = conTopeDia
    ? `Máximo ${tope}: es el tope por día de la tarjeta vieja para cada anfitrión. Por el resto, avisale al manager.`
    : `Máximo ${tope}: es el tope por registro.`
  return { max: tope, porque: pax === null ? regla : `El pedido tiene ${pax} personas. ${regla}` }
}

/** Personas ya puestas al elegir el pedido ('' = hay que pedirlas). */
export function personasDelPedido(b: BeneficioCaja, pax: number | null, topeDia: number | null): string {
  if (pax === null) return ''
  const n = Math.min(pax, limitePersonas(b, pax, topeDia).max)
  return n >= 1 ? String(n) : ''
}
