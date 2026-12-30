// 339 · Qué toca contar hoy, para la tablet. La regla la decide la base: la lista para contar trae, en `no_tocan`, lo que no toca en la fecha de conteo
// de hoy y en la que sigue (la tablet puede quedar sin señal). Acá solo se busca la del conteo de hoy y se cuenta igual que el cierre
// (`_inv_cierre_resumen`, 338). Sin `no_tocan` (base vieja, o nadie cargó reglas) toca todo y las pantallas son las de siempre. Puro, sin red ni DOM.
import type { CatalogoConteo, LugarConteo, ProductoConteo, ValorLinea } from './conteoLogica'

/** Hoy no toca. `nunca`: no se cuenta ningún día. `proxima`: la próxima fecha de conteo en que toca. */
export interface NoToca { nunca: boolean; proxima: string | null }
export interface NoTocanFecha { fecha: string; productos: ({ id: string } & NoToca)[] }

const FECHA = /^\d{4}-\d{2}-\d{2}$/
const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {})
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : [])
const fechaDe = (x: unknown): string | null => (typeof x === 'string' && FECHA.test(x) ? x : null)

/** Lista blanca: fecha, id, nunca y próxima. Si no viene (o viene ilegible), `undefined`: toca todo. */
export function parsearNoTocan(x: unknown): NoTocanFecha[] | undefined {
  const fechas = arr(x).flatMap(f => {
    const fecha = fechaDe(obj(f).fecha)
    return fecha ? [{ fecha, productos: arr(obj(f).productos).map(obj).flatMap(p => (typeof p.id === 'string' && p.id ? [{ id: p.id, nunca: p.nunca === true, proxima: fechaDe(p.proxima) }] : [])) }] : []
  }).sort((a, b) => a.fecha.localeCompare(b.fecha))
  return fechas.length > 0 ? fechas : undefined
}

// ── Sin señal: qué conteo es hoy ────────────────────────────────────────────────────────────────────────────────────
const DIA = 86_400_000
const masDias = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DIA).toISOString().slice(0, 10)
/** La fecha de conteo de un día (AAAA-MM-DD): `_inv_conteo_fecha` de la base (244), el último lunes o día 1. Solo para una lista guardada; con señal manda la base. */
export function fechaDeConteo(dia: string): string {
  const lunes = masDias(dia, -((new Date(`${dia}T00:00:00Z`).getUTCDay() + 6) % 7)), primero = `${dia.slice(0, 8)}01`
  return lunes > primero ? lunes : primero
}
/** «Hoy» para una lista guardada. Si al guardarla la fecha del aparato no era la que dijo la base, el reloj está mal: se corrige lo mínimo para que coincidan.
 *  Nunca antes del día que ya dijo la base. */
export function hoyDelAparato(hoyBase: string, guardadoEn: string | undefined, ahora: Date, diaCR: (d: Date) => string): string {
  const g = Date.parse(guardadoEn ?? '')
  let corre = 0
  if (Number.isFinite(g) && FECHA.test(hoyBase)) {
    const desde = Date.parse(`${hoyBase}T06:00:00Z`), hasta = desde + DIA - 1000      // ese día en Costa Rica (UTC-6, sin cambio de hora)
    corre = g < desde ? desde - g : g > hasta ? hasta - g : 0
  }
  const hoy = diaCR(new Date(ahora.getTime() + corre))
  return hoy > hoyBase ? hoy : hoyBase
}
/**
 * Una lista guardada, leída sin señal. Si ya empezó otro conteo, es la de ese: su fecha, abierta ese día y el siguiente (como la base), y sin nada de lo
 * contado en el anterior. Si estaba cerrada porque el área no arrancó, sigue cerrada: cuándo arranca solo lo sabe la base.
 */
export function alConteoDeHoy(c: CatalogoConteo, hoy: string): CatalogoConteo {
  const fecha = fechaDeConteo(hoy)
  if (fecha <= c.fecha_conteo) return c
  const sinArrancar = !c.abierta && c.hoy <= masDias(c.fecha_conteo, 1)
  return { ...c, hoy, fecha_conteo: fecha, abierta: !sinArrancar && hoy <= masDias(fecha, 1), lugares: c.lugares.map(l => ({ ...l, envio: null })) }
}

/** Cada producto con su marca de esa fecha. Se rehace siempre desde `no_tocan`: la marca nunca se lee de lo guardado. */
export function marcar(c: CatalogoConteo, fecha: string | null): CatalogoConteo {
  const { fecha_que_toca: _antes, ...resto } = c
  void _antes
  const no = new Map((fecha ? c.no_tocan?.find(f => f.fecha === fecha)?.productos : undefined)?.map(p => [p.id, { nunca: p.nunca, proxima: p.proxima }]) ?? [])
  return { ...resto, ...(fecha ? { fecha_que_toca: fecha } : {}),
    lugares: c.lugares.map(l => ({ ...l, productos: l.productos.map(p => { const s = sinMarca(p), m = no.get(p.id); return m ? { ...s, no_toca: m } : s }) })) }
}
/** Lo que toca en la fecha de conteo de la lista. Si la base no mandó esa fecha (la lista guardada es más vieja), no se sabe: se pide todo. */
export const conLoQueToca = (c: CatalogoConteo): CatalogoConteo =>
  (c.no_tocan ? marcar(c, c.no_tocan.some(f => f.fecha === c.fecha_conteo) ? c.fecha_conteo : null) : c)

/** Lo pedido a recontar se cuenta toque o no: va sin marca. */
export function sinMarca(p: ProductoConteo): ProductoConteo {
  if (!p.no_toca) return p
  const { no_toca: _fuera, ...resto } = p
  void _fuera
  return resto
}

export const toca = (p: ProductoConteo): boolean => !p.no_toca
type Valores = Readonly<Record<string, ValorLinea>>
/** ¿Entra en la cuenta del lugar? Lo mismo que `pide` en la base: toca; o no tocaba y tiene número o lo pidieron recontar. Lo que no se cuenta, nunca. */
const entra = (l: LugarConteo, p: ProductoConteo, valores: Valores): boolean => !p.no_toca
  || !p.no_toca.nunca && ((valores[p.id]?.cantidad ?? null) !== null || l.envio?.pedido?.tapados.includes(p.id) === true)
export const enCuenta = (l: LugarConteo, valores: Valores): ProductoConteo[] => l.productos.filter(p => entra(l, p, valores))
export const totalDe = (l: LugarConteo, valores: Valores): number => enCuenta(l, valores).length

/** Los productos de un lugar para la pantalla, cada grupo en el orden de siempre. `sobran`: ya no se cuentan y tienen número (se tecleó antes): se ven, para no perderlo. */
export function gruposDe(l: LugarConteo, conNumero: (id: string) => boolean): { tocan: ProductoConteo[]; otroDia: ProductoConteo[]; sobran: ProductoConteo[]; nunca: ProductoConteo[] } {
  const nunca = l.productos.filter(p => p.no_toca?.nunca)
  return { tocan: l.productos.filter(toca), otroDia: l.productos.filter(p => p.no_toca && !p.no_toca.nunca),
    sobran: nunca.filter(p => conNumero(p.id)), nunca: nunca.filter(p => !conNumero(p.id)) }
}

// ── Textos ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const enFrase = (iso: string, largo: (iso: string) => string): string => { const t = largo(iso); return t.charAt(0).toLowerCase() + t.slice(1) }
/** «Hoy no se cuentan 12: tocan el viernes 1 de enero». Con dos fechas, cuántos en cada una. */
export function textoOtroDia(productos: readonly ProductoConteo[], largo: (iso: string) => string, prefijo = 'Hoy no'): string {
  const n = productos.length
  const porFecha = new Map<string, number>()
  for (const p of productos) if (p.no_toca?.proxima) porFecha.set(p.no_toca.proxima, (porFecha.get(p.no_toca.proxima) ?? 0) + 1)
  const fechas = [...porFecha].sort(([a], [b]) => a.localeCompare(b))
  const toca1 = (k: number) => (k === 1 ? 'toca' : 'tocan')
  const cuando = fechas.length === 0 ? '' : fechas.length === 1 && fechas[0][1] === n ? `: ${toca1(n)} el ${enFrase(fechas[0][0], largo)}`
    : `: ${fechas.map(([f, k]) => `${k} ${toca1(k)} el ${enFrase(f, largo)}`).join(' y ')}`
  return `${prefijo} se ${n === 1 ? 'cuenta' : 'cuentan'} ${n}${cuando}`
}
/** «Conteo del lunes · 63 productos» / «Conteo de fin de mes · 66 productos». Sin total (null), solo qué conteo es. */
export const textoTitulo = (fecha: string, total: number | null): string =>
  `${fecha.endsWith('-01') ? 'Conteo de fin de mes' : 'Conteo del lunes'}${total === null ? '' : ` · ${total === 1 ? '1 producto' : `${total} productos`}`}`
