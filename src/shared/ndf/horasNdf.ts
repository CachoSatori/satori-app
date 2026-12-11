// ── Contrato del modo «solo horas» (mig 253, Edge `ingest-ndf-horas`) ─────────────────────────────────────────────
//
// Las horas por plato del histórico se cargan SIN tocar nada más (decisión del dueño, 11-dic): el script de la PC
// (`pos-bridge/horas.ts`) manda claves (factura, producto, día) con sus cinco horas, la Edge valida y normaliza con ESTE
// módulo (puro, probado con vitest) y llama a `pos_ndf_horas_completar`, que solo llena horas en null.
//
// Fail-closed: un lote raro se rechaza ENTERO (400). El que manda es un script nuestro: un lote raro es un error de código,
// no un dato a esquivar. Las horas usan `horaLinea` de `ingestNdf.ts`, la MISMA conversión que la ingesta en vivo: una
// hora sin zona o ilegible no tumba la clave, viaja null (y la base no pisa nada con null).

import { HORAS_LINEA, LOCALES, MAX_CLAVE, horaLinea, type HoraLinea } from './ingestNdf.ts'

/** Tope de claves por llamada (la base acepta 5000; medido en staging: 4656 claves de un mes en ~1,2 s). */
export const MAX_CLAVES_HORAS = 2000
/** Largo máximo del código de producto (igual que el texto de la ingesta). */
export const MAX_CODIGO = 200

const DIA_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const PERMITIDAS = new Set<string>(['numero_factura', 'codigo_producto', 'dia', ...HORAS_LINEA])

/** Lo que manda el script: una clave estable (factura, producto) del día, con sus horas (con zona) o null. */
export type ClaveHoras = { numero_factura: string; codigo_producto: string; dia: string } & { [K in HoraLinea]?: string | null }

/** Lo que va a la base: las horas ya en ISO UTC (o null). */
export type ClaveHorasNormalizada = { numero_factura: string; codigo_producto: string; dia: string } & { [K in HoraLinea]: string | null }

export interface PayloadHoras {
  local: string
  /** Obligatorio y explícito: `true` = la base solo cuenta, no escribe. */
  seco: boolean
  claves: ClaveHorasNormalizada[]
}

export type ResultadoHoras = { ok: true; valor: PayloadHoras } | { ok: false; error: string }

/** `2026-02-31` no vale (ni ninguna fecha que no exista). */
export function diaValido(s: unknown): s is string {
  if (typeof s !== 'string') return false
  const m = DIA_RE.exec(s)
  if (!m) return false
  const [y, mes, d] = m.slice(1).map(Number)
  const dt = new Date(Date.UTC(y, mes - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mes - 1 && dt.getUTCDate() === d
}

const textoClave = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string' && typeof v !== 'number') return null
  const s = String(v).trim()
  return s === '' || s.length > max ? null : s
}

/**
 * Valida el sobre y normaliza las horas. Nada se recorta ni se adivina: una clave mal armada, una propiedad que no es
 * de este contrato (p. ej. un monto), una clave repetida o un lote de más tumban el lote entero.
 */
export function validarPayloadHoras(body: unknown): ResultadoHoras {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'JSON inválido' }
  const b = body as { local?: unknown; seco?: unknown; claves?: unknown }
  const extra = Object.keys(b).filter((k) => k !== 'local' && k !== 'seco' && k !== 'claves')
  if (extra.length) return { ok: false, error: `propiedad no permitida en el sobre: ${extra[0]}` }
  const local = typeof b.local === 'string' ? b.local.trim() : ''
  if (!LOCALES.has(local)) return { ok: false, error: `local inválido (${[...LOCALES].join(' | ')})` }
  if (typeof b.seco !== 'boolean') return { ok: false, error: 'seco tiene que ser true o false (explícito)' }
  if (!Array.isArray(b.claves)) return { ok: false, error: 'claves debe ser un array' }
  if (b.claves.length > MAX_CLAVES_HORAS) return { ok: false, error: `Lote demasiado grande (máx ${MAX_CLAVES_HORAS} claves)` }

  const vistas = new Set<string>()
  const claves: ClaveHorasNormalizada[] = []
  for (let i = 0; i < b.claves.length; i++) {
    const x = b.claves[i] as Record<string, unknown> | null
    if (!x || typeof x !== 'object' || Array.isArray(x)) return { ok: false, error: `clave ${i + 1}: no es un objeto` }
    const ajena = Object.keys(x).find((k) => !PERMITIDAS.has(k))
    if (ajena) return { ok: false, error: `clave ${i + 1}: propiedad no permitida (${ajena})` }
    const nf = textoClave(x.numero_factura, MAX_CLAVE)
    const cod = textoClave(x.codigo_producto, MAX_CODIGO)
    if (nf === null) return { ok: false, error: `clave ${i + 1}: numero_factura vacío o largo` }
    if (cod === null) return { ok: false, error: `clave ${i + 1}: codigo_producto vacío o largo` }
    if (!diaValido(x.dia)) return { ok: false, error: `clave ${i + 1}: dia inválido (AAAA-MM-DD real)` }
    const id = JSON.stringify([nf, cod])
    if (vistas.has(id)) return { ok: false, error: `clave ${i + 1}: (factura, producto) repetida` }
    vistas.add(id)
    const n = { numero_factura: nf, codigo_producto: cod, dia: x.dia } as ClaveHorasNormalizada
    for (const h of HORAS_LINEA) n[h] = horaLinea(x[h])
    claves.push(n)
  }
  return { ok: true, valor: { local, seco: b.seco, claves } }
}

/** Totales que devuelve la base (`pos_ndf_horas_completar`): el script los lee para sus paradas. */
export interface TotalesHoras {
  claves: number
  claves_sin_hora: number
  claves_no_encontradas: number
  claves_sin_ticket: number
  claves_sin_linea: number
  claves_otro_dia: number
  horas_ilegibles: number
  lineas_encontradas: number
  lineas_a_completar: number
  lineas_actualizadas: number
  lineas_ya_completas: number
  lineas_con_conflicto: number
  columnas_a_llenar: number
}

export const CAMPOS_TOTALES: readonly (keyof TotalesHoras)[] = [
  'claves', 'claves_sin_hora', 'claves_no_encontradas', 'claves_sin_ticket', 'claves_sin_linea', 'claves_otro_dia',
  'horas_ilegibles', 'lineas_encontradas', 'lineas_a_completar', 'lineas_actualizadas', 'lineas_ya_completas',
  'lineas_con_conflicto', 'columnas_a_llenar',
]

/** Respuesta 200 de la Edge. */
export interface RespuestaHoras {
  ok: true
  local: string
  seco: boolean
  totales: TotalesHoras
  por_dia: (TotalesHoras & { dia: string })[]
}

/** ¿Tiene la forma esperada? (el script no confía en una respuesta a medias). */
export function esRespuestaHoras(v: unknown): v is RespuestaHoras {
  if (!v || typeof v !== 'object') return false
  const r = v as Partial<RespuestaHoras>
  if (r.ok !== true || typeof r.seco !== 'boolean' || !r.totales || !Array.isArray(r.por_dia)) return false
  return CAMPOS_TOTALES.every((k) => Number.isInteger((r.totales as unknown as Record<string, unknown>)[k]))
}
