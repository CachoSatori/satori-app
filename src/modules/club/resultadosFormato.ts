/**
 * Club → Resultados: «¿el Club trae gente y deja plata?», en una frase. Puro (sin base ni reloj): junta lo que ya calculan
 * `club_tablero_mes` (la gente y la plata de las mismas mesas) y `club_reporte_mes` (quién la mandó). Nada se estima acá: lo que la base no da, se dice.
 *
 * QUÉ ES CADA NÚMERO
 *  · La frase (N personas, ₡X) sale de `mesas` del Tablero (mig 315): las DOS cifras son de las mismas facturas, las que cruzan con
 *    un registro del Club (tarjeta, cupón, socio o canje), cada una una sola vez.
 *  · N = la gente de esas mesas según el PoS. Es gente ATRIBUIDA; no dice que sin el Club no habrían venido.
 *  · X = venta COBRADA (venta neta − regalía). El descuento ya está en el precio cobrado y el canje va como regalía: NO se le resta
 *    otra vez el costo del Club.
 *  · Los orígenes (anfitriones, equipo, socios, canjes) suman el total de la frase: una mesa es de uno solo.
 *  · Lo registrado sin factura cerrada no está en N ni en X: se dice al lado (`loQueFalta`).
 *  · «Gente con tarjeta o cupón» = lo que anotó la caja (`kpis.personas` del reporte), midan o no midan su factura: por eso no es N.
 */
import type { MesasClub, ReporteMes, TableroMes } from '../../shared/api/club'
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
/** De quién es cada mesa de la frase. La suma es SIEMPRE el total (lo cuidan la batería 315 y la prueba). Los canjes, solo si hubo. */
export const origenes = (m: MesasClub): Origen[] =>
  ORIGENES.map(([clave, etiqueta]) => ({ clave, etiqueta, ...m.por_origen[clave] })).filter(o => o.clave !== 'canjes' || o.facturas > 0)
    .map(({ clave, etiqueta, personas, venta_crc }) => ({ clave, etiqueta, personas, venta_crc }))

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
/** «₡14,7», o por qué no se puede decir. */
export function costoPor100(t: TableroMes): { valor: string | null; motivo: string | null } {
  if (t.plata.tasa_efectiva_pct == null) return { valor: null, motivo: 'sin mesas cobradas para comparar' }
  return { valor: `₡${num(t.plata.tasa_efectiva_pct, 1)}`, motivo: null }
}

// ── La frase ─────────────────────────────────────────────────────────────────
export interface Trozo { t: string; fuerte?: boolean }
/** ¿No hubo nada del Club en el mes? (ni gente anotada, ni mesas, medidas o sin medir, ni visitas de socios). */
export const mesVacio = (rep: ReporteMes, tab: TableroMes | null): boolean =>
  gente(rep) === 0 && (tab?.mesas?.facturas ?? 0) === 0 && (tab?.mesas?.sin_medir.mesas ?? 0) === 0 && (rep.socios?.visitas ?? 0) === 0

/**
 * La gente y la plata, de las mismas mesas. Sin plata (no se pudo leer, el PoS no tiene facturas o ninguna mesa cruzó) dice solo la
 * gente que anotó la caja, con otras palabras: no es el mismo número.
 */
export function frase(rep: ReporteMes, tab: TableroMes | null, mesHoy: string): Trozo[] {
  const mes = mesPalabra(rep.mes, mesHoy)
  const m = tab?.mesas
  if (tab && m && !tab.pos_sin_datos && m.facturas > 0) {
    return [{ t: `En ${mes} el Club trajo ` }, { t: plural(m.personas, 'persona', 'personas'), fuerte: true }, { t: ' y dejó ' },
      { t: crcTxt(m.venta_crc), fuerte: true }, { t: ' después de descuentos y premios.' }]
  }
  const n = gente(rep)
  const out: Trozo[] = n > 0
    ? [{ t: `En ${mes} la caja anotó ` }, { t: plural(n, 'persona', 'personas'), fuerte: true }, { t: ' con tarjeta o cupón.' }]
    : [{ t: `En ${mes} nadie llegó con tarjeta o cupón.` }]
  if (!m) return out
  return [...out, { t: tab?.pos_sin_datos ? ' La plata no se puede medir: el PoS no tiene facturas de este local en el mes.'
    : ' La plata todavía no se puede medir: ninguna mesa del Club tiene su factura cerrada.' }]
}
export const fraseTxt = (tr: Trozo[]) => tr.map(x => x.t).join('')

/** Lo que la frase NO incluye, dicho al lado. null = la frase no trae plata, o el mes no tuvo mesas. */
export function loQueFalta(tab: TableroMes | null): string | null {
  const m = tab?.mesas
  if (!tab || !m || tab.pos_sin_datos || m.facturas + m.sin_medir.mesas === 0) return null
  const { mesas, personas } = m.sin_medir
  if (mesas === 0) return 'Están todas las mesas que registró la caja: ninguna quedó sin medir.'
  return `Aparte, ${plural(mesas, 'mesa', 'mesas')} (${plural(personas, 'persona', 'personas')}) ${mesas === 1 ? 'quedó' : 'quedaron'} sin medir: `
    + 'la factura se anuló, no apareció en el PoS o la caja todavía no cerró.'
}
/** El canje baja «lo que dejó» solo si la caja lo cargó como regalía en el PoS: si no, esa parte sigue adentro. */
export function avisoCanjes(t: TableroMes): string | null {
  if (t.plata.canjes_crc <= t.regalia.en_canjes_crc) return null
  return 'Hay canjes que el PoS no tiene como regalía: esa parte sigue contada en lo que dejó.'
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
