import { supabase } from './supabase'
import { dateCR } from '../utils'
import { monthRangeBounds } from '../utils/dateRange'
import type { DiasMap } from '../types/ventas'
import { ventasDelRango } from '../../modules/ventas/ventasFuente'
import { totalesDelDia } from '../../modules/ventas/totalesVentas'

export interface FinanceAccount {
  id: string
  code: string | null
  name: string
  parent_id: string | null
  section: string | null      // 'income' | 'cogs' | 'expenses'
  sort: number
  is_leaf: boolean
}
export interface FinanceCell { account_id: string; year: number; month: number; amount: number }

export async function getFinanceAccounts(): Promise<FinanceAccount[]> {
  const { data, error } = await supabase
    .from('finance_accounts')
    .select('*')
    .order('sort')
  if (error) throw new Error(error.message)
  return (data ?? []) as FinanceAccount[]
}

export async function getFinanceBudget(year: number): Promise<FinanceCell[]> {
  const { data, error } = await supabase
    .from('finance_budget')
    .select('account_id, year, month, amount')
    .eq('year', year)
  if (error) throw new Error(error.message)
  return (data ?? []) as FinanceCell[]
}

export async function getFinanceActuals(year: number): Promise<FinanceCell[]> {
  // Suma de reales por cuenta/mes (puede haber varias filas por cuenta/mes)
  const { data, error } = await supabase
    .from('finance_actuals')
    .select('account_id, year, month, amount')
    .eq('year', year)
  if (error) throw new Error(error.message)
  const agg: Record<string, FinanceCell> = {}
  for (const r of (data ?? []) as FinanceCell[]) {
    const k = `${r.account_id}|${r.month}`
    if (!agg[k]) agg[k] = { account_id: r.account_id, year, month: r.month, amount: 0 }
    agg[k].amount += Number(r.amount) || 0
  }
  return Object.values(agg)
}

export async function upsertActual(a: { account_id: string; year: number; month: number; amount: number; note?: string; source?: string }): Promise<void> {
  const { error } = await supabase
    .from('finance_actuals')
    .insert({ ...a, source: a.source ?? 'manual' })
  if (error) throw new Error(error.message)
}

// ── REAL automático desde datos vivos de la app (Fase 2C.3 v2) ───
// Mapea lo que YA registra Satori a las cuentas del P&L:
//   Ventas Salón/Delivery ← PoS (16-nov: nunca más el xls)  ·  egresos de Caja → cuentas del P&L por SUBCATEGORÍA.
const norm = (s: string) => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

// Subcategoría de Caja → cuenta del P&L. Devuelve null para EXCLUIR (ej. propinas pass-through).
// `desc` (la nota) solo participa para la categoría única "Delivery" (06-11) — el resto de las
// reglas sigue mirando únicamente la subcategoría, para no reclasificar históricos.
function mapCashToAccount(type: string, subcat: string, desc = ''): string | null {
  const s = norm(subcat)
  // Ajustes de caja (ej. ajuste de apertura) → no son gasto real del negocio
  if (/ajuste/.test(s)) return null
  // Propinas por tarjeta/SINPE: el cliente las pagó y se entregan al staff → NO es gasto del P&L
  if (/\btips?\b|propina/.test(s)) return null
  // Delivery cobrado por medio electrónico (SINPE/Lafise/Bitcoin) = pass-through:
  // el cliente ya pagó, la caja sólo retira efectivo para el repartidor → NO es gasto del P&L.
  // (Pendiente aparte: recategorizar el histórico viejo "delivery x sinpe → operativo 7100".)
  if (/delivery.*(sinpe|lafise|bitcoin)/.test(s)) return null
  // Categoría única "Delivery" (06-11): el detalle viene en la NOTA. Electrónico =
  // pass-through (el cliente ya pagó); si no, repartidor en efectivo → a7100.
  // Los delivery históricos tienen account_id explícito y no pasan por acá.
  if (s === 'delivery') {
    return /(sinpe|lafise|bitcoin|tarjeta|datafono)/.test(norm(desc)) ? null : 'a7100'
  }
  // Por palabra clave de subcategoría (lo que calza claro)
  if (/music|musico/.test(s))                 return 'a7500'                    // Música y entretenimiento
  if (/\bgas\b/.test(s))                       return 'a7780'                    // Gas
  if (/agua|water/.test(s))                    return 'a7760'                    // Agua
  if (/electric|\bluz\b|power/.test(s))        return 'a7770'                    // Electricidad
  if (/internet|telefon/.test(s))              return 'a7750'                    // Teléfono/Internet
  if (/segurid|extintor|\bpest\b|nova/.test(s))return 'a7200'                    // Seguridad/Pest
  if (/mantenim|repair/.test(s))               return 'repairs_and_maintenance'  // Mantenimiento
  if (/libreria|papeler|oficina|encomien|envio|stationery/.test(s)) return 'a7890' // Oficina/Librería
  if (/limpiez|cleaning/.test(s))              return 'a7130'                    // Limpieza
  if (/decora/.test(s))                        return 'a7140'                    // Decoración
  if (/empaque|desechab/.test(s))              return 'a7121'                    // Empaques/Desechables
  if (/vajilla|glassware|\bchina\b/.test(s))   return 'a7110'                    // Vajilla
  if (/aguinaldo/.test(s))                     return 'aguinaldos'
  if (/\bccss\b/.test(s))                       return 'a6600'
  if (/\bins\b|riesgo/.test(s))                 return 'a6610'
  if (/alquiler|rent/.test(s))                 return 'a8100'                    // Alquiler
  if (/impuesto/.test(s))                      return 'impuestos_municipales'
  if (/legal|abogad/.test(s))                  return 'legal_and_professional_fees'
  if (/maquinaria|herramient|\bequipo\b/.test(s)) return 'maquinaria_y_equipo'
  if (/banco|bank|comision/.test(s))           return 'bank_charges'
  if (/publicid|advertis|promo|marketing/.test(s)) return 'a7300'
  if (/licor/.test(s))                         return 'a5330'                    // Licor
  if (/cerveza|beer/.test(s))                  return 'a5340'                    // Cerveza
  if (/vino|wine/.test(s))                     return 'a5350'                    // Vino
  if (/gaseosa|soda|jugo|cafe|bebida/.test(s)) return 'a5321'                    // Soft drinks
  if (/adelanto|salario|planilla|sueldo|\bstaff\b/.test(s)) return 'a6200'       // Salarios
  // Fallback por tipo de movimiento
  switch (type) {
    case 'egreso_mercaderia': return 'a5200'           // Food Costs
    case 'egreso_operativo':  return 'a7120'           // Insumos operativos (catch-all)
    case 'egreso_personal':   return 'a6200'           // Staff Wages
    // egreso_socios: retiros/distribución de socios = equity, NO gasto del P&L.
    // "Consumos Dueños" (costo de producto) lo carga el contador a mano vía
    // finance_actuals; no se alimenta automáticamente desde caja.
    case 'egreso_socios':     return null
    default:                  return null
  }
}

// Subcategoría de un INGRESO de caja → cuenta de ingreso del P&L.
// Solo ingresos reales: aceite/reciclaje/otros. Excluye explícitamente las
// ventas en efectivo (ya entran por el POS, evitar doble conteo) y el
// "Ingreso de cambio" (float, no es venta).
function mapCashIncomeToAccount(subcat: string): string | null {
  const s = norm(subcat)
  if (/venta(s)? efectivo|ingreso de cambio|cambio/.test(s)) return null
  if (/aceite|reciclaj|otros ingreso|chatarra|reembolso/.test(s)) return 'otros_ingresos'
  return null
}

/** Σ salón y delivery por mes (1–12) de los días del PoS. PURA. */
export function ingresosPorMes(dias: DiasMap): Record<number, { salon: number; delivery: number }> {
  const out: Record<number, { salon: number; delivery: number }> = {}
  for (const [fecha, dia] of Object.entries(dias)) {
    const m = Number(fecha.slice(5, 7))
    const t = totalesDelDia(dia)
    const acc = (out[m] ??= { salon: 0, delivery: 0 })
    acc.salon += t.salon
    acc.delivery += t.delivery
  }
  return out
}

interface MovimientoReal { id: string; movement_type: string; subcategory: string; description: string | null; amount_crc: number; status: string; created_at: string; account_id: string | null }

/** Igual que PAGINA_MOVIMIENTOS de `cash.ts` (ahí está el porqué): por debajo del `max_rows` de todos los proyectos. */
const PAGINA = 500

/**
 * TODOS los movimientos de Caja del año de Costa Rica (del 1-ene 00:00 al 1-ene siguiente 00:00, CR), de a páginas: PostgREST
 * corta en `max_rows` sin avisar. Mismo patrón que `leerTodosLosMovimientos` (`cash.ts`): orden con desempate único por `id`, y
 * si falla una página falla todo (nunca un total parcial). Si entra un movimiento mientras se lee, las páginas se corren y
 * una fila puede venir dos veces: se cuenta una sola, por `id`.
 */
async function leerCajaDelAnio(year: number): Promise<MovimientoReal[]> {
  const desdeTs = monthRangeBounds(`${year}-01`).startTs, hastaTs = monthRangeBounds(`${year}-12`).endExclusiveTs
  const filas = new Map<string, MovimientoReal>()
  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await supabase.from('cash_movements')
      .select('id, movement_type, subcategory, description, amount_crc, status, created_at, account_id')
      .gte('created_at', desdeTs).lt('created_at', hastaTs)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(desde, desde + PAGINA - 1)
    if (error) throw new Error(error.message)
    const lote = (data ?? []) as MovimientoReal[]
    for (const m of lote) filas.set(m.id, m)
    if (lote.length < PAGINA) return [...filas.values()]
    if (desde > 200_000) throw new Error('getLiveActuals: el paginado superó 200.000 filas — abortado por seguridad')
  }
}

export async function getLiveActuals(year: number): Promise<FinanceCell[]> {
  const from = `${year}-01-01`, to = `${year}-12-31`
  const [ventasRes, movimientos] = await Promise.all([
    // Ventas del año, del PoS (días CR de factura). Si el PoS falla, el P&L entero falla: mejor
    // un error que un año sin ingresos que parece real.
    ventasDelRango(from, to),
    // Lo mismo con Caja: sin sus egresos, la utilidad saldría inflada y parecería real.
    leerCajaDelAnio(year),
  ])

  const cells: Record<string, FinanceCell> = {}
  const add = (account_id: string, month: number, amount: number) => {
    if (!amount) return
    const k = `${account_id}|${month}`
    if (!cells[k]) cells[k] = { account_id, year, month, amount: 0 }
    cells[k].amount += amount
  }

  // Ingresos: salón + delivery por mes, con la MISMA suma que el módulo Ventas (`getDayStats`):
  // el delivery de un mesero va a delivery y la venta de salón cobrada con login de caja va a salón.
  for (const [m, t] of Object.entries(ingresosPorMes(ventasRes.dias))) {
    add('ventas_salon', Number(m), t.salon)
    add('ventas_delivery', Number(m), t.delivery)
  }

  // Movimientos de Caja → cuentas del P&L
  for (const m of movimientos) {
    if (m.status === 'rechazado') continue
    // Mes en hora LOCAL CR (dateCR) — no slice UTC — para que un gasto de noche del
    // último día del mes caiga en el mes CR correcto. Si el timestamp es inválido,
    // dateCR devuelve '' → salteamos la fila para no atribuirla a un mes falso.
    const fechaCR = dateCR(m.created_at)
    if (!fechaCR) continue
    const month = Number(fechaCR.slice(5, 7))
    const amount = Number(m.amount_crc) || 0
    const type = String(m.movement_type)

    // Cuenta contable explícita → manda sobre cualquier mapeo (FIX 4)
    if (m.account_id) { add(m.account_id, month, amount); continue }

    if (type.startsWith('egreso')) {
      const acc = mapCashToAccount(type, m.subcategory, m.description ?? '')
      if (acc) add(acc, month, amount)          // null = excluido (propinas, retiros socios)
    } else if (type === 'ingreso') {
      // Ingresos de caja SELECTOS al P&L (aceite/reciclaje/otros). Ventas
      // efectivo e "Ingreso de cambio" quedan excluidos para no duplicar.
      const acc = mapCashIncomeToAccount(m.subcategory)
      if (acc) add(acc, month, amount)
    }
    // traspaso / ajuste → fuera del P&L
  }

  return Object.values(cells)
}
