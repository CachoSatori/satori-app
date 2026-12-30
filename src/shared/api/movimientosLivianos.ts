// Movimientos de Caja para las pantallas que NO son Caja (Bandeja, Finanzas e Inicio): solo las filas y columnas que usan,
// en vez de toda la historia (`getAllCashMovements`, que sigue siendo la de Caja y Cierre). SOLO LECTURA.
//
// Dan lo mismo que filtrar `getAllCashMovements()`: misma ventana de días, mismo orden, mismo paginado y la misma cola sin
// sincronizar encima. Lo prueba `movimientosLivianos.test.ts`, contra las dos lecturas y con las URL que salen de verdad.
import { supabase } from './supabase'
import { applyPendingCash } from './cash'
import { cachedFetch } from '../offline/cache'
import { pendingOps } from '../offline/outbox'
import type { CashMovement } from '../types/database'

type Columna = keyof CashMovement
/** Una fila que trae solo las columnas pedidas: usar otra no compila. */
export type Movimiento<C extends Columna> = Pick<CashMovement, C | 'id' | 'created_at' | '_pending'>

const PAGINA = 500          // ≤ al `max_rows` de PostgREST (ver `getAllCashMovements`)
const VENTANA_DIAS = 1000   // la de `getAllCashMovements`
const TANDA_IDS = 100       // la URL no aguanta miles de ids
const TANDA_DIAS = 15

const consulta = (columnas: string, desde: string) =>
  supabase.from('cash_movements').select(columnas).gte('created_at', `${desde}T00:00:00Z`)
type Consulta = ReturnType<typeof consulta>

function tandas<T>(xs: readonly T[], n: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n))
  return out
}

/** Todas las filas de un filtro, paginadas con el desempate por `id` (sin él, el paginado saltea y repite). */
async function paginar(columnas: string, filtro: (q: Consulta) => Consulta): Promise<CashMovement[]> {
  const inicio = new Date()
  inicio.setDate(inicio.getDate() - VENTANA_DIAS)
  const desdeDia = inicio.toISOString().slice(0, 10)
  const filas: CashMovement[] = []
  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await filtro(consulta(columnas, desdeDia))
      .order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(desde, desde + PAGINA - 1)
    if (error) throw new Error(error.message)
    const lote = (data ?? []) as unknown as CashMovement[]
    filas.push(...lote)
    if (lote.length < PAGINA) return filas
  }
}

const porIds = (ids: readonly string[]) => tandas(ids, TANDA_IDS).map(t => (q: Consulta) => q.in('id', t))

/** Junta varias consultas sin repetir filas y en el orden de `getAllCashMovements` (fecha y id, de lo nuevo a lo viejo). */
async function leer(columnas: readonly Columna[], filtros: ((q: Consulta) => Consulta)[]): Promise<CashMovement[]> {
  // Una edición sin sincronizar puede hacer que una fila que la base no devuelve ahora sí entre (p. ej. vuelve a
  // «pendiente»): esas filas se piden por id para que la cola tenga sobre qué aplicarse.
  const ops = await pendingOps().catch(() => [])
  const editados = ops.filter(o => o.table === 'cash_movements' && o.op === 'update')
    .map(o => (o.payload as { match: { id: string } }).match.id)
  const cols = [...new Set<string>(['id', 'created_at', ...columnas])].join(',')
  const partes = await Promise.all([...filtros, ...porIds([...new Set(editados)])].map(f => paginar(cols, f)))
  if (partes.length === 1) return partes[0]
  const unicas = new Map(partes.flat().map(m => [m.id, m]))
  const clave = (m: CashMovement) => `${m.created_at}|${m.id}`
  return [...unicas.values()].sort((a, b) => (clave(a) < clave(b) ? 1 : clave(a) > clave(b) ? -1 : 0))
}

/** Bandeja: lo pendiente de pago, para proponer con cuál concilia un comprobante. */
export type MovimientoPendiente = Movimiento<'amount_crc' | 'supplier_name' | 'status'>
export async function getMovimientosPendientes(): Promise<MovimientoPendiente[]> {
  const filas = await cachedFetch('cash:pendientes', () =>
    leer(['amount_crc', 'supplier_name', 'status'], [q => q.eq('status', 'pendiente')]))
  return (await applyPendingCash(filas)).filter(m => m.status === 'pendiente')
}

/** Finanzas: los movimientos que tienen una factura enlazada. */
export type MovimientoConFactura = Movimiento<
  'supplier_name' | 'description' | 'amount_crc' | 'method' | 'status' | 'factura_verified_by' | 'factura_verified_at'>
export async function getMovimientosPorId(ids: readonly string[]): Promise<MovimientoConFactura[]> {
  const pedidos = new Set(ids)
  if (pedidos.size === 0) return []
  const filas = await cachedFetch('cash:con-factura', () => leer(
    ['supplier_name', 'description', 'amount_crc', 'method', 'status', 'factura_verified_by', 'factura_verified_at'],
    porIds([...pedidos])))
  return (await applyPendingCash(filas)).filter(m => pedidos.has(m.id))
}

const diaMas1 = (f: string) => new Date(Date.parse(`${f}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

/**
 * Inicio (días sin cierre): todo movimiento cuya fecha operativa (`fechaOperativa`, cierrePozo.ts) PUEDE ser uno de `dias`.
 * Esa fecha sale de la descripción, del turno o del día CR en que se registró: se piden los tres casos. Puede traer de más
 * (la cuenta vuelve a filtrar), nunca de menos. Sin copia guardada: si no se lee, el Inicio dice «sin comprobar».
 */
export async function getMovimientosDeDias(
  dias: readonly string[], turnos: readonly { id: string; session_date: string }[],
): Promise<CashMovement[]> {
  if (dias.length === 0) return applyPendingCash([])
  const filtros = tandas(dias, TANDA_DIAS).map(tanda => {
    const ids = turnos.filter(t => tanda.includes(t.session_date)).map(t => t.id)
    const o = [
      ...(ids.length > 0 ? [`session_id.in.(${ids.join(',')})`] : []),
      ...tanda.flatMap(f => [
        `and(created_at.gte.${f}T06:00:00Z,created_at.lt.${diaMas1(f)}T06:00:00Z)`,   // el día de Costa Rica (UTC−6 fijo)
        `description.like.%${f}%`,
      ]),
    ].join(',')
    return (q: Consulta) => q.or(o)
  })
  return applyPendingCash(await leer(
    ['session_id', 'movement_type', 'amount_crc', 'amount_usd', 'description', 'subcategory', 'method', 'caja_origen', 'status'],
    filtros))
}
