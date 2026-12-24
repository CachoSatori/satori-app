/**
 * Club → Resultados: «¿el Club trae gente y deja plata?», en una frase. Puro (sin base ni reloj): junta lo que ya calculan
 * `club_reporte_mes` (la gente) y `club_tablero_mes` (la plata). Nada se estima acá: lo que la base no da, se dice.
 *
 * QUÉ ES CADA NÚMERO
 *  · «Gente que trajo el Club» = personas anotadas en el mes a quien las mandó, con tarjeta o cupón (`kpis.personas`): lo
 *    mismo que «personas referidas» del reporte. Es gente ATRIBUIDA; no dice que sin el Club no habrían venido.
 *  · Sus orígenes son los que la base separa: anfitriones (referentes y concierges) y equipo Satori. Suman el total.
 *    Todavía no da cuántas de esas personas usaron cupón y cuántas tarjeta, ni los invitados de los socios.
 *  · «Lo que dejó» = venta COBRADA de las mesas con socio, cupón o canje (`venta_respaldada_crc`: venta neta − regalía). El
 *    descuento ya está en el precio cobrado y el canje va como regalía: NO se le resta otra vez el costo del Club.
 *  · Ojo: las mesas que llegaron con TARJETA no están en esa venta (la 160 solo cruza socio, cupón y canje). Por eso la
 *    gente y la plata van en dos oraciones y la pantalla dice lo que falta. Atarlas pide una migración (fase 2).
 */
import type { ReporteMes, TableroMes } from '../../shared/api/club'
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
export interface Origen { clave: 'anfitriones' | 'equipo'; etiqueta: string; personas: number }
/** De dónde vino la gente. La suma es SIEMPRE el total de la frase (lo cuida la prueba). */
export function origenes(rep: ReporteMes): Origen[] {
  const equipo = rep.equipo.personas_mes
  return [
    { clave: 'anfitriones', etiqueta: 'Anfitriones (referentes y concierges)', personas: rep.kpis.personas - equipo },
    { clave: 'equipo', etiqueta: 'Equipo Satori', personas: equipo },
  ]
}
/** El total de la frase sale de sus orígenes: no pueden decir cosas distintas. */
export const gente = (rep: ReporteMes): number => origenes(rep).reduce((s, o) => s + o.personas, 0)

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
/** Mesas que llegaron con tarjeta (no con cupón): su venta no está en «lo que dejó». */
export const mesasSinMedir = (rep: ReporteMes): number => Math.max(0, rep.kpis.tarjetas - rep.kpis.cupones_usados)
/**
 * ¿El costo del mes mezcla canjes viejos? El Tablero suma TODOS los canjes con fecha del mes, también los de la página vieja
 * que entraron con la carga inicial (sin factura del PoS). Con esos adentro, «costó ₡X por cada ₡100» no sería cierto.
 */
export const costoMezclado = (t: TableroMes): boolean =>
  t.pasivo.carga_inicial.personas !== 0 || (t.plata.canjes > 0 && t.plata.por_motivo.canje.facturas === 0)

/** «₡14,7», o por qué todavía no se puede decir. */
export function costoPor100(t: TableroMes): { valor: string | null; motivo: string | null } {
  if (costoMezclado(t)) return { valor: null, motivo: 'todavía no se mide en este mes: hay canjes viejos, de antes de la app, sin factura' }
  if (t.plata.tasa_efectiva_pct == null) return { valor: null, motivo: 'sin mesas cobradas para comparar' }
  return { valor: `₡${num(t.plata.tasa_efectiva_pct, 1)}`, motivo: null }
}

// ── La frase ─────────────────────────────────────────────────────────────────
export interface Trozo { t: string; fuerte?: boolean }
/** ¿No hubo nada del Club en el mes? (ni gente, ni mesas con socio, cupón o canje, ni visitas de socios). */
export const mesVacio = (rep: ReporteMes, tab: TableroMes | null): boolean =>
  gente(rep) === 0 && (tab?.plata.facturas_club ?? 0) === 0 && (rep.socios?.visitas ?? 0) === 0

/** `tab` null = la plata no se pudo leer (la pantalla lo dice aparte): la frase dice solo la gente. */
export function frase(rep: ReporteMes, tab: TableroMes | null, mesHoy: string): Trozo[] {
  const mes = mesPalabra(rep.mes, mesHoy)
  const n = gente(rep)
  const out: Trozo[] = n > 0
    ? [{ t: `En ${mes} el Club trajo ` }, { t: plural(n, 'persona', 'personas'), fuerte: true }, { t: '.' }]
    : [{ t: `En ${mes} nadie llegó de parte de un anfitrión.` }]
  if (!tab) return out
  if (tab.pos_sin_datos) return [...out, { t: ' La plata no se puede medir: el PoS no tiene facturas de este local en el mes.' }]
  if (tab.plata.facturas_club === 0) return [...out, { t: ' Cuánta plata dejó todavía no se mide.' }]
  return [...out, { t: ' Las mesas con socio, cupón o canje dejaron ' }, { t: crcTxt(tab.plata.venta_respaldada_crc), fuerte: true },
          { t: ' después de descuentos y premios.' }]
}
export const fraseTxt = (tr: Trozo[]) => tr.map(x => x.t).join('')

/** Lo que la frase NO incluye, dicho al lado. null = no falta nada. */
export function loQueFalta(rep: ReporteMes, tab: TableroMes | null): string | null {
  const sin = mesasSinMedir(rep)
  if (!tab || tab.pos_sin_datos || sin === 0) return null
  const cuantas = plural(sin, 'tarjeta', 'tarjetas')
  return tab.plata.facturas_club === 0
    ? `Llegaron con tarjeta (${cuantas}) y la venta de esas mesas todavía no se suma en ninguna pantalla.`
    : `Lo que gastó la gente que llegó con tarjeta (${cuantas}) todavía no se mide: no está en la plata de arriba.`
}
/** El canje baja «lo que dejó» solo si la caja lo cargó como regalía en el PoS: si no, esa parte sigue adentro. */
export function avisoCanjes(t: TableroMes): string | null {
  if (costoMezclado(t) || t.plata.canjes_crc <= t.regalia.en_canjes_crc) return null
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
