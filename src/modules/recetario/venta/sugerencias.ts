/**
 * Recetario → «Ligar lo que se vende» (PR 7, SPEC-recetario-consumo-por-producto §2.4): qué ficha parece ser cada cosa que
 * se vende. Lógica PURA: nada de acá escribe ni liga (RC-3: toda sugerencia la acepta una persona).
 *
 *  · «Mismo nombre» es ESTRICTO, porque viene marcado: las mismas palabras, números y tamaños, en el mismo orden (no
 *    importan tildes, mayúsculas, signos, plurales ni artículos), y una sola ficha con ese nombre.
 *    `similitud` sola no alcanza: no mira números, tamaños, letras sueltas ni «con/sin» («Combo 1» = «Combo 2»).
 *  · «Se parece» (Dice ≥ 0,5, el umbral de `prioridad.ts`): nunca viene marcado. Acá caen el mismo plato «para llevar» y
 *    el mismo nombre con otro tamaño: la pantalla dice por qué.
 *  · «Parece que se vende tal cual»: sin ficha parecida y con un producto comprado de nombre parecido.
 *  · «No gasta producto»: solo por la familia que el PoS ya separa (personas, tarjeta de regalo) o por un nombre
 *    ENTERO de la lista; una palabra suelta no alcanza («Personas Roll» no entra).
 */
import { normalizar, similitud } from '../../../shared/fe/sugerencias'
import { UMBRAL_PAREJA } from '../encuesta/prioridad'

export type Seccion = 'mismo_nombre' | 'se_parece' | 'tal_cual' | 'no_gasta' | 'sin_ficha'
/** El orden en que se dibujan (§2.4). */
export const SECCIONES: readonly Seccion[] = ['mismo_nombre', 'se_parece', 'tal_cual', 'no_gasta', 'sin_ficha']
export type Porque = 'mismo_nombre' | 'para_llevar' | 'otro_tamano' | 'varias_iguales' | 'nombre_parecido'

export interface Ficha { id: string; nombre: string; area: string; tipo: string }
export interface Producto { id: string; nombre: string; unidad: string; area: string; base: string | null; contenido: number | null }
/** `seCobra`: alguna línea tuvo monto (el real, no la parte redondeada). Sin saberlo, true: es el lado seguro. */
export interface Vendido { codigo: string; nombre: string; pct: number; vendidos: number; categoria: string | null; seCobra: boolean }
export interface Sugerencia {
  seccion: Seccion
  ficha: Ficha | null
  producto: Producto | null
  similitud: number
  porque: Porque | null
}

const ARTICULOS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'y'])
const LLEVAR = /\b(?:p\/\s*|para\s+)?llevar\b|\btake\s*(?:away|out)\b|\bto\s*go\b/g
const singular = (w: string) => (w.length > 4 && w.endsWith('es') ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)

export const esParaLlevar = (nombre: string) => (normalizar(nombre) ?? '').search(LLEVAR) >= 0
/** El nombre sin «llevar» (normalizado). Si no queda nada, el nombre entero. */
export function sinLlevar(nombre: string): string {
  const n = normalizar(nombre) ?? ''
  return n.replace(LLEVAR, ' ').replace(/[^a-z0-9]+/g, ' ').trim() || n
}
/** Todas las palabras, números y tamaños, en orden: lo que tiene que ser igual para venir marcado. «750ml» = «750 ml»;
 *  «1,5 l» no es «15 l». */
export function claveNombre(nombre: string): string {
  return (normalizar(nombre) ?? '')
    .replace(/(\d)[.,](\d)/g, '$1p$2')
    .split(/[^a-z0-9]+/).flatMap(w => /^\d+p\d+[a-z]*$/.test(w) ? [w.replace(/[a-z]+$/, ''), ...(/[a-z]+$/.exec(w) ?? [])] : w.match(/\d+|[a-z]+/g) ?? [])
    .filter(w => !ARTICULOS.has(w)).map(singular).join(' ')
}
const TAMANO = new Set(['kg', 'kilo', 'gr', 'g', 'lb', 'ml', 'lt', 'l', 'cc', 'oz', 'gal', 'litro', 'pza', 'pieza', 'ud', 'und', 'unidad',
  'grande', 'mediano', 'mediana', 'pequeno', 'pequena', 'chico', 'chica', 'media', 'medio', 'mini', 'doble', 'entero', 'entera',
  'copa', 'botella', 'vaso', 'jarra', 'shot', 'xl'])
/** Lo mismo sin números ni palabras de tamaño: si queda igual, lo único distinto es el tamaño. */
const sinTamano = (clave: string) => clave.split(' ').filter(w => !/^\d/.test(w) && !TAMANO.has(w)).join(' ')

// Nombres enteros (ya en clave) de lo que no gasta producto.
const NO_GASTA = new Set(['persona', 'pax', 'numero persona', 'cantidad persona', 'adulto', 'nino', 'persona adulto', 'persona nino', 'propina',
  'propina voluntaria', 'servicio', 'servicio 10', 'envio', 'envio domicilio', 'costo envio', 'delivery', 'expres', 'express', 'servicio express',
  'tarjeta regalo', 'gift card', 'giftcard', 'certificado regalo', 'cortesia', 'descuento', 'ajuste', 'redondeo'].map(claveNombre))
/** Por la categoría que fija la familia del PoS (198: nadie la cambia a mano). «pax» solo si no se cobra: en esa familia
 *  hay cosas que sí se venden (un evento), y esas las decide una persona. */
export const noGastaProducto = (v: Pick<Vendido, 'nombre' | 'categoria' | 'seCobra'>) =>
  v.categoria === 'giftcard' || (v.categoria === 'pax' && !v.seCobra) || NO_GASTA.has(claveNombre(v.nombre))

/** Una bebida no es una ficha de Cocina ni un plato es una de Barra: hay tragos y platos que se llaman igual. */
export const otraArea = (categoria: string | null, area: string) =>
  (categoria === 'bebida' && area !== 'barra') || (categoria === 'comida' && area === 'barra')

const redondo = (s: number) => Math.round(s * 1000) / 1000
/** De mayor a menor parecido; a igual parecido, nombre e id (desempate fijo, R06). */
export function parecidos<T extends { id: string; nombre: string }>(nombre: string, lista: readonly T[]): { x: T; s: number }[] {
  const base = sinLlevar(nombre)
  return lista.map(x => ({ x, s: redondo(similitud(base, sinLlevar(x.nombre))) })).filter(y => y.s > 0)
    .sort((a, b) => b.s - a.s || a.x.nombre.localeCompare(b.x.nombre, 'es') || a.x.id.localeCompare(b.x.id))
}

function fichaParecida({ nombre, categoria }: Vendido, todas: readonly Ficha[]): Omit<Sugerencia, 'producto'> | null {
  const clave = claveNombre(nombre)
  const iguales = clave === '' ? [] : todas.filter(f => claveNombre(f.nombre) === clave)
  const fichas = todas.filter(f => !otraArea(categoria, f.area))
  if (iguales.length === 1 && fichas.includes(iguales[0])) return { seccion: 'mismo_nombre', ficha: iguales[0], similitud: 1, porque: 'mismo_nombre' }
  if (iguales.length > 1) {
    const [f] = iguales.slice().sort((a, b) => Number(fichas.includes(b)) - Number(fichas.includes(a)) || a.nombre.localeCompare(b.nombre, 'es') || a.id.localeCompare(b.id))
    return { seccion: 'se_parece', ficha: f, similitud: 1, porque: 'varias_iguales' }
  }
  const limpio = claveNombre(sinLlevar(nombre))
  if (esParaLlevar(nombre)) {
    const f = fichas.find(x => claveNombre(x.nombre) === limpio)
    if (f) return { seccion: 'se_parece', ficha: f, similitud: 1, porque: 'para_llevar' }
  }
  // Una reventa solo por nombre igual: si no, ligar «Gaseosa Uno» tal cual haría que «Gaseosa Dos» se parezca a esa ficha.
  const [m] = parecidos(nombre, fichas.filter(f => f.tipo !== 'reventa'))
  if (!m || m.s < UMBRAL_PAREJA) return null
  const soloTamano = sinTamano(claveNombre(sinLlevar(m.x.nombre))) === sinTamano(limpio) && sinTamano(limpio) !== ''
  return { seccion: 'se_parece', ficha: m.x, similitud: m.s, porque: soloTamano ? 'otro_tamano' : 'nombre_parecido' }
}

/** Solo se liga a un plato o a una reventa: una preparación no se vende con código propio. */
export const seVende = (f: Pick<Ficha, 'tipo'>) => f.tipo === 'plato' || f.tipo === 'reventa'

/** La ficha con ese mismo nombre que está cargada como preparación: existe, así que no hay que pedirla de nuevo. Con la misma
 *  regla estricta de «mismo nombre» (sin contar «para llevar») y sin cruzar bebidas con Cocina. */
export function comoPreparacion(v: Pick<Vendido, 'nombre' | 'categoria'>, preparaciones: readonly Ficha[]): Ficha | null {
  const clave = claveNombre(sinLlevar(v.nombre))
  return (clave !== '' && preparaciones.find(p => claveNombre(p.nombre) === clave && !otraArea(v.categoria, p.area))) || null
}
export const textoPreparacion = (p: Pick<Ficha, 'nombre'>) => `Hay una ficha «${p.nombre}», pero está cargada como preparación: avisá al coordinador para que la pase a plato.`

export function sugerir(v: Vendido, fichas: readonly Ficha[], productos: readonly Producto[]): Sugerencia {
  const f = fichaParecida(v, fichas)
  if (f?.seccion === 'mismo_nombre') return { ...f, producto: null }
  if (noGastaProducto(v)) return { seccion: 'no_gasta', ficha: null, producto: null, similitud: 0, porque: null }
  if (f) return { ...f, producto: null }
  const [p] = parecidos(v.nombre, productos)
  if (p && p.s >= UMBRAL_PAREJA) return { seccion: 'tal_cual', ficha: null, producto: p.x, similitud: p.s, porque: 'nombre_parecido' }
  return { seccion: 'sin_ficha', ficha: null, producto: null, similitud: 0, porque: null }
}

/** RC-3 y §2.4: solo estas dos secciones vienen marcadas. «Se parece» y «se vende tal cual», nunca. */
export const vieneMarcada = (s: Pick<Sugerencia, 'seccion'>) => s.seccion === 'mismo_nombre' || s.seccion === 'no_gasta'

// ── «Se vende tal cual» de un toque ────────────────────────────────────────────────────────────────────────────────
const PARTE = new Set(['copa', 'shot', 'vaso', 'jarra', 'rock', 'extra', 'media', 'medio', 'soda', 'trago', 'orden', 'porcion', 'pza', 'pieza', 'x'])
export interface CantidadTalCual { cantidad: number; unidad: 'ml' | 'g' | 'ud' }
/**
 * «1 botella entera» solo si se sabe cuánto trae y el nombre no habla de una parte («copa», «shot», «jarra 250 ml»). Si no,
 * null: la pantalla pregunta cuánto lleva cada una, nunca lo supone (RC-6). Va en la medida del producto (330 ml, no
 * «1 unidad»): así costea sin pedir otra conversión.
 */
export function unidadEntera(v: Pick<Vendido, 'nombre' | 'categoria'>, p: Producto): CantidadTalCual | null {
  if (p.base !== 'ml' && p.base !== 'g' && p.base !== 'ud') return null
  if (p.contenido === null || !(p.contenido > 0) || !['botella', 'ud', 'paquete'].includes(p.unidad) || v.categoria === 'comida') return null
  const palabras = claveNombre(v.nombre).split(' ')
  if (palabras.some(w => PARTE.has(w))) return null
  if (palabras.some(w => /^\d+$/.test(w) && Number(w) >= 50 && Number(w) !== p.contenido)) return null
  return { cantidad: p.contenido, unidad: p.base }
}
