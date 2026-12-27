// ─────────────────────────────────────────────────────────────────────────────────────────────
//  Lectura del correo de propinas: los turnos CERRADOS del local en el período, con su pozo guardado al cerrar
//  (`pool_total_crc`), sus entradas y los empleados. SOLO LECTURA. El cálculo es puro (propinas.ts).
//  Vivía en index.ts; salió para poder probar qué filas entran. Cualquier error de lectura corta el reporte.
// ─────────────────────────────────────────────────────────────────────────────────────────────
import type { RangoMes } from './fechas.ts'
import { resumenPropinas, type EmpleadoFila, type EntryFila, type PropinasCalc, type SesionFila } from './propinas.ts'
import { LOCAL } from './ventasPos.ts'

type Respuesta = { data: unknown; error: { message?: string } | null }
interface Q extends PromiseLike<Respuesta> {
  select(c: string): Q
  eq(c: string, v: unknown): Q
  gte(c: string, v: unknown): Q
  lte(c: string, v: unknown): Q
  in(c: string, v: unknown[]): Q
}

async function leer<T>(etapa: string, q: Q): Promise<T[]> {
  const { data, error } = await q
  if (error) throw new Error(`lectura ${etapa}: ${error.message ?? 'error'}`)
  return (data ?? []) as T[]
}

/** El mismo local que las ventas del correo (`LOCAL`, ventasPos.ts). */
export async function calcPropinas(sb: { from(t: string): unknown }, r: RangoMes, local: string = LOCAL): Promise<PropinasCalc> {
  const from = (t: string) => sb.from(t) as Q
  const sesiones = await leer<SesionFila>('tip_sessions', from('tip_sessions')
    .select('id,pool_total_crc,pool_efectivo_crc,pool_efectivo_usd,pool_barra_crc,pool_barra_electronico_crc,exchange_rate,shift_type,session_date')
    .eq('status', 'closed').eq('location_id', local).gte('session_date', r.desde).lte('session_date', r.hasta))
  if (!sesiones.length) return resumenPropinas([], [], [])
  const entries = await leer<EntryFila>('tip_entries', from('tip_entries')
    .select('employee_id, payout_crc, session_id, tip_amount_crc, tip_amount_usd, covered_role').in('session_id', sesiones.map((s) => s.id)))
  const emps = await leer<EmpleadoFila>('employees', from('employees').select('id, full_name, role'))
  return resumenPropinas(sesiones, entries, emps)
}
