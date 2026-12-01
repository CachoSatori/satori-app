/**
 * Mig 211 — el clasificador ÚNICO de una línea de FE (SPEC-servicios-clasificador-211 §3.1). Gemela EXACTA de
 * `public.fe_clase_linea(cabys, unidad)`: la misma tabla de casos (`clasificador.casos.json`) corre en vitest y en la
 * batería SQL (`scripts/sql/211_pruebas.sql`). Si cambia una, cambia la otra en el mismo PR.
 *
 *  1. CABYS sin espacios (espacio, tab, CR, LF). Si son 13 dígitos: primer dígito 5–9 → 'servicio_cabys' (secciones de
 *     servicios de la CPC, base del CABYS); división 17 o 18 → 'gasto_cabys' (electricidad, gas y agua como bien).
 *  2. Unidad recortada, SIN pasar a minúsculas: Sp, Spe, St, Os, Al, Alc, Cm (comisiones), I, h, d, min, s →
 *     'servicio_unidad'. «cm» (centímetro), «H», «MIN», «sp» no son servicio.
 *  3. Si no → null (mercancía: sigue la cascada de producto).
 */
export type ClaseLinea = 'servicio_cabys' | 'gasto_cabys' | 'servicio_unidad'

export const UNIDADES_SERVICIO_EXACTAS = ['Sp', 'Spe', 'St', 'Os', 'Al', 'Alc', 'Cm', 'I', 'h', 'd', 'min', 's'] as const

/** `regexp_replace(cabys, '[ \t\r\n]', '', 'g')`: el CABYS sin espacios. */
export const cabysLimpio = (cabys: string | null | undefined) => (cabys ?? '').replace(/[ \t\r\n]/g, '')

export function claseLinea(cabys: string | null | undefined, unidad: string | null | undefined): ClaseLinea | null {
  const k = cabysLimpio(cabys)
  if (/^[5-9][0-9]{12}$/.test(k)) return 'servicio_cabys'
  if (/^1[78][0-9]{11}$/.test(k)) return 'gasto_cabys'
  const u = (unidad ?? '').replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '')
  if ((UNIDADES_SERVICIO_EXACTAS as readonly string[]).includes(u)) return 'servicio_unidad'
  return null
}

/** D5: división 63 del CABYS (comidas y bebidas servidas): servicio, pero se acepta UNA POR UNA (puede ser reventa). */
export const esDivision63 = (cabys: string | null | undefined) => cabysLimpio(cabys).startsWith('63')

/** El porqué que ve la persona junto al 💡 (spec §5). */
export function motivoClase(clase: ClaseLinea, unidad: string | null | undefined): string {
  if (clase === 'servicio_cabys') return 'por CABYS (servicio)'
  if (clase === 'gasto_cabys') return 'por CABYS (agua, luz o gas)'
  return `por la unidad (${(unidad ?? '').trim()})`
}
