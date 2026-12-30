/**
 * Recetario → alérgenos (mig 311, decisión del dueño del 23-dic): se muestra todo lo conocido y NUNCA se afirma que algo no tiene. Sin
 * nada conocido se dice que todavía no hay nada cargado, y siempre va el aviso de consultar con cocina.
 */
export const ALERGENOS = [
  ['gluten', 'Gluten'], ['crustaceos', 'Crustáceos'], ['huevo', 'Huevo'], ['pescado', 'Pescado'], ['mani', 'Maní'], ['soja', 'Soja'], ['lacteos', 'Lácteos'],
  ['frutos_de_cascara', 'Frutos de cáscara'], ['apio', 'Apio'], ['mostaza', 'Mostaza'], ['sesamo', 'Sésamo'], ['sulfitos', 'Sulfitos'], ['altramuces', 'Altramuces'], ['moluscos', 'Moluscos'],
] as const
export const CONSULTAR = 'Ante una alergia, consultar con cocina.'
/** Con algún alérgeno conocido (dueño, 24-dic): la lista nunca se lee como completa, porque a otro ingrediente le puede faltar el dato. */
export const PUEDE_FALTAR = 'Puede faltar alguno: consultar con cocina.'
/** En la tablet del jefe, de Cocina o de Barra. */
export const ANOTAR = 'Puede faltar alguno: si sabés de otro, anotalo. Si dudás, consultá con cocina.'

const orden = (a: string) => { const i = ALERGENOS.findIndex(([id]) => id === a); return i < 0 ? 99 : i }
export const nombreAlergeno = (a: string) => ALERGENOS.find(([id]) => id === a)?.[1] ?? a
/** «gluten, soja», en el orden de la lista. */
export const listaTexto = (as: readonly string[]) => [...as].sort((a, b) => orden(a) - orden(b)).map(a => nombreAlergeno(a).toLowerCase()).join(', ')

export interface Conocidos {
  /** Lo conocido, en todos los niveles. null = todavía no hay nada cargado. */
  lleva: string[] | null
  /** Lo que nombran los textos y no está en `lleva` (búsqueda de palabras: una ayuda). */
  nombran: string[] | null
}
export interface ItemAlergenos extends Conocidos {
  tipo: 'ficha' | 'ingrediente'; id: string; nombre: string; publicada: boolean
  /** Recetas en uso que llevan el ingrediente. */
  recetas: number
  /** Los que sumó el dueño acá, a mano: los únicos que se pueden sacar. */
  sumados: { id: number; alergeno: string }[]
  huella: string
}
export interface DatosAlergenos { puedeSumar: boolean; items: ItemAlergenos[] }

const o = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const s = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null)
/** undefined = no se entiende. Una lista vacía vale lo mismo que null: nada conocido. */
const lista = (v: unknown): string[] | null | undefined =>
  v === null || (Array.isArray(v) && v.length === 0) ? null : Array.isArray(v) && v.every(x => typeof x === 'string') ? v as string[] : undefined

/** null si algo no se entiende: una fila que se saltea se perdería de vista. */
export function parsearAlergenos(d: unknown): DatosAlergenos | null {
  const r = o(d)
  if (!Array.isArray(r.items)) return null
  const items: ItemAlergenos[] = []
  for (const x of r.items.map(o)) {
    const id = s(x.id), huella = s(x.huella), lleva = lista(x.lleva), nombran = lista(x.nombran)
    const sumados = (Array.isArray(x.sumados) ? x.sumados : []).map(o).map(y => ({ id: Number(y.id), alergeno: String(y.alergeno) }))
    if (!id || !huella || lleva === undefined || nombran === undefined || (x.tipo !== 'ficha' && x.tipo !== 'ingrediente')) return null
    items.push({ tipo: x.tipo, id, nombre: s(x.nombre) ?? '(sin nombre)', publicada: x.publicada === true, recetas: typeof x.recetas === 'number' ? x.recetas : 0,
      lleva, nombran, sumados, huella })
  }
  return { puedeSumar: r.puede_sumar === true, items }
}

/** La respuesta de `recetario_alergenos_jefe`, por ficha. Lo que no se entiende queda sin leer. */
export function parsearDelJefe(d: unknown): Map<string, Conocidos> {
  return new Map((Array.isArray(d) ? d : []).map(o).flatMap(x => {
    const id = s(x.id), lleva = lista(x.lleva), nombran = lista(x.nombran)
    return id && lleva !== undefined && nombran !== undefined ? [[id, { lleva, nombran }] as const] : []
  }))
}

/** Los renglones que se muestran siempre, en todas las pantallas. null = cargando o no se pudo leer: solo «consultar con cocina», también en la tablet. */
export function renglones(x: Conocidos | null | undefined, pie?: string): string[] {
  if (!x) return [CONSULTAR]
  return [x.lleva ? `Lleva: ${listaTexto(x.lleva)}.` : 'Todavía no hay alérgenos cargados.', ...(x.nombran ? [`Los textos nombran: ${listaTexto(x.nombran)}.`] : []),
    pie ?? (x.lleva ? PUEDE_FALTAR : CONSULTAR)]
}

const plano = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
export const filtrarItems = (d: DatosAlergenos, tipo: ItemAlergenos['tipo'], texto: string) =>
  d.items.filter(x => x.tipo === tipo && plano(x.nombre).includes(plano(texto.trim())))
