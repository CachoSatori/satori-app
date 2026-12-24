/**
 * Club → Resultados: «¿el Club trae gente y deja plata?», en una frase. Puro (sin base ni reloj): junta lo que ya calculan
 * `club_tablero_mes` (la gente y la plata de las mismas mesas) y `club_reporte_mes` (quién la mandó). Nada se estima acá: lo que la base no da, se dice.
 *
 * QUÉ ES CADA NÚMERO
 *  · La frase habla solo de la gente TRAÍDA (anfitriones y equipo): N personas y ₡X de las MISMAS facturas (`mesas` del Tablero, mig
 *    315), cada una una sola vez. Los socios van aparte (`lineaSocios`): muchos ya venían, «trajeron» no les corresponde.
 *  · N = la gente de esas mesas según el PoS. Es gente ATRIBUIDA; no dice que sin el Club no habrían venido.
 *  · X = venta COBRADA (venta neta − regalía), «después de descuentos»: el descuento ya está en el precio cobrado, no se resta otra vez.
 *    NO resta los créditos que ganaron los anfitriones: se dicen al lado (`faltaContar`) y en el costo por cada ₡100 (`costoPor100`).
 *  · Los orígenes (anfitriones, equipo, socios, canjes) suman todo el Club: una mesa es de uno solo.
 *  · `faltaContar` = lo que la frase no cuenta: créditos ganados, mesas sin factura cerrada y facturas con 10 o 15 % sin registrar.
 *    Nunca se afirma que «están todas».
 *  · «Gente con tarjeta o cupón» = toda la que anotó la caja (`kpis.personas` del reporte), midan o no midan su factura: por eso no es N.
 */
import type { MesasClub, OrigenMesas, ReporteMes, TableroMes } from '../../shared/api/club'
import type { ResumenBanda } from '../../shared/api/descuentos'
import { crcTxt } from './tableroFormato'

const num = (n: number, dec = 0) => Number(n ?? 0).toLocaleString('de-DE', { maximumFractionDigits: dec })
export const numeroTxt = (n: number) => num(n)
const plural = (n: number, uno: string, varios: string) => `${num(n)} ${n === 1 ? uno : varios}`

// ── Meses ────────────────────────────────────────────────────────────────────
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
/** «diciembre»; con el año si no es el de `mesHoy`: «diciembre de 2025». */
export function mesPalabra(mes: string, mesHoy: string): string {
  const [a, m] = mes.split('-')
  return `${MESES[Number(m) - 1]}${a === mesHoy.slice(0, 4) ? '' : ` de ${a}`}`
}
export function mesAnterior(mes: string): string {
  const [a, m] = mes.split('-').map(Number)
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`
}
/** El mes en curso y los 11 anteriores, para el selector: «Diciembre 2026». */
export function mesesParaElegir(mesHoy: string, cuantos = 12): Array<{ mes: string; etiqueta: string }> {
  const out: Array<{ mes: string; etiqueta: string }> = []
  for (let mes = mesHoy, i = 0; i < cuantos; i++, mes = mesAnterior(mes)) {
    const p = MESES[Number(mes.slice(5)) - 1]
    out.push({ mes, etiqueta: `${p[0].toUpperCase()}${p.slice(1)} ${mes.slice(0, 4)}` })
  }
  return out
}

// ── La gente ─────────────────────────────────────────────────────────────────
/** Personas que la caja anotó a quien las mandó, con tarjeta o cupón (anfitriones y equipo). */
export const gente = (rep: ReporteMes): number => rep.kpis.personas

export interface Origen { clave: keyof MesasClub['por_origen']; etiqueta: string; personas: number; venta_crc: number }
const ORIGENES: Array<[Origen['clave'], string]> = [
  ['anfitriones', 'Anfitriones (referentes y concierges)'], ['equipo', 'Equipo Satori'],
  ['socios', 'Socios y quienes vinieron con ellos'], ['canjes', 'Canje de créditos'],
]
/** De quién es cada mesa del Club. La suma es SIEMPRE el total (lo cuidan la batería 315 y la prueba). Los canjes, solo si hubo. */
export const origenes = (m: MesasClub): Origen[] =>
  ORIGENES.map(([clave, etiqueta]) => ({ clave, etiqueta, ...m.por_origen[clave] })).filter(o => o.clave !== 'canjes' || o.facturas > 0)
    .map(({ clave, etiqueta, personas, venta_crc }) => ({ clave, etiqueta, personas, venta_crc }))

/** La gente traída: anfitriones y equipo. Es lo único que cuenta la frase. */
export function traida(m: MesasClub): OrigenMesas {
  const { anfitriones: a, equipo: e } = m.por_origen
  return { facturas: a.facturas + e.facturas, personas: a.personas + e.personas, venta_crc: a.venta_crc + e.venta_crc }
}

/** Contra el mes anterior. Con el mes en curso no se compara: se dice cuántas fueron en todo el anterior. */
export function contraAnterior(rep: ReporteMes, parcial: boolean, mesHoy: string): { tono: 'bien' | 'mal' | 'igual'; texto: string } | null {
  const antes = rep.kpis.anterior.personas
  if (antes === 0) return null
  const nombre = mesPalabra(mesAnterior(rep.mes), mesHoy)
  if (parcial) return { tono: 'igual', texto: `En todo ${nombre} fueron ${num(antes)}` }
  const d = gente(rep) - antes
  if (d === 0) return { tono: 'igual', texto: `Igual que en ${nombre}` }
  return d > 0 ? { tono: 'bien', texto: `▲ ${num(d)} más que en ${nombre}` } : { tono: 'mal', texto: `▼ ${num(-d)} menos que en ${nombre}` }
}

// ── La plata ─────────────────────────────────────────────────────────────────
/**
 * Lo que costó todo el Club por cada ₡100 cobrados, contando los créditos CUANDO SE GANAN (`pasivo.emitidos`; el equipo no gana). Los
 * canjes salen de esa cuenta: son créditos que ya se contaron al ganarse. `alUsarse` = la tasa del Tablero, que los cuenta recién
 * cuando se usan; null si en el mes no se ganó ninguno. El descuento es el estimado del Tablero.
 */
export function costoPor100(t: TableroMes): { valor: string | null; alUsarse: string | null; motivo: string | null } {
  const k = t.plata, ganados = t.pasivo.emitidos.crc
  if (k.tasa_efectiva_pct == null || k.venta_respaldada_crc <= 0) return { valor: null, alUsarse: null, motivo: 'sin mesas cobradas para comparar' }
  if (ganados <= 0) return { valor: `₡${num(k.tasa_efectiva_pct, 1)}`, alUsarse: null, motivo: null }
  const con = (100 * (k.costo_total_crc - k.canjes_crc + ganados)) / k.venta_respaldada_crc
  return { valor: `₡${num(con, 1)}`, alUsarse: `₡${num(k.tasa_efectiva_pct, 1)}`, motivo: null }
}

// ── La frase ─────────────────────────────────────────────────────────────────
export interface Trozo { t: string; fuerte?: boolean }
/** ¿No hubo nada del Club en el mes? (ni gente anotada, ni mesas, medidas o sin medir, ni visitas de socios). */
export const mesVacio = (rep: ReporteMes, tab: TableroMes | null): boolean =>
  gente(rep) === 0 && (tab?.mesas?.facturas ?? 0) === 0 && (tab?.mesas?.sin_medir.mesas ?? 0) === 0 && (rep.socios?.visitas ?? 0) === 0

/**
 * La gente que trajeron anfitriones y equipo, y lo que dejó: de las mismas mesas. Si no se puede medir (la plata no se pudo leer, el PoS
 * no tiene facturas o ninguna de esas mesas cruzó) dice solo la gente que anotó la caja, con otras palabras: no es el mismo número.
 */
export function frase(rep: ReporteMes, tab: TableroMes | null, mesHoy: string): Trozo[] {
  const mes = mesPalabra(rep.mes, mesHoy)
  const m = tab?.mesas
  const t = m && !tab.pos_sin_datos ? traida(m) : null
  if (t && t.facturas > 0) {
    return [{ t: `En ${mes}, anfitriones y equipo trajeron ` }, { t: plural(t.personas, 'persona', 'personas'), fuerte: true },
      { t: t.personas === 1 ? ', que dejó ' : ', que dejaron ' }, { t: crcTxt(t.venta_crc), fuerte: true }, { t: ' después de descuentos.' }]
  }
  const n = gente(rep)
  const out: Trozo[] = n > 0
    ? [{ t: `En ${mes} la caja anotó ` }, { t: plural(n, 'persona', 'personas'), fuerte: true }, { t: ' con tarjeta o cupón.' }]
    : [{ t: `En ${mes} nadie llegó con tarjeta o cupón.` }]
  if (!m || (n === 0 && !tab.pos_sin_datos)) return out
  return [...out, { t: tab.pos_sin_datos ? ' La plata no se puede medir: el PoS no tiene facturas de este local en el mes.'
    : ' La plata todavía no se puede medir: ninguna de esas mesas tiene su factura cerrada.' }]
}
export const fraseTxt = (tr: Trozo[]) => tr.map(x => x.t).join('')

/** La segunda línea: los socios y, si hubo, quienes vinieron a usar créditos. null = ninguno medido. */
export function lineaSocios(tab: TableroMes | null): string | null {
  const m = tab?.mesas
  if (!m || tab.pos_sin_datos) return null
  const de = (que: string, o: OrigenMesas) => (o.facturas > 0 ? [`${que}: ${plural(o.personas, 'persona', 'personas')} y ${crcTxt(o.venta_crc)}`] : [])
  const partes = [...de('los socios y quienes vinieron con ellos', m.por_origen.socios), ...de('quienes vinieron a usar créditos', m.por_origen.canjes)]
  return partes.length ? `Aparte, ${partes.join('; ')}.` : null
}

/** Facturas con el descuento de la tarjeta (10 %) o del socio (15 %) que nadie registró: pueden ser del Club, y no están en la frase. */
export const sinRegistrarClub = (bandas: ResumenBanda[]): number =>
  bandas.filter(b => b.banda === '10' || b.banda === '15').reduce((s, b) => s + Number(b.sin_registrar), 0)

export interface Falta { clave: 'creditos' | 'mesas' | 'descuentos'; texto: string; revisar?: boolean }
/** Lo que la frase NO cuenta, dicho debajo. `bandas` = `pos_descuentos_resumen` (undefined = leyendo, null = no se pudo). */
export function faltaContar(tab: TableroMes | null, bandas: ResumenBanda[] | null | undefined): Falta[] {
  const m = tab?.mesas
  if (!m || tab.pos_sin_datos) return []
  const out: Falta[] = []
  const ganados = tab.pasivo.emitidos.crc
  if (ganados > 0) {
    out.push({ clave: 'creditos', texto: traida(m).facturas > 0 ? `No resta ${crcTxt(ganados)} en créditos que ganaron los anfitriones: se pagan si los usan.`
      : `Los anfitriones ganaron ${crcTxt(ganados)} en créditos: se pagan si los usan.` })
  }
  const { mesas, personas } = m.sin_medir
  if (mesas > 0) out.push({ clave: 'mesas', texto: `${mesas === 1 ? 'Quedó' : 'Quedaron'} sin medir ${plural(mesas, 'mesa', 'mesas')} (${plural(personas, 'persona', 'personas')}): la factura se anuló, no apareció o la caja todavía no cerró.` })
  // mientras cuenta, la línea ya está: no aparece después corriendo lo de abajo, ni parece que no falta nada
  if (bandas === undefined) out.push({ clave: 'descuentos', texto: 'Contando las facturas con descuento sin registrar…' })
  else if (bandas === null) out.push({ clave: 'descuentos', texto: 'No se pudo contar cuántas facturas con 10 o 15 % de descuento quedaron sin registrar.', revisar: true })
  else {
    const n = sinRegistrarClub(bandas)
    if (n > 0) out.push({ clave: 'descuentos', texto: `${plural(n, 'factura', 'facturas')} con 10 o 15 % de descuento que nadie registró: ${n === 1 ? 'puede' : 'pueden'} ser del Club.`, revisar: true })
  }
  return out
}
/** El canje baja lo cobrado solo si la caja lo cargó como regalía en el PoS: si no, esa parte sigue adentro. */
export function avisoCanjes(t: TableroMes): string | null {
  if (t.plata.canjes_crc <= t.regalia.en_canjes_crc) return null
  return 'Hay canjes que el PoS no tiene como regalía: esa parte sigue contada en lo cobrado.'
}

// ── PoS atrasado ─────────────────────────────────────────────────────────────
/** El agente lee el PoS cada 75 segundos (cada 5 minutos de madrugada): una hora sin señal es que algo pasa. */
export const POS_ATRASADO_MS = 60 * 60_000
const HORA: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Costa_Rica' }
export const horaCR = (iso: string) => new Date(iso).toLocaleTimeString('es-CR', HORA)
const diaCR = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Costa_Rica' })
/** null = al día, o el local nunca tuvo PoS (eso lo dice «el PoS no tiene facturas»). */
export function posAtrasado(ultimoPollAt: string | null, ahora: Date): string | null {
  const t = ultimoPollAt === null ? NaN : Date.parse(ultimoPollAt)
  if (!Number.isFinite(t) || ahora.getTime() - t <= POS_ATRASADO_MS) return null
  const d = new Date(t)
  const dia = diaCR(d) === diaCR(ahora) ? '' : `el ${Number(diaCR(d).slice(8))} de ${MESES[Number(diaCR(d).slice(5, 7)) - 1]} a `
  return `El PoS no manda datos desde ${dia}las ${horaCR(d.toISOString())}. La gente está al día; la plata puede estar atrasada.`
}

// ── Salud ────────────────────────────────────────────────────────────────────
/** Metas del diseño aprobado (24-dic). */
export const METAS = { descuentos: 80, vuelven: 25, cupones: 30, anfitriones: 15 } as const
export interface Salud { clave: keyof typeof METAS; nombre: string; pct: number | null; meta: number; texto: string }
const pct = (parte: number, total: number) => Math.min(100, Math.round((100 * parte) / total))

/**
 * Los cuatro números para mirar cada semana. `bandas` = `pos_descuentos_resumen` (undefined = leyendo, null = no se pudo);
 * cuentan los de 10, 15 y 30 %, los que la caja puede registrar. `anfitriones` = inscriptos activos hoy.
 */
export function salud(rep: ReporteMes, bandas: ResumenBanda[] | null | undefined, anfitriones: number | null): Salud[] {
  const k = rep.kpis
  const propias = (bandas ?? []).filter(b => b.banda !== 'otro')
  const conDesc = propias.reduce((s, b) => s + Number(b.tickets), 0)
  const registrados = conDesc - propias.reduce((s, b) => s + Number(b.sin_registrar), 0)
  return [
    { clave: 'descuentos', nombre: 'Descuentos del PoS registrados', meta: METAS.descuentos, pct: conDesc > 0 ? pct(registrados, conDesc) : null,
      texto: bandas === undefined ? 'Leyendo…' : bandas === null ? 'No se pudo leer.'
        : conDesc === 0 ? 'Ninguna factura con descuento este mes.'
        : `${num(registrados)} de ${plural(conDesc, 'factura', 'facturas')} con descuento dicen de quién fue.` },
    { clave: 'vuelven', nombre: 'Socios que volvieron antes de 45 días', meta: METAS.vuelven, pct: null, texto: 'Todavía no se mide.' },
    { clave: 'cupones', nombre: 'Cupones usados', meta: METAS.cupones, pct: k.cupones_generados > 0 ? pct(k.cupones_usados, k.cupones_generados) : null,
      texto: k.cupones_generados > 0 ? `En el mes: ${plural(k.cupones_generados, 'pedido', 'pedidos')} y ${plural(k.cupones_usados, 'usado', 'usados')}.`
        : 'Nadie pidió un cupón este mes.' },
    { clave: 'anfitriones', nombre: 'Anfitriones que trajeron gente', meta: METAS.anfitriones,
      pct: anfitriones ? pct(k.referentes_con_visitas, anfitriones) : null,
      texto: anfitriones ? `${num(k.referentes_con_visitas)} de ${num(anfitriones)} inscriptos hoy, sin contar al equipo.`
        : `${plural(k.referentes_con_visitas, 'anfitrión trajo', 'anfitriones trajeron')} gente; no se pudo contar a los inscriptos.` },
  ]
}
/** Facturas de 10, 15 y 30 % que nadie registró (lo mismo que cuenta el aviso de Caja). */
export const descuentosSinRegistrar = (bandas: ResumenBanda[]): number =>
  bandas.filter(b => b.banda !== 'otro').reduce((s, b) => s + Number(b.sin_registrar), 0)
