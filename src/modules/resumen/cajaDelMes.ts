// La Caja de UN mes para el Reporte mensual: las mismas filas, la misma cuenta y los mismos avisos que Movimientos y Caja → Resumen
// (`diaDelMovimiento` y `periodoCaja.ts`, regla R58), sin bajar toda la historia. SOLO LECTURA y sin copia guardada: si algo no se
// lee entero, rechaza; nunca un total parcial.
import { supabase } from '../../shared/api/supabase'
import { applyPendingCash } from '../../shared/api/cash'
import { pendingOps } from '../../shared/offline/outbox'
import { monthRangeBounds } from '../../shared/utils/dateRange'
import type { CashMovement, CreditApplication } from '../../shared/types/database'
import { SUBCAT_AJUSTE_CIERRE, SUBCAT_VENTAS_CIERRE } from '../cash/cierrePozo'
import { sumaEnEgresos } from '../cash/egresoPeriodo'
import { filasDelLocal, LOCAL_CAJA } from '../cash/fechaPendiente'
import {
  agrupar, AVISO_VENTAS_SIN_PROPINAS, avisosCierresCorridos, categoriaDe, conVentasSinPropinas, cubiertoConSaldoAFavor, cuentaPeriodo,
  noSuman, pendientesDe, QUE_ES_RESULTADO,
} from '../cash/periodoCaja'
import { aplicarReemplazos, leerTodosLosReemplazos } from '../cash/reemplazoPago'
import { diaDelMovimiento } from '../cash/supplierCredits'

export interface CajaMes {
  cuenta: ReturnType<typeof cuentaPeriodo>
  pendientes: ReturnType<typeof pendientesDe>
  /** Egresos por categoría, de mayor a menor. */
  egresos: ReturnType<typeof agrupar>
  noSuman: ReturnType<typeof noSuman>
  saldoAFavor: number
  /** Qué es «Resultado», cierres sellados en otro mes y propinas restadas dos veces: los mismos textos que Caja → Resumen. */
  avisos: string[]
}

interface Turno { id: string; session_date: string; location_id: string }
type Respuesta = PromiseLike<{ data: unknown; error: { message: string } | null; count: number | null }>

const COLUMNAS = 'id,session_id,created_at,movement_type,amount_crc,amount_usd,status,description,subcategory,location_id'
/** ≤ `max_rows` de PostgREST del proyecto más chico. Si el servidor devuelve menos, se sigue desde donde quedó. */
const PAGINA = 500
const IDS_POR_PEDIDO = 100

/** Todas las filas, página por página, contra el total que dice la base: si no coincide, vino cortado o cambió a mitad de lectura. */
async function leerTodo<T extends { id: string }>(pagina: (desde: number, hasta: number) => Respuesta): Promise<T[]> {
  const filas = new Map<string, T>()
  for (let desde = 0; ;) {
    const { data, error, count } = await pagina(desde, desde + PAGINA - 1)
    if (error) throw new Error(error.message)
    const lote = (data ?? []) as T[]
    for (const f of lote) filas.set(f.id, f)
    desde += lote.length
    if (count !== null && desde === count && filas.size === count) return [...filas.values()]
    if (count === null || lote.length === 0 || desde >= count) throw new Error('Caja del mes: la lectura vino incompleta')
  }
}

const enTandas = async <T>(ids: string[], leer: (tanda: string[]) => Promise<T[]>): Promise<T[]> => {
  const tandas = Array.from({ length: Math.ceil(ids.length / IDS_POR_PEDIDO) }, (_, i) => ids.slice(i * IDS_POR_PEDIDO, (i + 1) * IDS_POR_PEDIDO))
  return (await Promise.all(tandas.map(leer))).flat()
}

const movimientos = () => supabase.from('cash_movements').select(COLUMNAS, { count: 'exact' })
const movimientosPor = (col: 'id' | 'session_id', ids: string[]) => enTandas(ids, t =>
  leerTodo<CashMovement>((a, b) => movimientos().in(col, t).order('id').range(a, b)))
const turnos = () => supabase.from('cash_sessions').select('id,session_date,location_id', { count: 'exact' })

export async function leerCajaDelMes(ym: string): Promise<CajaMes> {
  const mes = monthRangeBounds(ym)
  const delMes = filasDelLocal(await leerTodo<Turno>((a, b) =>
    turnos().gte('session_date', mes.start).lt('session_date', mes.endExclusive).order('id').range(a, b)), LOCAL_CAJA)
  // Lo que este aparato todavía no subió, y los cambios de pago sin terminar: Movimientos los aplica, así que hacen falta sus filas.
  const reemplazos = leerTodosLosReemplazos()
  const sueltos = [...new Set([...reemplazos.flatMap(r => [r.viejo, r.nuevo]), ...(await pendingOps().catch(() => []))
    .filter(o => o.table === 'cash_movements' && o.op === 'update').map(o => (o.payload as { match: { id: string } }).match.id)])]
  const [registrados, deCierres, deTurnos, deSueltos, aplicaciones] = await Promise.all([
    leerTodo<CashMovement>((a, b) => movimientos().gte('created_at', mes.startTs).lt('created_at', mes.endExclusiveTs).order('id').range(a, b)),
    // Los cierres de días de este mes, aunque se hayan sellado en otro: para decirlo.
    leerTodo<CashMovement>((a, b) => movimientos().in('subcategory', [SUBCAT_VENTAS_CIERRE, SUBCAT_AJUSTE_CIERRE]).like('description', `%${ym}-%`).order('id').range(a, b)),
    movimientosPor('session_id', delMes.map(t => t.id)),
    movimientosPor('id', sueltos),
    leerTodo<CreditApplication>((a, b) => supabase.from('credit_applications')
      .select('id,applied_to_movement_id,amount_applied,reversed', { count: 'exact' }).order('id').range(a, b)),
  ])
  const unicas = [...new Map([...registrados, ...deCierres, ...deTurnos, ...deSueltos].map(m => [m.id, m])).values()]
  const filas = filasDelLocal(aplicarReemplazos(await applyPendingCash(unicas), reemplazos), LOCAL_CAJA)

  // Un pago registrado este mes puede ser de un turno de otro: manda la fecha del turno.
  const porId = new Map(delMes.map(t => [t.id, t]))
  const faltan = [...new Set(filas.map(m => m.session_id).filter((s): s is string => !!s && !porId.has(s)))]
  const otros = await enTandas(faltan, t => leerTodo<Turno>((a, b) => turnos().in('id', t).order('id').range(a, b)))
  for (const t of filasDelLocal(otros, LOCAL_CAJA)) porId.set(t.id, t)

  const conMes = filas.map(m => ({ m, mes: diaDelMovimiento(m, porId).slice(0, 7) }))
  const movs = conMes.filter(f => f.mes === ym).map(f => f.m)
  return {
    cuenta: cuentaPeriodo(movs), pendientes: pendientesDe(movs), egresos: agrupar(movs.filter(sumaEnEgresos), categoriaDe),
    noSuman: noSuman(movs), saldoAFavor: cubiertoConSaldoAFavor(movs, aplicaciones),
    avisos: [QUE_ES_RESULTADO, ...avisosCierresCorridos(conMes, ym).map(a => a.texto), ...(conVentasSinPropinas(movs) ? [AVISO_VENTAS_SIN_PROPINAS] : [])],
  }
}
