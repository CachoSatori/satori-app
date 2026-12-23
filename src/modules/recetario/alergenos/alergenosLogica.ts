/**
 * Recetario → alérgenos (mig 311): lógica pura. La regla de toda la pantalla: «sin confirmar» NUNCA se lee como «no tiene».
 * Lo que está confirmado lo decide la base (`recetario_alergenos`); acá solo se traduce. Si no se pudo leer, se dice
 * «falta confirmar», no se supone nada.
 */
export const ALERGENOS = [
  ['gluten', 'Gluten', 'trigo, cebada, panko, cerveza'],
  ['crustaceos', 'Crustáceos', 'camarón, langosta, cangrejo'],
  ['huevo', 'Huevo', 'mayonesa'],
  ['pescado', 'Pescado', 'dashi, salsa de pescado'],
  ['mani', 'Maní', null],
  ['soja', 'Soja', 'salsa de soya, tofu, miso'],
  ['lacteos', 'Lácteos', 'leche, queso, mantequilla'],
  ['frutos_de_cascara', 'Frutos de cáscara', 'nuez, almendra, marañón'],
  ['apio', 'Apio', null],
  ['mostaza', 'Mostaza', null],
  ['sesamo', 'Sésamo', 'ajonjolí, tahini'],
  ['sulfitos', 'Sulfitos', 'vino, algunos vinagres'],
  ['altramuces', 'Altramuces', 'lupino'],
  ['moluscos', 'Moluscos', 'pulpo, calamar, almeja'],
] as const satisfies readonly (readonly [string, string, string | null])[]

const NOMBRE = new Map<string, string>(ALERGENOS.map(([id, n]) => [id, n]))
export const nombreAlergeno = (a: string) => NOMBRE.get(a) ?? a
/** «gluten, soja», en el orden de la lista. */
export const listaTexto = (as: readonly string[]) =>
  [...as].sort((a, b) => orden(a) - orden(b)).map(a => nombreAlergeno(a).toLowerCase()).join(', ')
const orden = (a: string) => { const i = ALERGENOS.findIndex(([id]) => id === a); return i < 0 ? 99 : i }

export interface InsumoAlergenos {
  id: string; nombre: string; alergenos: string[]; confirmado: boolean
  confirmadoEn: string | null; confirmadoPor: string | null
  /** Recetas en uso que lo llevan, también por adentro de una preparación. */
  recetas: number; publicadas: number
}
export interface AlergenosFicha {
  nombre: string; activa: boolean
  publicada: boolean
  /** Solo si el dueño declaró los alérgenos de ESA versión y nada de adentro cambió. Nunca sale de contar ingredientes. */
  confirmada: boolean
  contiene: string[]
  /** Los que nombran los pasos, notas o «Cuidado» (búsqueda de palabras: una ayuda, no una prueba). */
  enTexto: string[]
  faltan: number; preparaciones: number; dudas: boolean
}
export interface DatosAlergenos { puedeConfirmar: boolean; insumos: InsumoAlergenos[]; fichas: Map<string, AlergenosFicha> }

const o = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const textos = (v: unknown): string[] | null => (Array.isArray(v) && v.every(x => typeof x === 'string') ? v as string[] : null)
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const s = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null)

/** null si la respuesta no es la esperada: una fila que no se entiende no se saltea (se leería como «no falta nada»). */
export function parsearAlergenos(d: unknown): DatosAlergenos | null {
  const r = o(d)
  if (!Array.isArray(r.insumos) || !Array.isArray(r.fichas)) return null
  const insumos: InsumoAlergenos[] = []
  for (const x of r.insumos.map(o)) {
    const id = s(x.id), alergenos = textos(x.alergenos)
    if (!id || !alergenos || typeof x.confirmado !== 'boolean') return null
    insumos.push({ id, nombre: s(x.nombre) ?? '(sin nombre)', alergenos, confirmado: x.confirmado, confirmadoEn: s(x.confirmado_en),
      confirmadoPor: s(x.confirmado_por), recetas: n(x.recetas) ?? 0, publicadas: n(x.publicadas) ?? 0 })
  }
  const fichas = new Map<string, AlergenosFicha>()
  for (const x of r.fichas.map(o)) {
    const id = s(x.receta), contiene = textos(x.contiene), enTexto = textos(x.en_texto), faltan = n(x.faltan), preparaciones = n(x.preparaciones)
    if (!id || !contiene || !enTexto || faltan === null || preparaciones === null) return null
    fichas.set(id, { nombre: s(x.nombre) ?? '(sin nombre)', activa: x.activa !== false, enTexto, publicada: x.publicada === true, confirmada: x.confirmada === true, contiene, faltan, preparaciones, dudas: x.dudas === true })
  }
  return { puedeConfirmar: r.puede_confirmar === true, insumos, fichas }
}

/** Los que nombra el texto y no están en lo que ya se sabe. */
export const soloEnTexto = (a: Pick<AlergenosFicha, 'contiene' | 'enTexto'>) => a.enTexto.filter(x => !a.contiene.includes(x))
/** Todo lo de adentro está listo para que el dueño declare la ficha. */
export const listaParaDeclarar = (a: AlergenosFicha) => a.publicada && a.faltan === 0 && a.preparaciones === 0

/** Cómo se lee una ficha. `ok` solo si el dueño la declaró; en cualquier otro caso el texto dice «falta confirmar». */
export function fichaTexto(a: AlergenosFicha | null | undefined): { ok: boolean; texto: string } {
  if (!a) return { ok: false, texto: 'falta confirmar (no se pudo leer el detalle)' }
  if (a.confirmada) {
    return { ok: true, texto: a.contiene.length > 0 ? `contiene ${listaTexto(a.contiene)} (declarado por el dueño)` : 'ninguno de los 14 (declarado por el dueño)' }
  }
  const nombra = soloEnTexto(a)
  const por = [
    a.faltan > 0 ? (a.faltan === 1 ? '1 ingrediente sin confirmar' : `${a.faltan} ingredientes sin confirmar`) : null,
    a.preparaciones > 0 ? (a.preparaciones === 1 ? '1 preparación sin publicar' : `${a.preparaciones} preparaciones sin publicar`) : null,
    a.dudas ? 'el jefe dejó dudas' : null,
    !a.publicada ? 'la ficha no está publicada' : null,
    nombra.length > 0 ? `el texto nombra ${listaTexto(nombra)}` : null,
  ].filter(Boolean)
  const motivo = por.length ? por.join(' · ') : 'el dueño todavía no los declaró'
  return { ok: false, texto: a.contiene.length > 0 ? `contiene ${listaTexto(a.contiene)}; falta confirmar el resto (${motivo})` : `falta confirmar (${motivo})` }
}

export interface TextoFicha { ficha: string; propia: boolean; origen: string; pasos: string[]; cuidado: string[]; notas: string[] }
export interface DudaFicha { id: string; ficha: string; publicada: boolean; textos: string[]; nombra: string[] }
/** Una ficha abierta para declarar: lo que lleva y todo lo escrito, de ella y de lo que lleva adentro. */
export interface FichaParaDeclarar {
  receta: string; nombre: string; puedeDeclarar: boolean; publicada: boolean; version: string | null; huella: string | null; confirmada: boolean
  contiene: string[]; declarado: string[] | null; enEscrito: string[]; faltan: number; preparaciones: number
  lleva: { nombre: string; alergenos: string[]; confirmado: boolean }[]; textos: TextoFicha[]; dudas: DudaFicha[]
}

export function parsearFicha(d: unknown): FichaParaDeclarar | null {
  const r = o(d)
  const receta = s(r.receta), contiene = textos(r.contiene), enEscrito = textos(r.en_escrito), faltan = n(r.faltan), preparaciones = n(r.preparaciones)
  if (!receta || !contiene || !enEscrito || faltan === null || preparaciones === null || !Array.isArray(r.lleva) || !Array.isArray(r.textos) || !Array.isArray(r.dudas)) return null
  const lleva: FichaParaDeclarar['lleva'] = []
  for (const x of r.lleva.map(o)) {
    const alergenos = textos(x.alergenos)
    if (!alergenos) return null
    lleva.push({ nombre: s(x.nombre) ?? '(sin nombre)', alergenos, confirmado: x.confirmado === true })
  }
  const escritos: TextoFicha[] = []
  for (const x of r.textos.map(o)) {
    const pasos = textos(x.pasos), cuidado = textos(x.cuidado), notas = textos(x.notas)
    if (!pasos || !cuidado || !notas) return null      // un texto que no se pudo leer no se esconde: no se declara a ciegas
    escritos.push({ ficha: s(x.ficha) ?? '(sin nombre)', propia: x.propia === true, origen: s(x.origen) ?? '', pasos, cuidado, notas })
  }
  const dudas: DudaFicha[] = []
  for (const x of r.dudas.map(o)) {
    const id = s(x.id), ts = textos(x.textos), nombra = textos(x.nombra)
    if (!id || !ts || !nombra) return null
    dudas.push({ id, ficha: s(x.ficha) ?? '(sin nombre)', publicada: x.publicada === true, textos: ts, nombra })
  }
  return { receta, nombre: s(r.nombre) ?? '(sin nombre)', puedeDeclarar: r.puede_declarar === true, publicada: r.publicada === true, version: s(r.version), huella: s(r.huella),
    confirmada: r.confirmada === true, contiene, declarado: textos(r.declarado), enEscrito, faltan, preparaciones, lleva, textos: escritos, dudas }
}

/** Qué se puede declarar con lo que se marcó. La base vuelve a mirar todo; esto solo dice por qué no, antes de tocar. */
export function paraDeclarar(f: FichaParaDeclarar, marcados: readonly string[], resueltas: readonly string[], textoRevisado: boolean):
  { lista: string[]; nombra: string[]; pideRevisar: boolean; frena: string | null } {
  const lista = [...new Set([...f.contiene, ...marcados])]
  const pendientes = f.dudas.filter(d => !(d.publicada && resueltas.includes(d.id)))
  const nombra = [...new Set([...f.enEscrito, ...pendientes.flatMap(d => d.nombra)])].filter(a => !lista.includes(a))
  const pideRevisar = nombra.length > 0 && lista.length > 0
  const frena = !f.publicada ? 'La ficha no está publicada.'
    : f.faltan > 0 ? `Primero confirmá ${f.faltan === 1 ? 'el ingrediente que falta' : `los ${f.faltan} ingredientes que faltan`} en «Ingredientes».`
    : f.preparaciones > 0 ? 'Lleva una preparación sin publicar: primero esa.'
    : f.dudas.some(d => !d.publicada) ? 'El jefe mandó una duda que todavía no se publicó ni se devolvió: primero eso, en «Para publicar».'
    : pendientes.length > 0 ? 'Hay una duda del jefe sin resolver: averiguala y marcala.'
    : nombra.length > 0 && lista.length === 0 ? `No se puede declarar «ninguno»: el texto nombra ${listaTexto(nombra)}.`
    : pideRevisar && !textoRevisado ? `El texto nombra ${listaTexto(nombra)}: marcalo, o decí que no lo tiene.` : null
  return { lista, nombra, pideRevisar, frena }
}

export type FiltroAlergenos = 'faltan' | 'confirmados'
const plano = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
/** El orden de la base (lo que más recetas lleva, primero) se respeta. */
export const filtrarInsumos = (xs: readonly InsumoAlergenos[], f: FiltroAlergenos, texto: string) =>
  xs.filter(x => x.confirmado === (f === 'confirmados') && plano(x.nombre).includes(plano(texto.trim())))

export const usosTexto = (x: Pick<InsumoAlergenos, 'recetas' | 'publicadas'>) =>
  x.recetas === 0 ? 'no lo lleva ninguna receta'
    : `${x.recetas === 1 ? 'lo lleva 1 receta' : `lo llevan ${x.recetas} recetas`}${x.publicadas > 0 ? ` (${x.publicadas} ${x.publicadas === 1 ? 'publicada' : 'publicadas'})` : ''}`

/** Lo que falta confirmar de una propuesta del jefe, por sus renglones (`clave` de publicarLogica: i: ingrediente, s: preparación). */
export function faltanDeLineas(lineas: readonly { clave: string; nombre: string }[], d: DatosAlergenos | null): string[] | null {
  if (!d) return null
  const insumo = new Map(d.insumos.map(i => [i.id, i.confirmado]))
  const lista = (f: AlergenosFicha | undefined) => !!f && listaParaDeclarar(f) && !f.dudas
  const falta = (c: string) => c.startsWith('i:') ? insumo.get(c.slice(2)) !== true : c.startsWith('s:') ? !lista(d.fichas.get(c.slice(2))) : true
  return [...new Set(lineas.filter(l => falta(l.clave)).map(l => l.nombre))]
}
