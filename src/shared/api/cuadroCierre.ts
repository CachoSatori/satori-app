// ¿Cuadró la caja? Lo que dejó guardado el Cierre del día (decisión del dueño, 24-dic), para el Inicio y el Resumen diario.
// SOLO LECTURA: no recalcula nada. Los colones salen de `cash_cierres_dia.diferencia_crc`; los dólares no tienen columna y
// salen del «Ajuste de cierre» que escribió ese mismo cierre, como en su cartel (CashCierre). Mismas tolerancias y textos.
// Un dato que falta se dice: nunca «Cuadró» por no saber. Si una lectura falla, rechaza.
import { supabase } from './supabase'
import { LOCAL_CAJA } from '../../modules/cash/fechaPendiente'
import { overShortEstado } from '../../modules/cash/cierreStats'
import { SUBCAT_AJUSTE_CIERRE } from '../../modules/cash/cierrePozo'
import { resumenDiferencia, textoDiferencia, type TonoDiferencia } from '../../modules/cash/textoDiferencia'

export interface FilaCierre { session_date: string; tipo: string; diferencia_crc: number | null; ajuste_tipo: string | null }
export interface FilaAjuste { movement_type: string; amount_usd: number | null }
export interface Cuadro {
  fecha: string
  /** «Cuadró», «Faltaron ₡1.200», «Sobraron ₡800 y $ 2,00», «Sin dato». */
  titular: string
  /** La otra moneda cuando va en sentido contrario, o qué dato falta. */
  detalle: string | null
  tono: TonoDiferencia | null
}

export function cuadroDelCierre(c: FilaCierre, ajustes: readonly FilaAjuste[]): Cuadro {
  const { session_date: fecha, diferencia_crc: crc } = c
  if (crc === null || crc === undefined) return { fecha, titular: 'Sin dato', detalle: 'el cierre no guardó la diferencia', tono: null }
  const usd = ajustes.reduce((s, a) => s + (a.movement_type === 'ingreso' ? 1 : -1) * (a.amount_usd || 0), 0)
  // Colones bien y el cierre guardó un ajuste: fue por dólares, y su movimiento ya no está.
  if (usd === 0 && c.ajuste_tipo && overShortEstado(crc) === 'cuadro') {
    const falta = c.ajuste_tipo === 'Faltante'
    return { fecha, titular: falta ? 'Faltaron dólares' : 'Sobraron dólares', detalle: 'el monto ya no está en Movimientos', tono: falta ? 'laca' : 'oro' }
  }
  const r = resumenDiferencia(crc, usd === 0 ? null : usd, true)
  if (r.estado === 'cuadra') return { fecha, titular: 'Cuadró', detalle: null, tono: r.tono }
  const contraria = [textoDiferencia(crc, 'crc', true), textoDiferencia(usd, 'usd', true)].find(t => t.estado !== 'cuadra' && t.estado !== r.estado)
  return { fecha, titular: r.titular, detalle: contraria ? contraria.titular.toLowerCase() : null, tono: r.tono }
}

const COLUMNAS = 'session_date,tipo,diferencia_crc,ajuste_tipo'
const LOCAL = 'location_id' as 'id'   // mig 091: la columna está en la base y no en los tipos generados
const cierres = () => supabase.from('cash_cierres_dia').select(COLUMNAS).eq(LOCAL, LOCAL_CAJA)

async function conAjustes(c: FilaCierre): Promise<Cuadro> {
  const { data, error } = await supabase.from('cash_movements').select('movement_type,amount_usd').eq(LOCAL, LOCAL_CAJA)
    .eq('subcategory', SUBCAT_AJUSTE_CIERRE).like('description', `${SUBCAT_AJUSTE_CIERRE} ${c.session_date}%`)
  if (error) throw new Error(error.message)
  return cuadroDelCierre(c, (data ?? []) as FilaAjuste[])
}

/** El último día cerrado, por la fecha del cierre y no por la hora en que se selló. `null` = no hay ninguno. */
export async function leerUltimoCierre(hoy: string): Promise<Cuadro | null> {
  const { data, error } = await cierres().eq('tipo', 'completo').lte('session_date', hoy).order('session_date', { ascending: false }).limit(1)
  if (error) throw new Error(error.message)
  const c = ((data ?? []) as FilaCierre[])[0]
  return c ? conAjustes(c) : null
}

/** El cierre de un día: `mediodia` = falta cerrar la noche; `null` = no se cerró (o se deshizo). */
export async function leerCierreDe(fecha: string): Promise<Cuadro | 'mediodia' | null> {
  const { data, error } = await cierres().eq('session_date', fecha)
  if (error) throw new Error(error.message)
  const filas = (data ?? []) as FilaCierre[]
  const completo = filas.find(c => c.tipo === 'completo')
  return completo ? conAjustes(completo) : filas.length > 0 ? 'mediodia' : null
}
