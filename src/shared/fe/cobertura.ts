// Mig 239 — medidor «Cobertura de fotos» (fotos sin confirmar, pieza 1). Solo lectura y solo owner.
//
// La base (`fe_cobertura_fotos`) reparte cada foto factura o proforma de la Bandeja, por semana CR, en:
//   A · ya cruzada con su factura electrónica (FE) · B · hay FE candidata sin unir · C · solo foto (sin FE candidata),
// con sus sub-baldes y la lectura de la IA. Acá solo se lee la respuesta (sin inventar números: lo que no es un número
// queda en 0) y se arman los totales de la ventana. Contrato de campos: feCobertura.contrato239.test.ts.

export const CAMPOS_SEMANA = [
  'docs', 'items', 'a_docs', 'a_items', 'b_docs', 'b_items', 'c_docs', 'c_items',
  'b_proforma', 'b_sin_pago', 'b_por_revisar', 'b_mismo_emisor', 'b_otra_cedula',
  'c_sin_pago', 'c_emite_fe', 'c_nunca_fe',
  'items_numericos', 'docs_requiere_revision', 'docs_confianza_baja',
] as const
export type CampoSemana = typeof CAMPOS_SEMANA[number]
export type SemanaCobertura = { semana: string } & Record<CampoSemana, number>

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) ? n : 0
}

/** Lee la respuesta de la RPC (lista de semanas). Lo que no es una semana válida se descarta. */
export function parsearCobertura(d: unknown): SemanaCobertura[] {
  if (!Array.isArray(d)) return []
  const out: SemanaCobertura[] = []
  for (const x of d) {
    if (!x || typeof x !== 'object') continue
    const o = x as Record<string, unknown>
    if (typeof o.semana !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.semana)) continue
    const s = { semana: o.semana } as SemanaCobertura
    for (const c of CAMPOS_SEMANA) s[c] = num(o[c])
    out.push(s)
  }
  return out.sort((a, b) => a.semana.localeCompare(b.semana))
}

/** Suma de toda la ventana (la fila «Total»). */
export function totalCobertura(semanas: readonly SemanaCobertura[]): SemanaCobertura {
  const t = { semana: 'total' } as SemanaCobertura
  for (const c of CAMPOS_SEMANA) t[c] = semanas.reduce((s, x) => s + x[c], 0)
  return t
}

/** Porcentaje con un decimal; «—» si no hay base. */
export function pct(parte: number, base: number): string {
  if (!base) return '—'
  return `${(Math.round((1000 * parte) / base) / 10).toLocaleString('es-CR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`
}

const sumarDias = (iso: string, n: number): string => {
  const [y, m, d] = iso.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + n))
  return t.toISOString().slice(0, 10)
}

/** Ventana por defecto: desde el lunes de hace `semanas - 1` semanas hasta mañana (hasta es exclusivo). `hoy` es el día CR. */
export function ventanaPorDefecto(hoy: string, semanas = 4): { desde: string; hasta: string } {
  const [y, m, d] = hoy.split('-').map(Number)
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay()   // 0 domingo … 6 sábado
  const lunes = sumarDias(hoy, -((dow + 6) % 7))
  return { desde: sumarDias(lunes, -7 * (semanas - 1)), hasta: sumarDias(hoy, 1) }
}

/** Valida la ventana como la base (desde < hasta, hasta 92 días). Devuelve el motivo o null. */
export function validarVentana(desde: string, hasta: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta)) return 'Elegí las dos fechas.'
  if (hasta <= desde) return '«Hasta» tiene que ser después de «Desde».'
  const dias = (Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86400000
  if (dias > 92) return 'La ventana es de 92 días como máximo.'
  return null
}

/** «hasta» de la base es exclusivo: en pantalla se muestra el último día incluido. */
export const ultimoDia = (hasta: string): string => sumarDias(hasta, -1)
