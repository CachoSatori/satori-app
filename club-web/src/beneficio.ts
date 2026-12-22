/**
 * E8 (22-dic) · Qué beneficio del socio dice cada pantalla, sin prometer algo distinto de la caja.
 *
 *  · Socio ACTIVO (portal): el dato vivo. `club_portal` ya trae `socio.promociones`: las promociones vigentes ahora para sus
 *    roles, en el mismo orden con el que la caja elige cuál aplicar (`club_promociones_vigentes`). La primera que vale para socios
 *    es la suya. Sin ninguna, se dice que hoy no hay; si el dato no viene, no se dice ningún porcentaje.
 *  · Alta y socio PENDIENTE: la base todavía no manda el dato (no hay ninguna lectura pública de la promo), así que sale de
 *    BENEFICIO_ALTA, el ÚNICO lugar con el número escrito.
 *
 * ⚠️ BENEFICIO_ALTA tiene que ser igual a la promo «Local Club» vigente (Club → Promociones): si el owner la cambia, se
 * cambia acá el mismo día. Mismo formato que arma la base (`club_promo_beneficio`): «15 %», «10 % + 1 cortesía».
 */
export const BENEFICIO_ALTA = '15 %'

/** El beneficio vigente del socio activo · '' = hoy no hay promoción para socios · null = el dato no vino. */
export function beneficioVigente(promociones: unknown): string | null {
  if (!Array.isArray(promociones)) return null
  for (const p of promociones as Array<{ para?: unknown; beneficio?: unknown } | null>) {
    if (!p || !Array.isArray(p.para) || !(p.para.includes('socio') || p.para.includes('todos'))) continue
    return typeof p.beneficio === 'string' ? p.beneficio.trim() : ''
  }
  return ''
}

/** «10 % + 1 cortesía» → «10 % de descuento + 1 cortesía» / «10% off + 1 complimentary item» (los mismos números). */
export function textoBeneficio(b: string, idioma: 'es' | 'en'): string {
  if (idioma === 'es') return b.replace(/(\d+(?:[.,]\d+)?)\s?%/g, '$1\u00a0% de descuento')
  return b.replace(/(\d+(?:[.,]\d+)?)\s?%/g, '$1% off')
    .replace(/(\d+) cortesías?/g, (_m, n: string) => `${n} complimentary item${n === '1' ? '' : 's'}`)
}
