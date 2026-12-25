/**
 * La frase para decirle al cliente después de registrar («Decile»). El cajero le habla de «usted». Solo dice lo que contestó
 * la base para ESE registro: ni promesas para la próxima visita ni nada que la app no sepa. Puro.
 */
import type { QueAplicar } from '../../shared/api/club'

export interface Decile { es: string; en?: string }

const pila = (nombre: string) => nombre.trim().split(/\s+/)[0] ?? ''
const lista = (xs: string[]) => xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`

function beneficio(r: QueAplicar): string | null {
  const pct = Number(r.porcentaje) > 0 ? `${String(Number(r.porcentaje)).replace('.', ',')} % de descuento` : null
  const c = r.cortesias ?? []
  const cortesia = c.length === 0 ? null : `${c.length === 1 ? 'una cortesía' : `${c.length} cortesías`} de la casa: ${lista(c.map(x => x.nombre))}`
  const que = [pct, cortesia].filter(Boolean).join(' y ')
  return que ? `Hoy tiene ${que}.` : null
}

/** Socio del Local Club, según el `estado` de la visita. Un estado que esta versión no conoce: solo el agradecimiento. */
export function decileSocio(r: QueAplicar, nombre: string): Decile {
  const n = pila(nombre)
  const gracias = `Gracias por venir${n ? `, ${n}` : ''}.`
  const segun: Record<string, () => string | null> = {
    aplica: () => beneficio(r),
    pendiente_configuracion: () => beneficio(r),
    ya_uso_hoy: () => `Hoy ya usó su beneficio${r.comida === 'almuerzo' ? ' del almuerzo' : r.comida === 'cena' ? ' de la cena' : ''}.${r.vuelve ? ` ${r.vuelve}` : ''}`,
    como_invitado: () => 'En esta cuenta ya hay un beneficio de socio, y se aplica una sola vez.',
    paga_con_creditos: () => 'Esta cuenta se paga con créditos, así que no lleva descuento.',
    sin_promocion: () => 'En este momento no hay un beneficio vigente para socios.',
  }
  return { es: [gracias, r.primera_vez && r.visita_id ? 'Ya quedó activa su cuenta del Local Club.' : null, segun[r.estado]?.() ?? null].filter(Boolean).join(' ') }
}

/** Cupón y tarjeta vieja: quién lo recomendó y el descuento que se acaba de indicar para el PoS. */
export const decileReferido = (quien: string, pct: string): Decile => ({
  en: `Thank you for coming! ${quien} recommended us, and today you have ${pct}% off.`,
  es: `¡Gracias por venir! Nos recomendó ${quien} y hoy tiene ${pct} % de descuento.`,
})
