// «Se compra y no se cuenta» (Ver conteos → Consumo): lo comprado en los últimos días que nadie cuenta, del gasto más grande al más
// chico. Lógica pura, sin red ni DOM. Reglas:
//   · Compra = movimiento «compra» vigente × su costo en colones, sin IVA (la misma regla de «comprado sin lugar» de la 291/304). Las
//     «a confirmar» no suman y se avisa cuántas hay. Un costo que falta es «—», nunca 0.
//   · Es plata: va por la fecha de la factura, nunca por la de llegada (336).
//   · No inventariable (ficha del producto): no aparece ni cuenta en el porcentaje.
//   · «Sin lugar»: ningún lugar activo. «Tiene lugar y no se contó»: sin número en el último conteo aprobado de Barra ni de Cocina.
//     Un 0 contado es un número. Si le pusieron lugar el día de ese conteo o después, se dice: puede que todavía no le tocara.
//   · 337: lo que «no se cuenta» no está acá: va en «Se gasta al comprar». Un mensual con lugar no se reclama si el último conteo no fue un día 1.
//   · El último conteo de un área es la fecha más nueva con algo aprobado: uno que se está haciendo ahora no deja todo «sin contar».
import { dateCR } from '../../../shared/utils'
import { NOMBRE_AREA, type Area } from './conteoLogica'
import { esDia1 } from './aparteLogica'
import type { Frecuencia } from './frecuenciaLogica'

export interface Compra { producto_id: string; cantidad: number; costo_crc: number | null; estado: string; fecha: string | null }
export interface ProductoSC { id: string; nombre: string; unidad: string; area: string; activo: boolean; inventariable: boolean }
export interface LugarSC { id: string; nombre: string; area: Area }
/** `desde`: cuándo le pusieron ese lugar; null = vino de la planilla (estaba de antes). */
export interface UbicacionSC { producto_id: string; lugar_id: string; desde: string | null }
export interface DatosSinContar {
  compras: Compra[]; productos: ProductoSC[]; lugares: LugarSC[]; ubicaciones: UbicacionSC[]
  /** Fecha del último conteo aprobado de cada área (null = todavía no hay) y los productos con número en esas fechas. */
  ultimo: Record<Area, string | null>; contados: string[]
  /** 337: la frecuencia que rige hoy, solo de los que tienen una guardada. Sin ella, semanal. */
  frecuencias?: ReadonlyMap<string, Frecuencia>
}

export type EstadoSinContar = 'sin_lugar' | 'con_lugar'
export interface FilaSinContar {
  id: string; nombre: string; unidad: string; area: string; estado: EstadoSinContar
  /** null = ninguna de sus compras tiene costo. */
  gasto: number | null; compras: number
  lugares: LugarSC[]
  /** Le pusieron lugar el día del último conteo o después (la fecha más vieja de sus lugares). */
  ubicadoEl: string | null
  /** Áreas de sus lugares que todavía no tienen ningún conteo aprobado. */
  sinConteo: Area[]
  activo: boolean
}
export interface SinContar { filas: FilaSinContar[]; gasto: number; comprado: number; productosComprados: number; aConfirmar: number; sinCosto: number
  /** 337: comprados que no se cuentan a propósito, y mensuales que no tocaban: no están en `filas`. */
  noSeCuentan: number; noTocaban: number }

/** Primer día de un período de `dias` que termina hoy (los dos incluidos). */
export function desdeHace(hoy: string, dias: number): string {
  const [y, m, d] = hoy.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d - (dias - 1))).toISOString().slice(0, 10)
}

/** Fecha más nueva con algún envío aprobado (o importado) de un área. */
export function ultimoAprobado(envios: readonly { area: string; fecha: string; aprobado: boolean }[], area: Area): string | null {
  return envios.filter(e => e.area === area && e.aprobado).map(e => e.fecha).sort().at(-1) ?? null
}

export function armarSinContar(d: DatosSinContar, desde: string, hasta: string): SinContar {
  const productos = new Map(d.productos.filter(p => p.inventariable).map(p => [p.id, p]))
  const lugares = new Map(d.lugares.map(l => [l.id, l]))
  const contados = new Set(d.contados)
  const acum = new Map<string, { gasto: number | null; compras: number }>()
  let aConfirmar = 0
  let sinCosto = 0
  for (const c of d.compras) {
    const dia = c.fecha ?? ''
    if (!productos.has(c.producto_id) || dia < desde || dia > hasta) continue
    if (c.estado === 'a_confirmar') { aConfirmar += 1; continue }
    if (c.estado !== 'vigente') continue
    const x = acum.get(c.producto_id) ?? { gasto: null, compras: 0 }
    if (c.costo_crc === null) sinCosto += 1
    acum.set(c.producto_id, { gasto: c.costo_crc === null ? x.gasto : (x.gasto ?? 0) + c.cantidad * c.costo_crc, compras: x.compras + 1 })
  }
  const filas: FilaSinContar[] = []
  let comprado = 0
  let noSeCuentan = 0
  let noTocaban = 0
  for (const [id, x] of acum) {
    comprado += x.gasto ?? 0
    const p = productos.get(id)!
    const suyas = d.ubicaciones.filter(u => u.producto_id === id && lugares.has(u.lugar_id))
    const frecuencia = d.frecuencias?.get(id) ?? 'semanal'
    if (frecuencia === 'nunca') { noSeCuentan += 1; continue }
    if (suyas.length > 0 && contados.has(id)) continue
    const susLugares = suyas.map(u => lugares.get(u.lugar_id)!)
    if (frecuencia === 'mensual' && suyas.length > 0 && susLugares.every(l => { const f = d.ultimo[l.area]; return f !== null && !esDia1(f) })) { noTocaban += 1; continue }
    const nuevas = suyas.every(u => { const f = d.ultimo[lugares.get(u.lugar_id)!.area]; return u.desde !== null && f !== null && dateCR(u.desde) >= f })
    filas.push({ id, nombre: p.nombre, unidad: p.unidad, area: p.area, estado: suyas.length === 0 ? 'sin_lugar' : 'con_lugar', gasto: x.gasto, compras: x.compras,
      lugares: susLugares, ubicadoEl: suyas.length > 0 && nuevas ? suyas.map(u => dateCR(u.desde)).sort()[0] : null,
      sinConteo: (['barra', 'cocina'] as const).filter(a => d.ultimo[a] === null && susLugares.some(l => l.area === a)), activo: p.activo })
  }
  filas.sort((a, b) => (b.gasto ?? -1) - (a.gasto ?? -1) || a.nombre.localeCompare(b.nombre, 'es'))
  return { filas, gasto: filas.reduce((n, f) => n + (f.gasto ?? 0), 0), comprado, productosComprados: acum.size, aConfirmar, sinCosto, noSeCuentan, noTocaban }
}

const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
/** Por qué está en la lista, en una línea. */
export function textoSinContar(f: FilaSinContar): string {
  if (f.estado === 'sin_lugar') return f.activo ? 'Sin lugar de conteo' : 'Sin lugar de conteo · el producto está inactivo'
  const donde = f.lugares.map(l => `${l.nombre} (${NOMBRE_AREA[l.area]})`).join(', ')
  if (f.sinConteo.length > 0) return `Tiene lugar: ${donde} · ${f.sinConteo.map(a => NOMBRE_AREA[a]).join(' y ')} todavía no tiene un conteo aprobado`
  if (f.ubicadoEl) return `Tiene lugar: ${donde} · se lo pusieron el ${dm(f.ubicadoEl)}, el día del último conteo o después`
  return `Tiene lugar y no se contó: ${donde}`
}
/** «22 %» de lo comprado; null si no hay con qué comparar. «menos de 1 %» en vez de un 0 que no es. */
export function porcentaje(parte: number, total: number): string | null {
  if (!(total > 0)) return null
  const p = Math.round(100 * parte / total)
  return p === 0 && parte > 0 ? 'menos de 1 %' : `${p} %`
}
