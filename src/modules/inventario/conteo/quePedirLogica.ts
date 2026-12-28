// «Qué pedir» (mig 310): lectura de lo que manda la base y textos. La cuenta la hace TODA la base (`inv_que_pedir`): acá no
// se calcula ninguna cantidad, solo se pasa de unidad (gramos ↔ kilos) y se escribe. Módulo puro.
import { fechaLarga, numeroTexto, subsDeRol } from './conteoLogica'

export type Palabra = 'aproximado' | 'a_ojo' | 'sin_datos'
export type AvisoPedido = 'no_entra' | 'tope_corto' | 'hacia_abajo' | 'tope'

export interface ProveedorPedido {
  id: string; nombre: string; activado: boolean; dias: number[]; demora: number | null
  pide: string | null; llega: string | null; productos: number; facturas: number
  propuesta: number[]; porDia: { dia: number; semanas: number }[]
}
export interface ListaPedidos { hoy: string; semanas: number; proveedores: ProveedorPedido[] }

export interface CuentaPedido {
  comprado28: number; diasCompra28: number; personas28: number; uso: number; variacion: number | null; cubre: number
  colchonDias: number; colchon: number; vidaUtilDias: number | null; tope: number | null; antesDeLlegar: number
  /** `sirve`: lo que hay sin lo que pasaría su vida útil contada desde hoy; `queda`: lo que quedaría al llegar el pedido. */
  hay: number; sirve: number; queda: number; sugerido: number | null
}
/** No alcanza: último día cubierto entero (null = ni el primero) y cuánto falta, en la unidad del producto. */
export interface Faltante { hasta: string | null; falta: number }
export interface ProductoPedido {
  id: string; nombre: string; nombreProveedor: string; unidad: string; factor: number; suelto: boolean
  palabra: Palabra; motivo: string | null; ultima: { fecha: string; cantidad: number } | null
  recientes: { fecha: string; cantidad: number }[]
  /** En presentaciones del proveedor. Solo con palabra «aproximado» y con «Hay». */
  pedir: number | null; rango: [number, number] | null; aviso: AvisoPedido | null; cuenta: CuentaPedido | null
  /** Antes de que llegue el pedido · desde que llega hasta el siguiente, con lo sugerido (también si es 0). */
  antes: Faltante | null; despues: Faltante | null
}
export interface Pedido {
  nombreLocal: string; hoy: string; proveedor: { id: string; nombre: string }; pide: string; llega: string; llegaSiguiente: string
  diasCubre: number; personas: { fecha: string; personas: number }[]; ventasAlDia: boolean; vidaUtilDias: number | null; vinosAfuera: number; deOtro: string[]
  productos: ProductoPedido[]
}

// ── Lectura ──────────────────────────────────────────────────────────────────────────────────────────────────────────
type O = Record<string, unknown>
const o = (v: unknown): O => (v && typeof v === 'object' && !Array.isArray(v) ? v as O : {})
const a = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const s = (v: unknown): string => (typeof v === 'string' ? v : '')
const nn = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
const n = (v: unknown): number => nn(v) ?? 0
const fechaCant = (v: unknown) => ({ fecha: s(o(v).fecha), cantidad: n(o(v).cantidad) })

const faltante = (v: unknown): Faltante | null => (v ? { hasta: s(o(v).hasta) || null, falta: n(o(v).falta) } : null)

export function parsearLista(d: unknown): ListaPedidos {
  return { hoy: s(o(d).hoy), semanas: n(o(d).semanas), proveedores: a(o(d).proveedores).map(x => {
    const p = o(x)
    return { id: s(p.supplier_id), nombre: s(p.nombre), activado: p.activado === true, dias: a(p.dias).map(n), demora: nn(p.demora),
      pide: s(p.pide) || null, llega: s(p.llega) || null, productos: n(p.productos), facturas: n(p.facturas),
      propuesta: a(p.propuesta).map(n), porDia: a(p.por_dia).map(y => ({ dia: n(o(y).dia), semanas: n(o(y).semanas) })) }
  }) }
}

export function parsearPedido(d: unknown): Pedido {
  const r = o(d)
  return {
    nombreLocal: s(r.nombre_local), hoy: s(r.hoy), proveedor: { id: s(o(r.proveedor).supplier_id), nombre: s(o(r.proveedor).nombre) },
    pide: s(r.pide), llega: s(r.llega), llegaSiguiente: s(r.llega_siguiente), diasCubre: n(r.dias_cubre),
    personas: a(r.personas).map(x => ({ fecha: s(o(x).fecha), personas: n(o(x).personas) })),
    ventasAlDia: r.ventas_al_dia === true, vidaUtilDias: nn(r.vida_util_dias), vinosAfuera: n(r.vinos_afuera), deOtro: a(r.de_otro).map(s),
    productos: a(r.productos).map(x => {
      const p = o(x), c = o(p.cuenta)
      const palabra: Palabra = p.palabra === 'aproximado' || p.palabra === 'a_ojo' ? p.palabra : 'sin_datos'
      const conNumero = palabra === 'aproximado' && p.cuenta != null   // R-1: aunque la base mandara otra cosa
      const rango = a(p.rango)
      return { id: s(p.producto_id), nombre: s(p.nombre), nombreProveedor: s(p.nombre_proveedor) || s(p.nombre), unidad: s(p.unidad),
        factor: n(p.factor) || 1, suelto: p.suelto === true, palabra, motivo: s(p.motivo) || null,
        ultima: p.ultima ? fechaCant(p.ultima) : null, recientes: a(p.recientes).map(fechaCant),
        pedir: conNumero ? nn(p.pedir) : null, rango: conNumero && rango.length === 2 ? [n(rango[0]), n(rango[1])] as [number, number] : null,
        aviso: (s(p.aviso) || null) as AvisoPedido | null, antes: conNumero ? faltante(p.antes) : null, despues: conNumero ? faltante(p.despues) : null,
        cuenta: conNumero ? { comprado28: n(c.comprado_28), diasCompra28: n(c.dias_compra_28), personas28: n(c.personas_28), uso: n(c.uso),
          variacion: nn(c.variacion), cubre: n(c.cubre), colchonDias: n(c.colchon_dias), colchon: n(c.colchon),
          vidaUtilDias: nn(c.vida_util_dias), tope: nn(c.tope), antesDeLlegar: n(c.antes_de_llegar), hay: n(c.hay), sirve: n(c.sirve), queda: n(c.queda), sugerido: nn(c.sugerido) } : null }
    }),
  }
}

export function textoErrorPedido(code: string | undefined, mensaje: string): string {
  if (code === '42501') return 'No tenés acceso a los pedidos de este local.'
  if (code === 'PGRST202' || code === '42883') return '«Qué pedir» todavía no está en la base: avisá al owner.'
  if (/no tiene días de pedido/.test(mensaje)) return 'Este proveedor ya no tiene días de pedido en este local.'
  if (/días tarda/.test(mensaje)) return 'Falta elegir cuántos días tarda en llegar.'
  return 'No se pudo leer. Probá de nuevo; si sigue, avisá al owner.'
}

// ── Números ──────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Lo escrito a mano: null = vacío, NaN = no se entiende. «1.500» es ambiguo (¿mil quinientos o uno y medio?): NaN. */
export function leerCantidad(txt: string): number | null {
  const t = txt.trim()
  if (t === '') return null
  if (!/^\d{1,6}([.,]\d{1,3})?$/.test(t) || /^[1-9]\d{0,2}[.,]\d{3}$/.test(t)) return Number.NaN
  return Number(t.replace(',', '.'))
}
const UNIDADES: Readonly<Record<string, [string, string]>> = {
  ud: ['unidad', 'unidades'], botella: ['botella', 'botellas'], paquete: ['paquete', 'paquetes'], litro: ['litro', 'litros'],
  galon: ['galón', 'galones'], cubeta: ['cubeta', 'cubetas'], orden: ['orden', 'órdenes'], g: ['g', 'g'],
}
const unidadTexto = (u: string, cant: number): string => (UNIDADES[u] ?? [u, u])[cant === 1 ? 0 : 1]

/** Una cantidad en la unidad del producto: los gramos se leen en kilos. */
export const cantidadTexto = (p: { unidad: string }, cant: number): string => {
  if (p.unidad === 'g') return `${numeroTexto(Math.round(cant / 1000 * (cant < 10000 ? 100 : 10)) / (cant < 10000 ? 100 : 10))} kg`
  const r = Math.round(cant * 10) / 10
  return `${numeroTexto(r)} ${unidadTexto(p.unidad, r)}`
}
/** En qué se escribe «Hay»: kilos si se cuenta en gramos; si no, su unidad. Y cuánto vale cada uno para la base. */
export const unidadHay = (p: { unidad: string }): { texto: string; por: number } =>
  p.unidad === 'g' ? { texto: 'kg', por: 1000 } : { texto: unidadTexto(p.unidad, 2), por: 1 }

/** La unidad al lado de un casillero, corta para que «Hay» y «Pedir» entren en un renglón a 390 px. */
export const corta = (t: string): string => (t === 'unidades' ? 'ud' : t.replace(/ unidades$/, ' ud'))

/** Lo que va después del número de «Pedir»: «kg», «botellas» o «× 2 kg» (como lo vende el proveedor). */
export const presentacionTexto = (p: ProductoPedido, cant = 2): string =>
  p.suelto ? 'kg' : p.factor === 1 ? unidadTexto(p.unidad, cant) : `× ${cantidadTexto(p, p.factor)}`

/** La última compra como la vendió el proveedor: «6 × 2 kg», «8,3 kg», «5 unidades». */
export const comoLoVende = (p: ProductoPedido, enUnidad: number): string => {
  const x = Math.round(enUnidad / p.factor * 100) / 100
  return `${numeroTexto(x)} ${presentacionTexto(p, x)}`
}

// ── Fechas ───────────────────────────────────────────────────────────────────────────────────────────────────────────
export const DIAS_SEMANA = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'] as const
/** Las opciones de «¿Cuánto tarda en llegar?» (la base acepta de 0 a 60 días). */
export const DEMORAS: readonly [number, string][] = [[0, 'El mismo día'], [1, 'Al día siguiente'], [2, '2 días'], [3, '3 días'], [4, '4 días'], [5, '5 días'], [7, '7 días'], [10, '10 días'], [15, '15 días'], [30, '30 días']]
export const diaTexto = (iso: number): string => DIAS_SEMANA[iso - 1] ?? '?'
export const diasTexto = (dias: readonly number[]): string =>
  dias.length === 7 ? 'todos los días' : dias.length <= 1 ? dias.map(diaTexto).join('') : `${dias.slice(0, -1).map(diaTexto).join(', ')} y ${diaTexto(dias[dias.length - 1])}`
/** «jueves 24»; de otro mes que hoy, con el mes: «lunes 4 de enero». */
export const diaCorto = (iso: string, hoy: string): string => {
  const f = fechaLarga(iso).toLowerCase()
  return iso.slice(0, 7) === hoy.slice(0, 7) ? f.replace(/ de \S+$/, '') : f
}
export const diasEntre = (d: string, h: string): number => Math.round((Date.parse(`${h}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86400000)
/** Un día antes o después, sin hora: solo cuenta de calendario. */
export const sumarDias = (iso: string, k: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + k * 86400000).toISOString().slice(0, 10)
/** «hoy jueves 24», «mañana viernes 25», «el lunes 28». */
export const cuandoTexto = (hoy: string, f: string): string => {
  const k = diasEntre(hoy, f)
  return `${k === 0 ? 'hoy' : k === 1 ? 'mañana' : 'el'} ${diaCorto(f, hoy)}`
}

// ── Textos de cada producto ──────────────────────────────────────────────────────────────────────────────────────────
export const PALABRA_TEXTO: Readonly<Record<Palabra, string>> = { aproximado: 'Aproximado', a_ojo: 'A ojo', sin_datos: 'Sin datos' }
export const motivoTexto = (p: ProductoPedido): string =>
  p.palabra === 'sin_datos' ? 'Todavía no sabemos cuánto se gasta.'
    : p.motivo === 'poco_frecuente' ? 'Se compra cada tanto: con las compras no alcanza para calcularlo.'
      : p.motivo === 'faltan_ventas' ? 'Faltan ventas del PoS: hoy no se puede calcular.'
        : p.motivo === 'varia_mucho' ? 'Lo que se compra cambia mucho de una semana a otra.' : ''

const diasTextoN = (k: number): string => `${k} ${k === 1 ? 'día' : 'días'}`

/** Lo que hay no alcanza hasta que llegue el pedido. Pedir más no lo arregla: por eso va aparte del número. */
export function avisoAntes(p: ProductoPedido, ped: Pedido): string | null {
  if (!p.antes || !p.cuenta) return null
  const vence = p.cuenta.sirve < p.cuenta.hay ? ` (aguanta ${diasTextoN(p.cuenta.vidaUtilDias ?? 0)})` : ''
  const hasta = p.antes.hasta ? `alcanza hasta ${cuandoTexto(ped.hoy, p.antes.hasta)}${vence}` : 'no alcanza ni para hoy'
  return `Lo que hay ${hasta} y el pedido llega ${cuandoTexto(ped.hoy, ped.llega)}: van a faltar ${cantidadTexto(p, p.antes.falta)}. Este pedido no lo cubre: conseguilo aparte.`
}

export function avisoTexto(p: ProductoPedido, ped: Pedido): string | null {
  const c = p.cuenta
  const dias = diasTextoN(c?.vidaUtilDias ?? 0)
  switch (p.aviso) {
    case 'no_entra': {
      const minimo = `Lo mínimo que se pide (${p.suelto ? 'medio kilo' : comoLoVende(p, p.factor)})`
      const gasto = `en los ${dias} que aguanta desde que llega se gastan ${cantidadTexto(p, c?.tope ?? 0)}`
      return c && c.queda > 0 ? `${minimo} no entra: ${gasto} y todavía quedarían ${cantidadTexto(p, c.queda)} de lo que hay. Decidilo vos.`
        : `${minimo} no entra: ${gasto}. Decidilo vos.`
    }
    case 'tope_corto': {
      if (!p.despues) return null
      const con = p.pedir === 0 ? 'Hoy no entra más, pero lo que hay' : 'Con este pedido'
      const hasta = p.despues.hasta ? `alcanza hasta ${cuandoTexto(ped.hoy, p.despues.hasta)}` : 'no alcanza ni para el día que llega'
      return `${con} ${hasta} (aguanta ${dias}) y el siguiente llega ${cuandoTexto(ped.hoy, ped.llegaSiguiente)}: van a faltar ${cantidadTexto(p, p.despues.falta)}.`
    }
    case 'hacia_abajo': return `Redondeado hacia abajo: aguanta ${dias} desde que llega.`
    case 'tope': return `Sin todo el colchón: aguanta ${dias} desde que llega.`
    default: return null
  }
}

/** No se sabe cuándo llegó lo que hay: se cuenta bueno, como mucho, su vida útil desde hoy. */
export const criterioVida = (ped: Pedido): string | null => ped.vidaUtilDias === null ? null
  : `No sabemos cuándo llegó lo que hay: lo contamos bueno como mucho ${diasTextoN(ped.vidaUtilDias)}, hasta ${cuandoTexto(ped.hoy, sumarDias(ped.hoy, ped.vidaUtilDias - 1))}. Si es más viejo, no lo pongas en «Hay».`

/** «El porqué»: cada renglón de la cuenta, con los números de la base. */
export function porque(p: ProductoPedido, ped: Pedido): string[] {
  const c = p.cuenta
  if (!c) return []
  const t = (x: number) => cantidadTexto(p, x)
  const uso = p.unidad === 'g' ? `${numeroTexto(Math.round(c.uso * 10) / 10)} g por persona` : `${numeroTexto(Math.round(c.uso * 1000) / 10)} ${unidadTexto(p.unidad, 2)} cada 100 personas`
  const r = [
    `Se gasta: ${uso}. Se compró ${t(c.comprado28)} en 28 días para ${numeroTexto(c.personas28)} personas (${c.diasCompra28} días con compra).`,
    `Personas esperadas: ${ped.personas.map(x => `${diaCorto(x.fecha, ped.hoy)}, ${numeroTexto(Math.round(x.personas))}`).join(' · ')}.`,
    `Hay: ${t(c.hay)}.${c.sirve < c.hay ? ` Aguanta ${diasTextoN(c.vidaUtilDias ?? 0)}: cuentan ${t(c.sirve)}.` : ''}`,
    `Antes de que llegue el pedido (${diaCorto(ped.llega, ped.hoy)}) se gastan ${t(c.antesDeLlegar)}: ${p.antes ? `faltan ${t(p.antes.falta)}, que este pedido no cubre` : `quedan ${t(c.queda)}`}.`,
    `Desde que llega hasta el pedido siguiente (${diaCorto(ped.llegaSiguiente, ped.hoy)}), ${diasTextoN(diasEntre(ped.llega, ped.llegaSiguiente))}: ${t(c.cubre - c.antesDeLlegar)}.`,
    `Colchón: ${diasTextoN(c.colchonDias)} más, ${t(c.colchon)}.`,
  ]
  if (c.tope !== null) r.push(`Aguanta ${diasTextoN(c.vidaUtilDias ?? 0)} desde que llega: en ese plazo se gastan ${t(c.tope)}. No se pide más que eso, menos lo que quede.`)
  if (c.sugerido !== null) r.push(`Para pedir: ${t(c.sugerido)}.${p.pedir !== null
    ? ` Redondeado ${p.suelto ? 'al medio kilo (al kilo desde 10)' : p.factor === 1 ? 'a entero' : `a ${presentacionTexto(p)}`}: ${numeroTexto(p.pedir)} ${presentacionTexto(p, p.pedir)}.` : ''}`)
  return r
}

// ── Lo que se arma en el aparato ─────────────────────────────────────────────────────────────────────────────────────
export const NO_SE = 'no_se'
export interface Borrador { hay: Record<string, string>; pedir: Record<string, string> }
export const BORRADOR_VACIO: Borrador = { hay: {}, pedir: {} }

/** «Hay» en la unidad de la base; null = sin contestar, «no sé» o ilegible. */
export function hayBase(p: ProductoPedido, b: Borrador): number | null {
  const v = b.hay[p.id]
  if (v === undefined || v === NO_SE) return null
  const x = leerCantidad(v)
  return x === null || Number.isNaN(x) ? null : Math.round(x * unidadHay(p).por * 1000) / 1000
}
export const hayParaBase = (ps: readonly ProductoPedido[], b: Borrador): Record<string, number> =>
  Object.fromEntries(ps.flatMap(p => { const h = hayBase(p, b); return h === null ? [] : [[p.id, h]] }))

export interface Renglon {
  p: ProductoPedido
  /** El número de la base vale solo si se calculó con el «Hay» que está en pantalla. */
  sugerido: number | null; calculando: boolean
  /** Lo que se ve en el casillero «Pedir» y su número (NaN = no se entiende). */
  texto: string; cantidad: number | null; aMano: boolean
  contestado: boolean; hayMal: boolean
}
export function renglon(p: ProductoPedido, b: Borrador, enviado: Readonly<Record<string, number>>): Renglon {
  const h = b.hay[p.id], base = hayBase(p, b)
  const alDia = base !== null && enviado[p.id] === base
  const sugerido = p.palabra === 'aproximado' && alDia && p.cuenta ? p.pedir : null
  const mano = b.pedir[p.id]
  const texto = mano ?? (sugerido === null ? '' : numeroTexto(sugerido))
  return { p, sugerido, calculando: p.palabra === 'aproximado' && base !== null && !alDia, texto, cantidad: leerCantidad(texto), aMano: mano !== undefined,
    contestado: h === NO_SE || base !== null, hayMal: h !== undefined && h !== NO_SE && Number.isNaN(leerCantidad(h) ?? 0) }
}

/** Qué falta para poder copiar; null = listo. «Hay» es obligatorio en lo que se pide y en todo lo «Aproximado». */
export function faltaParaCopiar(rs: readonly Renglon[]): string | null {
  const nombres = (l: readonly Renglon[]) => `${l.slice(0, 3).map(r => r.p.nombre).join(', ')}${l.length > 3 ? ` y ${l.length - 3} más` : ''}`
  const mal = rs.filter(r => r.hayMal || Number.isNaN(r.cantidad ?? 0))
  if (mal.length) return `No se entiende el número en: ${nombres(mal)}. Escribilo así: 1,5.`
  const sinHay = rs.filter(r => !r.contestado && (r.p.palabra === 'aproximado' || (r.cantidad ?? 0) > 0))
  if (sinHay.length) return `Falta contestar «Hay» (o «No sé») en: ${nombres(sinHay)}.`
  if (rs.some(r => r.calculando)) return 'Calculando…'
  if (!rs.some(r => (r.cantidad ?? 0) > 0)) return 'Todavía no hay nada para pedir.'
  return null
}

/** El mensaje (spec §5.3): el nombre de la factura del proveedor, en su presentación, sin precios y en «usted». */
export function mensajeWhatsapp(ped: Pedido, rs: readonly Renglon[]): string {
  const local = /satori/i.test(ped.nombreLocal) ? ped.nombreLocal : `Satori ${ped.nombreLocal}`
  const lineas = rs.filter(r => (r.cantidad ?? 0) > 0)
    .map(r => `• ${numeroTexto(r.cantidad)} ${presentacionTexto(r.p, r.cantidad ?? 0)} — ${r.p.nombreProveedor}`)
  return [`Hola, buen día. Pedido de ${local}`, `para ${cuandoTexto(ped.hoy, ped.llega)}:`, '', ...lineas, '', 'Gracias.'].join('\n')
}

// ── Guardado en el aparato (nunca en la base): un borrador por usuario, local y proveedor, solo de hoy ────────────────
const PREFIJO = 'inv.quepedir.v1:'
const almacen = (): Storage | null => { try { return globalThis.localStorage ?? null } catch { return null } }
export const claveBorrador = (usuario: string, local: string, proveedor: string) => `${PREFIJO}${usuario}:${local}:${proveedor}`
const textos = (v: unknown): Record<string, string> => Object.fromEntries(Object.entries(o(v)).filter((x): x is [string, string] => typeof x[1] === 'string'))
export function leerBorrador(clave: string, hoy: string): Borrador {
  try {
    const d = o(JSON.parse(almacen()?.getItem(clave) ?? 'null'))
    return d.hoy === hoy ? { hay: textos(d.hay), pedir: textos(d.pedir) } : BORRADOR_VACIO
  } catch { return BORRADOR_VACIO }
}
export function guardarBorrador(clave: string, hoy: string, b: Borrador): void {
  try { almacen()?.setItem(clave, JSON.stringify({ hoy, ...b })) } catch { /* sin lugar o modo privado: queda en pantalla */ }
}
// ── «Qué pedir hoy», arriba en Proveedores (28-dic) ───────────────────────────────────────────────────────────────────
/** Quién lo ve: los mismos roles que la base deja leer (310). El cajero entra a Proveedores por Caja y no. */
export const vePedidos = (rol: string): boolean => subsDeRol(rol).includes('pedir')
export const deHoy = (l: ListaPedidos): ProveedorPedido[] => l.proveedores.filter(p => p.activado && p.pide === l.hoy)

/** «Copiado» y «mandado»: marcas de este aparato y solo de hoy (la base no guarda pedidos: otro teléfono no las ve). Copiar no es
 *  mandar: `mandado` lo pone una persona. */
export interface MarcaPedido { en: number; mandado: number | null }
const claveCopiado = (usuario: string, local: string, proveedor: string) => `inv.quepedir.copiado.v1:${usuario}:${local}:${proveedor}`
export function leerCopiado(usuario: string, local: string, proveedor: string, hoy: string): MarcaPedido | null {
  try {
    const d = o(JSON.parse(almacen()?.getItem(claveCopiado(usuario, local, proveedor)) ?? 'null')), en = nn(d.en)
    return d.hoy === hoy && en !== null ? { en, mandado: nn(d.mandado) } : null
  } catch { return null }
}
export function marcarCopiado(usuario: string, local: string, proveedor: string, hoy: string, marca: MarcaPedido | null): void {
  const clave = claveCopiado(usuario, local, proveedor)
  try { if (marca === null) almacen()?.removeItem(clave); else almacen()?.setItem(clave, JSON.stringify({ hoy, ...marca })) } catch { /* sin lugar: sigue como «Hoy» */ }
}
/** Los días en que se le pide, si lo que factura un día es lo que entrega ese día: el pedido va `demora` días antes. */
export const diasParaPedir = (entrega: readonly number[], demora: number): number[] =>
  [...new Set(entrega.map(d => (((d - 1 - demora) % 7) + 7) % 7 + 1))].sort((a, b) => a - b)

/** El último conteo de un producto, solo de referencia: siempre con su fecha y nunca escrito en «Hay». */
export interface UltimoConteo { cantidad: number | null; fecha: string | null; compartido: boolean }
export function conteoTexto(p: { unidad: string }, c: UltimoConteo | undefined, hoy: string): string {
  if (!c) return 'No está en ningún conteo: miralo antes de escribir «Hay».'
  if (c.compartido) return 'Se cuenta en Barra y en Cocina: sumá lo de los dos lugares.'
  if (c.cantidad === null || !c.fecha) return 'Todavía no se contó: miralo antes de escribir «Hay».'
  const k = diasEntre(c.fecha, hoy)
  return `Último conteo: ${cantidadTexto(p, c.cantidad)}, ${k === 0 ? 'hoy' : k === 1 ? 'ayer' : `hace ${k} días`} (${diaCorto(c.fecha, hoy)}).`
}

export function borrarBorrador(clave: string): void { try { almacen()?.removeItem(clave) } catch { /* nada */ } }
