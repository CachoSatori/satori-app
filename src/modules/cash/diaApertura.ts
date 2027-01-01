// Qué días se pueden abrir en la Caja Diaria (incidente del 31-dic). SOLO LECTURA, función pura, por local.
//
// Además de hoy se puede abrir la de AYER si ayer no tiene Caja Diaria ni cierre completo, a cualquier hora del día
// siguiente. Ningún otro día. Cuando ayer quedó sin caja se PREGUNTA: la app nunca elige sola la de hoy.
import type { CashCierreDia, CashSession } from '../../shared/types/database'
import type { RelojCaja } from '../../shared/utils/jornada'
import { filasDelLocal } from './fechaPendiente'

export interface DiasApertura {
  /** Ayer quedó sin caja: hay que preguntar cuál se abre. */
  preguntar: boolean
  /** Los días que se pueden abrir, en el orden en que se ofrecen (de madrugada, ayer primero). */
  abribles: string[]
  /** La Caja Diaria de hoy, si ya existe (abierta o cerrada). */
  cajaDeHoy: CashSession | null
}

export function diasApertura(p: {
  reloj: RelojCaja
  local: string
  sessions: readonly CashSession[]
  /** null = no se pudieron leer: se ofrece ayer igual y lo decide la base al abrir (abrirCajaDiaria). */
  cierres: readonly CashCierreDia[] | null | undefined
}): DiasApertura {
  const { hoy, ayer, madrugada } = p.reloj
  const cajas = filasDelLocal(p.sessions, p.local)
  const cajaDeHoy = cajas.find(s => s.session_date === hoy) ?? null
  const ayerTieneCaja = cajas.some(s => s.session_date === ayer)
  const ayerCerrado = filasDelLocal(p.cierres ?? [], p.local).some(c => c.session_date === ayer && c.tipo === 'completo')
  const preguntar = !ayerTieneCaja && !ayerCerrado
  const abribles = [...(preguntar ? [ayer] : []), ...(cajaDeHoy ? [] : [hoy])]
  if (!madrugada) abribles.reverse()
  return { preguntar, abribles, cajaDeHoy }
}
