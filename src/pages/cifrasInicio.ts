/**
 * Los números del Inicio. Venta y Propinas: los de hoy y, mientras hoy no tenga datos, los del último día que sí los tiene
 * (22-dic: las primeras facturas entran cerca de las 13:00 y toda la mañana salían vacíos). SOLO LECTURA.
 * Las cuentas son las que ya había: venta = `totalesDelDia` (PoS); pozo de un turno = `pozoTurno` (lo guardado al cerrar o, si
 * está abierto, lo cargado hasta ahora con la electrónica de cada salonero). Un día = todos sus turnos, hoy y los anteriores con la misma función.
 * Caja (24-dic, dueño): no es un saldo; dice si cuadró el último cierre (`cuadroCierre.ts`).
 */
import { supabase } from '../shared/api/supabase'
import { COLUMNAS_POZO, leerPozos } from '../shared/api/pozoPropinas'
import type { TurnoPozo } from '../shared/utils/pozoPropinas'
import { restarDias, ventasDelRango } from '../modules/ventas/ventasFuente'
import { totalesDelDia } from '../modules/ventas/totalesVentas'
import type { DiasMap } from '../shared/types/ventas'
import type { Cuadro } from '../shared/api/cuadroCierre'

export type Cifra = 'venta' | 'propinasDia'

export interface TurnoPropinas extends TurnoPozo { session_date: string; shift_type: string }
export const COLUMNAS_TURNO = `session_date,shift_type,${COLUMNAS_POZO}`

export interface DiaPropinas { pozo: number; turnos: number; abierto: string | null }
/** `pozos`: el de cada turno, por id (`leerPozos`). */
export function diaPropinas(turnos: readonly TurnoPropinas[], pozos: ReadonlyMap<string, number>): DiaPropinas {
  return { pozo: turnos.reduce((s, t) => s + (pozos.get(t.id) ?? 0), 0), turnos: turnos.length,
           abierto: turnos.find(t => t.status === 'open')?.shift_type ?? null }
}
// «Tiene datos»: hay un monto, o el día ya se cerró. Un turno recién abierto y en cero todavía no dice nada.
export const hayPropinas = (d: DiaPropinas) => d.pozo > 0 || (d.turnos > 0 && d.abierto === null)

/** Cuántas personas cobraron propina en esos turnos (una persona en dos turnos cuenta una vez). Rechaza si no se pudo leer. */
export async function personasConPropina(turnos: readonly TurnoPropinas[]): Promise<number> {
  const cerrados = turnos.filter(t => t.status === 'closed').map(t => t.id)
  if (cerrados.length === 0) return 0
  const { data, error } = await supabase.from('tip_entries').select('employee_id,payout_crc').in('session_id', cerrados)
  if (error) throw new Error(error.message)
  return new Set(((data ?? []) as { employee_id: string; payout_crc: number | null }[]).filter(e => (e.payout_crc ?? 0) > 0).map(e => e.employee_id)).size
}

/** El último día con datos de cada número. `null` = no se encontró ninguno. `fallo` = no se pudo leer. */
export interface Pasado {
  venta?: { fecha: string; neta: number; pax: number } | 'fallo' | null
  propinasDia?: { fecha: string; dia: DiaPropinas; personas: number } | 'fallo' | null
}

/** Cuántos días para atrás se busca la venta si el mes ya leído no la trae (el 1.° del mes, o sin meta cargada). */
const DIAS_ATRAS = 7

function ultimaVenta(dias: DiasMap, hoy: string) {
  const fecha = Object.keys(dias).filter(f => f < hoy && totalesDelDia(dias[f]).ventaNeta > 0).sort().at(-1)
  if (!fecha) return null
  const t = totalesDelDia(dias[fecha])
  return { fecha, neta: t.ventaNeta, pax: t.pax }
}
/** Los turnos por día, del más nuevo al más viejo. */
function porDia<T extends { session_date: string }>(turnos: readonly T[]): Array<[string, T[]]> {
  const m = new Map<string, T[]>()
  for (const t of turnos) m.set(t.session_date, [...(m.get(t.session_date) ?? []), t])
  return [...m].sort(([a], [b]) => (a < b ? 1 : -1))
}
/** Alcanza para los últimos días con sus dos o tres turnos. */
const TURNOS = 8

/**
 * Lee solo lo que a hoy le falta. La venta sale del mes que el Inicio ya leyó para la meta (`mes`); si ahí no hay, de los
 * últimos 7 días. Propinas: los últimos turnos y sus renglones. Cada número falla por su cuenta.
 */
export async function leerPasado(hoy: string, faltan: readonly Cifra[], mes: DiasMap | null): Promise<Pasado> {
  const salida: Pasado = {}
  const con = async <K extends Cifra>(k: K, leer: () => Promise<Pasado[K]>) => {
    if (!faltan.includes(k)) return
    try { salida[k] = await leer() } catch { salida[k] = 'fallo' as Pasado[K] }
  }
  await Promise.all([
    con('venta', async () => (mes && ultimaVenta(mes, hoy))
      ?? ultimaVenta((await ventasDelRango(restarDias(hoy, DIAS_ATRAS), restarDias(hoy, 1))).dias, hoy)),
    con('propinasDia', async () => {
      const { data, error } = await supabase.from('tip_sessions').select(COLUMNAS_TURNO).lt('session_date', hoy)
        .order('session_date', { ascending: false }).limit(TURNOS)
      if (error) throw new Error(error.message)
      for (const [fecha, turnos] of porDia((data ?? []) as unknown as TurnoPropinas[])) {
        const dia = diaPropinas(turnos, await leerPozos(turnos))
        if (hayPropinas(dia)) return { fecha, dia, personas: await personasConPropina(turnos) }
      }
      return null
    }),
  ])
  return salida
}

const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
/** «de ayer», «del lun 21»; de otro mes, «del lun 30 nov». */
export function deQueDia(fecha: string, hoy: string): string {
  if (fecha === restarDias(hoy, 1)) return 'de ayer'
  const [y, m, d] = fecha.split('-').map(Number)
  return `del ${DIAS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d}${fecha.slice(0, 7) === hoy.slice(0, 7) ? '' : ` ${MESES[m - 1]}`}`
}

const cerrados = (n: number) => (n === 1 ? 'Turno cerrado' : 'Turnos cerrados')
export function textoPropinas(d: DiaPropinas, personas: number): string {
  if (d.abierto !== null) return `Abierto · ${d.abierto}`
  return `${d.turnos === 1 ? 'Cerrado' : cerrados(d.turnos)} · ${personas} ${personas === 1 ? 'persona' : 'personas'}`
}
/** La tarjeta «Caja»: si cuadró el último cierre, de qué día es y qué falta cerrar. */
export function tarjetaCaja(c: Cuadro | null, abierto: boolean, hoy: string): { titulo: string; valor: string; sub: string } {
  const hoyAbierto = abierto ? 'hoy abierto' : ''
  const unir = (...x: string[]) => x.filter(Boolean).join(' · ')
  if (!c) return { titulo: 'Caja', valor: '—', sub: unir('Sin ningún cierre', hoyAbierto) }
  return { titulo: `Caja ${c.fecha === hoy ? 'de hoy' : deQueDia(c.fecha, hoy)}`, valor: c.titular.replaceAll('$ ', '$\u00a0'),   // el monto no se parte en dos renglones
           sub: unir('Último cierre', c.detalle ?? '', c.fecha < restarDias(hoy, 1) ? 'ayer sin cierre' : '', hoyAbierto) }
}
