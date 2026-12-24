// 314 · Dudas del conteo: leer lo que manda la base (lista blanca) y los textos exactos de la spec §3.1. La base decide qué es una duda;
// acá solo se muestra. Contestar es una nota: no cambia ningún número. Nunca plata, costo, proveedor ni «falta», «sobra» o «pérdida».
import { horaCR, dateCR } from '../../../shared/utils'
import { nombreUnidad, numeroTexto } from './conteoLogica'

export type ClaseDuda = 'lugar_sin_numero' | 'subio' | 'bajo'
export type Causa = 'llego' | 'antes_mal' | 'otro_producto' | 'otra_unidad' | 'se_uso' | 'se_rompio' | 'no_esta' | 'no_se'
export const TEXTO_CAUSA: Readonly<Record<Causa, string>> = {
  llego: 'Llegó mercadería', antes_mal: 'El número de antes estaba mal', otro_producto: 'Es otro producto', otra_unidad: 'Se cuenta en otra unidad',
  se_uso: 'Se usó o se vendió', se_rompio: 'Se rompió o se tiró', no_esta: 'No está acá', no_se: 'No sé',
}
/** Las respuestas de cada clase, en el orden en que se ven. Las de «lugar sin número», solo cuando ese lugar ya no se puede contar. */
export const CAUSAS: Readonly<Record<ClaseDuda, readonly Causa[]>> = {
  subio: ['llego', 'antes_mal', 'otro_producto', 'otra_unidad', 'no_se'],
  bajo: ['se_uso', 'se_rompio', 'antes_mal', 'otro_producto', 'otra_unidad', 'no_se'],
  lugar_sin_numero: ['no_esta', 'antes_mal', 'otro_producto', 'no_se'],
}
export interface CompraAntes { cantidad: number; fecha: string }
export interface LugarDeDuda { id: string; nombre: string; cantidad: number }
interface Base {
  id: string; clase: ClaseDuda; nombre: string; unidad: string; lugar: string | null
  habia: number; entro: number; quedo: number | null; serie: { fecha: string; cantidad: number }[]; compraAntes: CompraAntes | null
  causa: Causa | null; cantidad: number | null; otroProducto: string | null; contesto: string | null; contestadaEn: string | null
}
export interface Duda extends Base { huella: string; productoId: string; lugarId: string | null; enLugar: boolean
  /** Cuánto se contó en cada lugar; primero donde más cambió. Es adonde se puede ir a recontar. */
  lugares: LugarDeDuda[] }
export interface VerDudas { disponible: boolean; fecha: string; anterior: string | null; ceros: number; dudas: Duda[] }
export type EstadoDuda = 'abierta' | 'contestada' | 'resuelta' | 'anulada' | 'sin_respuesta'
export interface DudaGerencia extends Base { fechaA: string; estado: EstadoDuda; vista: boolean; motivo: 'mismo_dia' | 'nunca_comprado' | 'dos_areas' | null
  resueltaComo: string | null; ahora: number | null; antesDijo: number
  /** Lo último que contestó antes de que la duda cambiara (se recontó, se resolvió o pasó a gerencia). Solo si no hay una respuesta que valga. */
  previa: { causa: Causa; cantidad: number | null; otroProducto: string | null; contesto: string | null; contestadaEn: string | null } | null }
export interface VerDudasGerencia { aplica: boolean; dudas: DudaGerencia[] }

type O = Record<string, unknown>
const o = (d: unknown): O => (d && typeof d === 'object' && !Array.isArray(d) ? d as O : {})
const a = (d: unknown): unknown[] => (Array.isArray(d) ? d : [])
const s = (x: unknown): string => (typeof x === 'string' ? x : '')
const sn = (x: unknown): string | null => (typeof x === 'string' && x ? x : null)
const nn = (x: unknown): number | null => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x))

function leerBase(x: O): Base | null {
  const clase = s(x.clase) as ClaseDuda
  if (!s(x.id) || !(clase in CAUSAS)) return null      // una clase que esta app no conoce no se muestra
  const ca = o(x.compra_antes); const cant = nn(ca.cantidad); const causa = s(x.causa)
  return { id: s(x.id), clase, nombre: s(x.nombre), unidad: s(x.unidad), lugar: sn(x.lugar), habia: nn(x.habia) ?? 0, entro: nn(x.entro) ?? 0, quedo: nn(x.quedo),
    serie: a(x.serie).flatMap(y => { const [f, q] = a(y); const n = nn(q); return s(f) && n !== null ? [{ fecha: s(f), cantidad: n }] : [] }),
    compraAntes: cant !== null && s(ca.fecha) ? { cantidad: cant, fecha: s(ca.fecha) } : null,
    causa: causa in TEXTO_CAUSA ? causa as Causa : null, cantidad: nn(x.cantidad), otroProducto: sn(x.otro_producto), contesto: sn(x.contesto), contestadaEn: sn(x.contestada_en) }
}
export function parsearDudas(d: unknown): VerDudas {
  const r = o(d)
  return { disponible: r.disponible === true, fecha: s(r.fecha), anterior: sn(r.anterior), ceros: nn(r.ceros) ?? 0,
    dudas: a(r.dudas).flatMap(y => { const x = o(y); const b = leerBase(x)
      return b ? [{ ...b, huella: s(x.huella), productoId: s(x.producto_id), lugarId: sn(x.lugar_id), enLugar: x.en_lugar === true,
        lugares: a(x.lugares).flatMap(z => { const l = o(z); const q = nn(l.cantidad); return s(l.id) && q !== null ? [{ id: s(l.id), nombre: s(l.nombre), cantidad: q }] : [] }) }] : [] }) }
}
const leerPrevia = (x: O): DudaGerencia['previa'] => (s(x.causa) in TEXTO_CAUSA
  ? { causa: s(x.causa) as Causa, cantidad: nn(x.cantidad), otroProducto: sn(x.otro_producto), contesto: sn(x.contesto), contestadaEn: sn(x.en) } : null)
const ESTADOS: readonly string[] = ['abierta', 'contestada', 'resuelta', 'anulada', 'sin_respuesta']
export function parsearDudasGerencia(d: unknown): VerDudasGerencia {
  const r = o(d)
  return { aplica: r.aplica === true, dudas: a(r.dudas).flatMap(y => { const x = o(y); const b = leerBase(x)
    return b ? [{ ...b, fechaA: s(x.fecha_a), estado: (ESTADOS.includes(s(x.estado)) ? s(x.estado) : 'abierta') as EstadoDuda, vista: x.vista === true,
      motivo: sn(x.para_motivo) as DudaGerencia['motivo'], resueltaComo: sn(x.resuelta_como), ahora: nn(x.ahora), antesDijo: nn(x.antes_dijo) ?? 0, previa: leerPrevia(o(x.previa)) }] : [] }) }
}

const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'set', 'oct', 'nov', 'dic']
/** «lun 14»; de otro mes que `ref`, «lun 30-nov». */
export function diaCorto(iso: string, ref?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return iso
  const dia = `${DIAS[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()]} ${+m[3]}`
  return ref && ref.slice(0, 7) === iso.slice(0, 7) ? dia : `${dia}-${MESES[+m[2] - 1]}`
}
/** Los gramos se dicen; lo demás se cuenta por envase o unidad y el número alcanza («había 4 acá»). */
const conGramos = (n: number, unidad: string) => `${numeroTexto(n)}${unidad.trim().toLowerCase() === 'g' ? ' g' : ''}`
const conUnidad = (n: number, unidad: string) => `${numeroTexto(n)} ${nombreUnidad(unidad, n)}`

/** `hoy`: la fecha de Costa Rica. El día del conteo se dice «hoy»; si se cierra tarde, se dice qué día fue. */
export function textoDuda(d: Base, v: { anterior: string | null; fecha: string }, hoy: string): string {
  const antes = v.anterior ? diaCorto(v.anterior, v.fecha) : 'el conteo pasado'
  const esHoy = v.fecha === hoy
  const dia = esHoy ? 'hoy' : `el ${diaCorto(v.fecha, v.fecha)}`
  if (d.clase === 'lugar_sin_numero') return `El ${antes} había ${conGramos(d.habia, d.unidad)} acá. ${esHoy ? 'Hoy' : `El ${diaCorto(v.fecha, v.fecha)}`} este lugar no tiene número.`
  const paso = `Pasó de ${numeroTexto(d.habia)} a ${conUnidad(d.quedo ?? 0, d.unidad)}`
  if (d.clase === 'bajo') return `${paso} y no encontramos compras.`
  if (d.entro > 0) return `${paso}. Encontramos compras por ${numeroTexto(d.entro)} entre el ${antes} y ${dia}.`
  if (d.compraAntes) return `Pasó de ${conGramos(d.habia, d.unidad)} a ${conGramos(d.quedo ?? 0, d.unidad)}. Hay una compra de ${conGramos(d.compraAntes.cantidad, d.unidad)} del ${diaCorto(d.compraAntes.fecha, v.fecha)}, anterior al conteo pasado. ¿Llegó después?`
  return `${paso}. No encontramos compras entre el ${antes} y ${dia}.`
}
export const textoSerie = (d: Base, fecha: string, hoy: string): string => (d.serie.length === 0 || d.quedo === null ? ''
  : `Últimos conteos: ${d.serie.map(x => numeroTexto(x.cantidad)).join(' · ')} · ${fecha === hoy ? 'hoy ' : ''}${numeroTexto(d.quedo)}`)
/** Cómo se reparte el total, si se contó en más de un lugar: «el total» no se teclea en uno solo. */
export const textoReparto = (d: Duda): string => (d.lugares.length < 2 ? '' : `Contado por lugar: ${d.lugares.map(l => `${l.nombre} ${conGramos(l.cantidad, d.unidad)}`).join(' · ')}`)
export const tituloDuda = (d: Base): string => (d.clase === 'lugar_sin_numero' ? d.lugar ?? 'Un lugar' : d.clase === 'subio' ? 'subió' : 'bajó')
export const tituloBloque = (n: number): string => `Para mirar antes de cerrar · ${n}`
export const textoCeros = (n: number): string => (n === 1 ? '1 producto que la vez pasada estaba en cero sigue sin número.' : `${n} productos que la vez pasada estaban en cero siguen sin número.`)
/** Hasta que salga el PR 2 («Pendientes del jefe»): después de cerrar no hay dónde contestar, y se dice. */
export const textoSinContestar = (n: number): string => (n === 1 ? 'Queda 1 sin contestar. Se cierra igual y la ve gerencia. Después de cerrar ya no se contesta acá.'
  : `Quedan ${n} sin contestar. Se cierra igual y las ve gerencia. Después de cerrar ya no se contestan acá.`)
export const SIN_SENAL_AVISOS = 'Sin señal: todavía no se pueden ver los avisos. Lo contado está guardado.'
export const FALTA_MANDAR = 'guardada acá, falta mandar'

export const textoRespuesta = (r: { causa: Causa; cantidad: number | null; otroProducto: string | null }): string =>
  `${TEXTO_CAUSA[r.causa]}${r.causa === 'se_rompio' && r.cantidad !== null ? `: ${numeroTexto(r.cantidad)}` : ''}${r.causa === 'otro_producto' && r.otroProducto ? `: ${r.otroProducto}` : ''}`
export const horaTexto = (iso: string | null): string => (iso ? horaCR(iso) : '')

// ── Gerencia ──
const MOTIVO: Readonly<Record<string, string>> = {
  mismo_dia: 'Se explica con una compra del mismo día. No se le pregunta al jefe.',
  nunca_comprado: 'Nunca se compró con este nombre: ¿se hace acá o se compra con otro? No se le pregunta al jefe.',
  dos_areas: 'Se cuenta en Barra y en Cocina. No se le pregunta a ningún jefe.',
}
/** `cerrado`: el jefe ya cerró ese conteo; lo que no le salió, ya no le va a salir. */
export function textoEstadoDuda(d: DudaGerencia, cerrado = false): string {
  if (d.estado === 'resuelta') return d.resueltaComo === 'compra' ? 'Se explicó: se cargó una compra.' : d.resueltaComo !== 'reconteo' ? 'Ya no sale: cambió otro dato.'
    : d.ahora === null ? 'Se resolvió: dijeron que no está acá.' : d.quedo === null ? `Se contó: ${conGramos(d.ahora, d.unidad)}.` : `Se recontó: de ${numeroTexto(d.quedo)} a ${conGramos(d.ahora, d.unidad)}.`
  if (d.estado === 'anulada') return 'Anulada: el producto se dio de baja.'
  if (d.causa) return ''
  if (d.motivo) return MOTIVO[d.motivo] ?? ''
  if (d.estado === 'sin_respuesta') return d.vista ? 'Sin respuesta.' : 'Sin respuesta: no le llegó a salir al jefe.'
  if (d.vista) return 'Sin contestar.'
  return cerrado ? 'No se le preguntó al jefe: cerró antes de que le saliera (ve hasta 5, o se cargó un dato después).' : 'Sin contestar: todavía no le salió al jefe (ve hasta 5).'
}
export const quienContesto = (d: Pick<Base, 'contesto' | 'contestadaEn'>): string => (!d.contestadaEn ? d.contesto ?? '' : `${d.contesto ?? 'Jefe'} · ${diaCorto(dateCR(d.contestadaEn), dateCR(d.contestadaEn))}, ${horaCR(d.contestadaEn)}`)
export const textoComprasPeriodo = (d: Base): string => (d.entro > 0 ? conUnidad(d.entro, d.unidad) : 'ninguna')
