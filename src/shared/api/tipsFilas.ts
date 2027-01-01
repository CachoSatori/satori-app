// Formas del turno de propinas abierto y su traducción a las columnas de la base (E10). Puro: sin cliente de Supabase.

export interface FilaTurno { hours: number; crc: number; usd: number; covered: string | null }
export interface PozoTurno { efectivoCRC: number; efectivoUSD: number; barraCRC: number; barraElecCRC: number }

export interface EscrituraFila {
  session_id: string
  employee_id: string
  antes: FilaTurno | null      // lo que esta pantalla vio en la base (null = no estaba marcada)
  ahora: FilaTurno | null      // null = desmarcar
}
export const COL_FILA = { hours: 'hours_worked', crc: 'tip_amount_crc', usd: 'tip_amount_usd', covered: 'covered_role' } as const
export const COL_POZO = {
  efectivoCRC: 'pool_efectivo_crc', efectivoUSD: 'pool_efectivo_usd',
  barraCRC: 'pool_barra_crc', barraElecCRC: 'pool_barra_electronico_crc',
} as const
export const CAMPOS_FILA = Object.keys(COL_FILA) as (keyof FilaTurno)[]
export const CAMPOS_POZO = Object.keys(COL_POZO) as (keyof PozoTurno)[]

type Cruda = Record<string, unknown>
export const filaDeEntrada = (e: { hours_worked?: unknown; tip_amount_crc?: unknown; tip_amount_usd?: unknown; covered_role?: unknown }): FilaTurno => ({
  hours: Number(e.hours_worked) || 0, crc: Number(e.tip_amount_crc) || 0, usd: Number(e.tip_amount_usd) || 0,
  covered: (e.covered_role as string | null | undefined) || null,
})
export const pozoDeSesion = (s: object): PozoTurno => {
  const c = s as Cruda
  return Object.fromEntries(CAMPOS_POZO.map(k => [k, Number(c[COL_POZO[k]]) || 0])) as unknown as PozoTurno
}
