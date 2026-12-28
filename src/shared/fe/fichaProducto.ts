/**
 * Ficha única del producto (27-dic): lógica PURA. Junta lo que hoy está repartido en 4 a 6 pantallas y lo pone en palabras. Nada
 * se calcula de nuevo: lo contado y lo gastado salen de `inv_consumo_real` (291/304), y el costo, de `inv_costos` y las compras.
 * Regla de toda la ficha: lo que no se sabe es «—» o «sin comprobar» con su motivo, nunca un cero ni «nada».
 */
import { NOMBRE_AREA, type Area } from '../../modules/inventario/conteo/conteoLogica'
import { textoMotivo, type Consumo } from '../../modules/inventario/conteo/consumoLogica'

// ── Fechas ────────────────────────────────────────────────────────────────────────────────────────────────────────
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'setiembre', 'octubre', 'noviembre', 'diciembre']
/** «21 de diciembre»; con el año si no es el de hoy (un conteo viejo no puede parecer de esta semana). */
export function diaTexto(iso: string, hoy: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!m) return iso
  return `${Number(m[3])} de ${MESES[Number(m[2]) - 1]}${m[1] === hoy.slice(0, 4) ? '' : ` de ${m[1]}`}`
}
export const diasEntre = (desde: string, hasta: string): number => Math.round((Date.parse(hasta) - Date.parse(desde)) / 86_400_000)
export const haceTexto = (dias: number): string => (dias <= 0 ? 'hoy' : dias === 1 ? 'ayer' : `hace ${dias} días`)
/** Un conteo de más de esto se marca como viejo (se cuenta los lunes y el día 1). */
export const DIAS_CONTEO_VIEJO = 8
export const cantidadTexto = (n: number): string => n.toLocaleString('es-CR', { maximumFractionDigits: 3 })

const UNA: Record<string, [string, string]> = { g: ['gramo', 'gramos'], ud: ['unidad', 'unidades'], botella: ['botella', 'botellas'], paquete: ['paquete', 'paquetes'],
  litro: ['litro', 'litros'], galon: ['galón', 'galones'], cubeta: ['cubeta', 'cubetas'], orden: ['orden', 'órdenes'] }
/** «botella»: por cuánto se compra o se cuenta. */
export const unaUnidad = (u: string): string => UNA[u]?.[0] ?? u
/** «6,4 botellas», «1 botella». */
export const conUnidad = (n: number, u: string): string => `${cantidadTexto(n)} ${UNA[u]?.[Math.abs(n) === 1 ? 0 : 1] ?? u}`

// ── Compras: último costo y si saltó ─────────────────────────────────────────────────────────────────────────────
export interface CompraCorta {
  /** día de la factura */
  fecha: string
  /** día (CR) en que entró: el de recibido o, si no hay, el de la factura (la misma regla del consumo) */
  dia: string
  proveedor: string
  proveedorNombre: string | null
  costo: number | null
  cantidad: number
  factor: number
  tipo: string
  estado: string
}
export const UMBRAL_SALTO_PCT = 15
export interface Salto { pct: number; contra: string }
/**
 * ¿El último costo saltó 15 % o más? Contra lo mismo que «Cambios de precio» (`inv_avisos_precio`): el promedio de hasta 3 compras
 * anteriores del MISMO proveedor, y si alguna entró con otro factor no se compara. Sin compras anteriores de ese proveedor, contra
 * la última de otro. `cs`: de la más nueva a la más vieja. null = no saltó o no hay con qué comparar.
 */
export function saltoDeCosto(cs: readonly CompraCorta[]): Salto | null {
  const v = cs.filter(c => c.tipo === 'compra' && c.estado === 'vigente' && c.costo !== null && c.costo > 0)
  const u = v[0]
  if (!u) return null
  const mismas = v.slice(1).filter(c => c.proveedor === u.proveedor).slice(0, 3)
  if (mismas.some(c => c.factor !== u.factor)) return null
  const otra = v.slice(1).find(c => c.proveedor !== u.proveedor)
  const antes = mismas.length ? mismas.reduce((s, c) => s + (c.costo as number), 0) / mismas.length : otra ? otra.costo as number : null
  if (antes === null) return null
  const pct = ((u.costo as number) - antes) / antes * 100
  if (Math.abs(pct) < UMBRAL_SALTO_PCT) return null
  return { pct: Math.round(pct * 10) / 10,
    contra: mismas.length ? 'contra lo que venía cobrando' : `contra ${otra?.proveedorNombre ?? 'el proveedor anterior'}` }
}
/** Por qué no tiene costo. `habia`: tuvo compras que ya no cuentan (se unió, se reasoció o la factura se anuló). Lo que no se leyó no se afirma. */
export function porQueSinPrecio(c: { aConfirmar: number; habia: boolean } | undefined): string {
  if (!c) return 'Hoy ninguna compra le da costo.'
  if (c.aConfirmar > 0) return `${c.aConfirmar === 1 ? 'Tiene 1 compra a confirmar: todavía no cuenta.' : `Tiene ${c.aConfirmar} compras a confirmar: todavía no cuentan.`}`
  return c.habia ? 'Tuvo compras, pero hoy ninguna cuenta: pasaron a otro producto o se anularon.' : 'No hay compras registradas.'
}
/** Proveedores de las compras que cuentan, del más reciente al más viejo. */
export function proveedoresDe(cs: readonly CompraCorta[]): string[] {
  const m = new Map<string, string>()
  for (const c of cs) if (c.tipo === 'compra' && c.estado === 'vigente' && !m.has(c.proveedor)) m.set(c.proveedor, c.proveedorNombre ?? c.proveedor)
  return [...m.values()]
}
/** «Mariscos Muestra y 1 más». */
export const conMas = (xs: readonly string[]): string => (xs.length <= 1 ? xs[0] ?? '' : `${xs[0]} y ${xs.length - 1} más`)

// ── Cuánto hay y cuánto se gastó ─────────────────────────────────────────────────────────────────────────────────
export interface LugarProducto {
  id: string; nombre: string; area: Area
  /** desde qué día (CR) se cuenta ahí; null = desde siempre (planilla importada) */
  desde: string | null
}
/** Un número aprobado (o importado) de este producto en un lugar, un día. */
export interface Contado { lugar: string; nombre: string; area: Area; fecha: string; cantidad: number }
export interface Hay {
  cantidad: number
  fecha: string
  area: Area
  /** lugares donde se cuenta hoy y que ese día no trajeron número: lo de arriba NO es el total. Con su último número, si tienen. */
  faltan: { nombre: string; area: Area; ultimo: { cantidad: number; fecha: string } | null }[]
}
/** El último conteo aprobado de ESTE producto, el que sea (también uno a medias): no la última fecha del área. Suma los lugares de ese día. */
export function ultimoConteo(contados: readonly Contado[], lugares: readonly LugarProducto[]): Hay | null {
  const fecha = contados.reduce((m, c) => (c.fecha > m ? c.fecha : m), '')
  if (!fecha) return null
  const deEseDia = contados.filter(c => c.fecha === fecha)
  return {
    fecha, area: deEseDia[0].area, cantidad: Math.round(deEseDia.reduce((t, c) => t + c.cantidad, 0) * 1000) / 1000,
    // un lugar agregado después de ese conteo no «falta»: ese día no se contaba ahí
    faltan: lugares.filter(l => (l.desde === null || l.desde <= fecha) && !deEseDia.some(c => c.lugar === l.id)).map(l => {
      const u = ultimoPorLugar(contados).get(l.id)
      return { nombre: l.nombre, area: l.area, ultimo: u ? { cantidad: u.cantidad, fecha: u.fecha } : null }
    }),
  }
}
export interface Conteo {
  hay: Hay | null
  /** hubo un conteo más nuevo en su área y este producto quedó sin número aprobado */
  pendiente: string | null
  /** el período que termina en ese conteo */
  periodo: { desde: string; hasta: string; seGasto: number; colones: number | null; negativo: boolean } | null
  /** por qué no hay período */
  sinPeriodo: string | null
}
/** `c`: «Consumo» del área hasta el día de `hay` (la cuenta la hace la base). null = el producto nunca se contó. */
export function armarConteo(hay: Hay | null, c: Consumo | null, producto: string, hoy: string): Conteo {
  if (!hay || !c) return { hay, pendiente: null, periodo: null, sinPeriodo: 'Todavía no se contó.' }
  const t = (iso: string) => diaTexto(iso, hoy)
  const f = c.productos.find(x => x.producto_id === producto)
  const nueva = c.fechas.filter(x => x.sirven > 0 && x.fecha > hay.fecha).map(x => x.fecha).sort().at(-1)
  const periodo = f && f.seGasto !== null && c.desde && c.hasta ? { desde: c.desde, hasta: c.hasta, seGasto: f.seGasto, colones: f.colones, negativo: f.negativo } : null
  return {
    hay, periodo,
    pendiente: nueva ? `El conteo del ${t(nueva)} no tiene número aprobado de este producto.` : null,
    sinPeriodo: periodo ? null : (f && textoMotivo(f, t, c.desde, c.hasta)) ?? 'Faltan los dos conteos.',
  }
}
/** Lo que entró (compras menos devoluciones) desde el día del conteo. null = la lista de compras no llega hasta ese día. */
export function llegoDesde(cs: readonly CompraCorta[], fecha: string, cortada: boolean): number | null {
  if (cortada && !cs.some(c => c.dia < fecha)) return null
  return Math.round(cs.filter(c => c.estado === 'vigente' && (c.tipo === 'compra' || c.tipo === 'nc') && c.dia >= fecha).reduce((s, c) => s + c.cantidad, 0) * 1000) / 1000
}
/** «Cámara fría (Cocina) y 1 más». */
export const lugaresTexto = (ls: readonly LugarProducto[]): string => conMas(ls.map(l => `${l.nombre} (${NOMBRE_AREA[l.area]})`))

/** Lo último aprobado en cada lugar (sin el producto en ese envío no hay número: no entra). */
export function ultimoPorLugar(filas: readonly Contado[]): Map<string, Contado> {
  const m = new Map<string, Contado>()
  for (const f of filas) { const x = m.get(f.lugar); if (!x || f.fecha > x.fecha) m.set(f.lugar, f) }
  return m
}

// ── Quién lo usa ─────────────────────────────────────────────────────────────────────────────────────────────────
export interface VinculoIngrediente {
  insumoId: string; insumo: string; base: string; productoId: string | null; rendimiento: number; revisado: boolean; faltaDato: boolean; desde: string | null
}
/** Los ingredientes que HOY se hacen con este producto. De cada ingrediente vale el juego con la fecha más nueva que ya empezó; si
 *  ninguno empezó, el primero (la misma regla de `_inv_insumo_vinculos`, 298). */
export function ingredientesDe(vs: readonly VinculoIngrediente[], producto: string, hoy: string): VinculoIngrediente[] {
  const por = new Map<string, VinculoIngrediente[]>()
  for (const v of vs) por.set(v.insumoId, [...(por.get(v.insumoId) ?? []), v])
  return [...por.values()].flatMap(g => {
    const fechas = [...new Set(g.map(v => v.desde ?? ''))].sort()
    const vale = fechas.filter(f => f <= hoy).at(-1) ?? fechas[0]
    return g.filter(v => (v.desde ?? '') === vale && v.productoId === producto)
  })
}
export interface LineaReceta { version: string; insumo: string | null; preparacion: string | null; cantidad: number | null; unidad: string }
export interface VersionReceta { id: string; receta: string; estado: string; numero: number | null; actualizado: string }
export interface RecetaCorta { id: string; nombre: string; area: string; tipo: string }
/** La versión que vale de cada receta: la última publicada; si no hay, el borrador más nuevo (como «Fichas»). */
export function versionesQueValen(vs: readonly VersionReceta[]): Map<string, VersionReceta> {
  const m = new Map<string, VersionReceta>()
  const peso = (v: VersionReceta) => (v.estado === 'publicada' ? 1 : 0)
  for (const v of vs) {
    if (v.estado !== 'publicada' && v.estado !== 'borrador') continue
    const x = m.get(v.receta)
    if (!x || peso(v) > peso(x) || (peso(v) === peso(x) && (peso(v) ? (v.numero ?? 0) > (x.numero ?? 0) : v.actualizado > x.actualizado))) m.set(v.receta, v)
  }
  return m
}
export interface Uso {
  id: string; nombre: string; area: string; tipo: string; publicada: boolean
  /** cuánto lleva, si lo lleva directo */
  lleva: { cantidad: number | null; unidad: string }[]
  /** si no lo lleva directo: la preparación por la que le llega */
  por: string | null
}
export interface Usos { ingredientes: VinculoIngrediente[]; recetas: Uso[] }
/** Todo lo que hace falta para saber quién usa qué, leído una vez y compartido entre fichas. */
export interface Recetario { hoy: string; vinculos: VinculoIngrediente[]; recetas: RecetaCorta[]; versiones: VersionReceta[]; lineas: LineaReceta[]; apagadas: ReadonlySet<string> }
/** Las recetas activas en el local cuya versión que vale lo lleva: directo por su ingrediente, o a través de una preparación. */
export function usosDe(r: Recetario, producto: string): Usos {
  const ingredientes = ingredientesDe(r.vinculos, producto, r.hoy)
  const receta = new Map(r.recetas.map(x => [x.id, x]))
  const valen = [...versionesQueValen(r.versiones).values()].filter(v => receta.has(v.receta) && !r.apagadas.has(v.receta))
  const por = new Map(valen.map(v => [v.id, v]))
  const lineas = r.lineas.filter(l => por.has(l.version))
  const usos = new Map<string, Uso>()
  const agregar = (campo: 'insumo' | 'preparacion', ids: ReadonlySet<string>): string[] => {
    const nuevas: string[] = []
    for (const l of lineas) {
      const id = l[campo]; const v = por.get(l.version); const x = v && receta.get(v.receta)
      if (!id || !ids.has(id) || !v || !x) continue
      const ya = usos.get(x.id)
      if (ya) { if (campo === 'insumo') ya.lleva.push({ cantidad: l.cantidad, unidad: l.unidad }); continue }
      usos.set(x.id, { ...x, publicada: v.estado === 'publicada', lleva: campo === 'insumo' ? [{ cantidad: l.cantidad, unidad: l.unidad }] : [],
        por: campo === 'insumo' ? null : receta.get(id)?.nombre ?? 'una preparación' })
      if (x.tipo === 'preparacion') nuevas.push(x.id)
    }
    return nuevas
  }
  let suben = agregar('insumo', new Set(ingredientes.map(i => i.insumoId)))
  while (suben.length) suben = agregar('preparacion', new Set(suben))   // termina: cada receta entra una sola vez
  return { ingredientes, recetas: [...usos.values()].sort((a, b) => Number(!!a.por) - Number(!!b.por) || a.nombre.localeCompare(b.nombre, 'es') || a.id.localeCompare(b.id)) }
}
const AREA_RECETA: Record<string, string> = { cocina: 'Cocina', sushi: 'Sushi', barra: 'Barra' }
export const queEs = (u: Pick<Uso, 'tipo' | 'area'>): string =>
  `${u.tipo === 'preparacion' ? 'Preparación' : u.tipo === 'reventa' ? 'Se vende tal cual' : 'Plato'} · ${AREA_RECETA[u.area] ?? u.area}`
/** El título de «Lo usan». */
export function resumenUsos(u: Usos): string {
  if (u.ingredientes.length === 0) return 'ningún ingrediente ligado'
  if (u.recetas.length === 0) return 'ninguna receta todavía'
  return u.recetas.length === 1 ? '1 receta' : `${u.recetas.length} recetas`
}

// ── Qué le falta ─────────────────────────────────────────────────────────────────────────────────────────────────
export interface Falta { clave: string; texto: string; estado: 'falta' | 'sin_comprobar' }
/** undefined = esa lectura falló o todavía no llegó: se dice «sin comprobar», no se da por bueno. */
export interface EntradaFalta {
  activo: boolean
  sinPrecio: boolean
  categoria: string
  /** ¿falta cuánto trae? null = no se pudo leer; `noVa` = marcado «No va en recetas» */
  contenido: boolean | null
  noVaEnRecetas: boolean
  inventariable: boolean | undefined
  lugares: readonly LugarProducto[] | undefined
  comprasAConfirmar: number | undefined
  usos: Usos | undefined
}
export function queLeFalta(e: EntradaFalta): Falta[] {
  if (!e.activo) return []
  const r: Falta[] = []
  const falta = (clave: string, texto: string) => r.push({ clave, texto, estado: 'falta' })
  const nose = (clave: string, texto: string) => r.push({ clave, texto, estado: 'sin_comprobar' })
  if (e.sinPrecio) falta('precio', 'Un precio: hoy ninguna compra le da costo y no tiene costo a mano.')
  if (e.contenido === null) nose('contenido', 'Cuánto trae.')
  else if (e.contenido) falta('contenido', 'Cuánto trae: sin eso no se puede costear una receta.')
  if (e.inventariable === undefined || e.lugares === undefined) nose('lugar', 'Si tiene lugar de conteo.')
  else if (e.inventariable && e.lugares.length === 0) falta('lugar', 'Un lugar de conteo: hoy no se cuenta en ninguno. Lo pone el jefe en la tablet, al contar («+ Agregar a…»).')
  if (e.comprasAConfirmar === undefined) nose('confirmar', 'Si hay compras a confirmar.')
  else if (e.comprasAConfirmar > 0) falta('confirmar', `${e.comprasAConfirmar === 1 ? 'Confirmar 1 compra' : `Confirmar ${e.comprasAConfirmar} compras`}: hasta entonces no cuenta para el costo. Se hace en «🧮 Líneas y costos».`)
  // limpieza y descartables, y lo marcado «No va en recetas», no tienen por qué estar en el Recetario
  if (e.categoria !== 'insumos' && !e.noVaEnRecetas) {
    if (e.usos === undefined) nose('ligar', 'Si algún ingrediente del Recetario se hace con esto.')
    else if (e.usos.ingredientes.length === 0) falta('ligar', 'Ligarlo a un ingrediente del Recetario: sin eso no se sabe quién lo usa.')
    else for (const i of e.usos.ingredientes) {
      if (i.faltaDato) falta(`dato:${i.insumoId}`, `Un dato para pasar de este producto a «${i.insumo}» en las recetas.`)
      else if (!i.revisado) falta(`aprovecha:${i.insumoId}`, `Confirmar cuánto se aprovecha para «${i.insumo}»: hoy dice ${cantidadTexto(i.rendimiento * 100)} % y nadie lo revisó.`)
    }
  }
  return r
}
/** «Nada» solo si todo se pudo comprobar. */
export function resumenFalta(fs: readonly Falta[]): string {
  const n = fs.filter(f => f.estado === 'falta').length
  const x = fs.length - n
  const partes = [n > 0 ? `${n} ${n === 1 ? 'cosa' : 'cosas'}` : null, x > 0 ? `${x} sin comprobar` : null].filter(Boolean)
  return partes.length ? partes.join(' y ') : 'nada'
}
