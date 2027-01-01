// Qué fecha propone «+ Cargar turno» (incidente del 31-dic). Hasta las 06:00 CR, la de AYER si a ayer le falta ESE
// turno (las propinas de la noche se cargan después de medianoche); si no, hoy. Solo propone: la persona la cambia.
import type { TipSession } from '../../shared/types/database'
import type { RelojCaja } from '../../shared/utils/jornada'
import { filasDelLocal, LOCAL_CAJA } from '../cash/fechaPendiente'

export function fechaPropuesta(p: {
  reloj: RelojCaja
  turno: 'AM' | 'PM'
  sessions: readonly TipSession[]
  local?: string
}): string {
  const { hoy, ayer, madrugada } = p.reloj
  if (!madrugada) return hoy
  const yaEsta = filasDelLocal(p.sessions, p.local ?? LOCAL_CAJA).some(s => s.session_date === ayer && s.shift_type === p.turno)
  return yaEsta ? hoy : ayer
}
