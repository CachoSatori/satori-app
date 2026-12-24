// La Caja de UN día para el Resumen diario: las mismas filas y la misma cuenta que Movimientos (`diaDelMovimiento` y
// `periodoCaja.ts`, regla R58), sin bajar toda la historia. SOLO LECTURA y sin copia guardada: si algo no se lee, rechaza.
import { supabase } from '../../shared/api/supabase'
import { applyPendingCash } from '../../shared/api/cash'
import { pendingOps } from '../../shared/offline/outbox'
import { dateCR } from '../../shared/utils'
import type { CashMovement } from '../../shared/types/database'
import { restarDias } from '../ventas/ventasFuente'
import { fechaOperativa, SUBCAT_AJUSTE_CIERRE, SUBCAT_VENTAS_CIERRE } from '../cash/cierrePozo'
import { filasDelLocal, LOCAL_CAJA } from '../cash/fechaPendiente'
import { cuentaPeriodo } from '../cash/periodoCaja'
import { aplicarReemplazos, leerTodosLosReemplazos } from '../cash/reemplazoPago'
import { diaDelMovimiento } from '../cash/supplierCredits'

export interface TurnoDia { id: string; status: string; cajero_name: string | null; session_date: string }
export interface CajaDia {
  turnos: TurnoDia[]
  movimientos: number
  cuenta: ReturnType<typeof cuentaPeriodo>
  /** El cierre de este día se selló otro día (pasada la medianoche): sus ventas cuentan allá. */
  selladoEl: string | null
  /** Cierres de otros días sellados en este: sus ventas cuentan acá. */
  cierresDeOtroDia: string[]
}

const COLUMNAS = 'id,session_id,created_at,movement_type,amount_crc,amount_usd,status,description,subcategory,location_id'
const DE_CIERRE = [SUBCAT_VENTAS_CIERRE, SUBCAT_AJUSTE_CIERRE]
/** Un día tiene unas decenas de filas. Si llega al tope pudo venir cortado: se rechaza, no se suma a medias. */
const TOPE = 500

const movimientos = () => supabase.from('cash_movements').select(COLUMNAS)
async function leer<T>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const { data, error } = await q
  if (error) throw new Error(error.message)
  const filas = (data ?? []) as T[]
  if (filas.length >= TOPE) throw new Error('Caja del día: demasiadas filas')
  return filas
}
const turnosPor = (col: 'session_date' | 'id', valores: string[]) =>
  leer<TurnoDia>(supabase.from('cash_sessions').select('id,status,cajero_name,session_date,location_id').in(col, valores)
    .order('created_at', { ascending: false }).limit(TOPE))

export async function leerCajaDelDia(fecha: string): Promise<CajaDia> {
  const turnos = filasDelLocal(await turnosPor('session_date', [fecha]), LOCAL_CAJA)
  // Lo que este aparato todavía no subió, y los cambios de pago sin terminar: Movimientos los aplica, así que hacen falta sus filas.
  const reemplazos = leerTodosLosReemplazos()
  const sueltos = [...reemplazos.flatMap(r => [r.viejo, r.nuevo]), ...(await pendingOps().catch(() => []))
    .filter(o => o.table === 'cash_movements' && o.op === 'update').map(o => (o.payload as { match: { id: string } }).match.id)]
  const partes = await Promise.all([
    leer<CashMovement>(movimientos().gte('created_at', `${fecha}T06:00:00Z`).lt('created_at', `${restarDias(fecha, -1)}T06:00:00Z`).limit(TOPE)),   // el día de Costa Rica
    leer<CashMovement>(movimientos().in('subcategory', DE_CIERRE).like('description', `%${fecha}%`).limit(TOPE)),
    ...(turnos.length > 0 ? [leer<CashMovement>(movimientos().in('session_id', turnos.map(t => t.id)).limit(TOPE))] : []),
    ...(sueltos.length > 0 ? [leer<CashMovement>(movimientos().in('id', [...new Set(sueltos)]).limit(TOPE))] : []),
  ])
  const unicas = [...new Map(partes.flat().map(m => [m.id, m])).values()]
  const filas = filasDelLocal(aplicarReemplazos(await applyPendingCash(unicas), reemplazos), LOCAL_CAJA)

  // Un pago registrado hoy puede ser de un turno de otro día: manda la fecha del turno.
  const porId = new Map(turnos.map(t => [t.id, t]))
  const faltan = [...new Set(filas.map(m => m.session_id).filter((s): s is string => !!s && !porId.has(s)))]
  if (faltan.length > 0) for (const t of await turnosPor('id', faltan)) porId.set(t.id, t)

  const delDia = filas.filter(m => diaDelMovimiento(m, porId) === fecha)
  const deCierre = filas.filter(m => DE_CIERRE.includes(m.subcategory))
  const operativa = (m: CashMovement) => fechaOperativa(m, new Map())
  return {
    turnos, movimientos: delDia.length, cuenta: cuentaPeriodo(delDia),
    selladoEl: deCierre.filter(m => operativa(m) === fecha).map(m => dateCR(m.created_at)).find(f => f !== fecha) ?? null,
    cierresDeOtroDia: [...new Set(deCierre.filter(m => dateCR(m.created_at) === fecha).map(operativa))].filter(f => f !== fecha).sort(),
  }
}
