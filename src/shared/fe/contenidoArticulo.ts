/**
 * Contenido por unidad, PIEZA 1 (docs/specs/SPEC-contenido-por-unidad.md §3; diseño firmado 3-dic, D1–D8). Lógica PURA:
 * no lee la base ni escribe nada; reusa `contenidoDelDetalle` (ninguna regex ni tabla copiada) y la `similitud` de
 * `sugerencias.ts`. Sin pantalla: la pieza 2 conecta la guarda, la 4 la lista «Completar contenido».
 *
 *  · `baseDeUnidad`: g → (g, 1) · litro → (ml, 1 000) · galón → (ml, 3 785), de la tabla única (`conversiones.ts`). Gemela
 *    futura: `_inv_base_de_unidad` de la 222. Los artículos de conteo (ud, botella, paquete, cubeta, orden) dan null.
 *  · `proponerContenido`: para un artículo de conteo, TODAS las lecturas de los últimos 90 días (detalle de cada línea de
 *    FE con regla vigente, la unidad comercial leída como texto —R-I4— y el nombre del artículo), y una propuesta con su
 *    confianza (§3.2) y los botones de §4.2. Si las lecturas no coinciden, no se adivina (baja); no hay estado «mezcla»
 *    (decisión del dueño, 3-dic: con la mezcla no se hace nada).
 *  · `guardaPresentacion`: la ÚNICA guarda de presentación (hallazgo 312): guarda de contenido (§3.3) + aviso de nombre
 *    (§3.4), para todos los puntos de entrada (`PUNTOS_DE_ENTRADA`: Por factura, a mano, foto, asistente de IA). Mismo
 *    resultado sea cual sea el punto: no hay caminos con menos guarda.
 *  · `revisarRegla`: las reglas para «revisar» de D8 (factor 1 hacia una medida; sin palabras en común).
 */
import { cabysNoAlimento, contenidoDelDetalle, redondearBase, type Confianza, type Contenido } from './contenidoDelDetalle'
import { G_POR_OZ, ML_POR_GALON, ML_POR_L, ML_POR_OZ_LIQUIDA } from './conversiones'
import { coincideNombre, palabras, similitud, sinCodigo, TOLERANCIA_PRESENTACION } from './sugerencias'

export type BaseUso = 'g' | 'ml' | 'ud'
/** Lista de §2.1 (`contenido_origen` de la 222). */
export type OrigenContenido = 'medida' | 'factura' | 'nombre' | 'habitual' | 'manual' | 'no_aplica'

// ── Base fija de los artículos de medida ────────────────────────────────────────────────────────────────────────
const BASE_MEDIDA: Readonly<Record<string, { base: BaseUso; contenido: number }>> = {
  g: { base: 'g', contenido: 1 },
  litro: { base: 'ml', contenido: ML_POR_L },
  galon: { base: 'ml', contenido: ML_POR_GALON },
}
/** Base y contenido fijos de un artículo de medida (g, litro, galón); null si es de conteo. */
export function baseDeUnidad(unidad: string | null | undefined): { base: BaseUso; contenido: number } | null {
  return BASE_MEDIDA[unidad ?? ''] ?? null
}
/** Categorías que van en recetas (§1.2); `insumos` no. */
export const CATEGORIAS_RECETA = ['alimentos', 'bebidas_sin_alcohol', 'cervezas', 'licores', 'vinos'] as const
const BEBIDAS = new Set(['bebidas_sin_alcohol', 'cervezas', 'licores', 'vinos'])

/** El artículo, como lo lee la lista (las tres columnas de la 222 son opcionales: hoy no existen). */
export interface ArticuloContenido {
  nombre: string
  /** unidad de stock (`inv_productos.unidad`) */
  unidad: string
  categoria: string
  unidad_base?: BaseUso | null
  contenido_base?: number | null
  contenido_origen?: OrigenContenido | null
}
/** Una línea de FE con regla VIGENTE hacia el artículo. */
export interface LineaArticulo {
  /** fecha del comprobante, AAAA-MM-DD (CR) */
  fecha: string
  proveedor: string
  /** llave de la regla (`_inv_llave`) */
  llave: string
  /** factor de la regla: unidades de STOCK por unidad de la factura */
  factor: number
  detalle: string | null
  codigo?: string | null
  /** `UnidadMedida` del XML */
  unidad: string | null
  /** `UnidadMedidaComercial`, texto libre del proveedor («ud 250gr») */
  unidad_comercial: string | null
  cabys?: string | null
}

// ── Lecturas ───────────────────────────────────────────────────────────────────────────────────────────────────
export type FuenteLectura = 'detalle' | 'unidad_comercial' | 'nombre'
export interface LecturaContenido {
  fuente: FuenteLectura
  /** de qué línea salió (null para el nombre) */
  fecha: string | null
  proveedor: string | null
  llave: string | null
  /** contenido por UNA unidad de stock; null = no se leyó o se descartó (ver `porque`) */
  base: BaseUso | null
  contenido: number | null
  /** confianza del lector (`contenidoDelDetalle`) para esta lectura */
  confianzaLector: Confianza
  /** lo leído («24 × 330 ml»); '' si nada */
  texto: string
  /** solo se leyó el empaque (unidades por paquete) */
  empaque: boolean
  /** por qué se descartó o no se leyó; null si vale */
  porque: string | null
}

/** Días hacia atrás de las lecturas (como el promedio de 90 días del costo). */
export const DIAS_LECTURAS = 90
const diasEntre = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000)
const dentro = (a: number, b: number) => Math.abs(a - b) <= Math.max(a, b) * TOLERANCIA_PRESENTACION
const esOnza = (c: Contenido) => c.base === 'g' && /\boz$/.test(c.lectura)
/** CABYS de alimento o bebida (con dígitos y de las divisiones verificadas). Vacío: no se sabe. */
const cabysAlimento = (cabys: string | null | undefined) => /^\d{2,}$/.test((cabys ?? '').trim()) && !cabysNoAlimento(cabys)

/** R-I4: la unidad comercial se lee como TEXTO («ud 250gr», «pq 2kg», «cj 48ud/50gr»). Sin dígitos, no dice contenido. */
export function textoUnidadComercial(uc: string | null | undefined): string | null {
  const t = (uc ?? '').trim()
  if (!/\d/.test(t)) return null
  // «48ud/50gr»: la barra entre una letra y un número separa dos datos, no es una fracción
  return t.replace(/([a-z])\s*\/\s*(\d)/gi, '$1 $2')
}

/**
 * Lo que dice un lector (`Contenido`) llevado a UNA unidad de stock del artículo. Botella, ud y demás: tiene que dar el
 * contenido de una pieza (±1 %), si no la fuente se descarta («caja de 24 × 330 ml» con factor 1 a una botella).
 * Paquete: el contenido del paquete (empaque en unidades, o g/ml del paquete entero).
 */
function aStock(c: Contenido, factor: number, articulo: ArticuloContenido): Pick<LecturaContenido, 'base' | 'contenido' | 'empaque' | 'porque'> {
  const nada = (porque: string) => ({ base: null, contenido: null, empaque: false, porque })
  if (c.factorPropuesto === null) return nada(c.porque)
  if (!(factor > 0)) return nada('la regla no tiene un factor válido')
  const paquete = articulo.unidad === 'paquete'
  if (c.base === 'ud') {
    if (!paquete) return nada(`${c.lectura} es el empaque (el factor), no el contenido de una pieza`)
    return { base: 'ud', contenido: redondearBase(c.factorPropuesto / factor), empaque: true, porque: null }
  }
  const porStock = c.factorPropuesto / factor
  if (!paquete && !dentro(porStock, c.porUnidad)) {
    return nada(`${c.lectura} con factor ${String(factor).replace('.', ',')} no da el contenido de una pieza`)
  }
  // la onza de una bebida es onza líquida (como en la guarda de AUD-286)
  if (esOnza(c) && BEBIDAS.has(articulo.categoria)) {
    return { base: 'ml', contenido: redondearBase((porStock / G_POR_OZ) * ML_POR_OZ_LIQUIDA), empaque: false, porque: null }
  }
  return { base: c.base, contenido: redondearBase(porStock), empaque: false, porque: null }
}

/** Las lecturas de una línea: su detalle y, si trae dígitos, su unidad comercial leída como texto. */
export function lecturasDeLinea(l: LineaArticulo, articulo: ArticuloContenido): LecturaContenido[] {
  const desde = { fecha: l.fecha, proveedor: l.proveedor, llave: l.llave }
  const salida: LecturaContenido[] = []
  const agregar = (fuente: FuenteLectura, c: Contenido) => {
    const noAlimento = cabysNoAlimento(l.cabys)
    const s = noAlimento
      ? { base: null, contenido: null, empaque: false, porque: 'el CABYS no es de alimento ni bebida: la medida puede ser capacidad, no contenido' }
      : aStock(c, l.factor, articulo)
    salida.push({ fuente, ...desde, ...s, confianzaLector: c.confianza, texto: c.lectura })
  }
  agregar('detalle', contenidoDelDetalle(sinCodigo(l.detalle, l.codigo ?? null), l.unidad, l.unidad_comercial, l.cabys))
  const uc = textoUnidadComercial(l.unidad_comercial)
  if (uc) {
    const c = contenidoDelDetalle(uc, null, null, l.cabys)
    // solo si dice algo («ud 1» no dice nada: el lector no propone)
    if (c.factorPropuesto !== null) agregar('unidad_comercial', c)
  }
  return salida
}

/** La lectura del NOMBRE del artículo («Aceite de sésamo 500 ml»): una pieza en g o ml (o unidades, si es paquete). */
export function lecturaDelNombre(articulo: ArticuloContenido): LecturaContenido | null {
  const c = contenidoDelDetalle(articulo.nombre, null, null)
  if (c.factorPropuesto === null) return null
  const s = aStock(c, 1, articulo)
  if (s.contenido === null) return null
  return { fuente: 'nombre', fecha: null, proveedor: null, llave: null, ...s, confianzaLector: c.confianza, texto: c.lectura }
}

// ── Texto ──────────────────────────────────────────────────────────────────────────────────────────────────────
const dec = (n: number) => String(Math.round(n * 1000) / 1000).replace('.', ',')
const miles = (n: number) => {
  const [e, d] = dec(n).split(',')
  return e.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + (d ? `,${d}` : '')
}
/** «750 ml», «1,8 L», «250 g», «1 kg», «50 ud». */
export function textoContenido(base: BaseUso, n: number): string {
  if (base === 'ml') return n >= 1000 ? `${dec(n / 1000)} L` : `${miles(n)} ml`
  if (base === 'g') return n >= 1000 ? `${dec(n / 1000)} kg` : `${miles(n)} g`
  return `${miles(n)} ud`
}

// ── Botones (§4.2, D4, D7) ─────────────────────────────────────────────────────────────────────────────────────
export type AccionBoton = 'aceptar' | 'por_unidad' | 'habitual' | 'no_va' | 'otro'
export interface Boton { accion: AccionBoton; texto: string; base?: BaseUso; contenido?: number }
/** D4: presentaciones habituales por categoría, nunca preseleccionadas. */
export const HABITUALES: Readonly<Record<string, readonly number[]>> = {
  vinos: [750, 1000, 375], licores: [750, 1000, 375],
  cervezas: [330, 355, 500], bebidas_sin_alcohol: [330, 355, 500],
}
const POR_UNIDAD: Boton = { accion: 'por_unidad', texto: 'Se usa por unidad' }
const OTRO: Boton = { accion: 'otro', texto: 'Otro…' }
const NO_VA: Boton = { accion: 'no_va', texto: 'No va en recetas' }

// ── La propuesta ───────────────────────────────────────────────────────────────────────────────────────────────
export type EstadoContenido = 'medida' | 'completo' | 'pendiente'
export interface PropuestaContenido {
  estado: EstadoContenido
  /** lo propuesto (pre-llenado solo con alta o media); null si no se propone */
  base: BaseUso | null
  contenido: number | null
  confianza: Confianza
  porque: string
  /** de dónde sale lo propuesto (la lectura más reciente que coincide); null si no se propone */
  fuente: FuenteLectura | null
  /** TODAS las lecturas de los últimos 90 días (más reciente primero) y la del nombre, válidas o descartadas */
  lecturas: LecturaContenido[]
  /** en orden: el primero es el recomendado (nunca preseleccionado) */
  botones: Boton[]
}

/** «Insumo» para los botones: la categoría, o un CABYS no alimentario en todas sus líneas. */
function esInsumo(articulo: ArticuloContenido, lineas: readonly LineaArticulo[]): boolean {
  return articulo.categoria === 'insumos' || (lineas.length > 0 && lineas.every(l => cabysNoAlimento(l.cabys)))
}

function botonesSin(articulo: ArticuloContenido, lineas: readonly LineaArticulo[]): Boton[] {
  if (esInsumo(articulo, lineas)) return [NO_VA, POR_UNIDAD, OTRO]
  const hab = HABITUALES[articulo.categoria]
  if (hab) return [...hab.map(n => ({ accion: 'habitual' as const, texto: textoContenido('ml', n), base: 'ml' as const, contenido: n })), OTRO]
  return [POR_UNIDAD, OTRO]
}

/** Agrupa las lecturas válidas por contenido (misma base, ±1 %). */
function grupos(validas: readonly LecturaContenido[]): LecturaContenido[][] {
  const gs: LecturaContenido[][] = []
  for (const l of validas) {
    const g = gs.find(x => x[0].base === l.base && dentro(x[0].contenido as number, l.contenido as number))
    if (g) g.push(l)
    else gs.push([l])
  }
  return gs
}

/**
 * La propuesta de contenido de un artículo (§3.1, §3.2). `lineas` = sus líneas de FE con regla vigente (cualquier fecha:
 * se usan las de los últimos `DIAS_LECTURAS` días contados desde `hoy`, fecha CR). Nunca escribe ni decide: propone.
 */
export function proponerContenido(articulo: ArticuloContenido, lineas: readonly LineaArticulo[], hoy: string, dias = DIAS_LECTURAS): PropuestaContenido {
  const fija = baseDeUnidad(articulo.unidad)
  const vacia = { lecturas: [] as LecturaContenido[], botones: [] as Boton[], fuente: null }
  if (fija) return { estado: 'medida', base: fija.base, contenido: fija.contenido, confianza: 'alta', porque: 'artículo de medida: la base es fija', ...vacia }
  if (articulo.contenido_origen === 'no_aplica') {
    return { estado: 'completo', base: null, contenido: null, confianza: 'alta', porque: 'marcado «no va en recetas»', ...vacia }
  }
  if (articulo.unidad_base && articulo.contenido_base) {
    return { estado: 'completo', base: articulo.unidad_base, contenido: articulo.contenido_base, confianza: 'alta', porque: 'ya tiene contenido', ...vacia }
  }
  const recientes = lineas.filter(l => { const d = diasEntre(l.fecha, hoy); return d >= 0 && d < dias })
    .slice().sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : a.llave < b.llave ? -1 : a.llave > b.llave ? 1 : 0))
  const lecturas = recientes.flatMap(l => lecturasDeLinea(l, articulo))
  const delNombre = lecturaDelNombre(articulo)
  if (delNombre) lecturas.push(delNombre)
  const validas = lecturas.filter(l => l.contenido !== null)
  const sin = (porque: string): PropuestaContenido =>
    ({ estado: 'pendiente', base: null, contenido: null, confianza: 'baja', porque, fuente: null, lecturas, botones: botonesSin(articulo, recientes) })

  if (!validas.length) {
    if (!recientes.length) return sin(`no hay facturas de los últimos ${dias} días y el nombre no dice el contenido`)
    const motivo = lecturas.find(l => l.fuente === 'detalle')?.porque
    return sin(`ninguna factura de los últimos ${dias} días dice el contenido${motivo ? ` (${motivo})` : ''}`)
  }
  const gs = grupos(validas)
  if (gs.length > 1) {
    return sin(`las lecturas no coinciden (${gs.map(g => textoContenido(g[0].base as BaseUso, g[0].contenido as number)).join(', ')})`)
  }
  const g = gs[0]
  const fe = g.filter(l => l.fuente !== 'nombre')
  const rep = fe[0] ?? g[0]
  const base = rep.base as BaseUso
  const contenido = rep.contenido as number
  const det = fe.filter(l => l.fuente === 'detalle')
  // §3.2 alta: dos fuentes INDEPENDIENTES (dos líneas de distinta llave o proveedor · detalle + unidad comercial · el lector
  // ya da alta) y CABYS de alimento o bebida en todas las líneas que lo dicen. Lo leído del empaque nunca es alta.
  const llaves = new Set(det.map(l => `${l.proveedor}|${l.llave}`))
  const independientes = llaves.size >= 2 || (det.length > 0 && fe.some(l => l.fuente === 'unidad_comercial')) || det.some(l => l.confianzaLector === 'alta')
  const lineasDeFe = recientes.filter(l => fe.some(x => x.fecha === l.fecha && x.llave === l.llave && x.proveedor === l.proveedor))
  const alimento = lineasDeFe.length > 0 && lineasDeFe.every(l => cabysAlimento(l.cabys))
  const empaque = g.some(l => l.empaque)
  const confianza: Confianza = independientes && alimento && !empaque ? 'alta' : 'media'
  const origen = rep.fuente === 'detalle' ? `la factura del ${rep.fecha}` : rep.fuente === 'unidad_comercial' ? `la unidad comercial de la factura del ${rep.fecha}` : 'el nombre del artículo'
  const porque = confianza === 'alta'
    ? `${origen} y otra fuente independiente dicen ${textoContenido(base, contenido)}`
    : `${origen} dice ${textoContenido(base, contenido)}${empaque ? ' (el empaque)' : ''}: confirmalo`
  return {
    estado: 'pendiente', base, contenido, confianza, porque, fuente: rep.fuente, lecturas,
    botones: [{ accion: 'aceptar', texto: `Sí, ${textoContenido(base, contenido)}`, base, contenido }, POR_UNIDAD, OTRO],
  }
}

// ── Guarda de presentación: UNA para todos los puntos de entrada (hallazgo 312) ─────────────────────────────────
/** Los caminos que asocian una línea a un artículo EXISTENTE. Todos llaman a `guardaPresentacion` (pieza 2 y siguientes). */
export const PUNTOS_DE_ENTRADA = ['por_factura', 'a_mano', 'foto', 'asistente_ia'] as const
export type PuntoDeEntrada = typeof PUNTOS_DE_ENTRADA[number]
/**
 * Umbral del aviso de nombre (§3.4): similitud < umbral y `coincideNombre` falso → «no se parece». Fijado en la pieza 1
 * repitiendo las 296 reglas vigentes de prod (3-dic, solo lectura, `scripts/contenido/`): el más alto de la lista medida
 * con ≤ 5 % de avisos (0,5 → 14 de 296, 4,7 %; 0,34 → 12; 0,6 → 19, 6,4 %). Es el mismo «se parece» que
 * `UMBRAL_CABYS_BLOQUE`.
 */
export const UMBRAL_AVISO_NOMBRE = 0.5

export interface LineaGuarda {
  detalle: string | null
  codigo?: string | null
  unidad: string | null
  unidad_comercial: string | null
  cabys?: string | null
}
export interface EntradaGuarda {
  punto: PuntoDeEntrada
  linea: LineaGuarda
  /** factor propuesto o elegido (unidades de stock por unidad de la factura); null si todavía no hay */
  factor: number | null
  articulo: ArticuloContenido
}
export interface ResultadoGuarda {
  /** «la factura dice 1 kg y este artículo se usa por unidad»; null si no contradice o si un lado no dice nada */
  contenido: string | null
  /** «el nombre de la factura no se parece a “X”»; null si se parece */
  nombre: string | null
  /** con cualquiera de los dos avisos: nunca en un lote, y «Asociar igual» pide un segundo toque */
  fueraDeLote: boolean
  segundoToque: boolean
  /** lo que se ofrece, en orden: «Es otro artículo» antes que «Asociar igual» */
  ofrecer: readonly ('es_otro' | 'asociar_igual')[]
}

interface Pieza { base: BaseUso; cantidad: number; onzas: number | null }
/** El contenido de la línea por unidad de stock (con el factor, si lo hay); null si no dice nada útil. */
function piezaDeLinea(l: LineaGuarda, factor: number | null, articulo: ArticuloContenido): Pieza | null {
  let c = contenidoDelDetalle(sinCodigo(l.detalle, l.codigo ?? null), l.unidad, l.unidad_comercial, l.cabys)
  if (c.factorPropuesto === null) {
    const uc = textoUnidadComercial(l.unidad_comercial)
    if (uc) c = contenidoDelDetalle(uc, null, null, l.cabys)
  }
  if (c.factorPropuesto === null) return null
  const paquete = articulo.unidad === 'paquete'
  const f = factor !== null && factor > 0 ? factor : 1
  if (c.base === 'ud') return paquete ? { base: 'ud', cantidad: c.factorPropuesto / f, onzas: null } : null
  const cantidad = paquete ? c.factorPropuesto / f : c.porUnidad
  return { base: c.base, cantidad, onzas: esOnza(c) ? cantidad / G_POR_OZ : null }
}
/**
 * El contenido del artículo. De medida (g, litro, galón): si su NOMBRE dice el tamaño de una pieza («Ron 750 ml» en
 * litro), ese tamaño (como la «otra presentación» de AUD-286, ronda 2 de la pieza 2); si no, solo la clase de su base
 * fija (la cantidad la cuida el factor). De conteo: el contenido guardado; si no, su nombre (lo de hoy).
 */
function piezaDeArticulo(a: ArticuloContenido): (Pieza & { medida: boolean; delNombre: boolean }) | null {
  const delNombre = (): (Pieza & { medida: boolean; delNombre: boolean }) | null => {
    const c = contenidoDelDetalle(a.nombre, null, null)
    if (c.factorPropuesto === null || c.base === 'ud') return null
    const cantidad = a.unidad === 'paquete' ? c.factorPropuesto : c.porUnidad
    return { base: c.base, cantidad, onzas: esOnza(c) ? cantidad / G_POR_OZ : null, medida: false, delNombre: true }
  }
  const fija = baseDeUnidad(a.unidad)
  if (fija) return delNombre() ?? { base: fija.base, cantidad: fija.contenido, onzas: null, medida: true, delNombre: false }
  if (a.unidad_base && a.contenido_base) return { base: a.unidad_base, cantidad: a.contenido_base, onzas: null, medida: false, delNombre: false }
  return delNombre()
}
const comoLiquido = (p: Pieza, otro: Pieza): Pieza =>
  (p.onzas !== null && otro.base === 'ml' ? { base: 'ml', cantidad: p.onzas * ML_POR_OZ_LIQUIDA, onzas: p.onzas } : p)
const textoPieza = (p: Pieza) => (p.onzas !== null ? `${dec(Math.round(p.onzas * 100) / 100)} oz` : textoContenido(p.base, p.cantidad))

/** §3.3: ¿la línea contradice el contenido del artículo? El porqué, o null. */
export function guardaContenido(l: LineaGuarda, factor: number | null, articulo: ArticuloContenido): string | null {
  const a0 = piezaDeLinea(l, factor, articulo)
  const b0 = piezaDeArticulo(articulo)
  if (!a0 || !b0) return null
  const a = comoLiquido(a0, b0)
  const b = comoLiquido(b0, a0)
  const dice = `la factura dice ${textoPieza(a)}`
  if (a.base !== b.base) {
    if (b.base === 'ud') return `${dice} y este artículo se usa por unidad${b.cantidad !== 1 ? ` (${textoContenido('ud', b.cantidad)})` : ''}`
    return `${dice} y este artículo se mide en ${b.base === 'ml' ? 'volumen (ml)' : 'peso (g)'}`
  }
  // artículo de medida: la cantidad es el factor (lo cuida `factorContraDescripcion`), acá solo la clase
  if (b0.medida) return null
  if (dentro(a.cantidad, b.cantidad)) return null
  return `${dice} y ${b0.delNombre ? `«${articulo.nombre.trim()}»` : 'el artículo'} es de ${textoPieza(b)}`
}

/** §3.4: ¿el detalle no se parece al nombre del artículo? El aviso, o null. */
export function avisoNombre(l: Pick<LineaGuarda, 'detalle' | 'codigo'>, articulo: Pick<ArticuloContenido, 'nombre'>, umbral = UMBRAL_AVISO_NOMBRE): string | null {
  const d = sinCodigo(l.detalle, l.codigo ?? null)
  if (coincideNombre(d, articulo.nombre)) return null
  if (similitud(d, articulo.nombre) >= umbral) return null
  return `el nombre de la factura no se parece a “${articulo.nombre.trim()}”`
}

/**
 * LA guarda de presentación (hallazgo 312): contenido + nombre, igual para todos los puntos de entrada. No bloquea: saca
 * la línea de los lotes y pide un segundo toque. No reemplaza la guarda ×3 del costo ni `factorContraDescripcion`.
 */
export function guardaPresentacion(e: EntradaGuarda): ResultadoGuarda {
  if (!(PUNTOS_DE_ENTRADA as readonly string[]).includes(e.punto)) throw new Error(`guardaPresentacion: punto de entrada desconocido «${e.punto}»`)
  const contenido = guardaContenido(e.linea, e.factor, e.articulo)
  const nombre = avisoNombre(e.linea, e.articulo)
  const aviso = contenido !== null || nombre !== null
  return { contenido, nombre, fueraDeLote: aviso, segundoToque: aviso, ofrecer: aviso ? ['es_otro', 'asociar_igual'] : ['asociar_igual'] }
}

// ── D8: reglas para «revisar» ──────────────────────────────────────────────────────────────────────────────────
export type Revisar = 'factor' | 'asociacion'
/**
 * «Revisar factor»: factor 1 hacia un artículo de medida (litro, galón, g: «1 Unid = 1 g» casi seguro no). «Revisar
 * asociación»: el detalle y el nombre no comparten ninguna palabra (sin medidas ni empaques).
 */
export function revisarRegla(r: { factor: number; detalle: string | null; codigo?: string | null }, articulo: Pick<ArticuloContenido, 'nombre' | 'unidad'>): Revisar[] {
  const out: Revisar[] = []
  if (r.factor === 1 && baseDeUnidad(articulo.unidad)) out.push('factor')
  const D = palabras(sinCodigo(r.detalle, r.codigo ?? null))
  const P = palabras(articulo.nombre)
  if (D.size && P.size && ![...D].some(w => P.has(w))) out.push('asociacion')
  return out
}
