// 316 · «Anotar merma» (docs/specs/SPEC-merma.md, PR 1): qué se puede tirar, cómo se dice y qué se pregunta antes de guardar. Puro, sin red ni DOM.
// La tablet nunca ve plata, proveedor ni quién anotó: el parser copia solo los campos permitidos, aunque la base mandara otros.
import { contenidoTexto, enGramos, FRACCIONES, nombreUnidad, numeroTexto, UMBRAL_GRAMOS, type Area, type CatalogoConteo, type ProductoConteo } from './conteoLogica'

export type Motivo = 'se_vencio' | 'se_cayo' | 'sobro' | 'salio_mal' | 'volvio' | 'otro'
export const TEXTO_MOTIVO: Readonly<Record<Motivo, string>> = {
  se_vencio: 'Se venció o se puso feo', se_cayo: 'Se cayó o se rompió', sobro: 'Sobró preparado', salio_mal: 'Salió mal', volvio: 'Volvió del salón', otro: 'Otro',
}
/** Los de un producto contado (PR 1). Los demás son de un plato o una preparación (PR 3). */
export const MOTIVOS_PRODUCTO: readonly Motivo[] = ['se_vencio', 'se_cayo', 'otro']
export type MotivoAnular = 'producto' | 'cantidad' | 'no_era' | 'repetida' | 'deshecha'
export const TEXTO_ANULAR: Readonly<Record<MotivoAnular, string>> = {
  producto: 'Me equivoqué de producto', cantidad: 'Me equivoqué de cantidad', no_era: 'No era merma', repetida: 'Estaba repetida', deshecha: 'La deshizo al momento',
}
export const MOTIVOS_ANULAR: readonly MotivoAnular[] = ['producto', 'cantidad', 'no_era', 'repetida']
export const NOTA_MAX = 80

/** Una merma como la muestra la tablet. */
export interface FilaMerma {
  id: string; producto_id: string; nombre: string; cantidad: number; unidad: string
  /** Lo que se tecleó, si fue en kilos (la base convirtió). */
  kilos: number | null
  motivo: Motivo; nota: string | null
  momento: string; dia: string; anulada: boolean
}
export interface MermaHoy { disponible: boolean; hoy: string; ahora: string; siempre: string[]; mermas: FilaMerma[] }

const o = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {})
const a = (x: unknown): unknown[] => (Array.isArray(x) ? x : [])
const s = (x: unknown): string => (typeof x === 'string' ? x : '')
const n = (x: unknown): number | null => { const v = typeof x === 'number' ? x : x == null || x === '' ? NaN : Number(x); return Number.isFinite(v) ? v : null }
const motivo = (x: unknown): Motivo => (s(x) in TEXTO_MOTIVO ? x as Motivo : 'otro')
function parsearFila(x: unknown): FilaMerma | null {
  const r = o(x); const cantidad = n(r.cantidad)
  if (!s(r.id) || cantidad === null) return null
  return { id: s(r.id), producto_id: s(r.producto_id), nombre: s(r.nombre), cantidad, unidad: s(r.unidad), kilos: r.tecleado_unidad === 'kg' ? n(r.tecleado) : null,
    motivo: motivo(r.motivo), nota: s(r.nota) || null, momento: s(r.momento), dia: s(r.dia), anulada: r.anulada === true }
}
export function parsearMermaHoy(x: unknown): MermaHoy {
  const r = o(x)
  return { disponible: r.disponible === true, hoy: s(r.hoy), ahora: s(r.ahora), siempre: a(r.siempre).map(s).filter(Boolean),
    mermas: a(r.mermas).map(parsearFila).filter((f): f is FilaMerma => f !== null) }
}

// ── Gerencia ──
export interface MermaGerencia extends Omit<FilaMerma, 'dia' | 'anulada'> {
  unidad_hoy: string; recibida_en: string; quien: string | null; aparato: string | null
  anulada: { en: string; motivo: MotivoAnular; quien: string | null } | null
}
export function parsearMermasGerencia(x: unknown): MermaGerencia[] {
  return a(x).flatMap(y => {
    const f = parsearFila(y); if (!f) return []
    const r = o(y); const { dia: _d, anulada: _a, ...resto } = f
    void _d; void _a
    return [{ ...resto, unidad_hoy: s(r.unidad_hoy), recibida_en: s(r.recibida_en), quien: s(r.quien) || null, aparato: s(r.aparato) || null,
      anulada: s(r.anulada_en) ? { en: s(r.anulada_en), motivo: (s(r.anulada_motivo) in TEXTO_ANULAR ? r.anulada_motivo : 'no_era') as MotivoAnular, quien: s(r.anulo) || null } : null }]
  })
}
/** Un producto del período: el total y por qué. Con la unidad de cada anotación: si el producto cambió de unidad, son dos renglones y no se suman. */
export interface ProductoMerma { clave: string; nombre: string; unidad: string; cambioUnidad: boolean; total: number; motivos: { motivo: Motivo; cantidad: number }[]; filas: MermaGerencia[] }
export function porProducto(ms: readonly MermaGerencia[]): ProductoMerma[] {
  const m = new Map<string, MermaGerencia[]>()
  for (const x of ms) { const k = `${x.producto_id}|${x.unidad}`; m.set(k, [...(m.get(k) ?? []), x]) }
  const suma = (xs: readonly MermaGerencia[]) => Math.round(xs.filter(x => !x.anulada).reduce((t, x) => t + x.cantidad, 0) * 1000) / 1000
  return [...m].map(([clave, filas]) => ({ clave, filas, nombre: filas[0].nombre, unidad: filas[0].unidad, cambioUnidad: !!filas[0].unidad_hoy && filas[0].unidad_hoy !== filas[0].unidad, total: suma(filas),
    motivos: (Object.keys(TEXTO_MOTIVO) as Motivo[]).map(q => ({ motivo: q, cantidad: suma(filas.filter(f => f.motivo === q)) })).filter(q => q.cantidad > 0).sort((x, y) => y.cantidad - x.cantidad) }))
    .sort((x, y) => vivas(y.filas) - vivas(x.filas) || x.nombre.localeCompare(y.nombre, 'es'))
}
export const vivas = (ms: readonly MermaGerencia[]): number => ms.filter(x => !x.anulada).length

// ── Cómo se dice ──
/** 1200 → «1 200» (espacio duro); 2,5 → «2,5». */
const conMiles = (x: number) => numeroTexto(x).replace(/^\d{4,}/, e => e.replace(/\B(?=(\d{3})+$)/g, '\u00a0'))
/** «800 g» · «3 ud» · «½ galón» · «2 ½ botellas» · «1,2 kg». */
export function cantidadTexto(x: number, unidad: string, kilos: number | null = null): string {
  if (kilos !== null) return `${conMiles(kilos)} kg`
  if (enGramos(unidad)) return `${conMiles(x)} g`
  const entero = Math.trunc(x); const f = FRACCIONES.find(y => Math.abs(y.valor - (x - entero)) < 1e-9)
  return `${f ? (entero ? `${entero} ${f.texto}` : f.texto) : conMiles(x)} ${nombreUnidad(unidad, x <= 1 ? 1 : 2)}`
}
const minuscula = (t: string) => t.charAt(0).toLowerCase() + t.slice(1)
/** «se venció o se puso feo» · «otro: se mojó». */
export const motivoTexto = (m: Motivo, nota: string | null): string => (m === 'otro' && nota ? `otro: ${nota}` : minuscula(TEXTO_MOTIVO[m]))
/** «se cuenta en gramos» · «se cuenta por unidad de 5 kg» · «se cuenta por botella». */
export function comoSeCuenta(p: ProductoConteo): string {
  if (enGramos(p.unidad)) return 'se cuenta en gramos'
  const c = contenidoTexto(p); const u = p.unidad.trim().toLowerCase() === 'ud' ? 'unidad' : nombreUnidad(p.unidad, 1)
  return `se cuenta por ${u}${c ? ` de ${c}` : ''}`
}
export const enSentencia = (nombre: string, x: { cantidad: number; unidad: string; kilos: number | null; motivo: Motivo; nota: string | null }): string =>
  `Anotado: ${cantidadTexto(x.cantidad, x.unidad, x.kilos)} de ${nombre} · ${motivoTexto(x.motivo, x.nota)}.`

// ── Kilos ──
/** ¿Se puede teclear en kilos? En gramos, siempre; por unidad, solo si está cargado cuánto pesa (RC-6: nunca se inventa un factor). */
export const admiteKilos = (p: ProductoConteo): boolean => enGramos(p.unidad)
  || (p.unidad.trim().toLowerCase() === 'ud' && p.unidad_base === 'g' && typeof p.contenido_base === 'number' && p.contenido_base > 1)
/** La misma cuenta que hace la base (316): solo para mostrarla mientras no llegó. */
export const deKilos = (kg: number, p: ProductoConteo): number =>
  Math.round(kg * 1000 / (enGramos(p.unidad) ? 1 : p.contenido_base ?? 1) * 1e6) / 1e6

// ── Lo que se pregunta antes de guardar ──
/** Tope fijo por unidad (nunca por el stock): más que esto en una sola merma es raro. Provisorio. */
export const TOPE: Readonly<Record<string, number>> = { g: 10_000, ud: 48, botella: 12, litro: 12, paquete: 12, galon: 6, 'galón': 6, cubeta: 4, orden: 20 }
export const TOPE_KILOS = 10
/** Cuánto para atrás se mira «ya se anotó lo mismo». */
export const MIN_REPETIDA = 10
export type Pregunta = { que: 'gramos' } | { que: 'raro' } | { que: 'repetida'; min: number }
export interface AntesDeGuardar { producto: ProductoConteo; valor: number; enKilos: boolean }
/** La próxima pregunta sin contestar, o null: se guarda. `recientes`: lo anotado de ese producto, con hace cuántos minutos. */
export function preguntaDe(x: AntesDeGuardar, recientes: readonly { cantidad: number; min: number }[], contestadas: ReadonlySet<Pregunta['que']>): Pregunta | null {
  const u = x.producto.unidad.trim().toLowerCase()
  if (u === 'g' && !x.enKilos && x.valor < UMBRAL_GRAMOS && !contestadas.has('gramos')) return { que: 'gramos' }
  if (x.valor > (x.enKilos ? TOPE_KILOS : TOPE[u] ?? 20) && !contestadas.has('raro')) return { que: 'raro' }
  const q = x.enKilos ? deKilos(x.valor, x.producto) : x.valor
  const r = recientes.filter(y => y.min >= 0 && y.min <= MIN_REPETIDA && Math.abs(y.cantidad - q) < 1e-6).sort((y, z) => y.min - z.min)[0]
  return r && !contestadas.has('repetida') ? { que: 'repetida', min: Math.floor(r.min) } : null
}
export function textoPregunta(p: Pregunta, x: AntesDeGuardar): string {
  const t = x.enKilos ? cantidadTexto(0, 'g', x.valor) : cantidadTexto(x.valor, x.producto.unidad)
  if (p.que === 'gramos') return x.valor === 1 ? '¿Es 1 gramo o 1 kilo?' : `¿Son ${numeroTexto(x.valor)} gramos o ${numeroTexto(x.valor)} kilos?`
  if (p.que === 'raro') return `¿Seguro que son ${t}?`
  const uno = x.valor <= 1 && !x.enKilos && !enGramos(x.producto.unidad)
  return `${p.min < 1 ? 'Recién' : `Hace ${p.min} min`} ya se ${uno ? 'anotó' : 'anotaron'} ${t} de este producto. ¿Es otra?`
}

// ── La lista ──
export const productosDe = (c: CatalogoConteo): ProductoConteo[] =>
  [...new Map(c.lugares.flatMap(l => l.productos).map(p => [p.id, p])).values()]
export const nombreJefe = (area: Area) => (area === 'barra' ? 'Barra' : 'Cocina')
