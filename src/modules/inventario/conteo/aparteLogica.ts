// Mig 337 · «Consumo»: lo que no se mide en el período, en dos renglones aparte. Lógica pura, sin red ni DOM.
//   · «Se gasta al comprar»: productos que no se cuentan. Lo comprado se da por gastado. Es compra, no conteo: no se suma con lo medido.
//     Si un producto cambió en el medio, lo que había (o lo que quedó contado) va aparte: `ajuste`.
//   · «No tocaba»: se cuentan una vez al mes, el día 1, y este período no va de un día 1 a otro. No falta nada.
// La base decide quién va en cada uno y hace las cuentas; una base sin la 337, o sin ninguna regla, no los manda (null).
import type { FechaConteo } from './consumoLogica'

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {})
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : [])
const txt = (x: unknown): string => (typeof x === 'string' ? x : '')
const num = (x: unknown): number | null => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x))

interface FilaAparte { producto_id: string; nombre: string; unidad: string; comprado: number | null; compradoCrc: number | null; compartido: boolean; comprasAConfirmar: number }
export interface FilaGasta extends FilaAparte {
  /** Cambió en el medio del período: dejó de contarse, o empezó. */
  cambio: 'dejo' | 'empezo' | null
  /** Lo que había al dejar de contarse (suma) o lo que quedó contado al empezar (resta, negativo). null = no hay número. */
  ajuste: number | null
  ajusteCrc: number | null
  comprasSinCosto: number
  llegoPorFoto: number
  llegoSinConfirmar: number
}
export interface FilaNoTocaba extends FilaAparte { habia: number | null; quedo: number | null; noTocabaDesde: boolean; noTocabaHasta: boolean }
interface CompartidosAparte { productos: number; compradoCrc: number | null }
export interface SeGasta {
  productos: number; compradoCrc: number; cambioCrc: number | null; cambioSinDato: number; comprasSinCosto: number; comprasAConfirmar: number
  compartidos: CompartidosAparte & { cambioCrc: number | null }; detalle: FilaGasta[]
}
export interface NoTocaba { productos: number; compradoCrc: number; compartidos: CompartidosAparte; detalle: FilaNoTocaba[] }

const base = (p: Record<string, unknown>): FilaAparte => ({ producto_id: txt(p.producto_id), nombre: txt(p.nombre), unidad: txt(p.unidad), comprado: num(p.comprado), compradoCrc: num(p.comprado_crc),
  compartido: p.compartido === true, comprasAConfirmar: num(p.compras_a_confirmar) ?? 0 })
const compartidos = (x: unknown): CompartidosAparte => ({ productos: num(obj(x).productos) ?? 0, compradoCrc: num(obj(x).comprado_crc) })

export function parsearSeGasta(d: unknown): SeGasta | null {
  const o = obj(d)
  const detalle = arr(o.detalle).map((x): FilaGasta => {
    const p = obj(x)
    return { ...base(p), cambio: p.cambio === 'dejo' || p.cambio === 'empezo' ? p.cambio : null, ajuste: num(p.ajuste), ajusteCrc: num(p.ajuste_crc),
      comprasSinCosto: num(p.compras_sin_costo) ?? 0, llegoPorFoto: num(p.llego_por_foto) ?? 0, llegoSinConfirmar: num(p.llego_sin_confirmar) ?? 0 }
  }).filter(f => f.producto_id)
  if (detalle.length === 0) return null
  return { productos: num(o.productos) ?? detalle.length, compradoCrc: num(o.comprado_crc) ?? 0, cambioCrc: num(o.cambio_crc), cambioSinDato: num(o.cambio_sin_dato) ?? 0,
    comprasSinCosto: num(o.compras_sin_costo) ?? 0, comprasAConfirmar: num(o.compras_a_confirmar) ?? 0,
    compartidos: { ...compartidos(o.compartidos), cambioCrc: num(obj(o.compartidos).cambio_crc) }, detalle }
}

export function parsearNoTocaba(d: unknown): NoTocaba | null {
  const o = obj(d)
  const detalle = arr(o.detalle).map((x): FilaNoTocaba => {
    const p = obj(x)
    return { ...base(p), habia: num(p.habia), quedo: num(p.quedo), noTocabaDesde: p.no_tocaba_desde === true, noTocabaHasta: p.no_tocaba_hasta === true }
  }).filter(f => f.producto_id)
  if (detalle.length === 0) return null
  return { productos: num(o.productos) ?? detalle.length, compradoCrc: num(o.comprado_crc) ?? 0, compartidos: compartidos(o.compartidos), detalle }
}

/** Marcas de un producto de «Se gasta al comprar», en palabras. */
export function marcasGasta(f: FilaGasta, numero: (n: number) => string, fechaTexto: (iso: string) => string, desde: string | null, hasta: string | null): string[] {
  const m: string[] = []
  if (f.cambio === 'dejo' && desde) {
    m.push(f.ajuste === null ? `dejó de contarse en este período: el ${fechaTexto(desde)} no tiene número, así que no se sabe cuánto había`
      : `dejó de contarse en este período: el ${fechaTexto(desde)} había ${numero(f.ajuste)}, que también se da por gastado (va aparte)`)
  }
  if (f.cambio === 'empezo' && hasta) {
    m.push(f.ajuste === null ? 'empezó a contarse una vez al mes: su primer número es el próximo día 1'
      : `empezó a contarse: el ${fechaTexto(hasta)} quedaban ${numero(-f.ajuste)}, que se restan (van aparte)`)
  }
  if (f.compartido) m.push('de Barra y de Cocina: no suma en el total del área')
  if (f.comprasAConfirmar > 0) m.push(f.comprasAConfirmar === 1 ? 'hay 1 compra a confirmar: no se sumó' : `hay ${f.comprasAConfirmar} compras a confirmar: no se sumaron`)
  if (f.comprasSinCosto > 0) m.push(f.comprasSinCosto === 1 ? '1 compra sin costo: no suma en colones' : `${f.comprasSinCosto} compras sin costo: no suman en colones`)
  return m
}

/** Qué fecha del período no le tocaba a un mensual; si lo contaron igual en la otra, su número. */
export function textoNoTocaba(f: FilaNoTocaba, numero: (n: number) => string, fechaTexto: (iso: string) => string, desde: string | null, hasta: string | null): string {
  const t: string[] = []
  if (f.habia !== null && desde) t.push(`el ${fechaTexto(desde)} había ${numero(f.habia)}`)
  if (f.quedo !== null && hasta) t.push(`el ${fechaTexto(hasta)} quedaban ${numero(f.quedo)}`)
  t.push(`compró ${f.comprado === null ? '—' : numero(f.comprado)}`)
  return t.join(' · ')
}

export const esDia1 = (iso: string): boolean => iso.slice(8, 10) === '01'
/** El período de mes para ver los mensuales: los dos últimos días 1 con conteos que sirven, hasta la fecha que se mira o, si no alcanza, los últimos. */
export function periodoDeMes(fechas: readonly FechaConteo[], hasta: string | null): { desde: string; hasta: string } | null {
  const unos = fechas.filter(f => f.sirven > 0 && esDia1(f.fecha)).map(f => f.fecha).sort()
  const previos = unos.filter(f => !hasta || f <= hasta)
  const [a, b] = (previos.length >= 2 ? previos : unos).slice(-2)
  return a && b ? { desde: a, hasta: b } : null
}
/** El próximo día 1 en que se cuenta: el de `fecha` si es día 1 y todavía no se contó; si no, el del mes siguiente. */
export function proximoDia1(fecha: string, contado = true): string {
  if (esDia1(fecha) && !contado) return fecha
  const [y, m] = fecha.split('-').map(Number)
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10)
}
