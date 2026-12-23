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
  publicada: boolean; confirmada: boolean; contiene: string[]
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
    const id = s(x.receta), contiene = textos(x.contiene), faltan = n(x.faltan), preparaciones = n(x.preparaciones)
    if (!id || !contiene || faltan === null || preparaciones === null) return null
    fichas.set(id, { publicada: x.publicada === true, confirmada: x.confirmada === true, contiene, faltan, preparaciones, dudas: x.dudas === true })
  }
  return { puedeConfirmar: r.puede_confirmar === true, insumos, fichas }
}

/** Cómo se lee una ficha. `ok` solo con todo confirmado; en cualquier otro caso el texto empieza con «falta confirmar». */
export function fichaTexto(a: AlergenosFicha | null | undefined): { ok: boolean; texto: string } {
  if (!a) return { ok: false, texto: 'falta confirmar (no se pudo leer el detalle)' }
  if (a.confirmada) {
    return { ok: true, texto: a.contiene.length > 0 ? `contiene ${listaTexto(a.contiene)} (confirmado)` : 'ninguno de los 14, con todos sus ingredientes confirmados' }
  }
  const por = [
    a.faltan > 0 ? (a.faltan === 1 ? '1 ingrediente sin confirmar' : `${a.faltan} ingredientes sin confirmar`) : null,
    a.preparaciones > 0 ? (a.preparaciones === 1 ? '1 preparación sin publicar' : `${a.preparaciones} preparaciones sin publicar`) : null,
    a.dudas ? 'el jefe dejó dudas' : null,
    !a.publicada ? 'la ficha no está publicada' : null,
  ].filter(Boolean)
  return { ok: false, texto: `falta confirmar${por.length ? ` (${por.join(' · ')})` : ''}${a.contiene.length > 0 ? `. Ya se sabe que contiene ${listaTexto(a.contiene)}` : ''}` }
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
  const falta = (c: string) => c.startsWith('i:') ? insumo.get(c.slice(2)) !== true : c.startsWith('s:') ? d.fichas.get(c.slice(2))?.confirmada !== true : true
  return [...new Set(lineas.filter(l => falta(l.clave)).map(l => l.nombre))]
}
