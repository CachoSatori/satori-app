/** Lo que `pozoTurno` (shared/utils/pozoPropinas.ts) necesita de la base. SOLO LECTURA. */
import { supabase } from './supabase'
import { faltanEntradas, pozoTurno, type EntradaPozo, type TurnoPozo } from '../utils/pozoPropinas'

export const COLUMNAS_POZO = 'id,status,pool_total_crc,pool_efectivo_crc,pool_efectivo_usd,pool_barra_crc,pool_barra_electronico_crc,exchange_rate'

/** El pozo de cada turno, por id. Lee las propinas de cada persona solo de los turnos que lo necesitan (los abiertos):
 *  con todos cerrados no hay otra lectura. Rechaza si no se pudo leer: un pozo a medias no se muestra. */
export async function leerPozos(turnos: readonly TurnoPozo[]): Promise<Map<string, number>> {
  const ids = turnos.filter(faltanEntradas).map(t => t.id)
  const porTurno = new Map<string, EntradaPozo[]>()
  if (ids.length > 0) {
    const { data, error } = await supabase.from('tip_entries')
      .select('session_id,covered_role,tip_amount_crc,tip_amount_usd,employees(role)').in('session_id', ids)
    if (error) throw new Error(error.message)
    for (const e of (data ?? []) as unknown as Array<Omit<EntradaPozo, 'rol'> & { session_id: string; employees: { role: string } | null }>) {
      porTurno.set(e.session_id, [...(porTurno.get(e.session_id) ?? []), { ...e, rol: e.employees?.role ?? null }])
    }
  }
  return new Map(turnos.map(t => [t.id, pozoTurno(t, porTurno.get(t.id) ?? [])]))
}
