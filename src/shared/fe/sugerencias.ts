/**
 * «🧮 Líneas y costos» v2, Fase 0 (sin migración) — lógica PURA de la vista por factura.
 * Spec: docs/specs/SPEC-lineas-y-costos-v2.md §2, §3 y §8 (Fase 0). Decisiones D1–D5 del dueño (30-nov).
 *
 *  · `normalizar`, `unidadLlave`, `normalizarLlave`, `llave`: gemelas EXACTAS de `_inv_norm`, `_inv_unidad` (208), `_inv_norm_llave` y `_inv_llave` (282) (con
 *    ellas se sabe qué renglón de la factura ya tiene regla y a qué grupo de `inv_cola` pertenece). Contrato en la prueba.
 *  · `factorUnidad` / `unidadPropuesta`: la tabla de §2.2 desde `UnidadMedida` del XML. Un par sin fila da null (se pide):
 *    NUNCA «1» por defecto (arregla «1 kg = 1 gramos»). D3: «Unid» → «ud» con factor 1.
 *  · `tamanoDelNombre`: «750 ml», «1 kg» escrito en el detalle, solo para un producto en g o litro (marcado «leído del nombre»).
 *  · `limpiarNombre`, `coincideNombre` y `similitud`: el nombre propuesto, la coincidencia por nombre (sugerencia 5) y la
 *    similitud que deja a un CABYS de nombre muy distinto fuera del «Aceptar» en bloque (ronda 2).
 *  · `sugerirLinea`: la cascada de §2.1 que corre en el cliente. Mig 211 (SPEC-servicios-clasificador-211 §3.1): el
 *    clasificador único (`claseLinea`, gemela de `fe_clase_linea`) va PRIMERO, antes de «mismo código, otra unidad»: una
 *    línea de servicio propone CUENTA, nunca producto (la del proveedor de servicios confirmado → la última usada con ese
 *    emisor → «Servicios»). División 63 (D5): una por una. Después: mismo código con otra unidad → mismo CABYS → nombre
 *    parecido / igual → producto nuevo ya llenado. Cada propuesta dice de dónde sale.
 * La base sigue siendo la autoridad: nada de acá escribe. Lo aceptado va por `inv_producto_crear` e `inv_linea_resolver`.
 */
import { claseLinea, esDivision63, motivoClase } from './clasificador'
import { convertirLinea, guardaFactor, UNIDADES, type ProductoCat, type Unidad } from './costos'
import { contenidoDelDetalle, factorDesdeContenido, textoLeido, UC_BOTELLA, UNIDADES_CONTENIDO, type Confianza } from './contenidoDelDetalle'
import { G_POR_KG, G_POR_OZ, ML_POR_GALON, ML_POR_L, ML_POR_OZ_LIQUIDA } from './conversiones'
// Línea aparte a propósito (PR 3 ola 1): la de arriba la toca el PR #479; así no chocan.
import { UC_EMPAQUE } from './contenidoDelDetalle'

// ── Gemelas de la 208 ──────────────────────────────────────────────────────────────────────────────────────────────
const ACENTOS = 'áéíóúüñàèìòùâêîôûäëïö'
const SIN_ACENTO = 'aeiouunaeiouaeiouaeio'
const MAPA_ACENTOS = new Map([...ACENTOS].map((c, i) => [c, SIN_ACENTO[i]]))
/** `_inv_norm`: minúsculas, sin esos acentos, espacios simples, recortado; vacío → null. */
export function normalizar(p: string | null | undefined): string | null {
  const s = [...(p ?? '').toLowerCase()].map(c => MAPA_ACENTOS.get(c) ?? c).join('').replace(/\s+/g, ' ').replace(/^ +| +$/g, '')
  return s === '' ? null : s
}
/** `_inv_unidad`: la comercial y, si no viene, la de medida; si no, «s/u». */
export function unidadLlave(unidad: string | null, unidadComercial: string | null): string {
  return normalizar(unidadComercial) ?? normalizar(unidad) ?? 's/u'
}
const recortar = (s: string | null | undefined) => (s ?? '').replace(/^ +| +$/g, '')
/** `_inv_norm_llave` (mig 282): `normalizar` sin «lote …», «vence/vto/fv/exp … fecha» ni fechas sueltas. Mismas
 * expresiones y en el mismo orden que la 282 (bordes con clases ASCII explícitas, iguales en Postgres y JS). */
const SIN_LOTE_NI_FECHA: RegExp[] = [
  /(?<![a-z0-9])lote?(?![a-z])\.?\s*(?:[:#]\s*[a-z0-9-]*[0-9][a-z0-9-]*|[a-z]+-?[0-9][a-z0-9-]*|[0-9]+-?(?!(?:kg|gr|g|ml|lt|l|cl|oz|lb|ud|un)(?![a-z0-9]))[a-z]{1,2}[0-9]*(?![a-z0-9]))/g,
  /(?<![a-z0-9])(vence|venc|vto|vcto|fv|exp|caduca)(?![a-z0-9])\.?\s*:?\s*[0-9]{1,4}([/.-][0-9]{1,4}){1,2}(?![0-9])/g,
  /(?<![0-9])(?:(0?[1-9]|[12][0-9]|3[01])\/(0?[1-9]|1[0-2])\/(19|20)[0-9]{2}|(0[1-9]|[12][0-9]|3[01])\/(0[1-9]|1[0-2])\/[0-9]{2})(?![0-9])/g,
  /(?<![0-9])(?:(0?[1-9]|[12][0-9]|3[01])-(0?[1-9]|1[0-2])-(19|20)[0-9]{2}|(0[1-9]|[12][0-9]|3[01])-(0[1-9]|1[0-2])-[0-9]{2})(?![0-9])/g,
  /(?<![0-9])(?:(0?[1-9]|[12][0-9]|3[01])\.(0?[1-9]|1[0-2])\.(19|20)[0-9]{2}|(0[1-9]|[12][0-9]|3[01])\.(0[1-9]|1[0-2])\.[0-9]{2})(?![0-9])/g,
  /(?<![0-9])(19|20)[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])(?![0-9])/g,
]
export function normalizarLlave(p: string | null | undefined): string | null {
  let s = normalizar(p) ?? ''
  for (const re of SIN_LOTE_NI_FECHA) s = s.replace(re, ' ')
  s = s.replace(/\s+/g, ' ').replace(/^ +| +$/g, '')
  return s === '' ? null : s
}
/** Mig 282: el código comercial no identifica el producto si está vacío o es el mismo CABYS de la línea. */
export function codigoEsCabys(codigo: string | null, cabys: string | null): boolean {
  const c = recortar(codigo)
  return c === '' || c === recortar(cabys)
}
/** `_inv_llave` (208 + 282): con código propio, «c|código|unidad»; sin código o con código = CABYS,
 * «d|cabys|descripción|unidad» (descripción de `normalizarLlave`). */
export function llave(codigo: string | null, cabys: string | null, detalle: string | null, unidad: string | null): string {
  const u = unidad ?? 's/u'
  const c = recortar(codigo)
  const k = recortar(cabys)
  if (c !== '' && c !== k) return `c|${c}|${u}`
  return `d|${k === '' ? '-' : k}|${normalizarLlave(detalle) ?? '-'}|${u}`
}

// ── Conversión desde UnidadMedida (§2.2) ───────────────────────────────────────────────────────────────────────────
// Los números salen de la tabla única `conversiones.ts` (AUD-296: antes la onza era 28,35 acá y 28,3495 en la descripción).
const UNIDAD_FE: Record<string, { propuesta: Unidad; factores: Partial<Record<Unidad, number>> }> = {
  kg: { propuesta: 'g', factores: { g: G_POR_KG } },
  g: { propuesta: 'g', factores: { g: 1 } },
  oz: { propuesta: 'g', factores: { g: G_POR_OZ } },
  l: { propuesta: 'litro', factores: { litro: 1 } },
  ml: { propuesta: 'litro', factores: { litro: 1 / ML_POR_L } },
  gal: { propuesta: 'galon', factores: { galon: 1, litro: ML_POR_GALON / ML_POR_L } },
  // D3: «Unid» → «ud» con factor 1; botella, paquete, cubeta y orden también son «una unidad». g o litro: se pide.
  unid: { propuesta: 'ud', factores: { ud: 1, botella: 1, paquete: 1, cubeta: 1, orden: 1 } },
}
// Cómo escribe la unidad la lectura de una FOTO (texto libre) → la clave del catálogo de Hacienda. Las de la FE ya vienen así.
const ALIAS_UNIDAD: Record<string, string> = {
  ud: 'unid', uds: 'unid', und: 'unid', unds: 'unid', unidad: 'unid', unidades: 'unid', u: 'unid',
  kgs: 'kg', kilo: 'kg', kilos: 'kg', gr: 'g', grs: 'g', gramo: 'g', gramos: 'g',
  lt: 'l', lts: 'l', litro: 'l', litros: 'l', mls: 'ml', galon: 'gal', galones: 'gal',
  // hallazgo 402: «GL» como unidad de la foto es el galón (EE. UU., 3785 ml)
  gl: 'gal', gls: 'gal', gln: 'gal',
}
const claveUnidad = (u: string | null | undefined) => {
  const k = normalizar(u) ?? ''
  return ALIAS_UNIDAD[k] ?? k
}
/** 211: ¿la línea es de servicio o gasto? Ahora la decide el clasificador único (CABYS primero, unidad EXACTA). */
export const esServicio = (cabys: string | null | undefined, unidadFe: string | null | undefined) => claseLinea(cabys, unidadFe) !== null

/** Unidad del producto nuevo según la del XML: Kg/g/Oz → g · L/mL → litro · Gal → galón · Unid → ud. Otra: null. */
export function unidadPropuesta(unidadFe: string | null | undefined): Unidad | null {
  return UNIDAD_FE[claveUnidad(unidadFe)]?.propuesta ?? null
}
/** Factor «1 <unidad del XML> = N <unidad del producto>». null si el par no está en la tabla: se pide, nunca 1. */
export function factorUnidad(unidadFe: string | null | undefined, unidadProducto: string | null | undefined): number | null {
  const fila = UNIDAD_FE[claveUnidad(unidadFe)]
  if (!fila || !unidadProducto) return null
  return fila.factores[unidadProducto as Unidad] ?? null
}

const TAMANO = /(\d+(?:[.,]\d+)?)\s*(kgs?|kilos?|gramos|grs?|g|ml|cc|litros?|lts?|l)(?![a-z])/gi
const A_GRAMOS: Record<string, number> = { kg: G_POR_KG, kgs: G_POR_KG, kilo: G_POR_KG, kilos: G_POR_KG, g: 1, gr: 1, grs: 1, gramos: 1 }
const A_LITROS: Record<string, number> = { l: 1, lt: 1, lts: 1, litro: 1, litros: 1, ml: 1 / ML_POR_L, cc: 1 / ML_POR_L }
/**
 * El contenido escrito en el detalle («Vino tinto 750 ml» → 0,75 litro) para una línea por «Unid» de un producto en g o
 * litro. Un solo tamaño legible de la misma clase; si hay dos distintos o ninguno, null (se pide).
 */
export function tamanoDelNombre(detalle: string | null, unidadProducto: string | null): number | null {
  if (unidadProducto !== 'g' && unidadProducto !== 'litro') return null
  const tabla = unidadProducto === 'g' ? A_GRAMOS : A_LITROS
  const vistos = new Set<number>()
  for (const m of (detalle ?? '').matchAll(TAMANO)) {
    const mult = tabla[m[2].toLowerCase()]
    if (mult === undefined) continue
    const n = Number(m[1].replace(',', '.')) * mult
    if (n > 0 && Number.isFinite(n)) vistos.add(Math.round(n * 1e6) / 1e6)
  }
  return vistos.size === 1 ? [...vistos][0] : null
}

// ── Nombre propuesto y similitud ───────────────────────────────────────────────────────────────────────────────────
/**
 * Ronda 2 (coordinador, 2-dic): el detalle SIN el código del proveedor al inicio. Saca el prefijo entre corchetes
 * («[LM077] LAVAPLATOS 18.9 L» → «LAVAPLATOS 18.9 L») y, si se pasa, el `codigo_comercial` literal al inicio seguido de
 * « - », «:» o espacio («LM077 - LAVAPLATOS», «LM077: LAVAPLATOS», «LM077 LAVAPLATOS»). Si no queda nada, el detalle tal cual.
 */
export function sinCodigo(detalle: string | null, codigo: string | null = null): string | null {
  if (detalle == null) return detalle
  let s = detalle.replace(/^\s*\[[^[\]]{1,40}\]\s*(?:[-:]\s*)?/, '')
  const c = recortar(codigo)
  if (c) {
    const t = s.replace(/^\s+/, '')
    if (t.toLowerCase().startsWith(c.toLowerCase())) {
      const resto = t.slice(c.length)
      const sep = /^(?:\s+-\s+|\s*:\s*|\s+)/.exec(resto)
      if (sep && resto.slice(sep[0].length).trim() !== '') s = resto.slice(sep[0].length)
    }
  }
  return s.trim() === '' ? detalle : s
}

/** El detalle limpio: sin códigos largos ni el código entre corchetes, sin dobles espacios, mayúscula inicial; tope 120 (el de `inv_productos`). */
export function limpiarNombre(detalle: string | null): string {
  const palabras = (sinCodigo(detalle) ?? '').replace(/[*_#|]+/g, ' ').split(/\s+/).filter(w => w !== '')
    // un código: 5 o más caracteres hechos solo de dígitos, guiones y puntos («00123», «12-345»)
    .filter(w => !/^[\d.-]{5,}$/.test(w))
  const s = palabras.join(' ').toLowerCase().slice(0, 120).trim()
  return s ? s[0].toUpperCase() + s.slice(1) : ''
}
const VACIAS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'con', 'en', 'y', 'x', 'para', 'por', 'sin', 'al'])
/** Palabras de medida o presentación («kg», «750ml», «und»): no dicen QUÉ es el producto. Hallazgo 402: «gl», «gls» y
 * «gln» también (el nombre nuevo separa «1GL» en «1 gl», y el producto tiene que seguir coincidiendo con su detalle). */
const MEDIDA = /^(\d+(?:[.,]\d+)?)?(kgs?|grs?|g|lbs?|mls?|lts?|l|cc|oz|gal|gl[sn]?|unid|unds?|uds?|und)$/
/** Empaques («1x24», «24x12u»): tampoco dicen qué es (si no, «Cerveza 330ML 1X24» no coincide con «Cerveza»). */
const EMPAQUE = /^\d+x\d+[a-z]*$/
const raiz = (w: string) => (w.length > 4 && w.endsWith('es') ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)
export function palabras(s: string | null): Set<string> {
  return new Set((normalizar(sinCodigo(s)) ?? '').split(/[^a-z0-9]+/)
    .filter(w => w.length >= 2 && !VACIAS.has(w) && !/^\d+$/.test(w) && !MEDIDA.test(w) && !EMPAQUE.test(w)).map(raiz))
}
/** Coeficiente de Dice sobre las palabras (orden, acentos, mayúsculas, plural y medidas no importan). 0 a 1. */
export function similitud(a: string | null, b: string | null): number {
  const A = palabras(a)
  const B = palabras(b)
  if (!A.size || !B.size) return 0
  let comunes = 0
  for (const w of A) if (B.has(w)) comunes += 1
  return (2 * comunes) / (A.size + B.size)
}
/** Cobertura mínima del detalle por el nombre del producto (ronda 2: «LECHE DE COCO» no es «Leche»). */
export const COBERTURA_DETALLE = 2 / 3
/**
 * Sugerencia 5, por nombre: TODAS las palabras del producto del catálogo están en el detalle, y cubren al menos 2/3 de
 * las palabras del detalle. «Limones mandarina» → «Limón mandarina» sí; «Leche de coco» → «Leche» no (cubre 1 de 2).
 */
export function coincideNombre(detalle: string | null, nombreProducto: string | null): boolean {
  const D = palabras(detalle)
  const P = palabras(nombreProducto)
  if (!P.size || !D.size) return false
  for (const w of P) if (!D.has(w)) return false
  return P.size / D.size >= COBERTURA_DETALLE
}
/** «Se parece» para tomar la categoría de un artículo parecido (producto nuevo, §2.3) y para el aviso de nombre. */
export const UMBRAL_CABYS_BLOQUE = 0.5
/**
 * Paso 4 (mismo CABYS): el CABYS es una CATEGORÍA, no un producto («Souffle 2oz almidón de maíz» y «Bandeja 8x8 almidón de
 * maíz» comparten CABYS y dos palabras: similitud 0,67). Solo propone el artículo existente con similitud ≥ 0,8; si no,
 * producto nuevo con el artículo como «¿o es X?». Medido el 9-dic en prod (solo lectura) repitiendo las reglas vigentes
 * con candidato único por CABYS (72 líneas, dejando afuera la regla de cada una): con 0,5 acertaba 31 de 39 (79 %); con
 * 0,8, 26 de 28 (93 %; los 2 errores los frena la guarda de presentación). 0,67 daba 28 de 32 (88 %).
 */
export const UMBRAL_CABYS_PROPONE = 0.8

// ── La cascada (§2.1) ──────────────────────────────────────────────────────────────────────────────────────────────
/** Una regla vigente de `inv_linea_producto` (la lee la pantalla por RLS). */
export interface ReglaProducto { location_id: string; proveedor: string; llave: string; codigo_comercial: string | null; cabys: string | null; unidad: string; producto_id: string; factor: number }
/** Una regla vigente de `fe_linea_cuenta`. */
export interface ReglaCuenta { location_id: string; proveedor: string; llave: string; cuenta_pl: string; creado_en: string }
/** 211: decisión vigente de `fe_emisor_servicio` (proveedor de servicios por local). */
export interface EmisorServicio { location_id: string; cedula: string; es_servicio: boolean; cuenta_pl: string | null }

export interface LineaFe {
  location_id: string
  proveedor: string
  numero_linea: number
  codigo: string | null
  cabys: string | null
  detalle: string | null
  /** `UnidadMedida` del XML, tal cual (la conversión sale de acá) */
  unidad: string | null
  unidad_comercial: string | null
  cantidad: number | null
  precio_unitario: number | null
  descuento: number | null
  subtotal: number | null
  monto_total: number | null
  impuesto_tarifa: number | null
  impuesto_monto: number | null
  total_linea: number | null
}

export type Origen = 'codigo' | 'servicio' | 'emisor' | 'servicios' | 'cabys' | 'nombre' | 'nuevo' | 'manual'
export const ORIGEN_TEXTO: Record<Origen, string> = {
  codigo: 'mismo código, otra unidad', servicio: 'servicio: la cuenta de antes', emisor: 'cuenta del proveedor',
  servicios: 'servicio sin historial', cabys: 'por CABYS', nombre: 'nombre parecido', nuevo: 'producto nuevo', manual: 'elegido a mano',
}
export interface NuevoProducto { nombre: string; unidad: Unidad | ''; area: string; categoria: string; cuenta: string }
export type Propuesta =
  /** soloUnoPorUno: se ve como 💡 pero NO entra en «Aceptar las N sugeridas» (se acepta en su línea) */
  /** presentacion (AUD-286): el detalle y el nombre del producto dicen contenidos distintos («375 ml» vs «750 ml»): el porqué */
  /** codigoQuitado (ronda 2 del #482): el artículo coincide solo por el nombre limpio y se quitó este código de modelo */
  | { tipo: 'producto'; producto_id: string; factor: number | null; origen: Origen; leidoDelNombre?: boolean; soloUnoPorUno?: boolean; leido?: LeidoDescripcion; alternativa?: string; presentacion?: string; codigoQuitado?: string }
  /** alternativa: el único producto del mismo CABYS cuyo nombre NO se parece; no es la propuesta, se ofrece «¿o es X?» */
  /** soloCodigo (menores del #482): el detalle era solo un código de modelo y el nombre propuesto quedó ese código */
  | { tipo: 'nuevo'; nuevo: NuevoProducto; factor: number | null; origen: Origen; leidoDelNombre?: boolean; leido?: LeidoDescripcion; alternativa?: string; soloCodigo?: string }
  /** 211: motivo = el porqué del clasificador («por CABYS (servicio)», …) · soloUnoPorUno = división 63 (D5) */
  | { tipo: 'cuenta'; cuenta: string; origen: Origen; motivo?: string; soloUnoPorUno?: boolean }
  | { tipo: 'nada' }

export interface Contexto {
  productos: readonly ProductoCat[]
  reglas: readonly ReglaProducto[]
  reglasCuenta: readonly ReglaCuenta[]
  /** factor desde la descripción: último costo ₡ por unidad base de cada producto (guarda ×3) y tipo de cambio de la factura */
  ultimoDe?: ReadonlyMap<string, number | null>
  tipoCambio?: number | null
  /** 211: proveedores de servicios decididos (vigentes) */
  emisores?: readonly EmisorServicio[]
  /** 211: id de la cuenta «Servicios» si está activa (la propuesta sin historial); null si no */
  cuentaServicios?: string | null
}
/** Factor leído de la descripción (`contenidoDelDetalle`): qué se leyó, con qué confianza y por qué. Solo «alta» va en bloque. */
export interface LeidoDescripcion { texto: string; confianza: Confianza; porque: string }
/** El historial para la guarda ×3 de la confianza alta: último costo ₡ por unidad del producto y tipo de cambio. */
export interface Historial { ultimo: number | null; tipoCambio: number | null }

/** El más repetido; a igual cantidad, el primero en orden alfabético (desempate fijo, R06). */
function masUsado(valores: readonly string[]): string | null {
  const n = new Map<string, number>()
  for (const v of valores) if (v) n.set(v, (n.get(v) ?? 0) + 1)
  let mejor: string | null = null
  for (const [v, c] of n) if (mejor === null || c > (n.get(mejor) ?? 0) || (c === n.get(mejor) && v < mejor)) mejor = v
  return mejor
}

/**
 * Factor sugerido para un producto de esa unidad: la tabla; con «Unid» (o una unidad que la tabla no conoce), lo que dice
 * la DESCRIPCIÓN (`contenidoDelDetalle`: «50 lb», «330 ml 1X24», «6x1L») si la unidad del producto es compatible. La
 * confianza alta además exige que el costo por unidad quede dentro de ×3 del último del producto (si lo hay). Si la
 * descripción es ambigua, NO se propone (ni el 1 de D3): se pide, con el porqué.
 */
export function factorPara(l: LineaFe, unidadProducto: string, historial?: Historial): { factor: number | null; leidoDelNombre: boolean; leido?: LeidoDescripcion } {
  const f = factorUnidad(l.unidad, unidadProducto)
  const k = claveUnidad(l.unidad)
  if (f !== null && k !== 'unid') return { factor: f, leidoDelNombre: false }
  if (k === 'unid' || (f === null && !esServicio(l.cabys, l.unidad))) {
    const c = contenidoDelDetalle(l.detalle, l.unidad, l.unidad_comercial, l.cabys)
    const fd = factorDesdeContenido(c, unidadProducto)
    if (fd !== null) {
      let { confianza, porque } = c
      // 9-dic: «Crema dulce 1L» × 12 Unid → 12 L. La factura en unidades sueltas y UN contenido de una pieza sin empaque:
      // alta (entra en el lote). Sigue pasando por la guarda ×3 de abajo si el artículo tiene historial.
      if (unidadSueltaConContenido(l, c, unidadProducto)) { confianza = 'alta'; porque = `cada unidad de la factura es ${c.lectura} (lo dice la descripción)` }
      if (confianza === 'alta' && historial && historial.ultimo !== null && historial.ultimo > 0) {
        const prev = vistaPrevia(l, fd, historial.tipoCambio)
        if (prev?.costoCrc == null) { confianza = 'media'; porque = 'no se pudo comparar con el último costo del producto' }
        else if (guardaFactor(prev.costoCrc, historial.ultimo) === 'a_confirmar') {
          confianza = 'media'; porque = 'con este factor el costo se aleja más de 3 veces del último del producto'
        }
      }
      return { factor: fd, leidoDelNombre: true, leido: { texto: textoLeido(c, fd, unidadProducto), confianza, porque } }
    }
    if (c.confianza === 'baja' && !c.sinContenido) return { factor: null, leidoDelNombre: false, leido: { texto: '', confianza: 'baja', porque: c.porque } }
  }
  return { factor: f, leidoDelNombre: false }
}
/** Unidades comerciales que solo dicen «una unidad» (no un empaque ni una medida). Vacía también cuenta. */
export const UC_SUELTA: ReadonlySet<string> = new Set(['', 'unid', 'un', 'und', 'unds', 'ud', 'uds', 'u', 'unidad', 'unidades'])
/**
 * 9-dic (decisión del dueño): una línea por «Unid» cuya unidad comercial no dice nada más (vacía o «Unid») y cuya
 * descripción trae UN solo contenido de una pieza en g o ml, SIN empaque («Crema dulce 1L», «Te matcha 50g»), a un artículo
 * en g o litro: la unidad de la factura es esa pieza. Medido en prod antes de activarlo (PR del 9-dic: muestra a mano).
 * No aplica a: multipack («330ML 1X24»: ¿la caja o la lata?), onzas (¿peso o líquida?), lo que `contenidoDelDetalle` ya
 * dejó en baja (ambiguo, dos contenidos, medida física, CABYS no alimentario) ni a otra unidad comercial (CJ, BOT, LB…).
 */
export function unidadSueltaConContenido(l: LineaFe, c: ReturnType<typeof contenidoDelDetalle>, unidadProducto: string | null | undefined): boolean {
  if (claveUnidad(l.unidad) !== 'unid') return false
  if (!UC_SUELTA.has((normalizar(l.unidad_comercial) ?? '').replace(/[.\s]/g, ''))) return false
  if (unidadProducto !== 'g' && unidadProducto !== 'litro') return false
  return c.confianza === 'media' && c.factorPropuesto !== null && c.multipack === 1 && c.base !== 'ud' && c.onzas === undefined
}
function aProducto(l: LineaFe, p: ProductoCat, origen: Origen, ctx?: Contexto): Propuesta {
  const historial = ctx?.ultimoDe ? { ultimo: ctx.ultimoDe.get(p.id) ?? null, tipoCambio: ctx.tipoCambio ?? null } : undefined
  const { factor, leidoDelNombre, leido } = factorPara(l, p.unidad, historial)
  // AUD-286: todos los pasos que proponen un producto EXISTENTE (código, CABYS, nombre) pasan por acá
  const presentacion = otraPresentacion(l.detalle, p.nombre)
  return { tipo: 'producto', producto_id: p.id, factor, origen, ...(leidoDelNombre ? { leidoDelNombre } : {}), ...(leido ? { leido } : {}),
    ...(presentacion ? { presentacion } : {}) }
}

// ── Guarda de presentación (AUD-286) ───────────────────────────────────────────────────────────────────────────────
/** Tolerancia por redondeo entre los dos contenidos: 1 % («1.75 L» = «1750 ml»; «1 lb» = «453,6 g»). */
export const TOLERANCIA_PRESENTACION = 0.01
/** onzas: si el contenido se leyó en oz (para pasarlo a onza líquida cuando el otro lado está en ml) */
interface ContenidoPieza { base: 'g' | 'ml'; cantidad: number; onzas: number | null }
/** El contenido de UNA pieza escrito en un texto (g o ml), con la misma lectura que la descripción; null si no hay uno solo. */
function contenidoDePieza(texto: string | null): ContenidoPieza | null {
  const c = contenidoDelDetalle(texto, null, null)
  if (c.factorPropuesto === null || c.base === 'ud') return null
  const onzas = c.base === 'g' && / oz$/.test(c.lectura) ? c.porUnidad / G_POR_OZ : null
  return { base: c.base, cantidad: c.porUnidad, onzas }
}
/** Ronda 2: «12oz» contra «355 ml»: la onza del lado en g se toma como onza LÍQUIDA (29,5735 ml), no como peso. */
function comoLiquido(c: ContenidoPieza, otro: ContenidoPieza): ContenidoPieza {
  return c.onzas !== null && otro.base === 'ml' ? { base: 'ml', cantidad: c.onzas * ML_POR_OZ_LIQUIDA, onzas: c.onzas } : c
}
const decimal = (n: number) => String(Math.round(n * 1000) / 1000).replace('.', ',')
function textoPieza(c: ContenidoPieza): string {
  if (c.onzas !== null) return `${decimal(Math.round(c.onzas * 100) / 100)} oz`
  if (c.base === 'ml') return c.cantidad >= 1000 ? `${decimal(c.cantidad / 1000)} L` : `${decimal(c.cantidad)} ml`
  return c.cantidad >= 1000 ? `${decimal(c.cantidad / 1000)} kg` : `${decimal(c.cantidad)} g`
}
/**
 * AUD-286: ¿la línea es OTRA presentación del producto propuesto? Si el detalle y el nombre del producto dicen, cada uno, un
 * contenido por pieza (g o ml) y son distintos (otra clase, o más de 1 % de diferencia), devuelve el porqué; si alguno de
 * los dos no dice el contenido (o lo dice ambiguo), null: sin cambio. «VINO TINTO 375ML» → «Vino tinto 750 ml»: distinta;
 * «Leche 1000 ml» → «Leche 1 L»: la misma. El multipack («1X24») no cuenta: eso es el factor, no la presentación.
 */
export function otraPresentacion(detalle: string | null, nombreProducto: string | null): string | null {
  const a0 = contenidoDePieza(detalle)
  const b0 = contenidoDePieza(nombreProducto)
  if (!a0 || !b0) return null
  const a = comoLiquido(a0, b0)
  const b = comoLiquido(b0, a0)
  if (a.base === b.base && Math.abs(a.cantidad - b.cantidad) <= Math.max(a.cantidad, b.cantidad) * TOLERANCIA_PRESENTACION) return null
  return `la factura dice ${textoPieza(a)} y «${recortar(nombreProducto)}» es de ${textoPieza(b)}`
}

/**
 * CABYS → categoría y cuenta, solo con prefijos verificados en la CPC de la ONU (base del CABYS según el BCCR; spec 211 §2):
 * unstats.un.org/unsd/classifications/Econ/Structure/Detail/EN/1073/{0,2,24,353,3219,364} (CPC v2). NO VERIFICADO contra el
 * Excel del CABYS línea por línea. Lo que no está acá no decide: la categoría queda vacía y la elige la persona.
 */
export const CABYS_CATEGORIA: readonly (readonly [prefijo: string, categoria: string, cuenta: string])[] = [
  ['01', 'alimentos', 'alimentos'],              // productos agrícolas, hortícolas
  ['02', 'alimentos', 'alimentos'],              // animales vivos y productos animales (huevos, leche cruda)
  ['04', 'alimentos', 'alimentos'],              // pescado y otros productos de la pesca
  ['21', 'alimentos', 'alimentos'],              // carne, pescado, frutas, verduras, aceites y grasas
  ['22', 'alimentos', 'alimentos'],              // lácteos y huevo
  ['23', 'alimentos', 'alimentos'],              // molinería, almidones y otros alimentos
  ['241', 'licores', 'licores'],                 // alcohol etílico, destilados y licores
  ['242', 'vinos', 'vinos'],                     // vinos
  ['243', 'cervezas', 'cervezas'],               // cervezas de malta y malta
  ['244', 'bebidas_sin_alcohol', 'bebidas_sin_alcohol'], // refrescos y aguas embotelladas
  ['353', 'insumos', 'limpieza'],                // jabón, detergentes y preparaciones de limpieza
  ['32193', 'insumos', 'descartables'],          // papel higiénico, servilletas, toallas de papel
  ['364', 'insumos', 'descartables'],            // empaques de plástico (bolsas, tapas)
]
/** La categoría y cuenta del CABYS por el prefijo más largo de la tabla; null si no está (o no son 13 dígitos). */
export function categoriaPorCabys(cabys: string | null | undefined): { categoria: string; cuenta: string } | null {
  const k = recortar(cabys)
  if (!/^\d{13}$/.test(k)) return null
  let mejor: readonly [string, string, string] | null = null
  for (const f of CABYS_CATEGORIA) if (k.startsWith(f[0]) && (!mejor || f[0].length > mejor[0].length)) mejor = f
  return mejor ? { categoria: mejor[1], cuenta: mejor[2] } : null
}

// P2: las palabras de cada producto se calculan una vez por objeto (la cascada corre por cada línea de la factura)
const PALABRAS_PRODUCTO = new WeakMap<ProductoCat, Set<string>>()
function palabrasDe(p: ProductoCat): Set<string> {
  let w = PALABRAS_PRODUCTO.get(p)
  if (!w) { w = palabras(p.nombre); PALABRAS_PRODUCTO.set(p, w) }
  return w
}
/** Igual que `similitud`, con las palabras ya calculadas. */
function diceDe(A: Set<string>, B: Set<string>): number {
  if (!A.size || !B.size) return 0
  let comunes = 0
  for (const w of A) if (B.has(w)) comunes += 1
  return (2 * comunes) / (A.size + B.size)
}

// ── Nombre propuesto limpio (PR 4 ola 1: hallazgo 404(a); SPEC-lineas-y-costos-v2 §2.3; D-XML-2 «intermedia», 7-dic) ─────
/** Palabras de contenido (las de `contenidoDelDetalle`) más «galón» con tilde; más largas primero («kgs» antes que «kg»). */
const U_NOMBRE = [...UNIDADES_CONTENIDO, 'galón'].sort((a, b) => b.length - a.length).join('|')
const ANTES = String.raw`(?<![\p{L}\d.,/-])`
const DESPUES = String.raw`(?![\p{L}\d])`
const N = String.raw`\d+(?:[.,]\d+)?`
const U_PIEZAS = String.raw`(?:u|uds?|unds?|unid|unidad|unidades)`
/** Lo que se saca del detalle: tamaño (se vuelve a poner canónico al final), empaque y unidades sueltas. Orden fijo. */
const SACAR_DEL_NOMBRE: readonly RegExp[] = [
  // «1 1/2 kg», «1/2 galón»
  new RegExp(String.raw`${ANTES}(?:\d+[\s-]+)?\d+\s*\/\s*\d+\s*(?:${U_NOMBRE})${DESPUES}`, 'giu'),
  // «12 x 355 ml», «4X1GL» · «750ML», «0,75 L» («330ml x 24»: el contenido acá y el «x 24» más abajo)
  new RegExp(String.raw`${ANTES}\d+\s*x\s*${N}\s*(?:${U_NOMBRE})${DESPUES}`, 'giu'),
  new RegExp(String.raw`${ANTES}${N}\s*(?:${U_NOMBRE})${DESPUES}`, 'giu'),
  // «24X12U», «4 x 6 und»
  new RegExp(String.raw`${ANTES}\d+\s*x\s*\d+\s*${U_PIEZAS}${DESPUES}`, 'giu'),
  // «1X12», «24x1» (un lado en 1: empaque). «4x6» o «14X4» no: puede ser medida de la pieza, queda
  new RegExp(String.raw`${ANTES}(?:1\s*x\s*\d+|\d+\s*x\s*1)(?![\p{L}\d.,/])`, 'giu'),
  // «CJ 12», «caja x 24», «paq 100», «pack de 6»
  new RegExp(String.raw`${ANTES}(?:cajas?|cja|cj|bultos?|fardos?|paquetes?|paq|pqt|pq|pack|six)\s*(?:de|x|\/)?\s*\d+(?![\p{L}\d.,/])`, 'giu'),
  // «X6», «x 24»
  new RegExp(String.raw`${ANTES}x\s*\d+(?![\p{L}\d.,/])`, 'giu'),
  // «24 UND», «12 unidades»
  new RegExp(String.raw`${ANTES}\d+\s*${U_PIEZAS}${DESPUES}`, 'giu'),
  // sueltas: «cj», «und», «unid», «uds», «c/u»
  new RegExp(String.raw`${ANTES}(?:cj|cja|unds?|unid|uds?|c\s*\/\s*u)${DESPUES}`, 'giu'),
]
/** Prefijo de código del proveedor seguido del código («REF 77A2», «COD: 5512X», «SKU 0042»). El prefijo es una palabra
 * entera (ronda 2: «Refresco-2L» no es «ref» + «resco-2L»). */
const PREFIJO_CODIGO = /(?<![\p{L}\d])(?:ref|cod|c[oó]d(?:igo)?|sku|art|item)(?!\p{L})\.?\s*[:#.-]?\s*[\p{L}\d][\p{L}\d./-]*\d[\p{L}\d./-]*(?![\p{L}\d])/giu
/**
 * Código alfanumérico suelto: letras y al menos 2 dígitos («77A2», «5512X», «LM077»); «7up» o «V8» (un dígito) quedan, y
 * una dimensión «N x M» («4x6», «14X4», «20x30cm») también: dice qué es la pieza.
 */
const ES_CODIGO = /^(?!\d+(?:[.,]\d+)?x\d)(?=.*\p{L})(?=(?:.*\d){2})[\p{L}\d./-]+$/iu
const COLGANTES: ReadonlySet<string> = new Set(['y', 'e', 'o', 'de', 'del', 'con', 'en', 'para', 'por', 'al', 'x'])
const escaparRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Número para el nombre: punto decimal (una sola forma para «0,75» y «0.75»); hasta 3 decimales. */
const numNombre = (n: number) => String(Math.round(n * 1000) / 1000)
/** ¿«N» se relee sin ambigüedad? «1.125» (1 a 3 dígitos, punto, 3 dígitos) es «¿mil o uno?» para `contenidoDelDetalle`. */
const releible = (t: string) => !/^[1-9]\d{0,2}[.,]\d{3}$/.test(t)
/**
 * El tamaño de UNA pieza, canónico, desde `contenidoDelDetalle` (sin unidad de la factura ni CABYS: solo el texto). En g o
 * ml: «750 ml», «1.5 L», «1 kg», «125 g» (L o kg si queda con hasta 2 decimales; si no, ml o g). Libra, onza y galón se
 * quedan en su unidad («50 lb», «32 oz», «1 gal», «1/2 gal»), que es como se compran. Sin un único tamaño legible: ''.
 * El texto siempre se relee igual (la guarda de presentación compara contra el nombre del artículo).
 */
export function tamanoCanonico(texto: string | null): string {
  const c = contenidoDelDetalle(texto, null, null)
  if (c.factorPropuesto === null || c.base === 'ud') return ''
  const pieza = c.lectura.split(' × ').pop() ?? ''
  const m = /^(.+) (lb|oz|gal)$/.exec(pieza)
  if (m) {
    const n = m[1].replace(',', '.')
    if (releible(n)) return `${n} ${m[2]}`
  }
  const q = c.porUnidad
  const [grande, chica] = c.base === 'ml' ? ['L', 'ml'] : ['kg', 'g']
  // 1750 → «1.75 L» (hasta 2 decimales); 3785 → «3785 ml» (con 3 decimales «3.785» se leería «¿mil o uno?»)
  if (q >= 1000 && Number.isInteger(Math.round(q / 10 * 1e6) / 1e6)) return `${numNombre(q / 1000)} ${grande}`
  const n = numNombre(q)
  return releible(n) ? `${n} ${chica}` : ''
}

/**
 * Nombre del artículo nuevo: «qué es + tamaño de una pieza» (PR 4 ola 1). Del detalle se saca: el código entre corchetes o
 * al inicio (`sinCodigo`), el `codigo_comercial` literal en cualquier lugar, «REF/COD/SKU …», los códigos alfanuméricos
 * («77A2», «5512X»), el empaque («1X12», «X6», «CJ 12», «24 UND») y las unidades sueltas. El tamaño de UNA pieza se
 * conserva, canónico y al final (`tamanoCanonico`: «750ML», «0.75L» y «75CL» → «750 ml»); sin uno solo legible, sin tamaño.
 * Una dimensión («14X4"», «4x6») o un porcentaje quedan: dicen qué es. Tope 120 (el de `inv_productos`), tamaño incluido.
 */
export function nombreNuevo(detalle: string | null, codigo: string | null = null): string {
  return nombreYCodigos(detalle, codigo).nombre
}
/**
 * `nombreNuevo` y los códigos de MODELO que sacó (ronda 2 del #482): los de «REF/COD/SKU …» y los alfanuméricos sueltos
 * («88B3», «CR2032», «B12»). No cuentan el código del proveedor (corchetes o `codigo_comercial`), el empaque ni el tamaño.
 */
export function nombreYCodigos(detalle: string | null, codigo: string | null = null): { nombre: string; codigos: string[]; soloCodigo?: boolean } {
  const codigos: string[] = []
  let t = sinCodigo(detalle, codigo) ?? ''
  const c = recortar(codigo)
  if (c) t = t.replace(new RegExp(`(?<![\\p{L}\\d])${escaparRe(c)}(?![\\p{L}\\d])`, 'giu'), ' ')
  t = t.replace(PREFIJO_CODIGO, m => { codigos.push(m.trim()); return ' ' }).replace(/×/g, 'x')
  const tamano = tamanoCanonico(t)
  for (const re of SACAR_DEL_NOMBRE) t = t.replace(re, ' ')
  const quitados: string[] = []
  const ws = t.split(/\s+/).flatMap((w): string[] => {
    if (w === '' || !/[\p{L}\d%"″]/u.test(w)) return []
    if (!ES_CODIGO.test(w)) return [w]
    quitados.push(w)
    // menores del #482: el código pegado con guion o barra («Filtro-88B3», «Pila/CR2032»): se saca solo el pedazo que es
    // código y queda el resto («Filtro»); si ningún pedazo es código por sí solo («ZQ-77»), se va la palabra entera
    const piezas = w.split(/[-/]+/).filter(x => x !== '')
    const cods = piezas.filter(x => ES_CODIGO.test(x))
    const quedan = piezas.filter(x => !ES_CODIGO.test(x) && /\p{L}/u.test(x))
    if (piezas.length > 1 && cods.length && quedan.length) { codigos.push(...cods); return [quedan.join('-')] }
    codigos.push(w)
    return []
  })
  // conectores que quedaron colgando al sacar el tamaño («Pack 350 ml y 473 ml» → «Pack», no «Pack y»)
  while (ws.length > 1 && COLGANTES.has(ws[ws.length - 1].toLowerCase())) ws.pop()
  while (ws.length > 1 && COLGANTES.has(ws[0].toLowerCase())) ws.shift()
  const resto = ws.join(' ')
  const que = limpiarNombre(resto).slice(0, tamano ? 120 - tamano.length - 1 : 120).trim()
  // menores del #482: nunca un nombre vacío por sacar códigos («88B3», «ZQ-77»): queda el código como nombre y la línea
  // va «a confirmar» (`soloCodigo` → `aConfirmarPorCodigo`), fuera del lote
  const soloCodigo = !que && quitados.length > 0
  // validación del dueño (8-dic): el código queda tal cual vino en el detalle («ZQ-77», no «Zq-77»): sin `limpiarNombre`
  // (pasa a minúsculas) ni la mayúscula inicial; solo se sacan los símbolos de relleno y se respeta el tope
  const base = soloCodigo
    ? quitados.join(' ').replace(/[*_#|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, tamano ? 120 - tamano.length - 1 : 120).trim()
    : que
  const s = [base, tamano].filter(Boolean).join(' ')
  const nombre = !s ? '' : soloCodigo ? s : s[0].toUpperCase() + s.slice(1)
  return { nombre, codigos, ...(soloCodigo ? { soloCodigo } : {}) }
}

/**
 * Producto nuevo ya llenado (§2.3). Categoría y cuenta, en orden (pedido del coordinador, 1-dic): (a) las del producto del
 * local con el nombre más parecido (similitud ≥ 0,5, único); (b) el CABYS por la tabla de prefijos (si hay productos del
 * mismo CABYS en el local con esa categoría, su cuenta más usada); (c) el proveedor, SOLO si todo lo suyo es de una
 * categoría; (d) la tarifa (1 % → Alimentos). Sin certeza, vacías: mejor que la elija la persona que una equivocada.
 * Área: la más usada con ese proveedor; si no, «general».
 */
export function nuevoDesdeLinea(l0: LineaFe, ctx: Contexto): NuevoProducto {
  const l = conDetalleSinCodigo(l0)
  const prods = new Map(ctx.productos.map(p => [p.id, p]))
  const deReglas = (rs: readonly ReglaProducto[]) => rs.map(r => prods.get(r.producto_id)).filter((p): p is ProductoCat => !!p)
  const delProv = deReglas(ctx.reglas.filter(r => r.location_id === l.location_id && r.proveedor === l.proveedor))
  const cab = recortar(l.cabys)
  const delCabys = cab ? deReglas(ctx.reglas.filter(r => r.location_id === l.location_id && recortar(r.cabys) === cab)) : []
  let cat: { categoria: string; cuenta: string } | null = null
  // (a) nombre parecido en el local: el más parecido, si es único
  const D = palabras(l.detalle)
  const parecidos = ctx.productos.filter(p => p.location_id === l.location_id)
    .map(p => ({ p, s: diceDe(D, palabrasDe(p)) })).filter(x => x.s >= UMBRAL_CABYS_BLOQUE).sort((a, b) => b.s - a.s)
  if (parecidos.length && (parecidos.length === 1 || parecidos[1].s < parecidos[0].s)) cat = { categoria: parecidos[0].p.categoria, cuenta: parecidos[0].p.cuenta_pl }
  // (b) CABYS por la tabla; los productos del mismo CABYS solo si su categoría es la de la tabla
  if (!cat) {
    const t = categoriaPorCabys(l.cabys)
    if (t) cat = { categoria: t.categoria, cuenta: masUsado(delCabys.filter(p => p.categoria === t.categoria).map(p => p.cuenta_pl)) ?? t.cuenta }
  }
  // (c) el proveedor, solo si vende UNA sola categoría
  if (!cat && delProv.length && new Set(delProv.map(p => p.categoria)).size === 1) {
    cat = { categoria: delProv[0].categoria, cuenta: masUsado(delProv.map(p => p.cuenta_pl)) ?? '' }
  }
  // (d) la tarifa
  if (!cat && l.impuesto_tarifa === 1) cat = { categoria: 'alimentos', cuenta: 'alimentos' }
  return {
    nombre: nombreNuevo(l.detalle, l.codigo),
    unidad: unidadPropuesta(l.unidad) ?? '',
    area: masUsado(delProv.map(p => p.area)) ?? 'general',
    categoria: cat?.categoria ?? '',
    cuenta: cat?.cuenta ?? '',
  }
}

/**
 * Los productos del local que más se parecen a la línea, para ofrecerlos en la pregunta «¿Qué producto es?» (28-dic). Es una ayuda
 * para elegir, no una propuesta: pesa el nombre (`similitud`), y el mismo CABYS ya asociado suma. Sin nada en común, no se ofrece.
 */
export function parecidos(l0: LineaFe, ctx: Pick<Contexto, 'productos' | 'reglas'>, n = 3): ProductoCat[] {
  const l = conDetalleSinCodigo(l0)
  const D = palabras(l.detalle)
  const cab = recortar(l.cabys)
  const mismoCabys = new Set(cab ? ctx.reglas.filter(r => r.location_id === l.location_id && recortar(r.cabys) === cab).map(r => r.producto_id) : [])
  return ctx.productos.filter(p => p.location_id === l.location_id)
    .map(p => ({ p, s: diceDe(D, palabrasDe(p)) + (mismoCabys.has(p.id) ? 0.25 : 0) })).filter(x => x.s > 0)
    .sort((a, b) => b.s - a.s || a.p.nombre.localeCompare(b.p.nombre) || a.p.id.localeCompare(b.p.id)).slice(0, n).map(x => x.p)
}
/**
 * El factor con que ese producto entra siempre para la MISMA unidad de factura en el local: el de las reglas de ese proveedor; si no
 * hay, el de los demás. null si no hay reglas o no coinciden entre ellas (no hay una costumbre que contradecir). Solo se compara: no
 * cambia el factor propuesto.
 */
export function factorDeCostumbre(l: LineaFe, productoId: string, reglas: readonly ReglaProducto[]): number | null {
  const u = unidadLlave(l.unidad, l.unidad_comercial)
  const suyas = reglas.filter(r => r.location_id === l.location_id && r.producto_id === productoId && normalizar(r.unidad) === u)
  const delProv = suyas.filter(r => r.proveedor === l.proveedor)
  const fs = new Set((delProv.length ? delProv : suyas).map(r => r.factor))
  return fs.size === 1 ? [...fs][0] : null
}
/** 28-dic: la app propone crear un producto y nadie lo confirmó todavía: es una pregunta, no una respuesta. */
export const nuevoSinConfirmar = (p: Propuesta): boolean => p.tipo === 'nuevo' && p.origen === 'nuevo'

/** La línea con el detalle sin el código del proveedor (ronda 2): para comparar nombres, proponer y leer la descripción. */
const conDetalleSinCodigo = (l: LineaFe): LineaFe => {
  const d = sinCodigo(l.detalle, l.codigo)
  return d === l.detalle ? l : { ...l, detalle: d }
}

/** La cascada para una línea SIN regla vigente. La primera que acierta gana. */
export function sugerirLinea(l0: LineaFe, ctx: Contexto): Propuesta {
  const l = conDetalleSinCodigo(l0)
  const propios = ctx.productos.filter(p => p.location_id === l.location_id)
  const porId = new Map(propios.map(p => [p.id, p]))
  const reglasLocal = ctx.reglas.filter(r => r.location_id === l.location_id)
  const unico = (ids: readonly string[]) => {
    const s = [...new Set(ids)].filter(id => porId.has(id))
    return s.length === 1 ? porId.get(s[0]) ?? null : null
  }
  // 211 · servicio o gasto (clasificador único, CABYS primero): CUENTA, nunca producto. Va antes de «mismo código»
  const clase = claseLinea(l.cabys, l.unidad)
  if (clase) {
    const extra = { motivo: motivoClase(clase, l.unidad), ...(esDivision63(l.cabys) ? { soloUnoPorUno: true } : {}) }
    const em = (ctx.emisores ?? []).find(e => e.location_id === l.location_id && e.cedula === l.proveedor && e.es_servicio && e.cuenta_pl)
    if (em?.cuenta_pl) return { tipo: 'cuenta', cuenta: em.cuenta_pl, origen: 'emisor', ...extra }
    const ult = ctx.reglasCuenta.filter(r => r.location_id === l.location_id && r.proveedor === l.proveedor)
      .sort((a, b) => (a.creado_en < b.creado_en ? 1 : a.creado_en > b.creado_en ? -1 : a.cuenta_pl.localeCompare(b.cuenta_pl)))[0]
    if (ult) return { tipo: 'cuenta', cuenta: ult.cuenta_pl, origen: 'servicio', ...extra }
    // sin historial: «Servicios» si está activa; si no, la cuenta queda por elegir (✏️), pero sigue siendo cuenta
    return { tipo: 'cuenta', cuenta: ctx.cuentaServicios ?? '', origen: 'servicios', ...extra }
  }
  // 2 · mismo proveedor + código con otra unidad: mismo producto, factor por la tabla (nunca el viejo)
  // 282: si el código es el CABYS no identifica el producto (un proveedor lo repite en todas sus líneas): no se usa
  const cod = recortar(l.codigo)
  if (cod && !codigoEsCabys(l.codigo, l.cabys)) {
    const p = unico(reglasLocal.filter(r => r.proveedor === l.proveedor && recortar(r.codigo_comercial) === cod).map(r => r.producto_id))
    if (p) return aProducto(l, p, 'codigo', ctx)
  }
  // 4 · mismo CABYS ya asociado en el local a un único producto, SOLO si el nombre se parece MUCHO (≥ 0,8, 9-dic: el
  // CABYS es una categoría; «Edamame» y «Gyoza» comparten CABYS con «Dulce de leche»). Si no, sigue la cascada y ese
  // producto queda como alternativa visible («¿o es X?»), nunca como propuesta.
  const cab = recortar(l.cabys)
  let alternativa: string | undefined
  if (cab) {
    const p = unico(reglasLocal.filter(r => recortar(r.cabys) === cab).map(r => r.producto_id))
    if (p) {
      if (similitud(l.detalle, p.nombre) >= UMBRAL_CABYS_PROPONE) return aProducto(l, p, 'cabys', ctx)
      alternativa = p.id
    }
  }
  const conAlt = (prop: Propuesta): Propuesta =>
    alternativa && (prop.tipo === 'nuevo' || (prop.tipo === 'producto' && prop.producto_id !== alternativa)) ? { ...prop, alternativa } : prop
  // 5 · nombre: igual (normalizado) o un único candidato que coincide (todas sus palabras, cubriendo 2/3 del detalle)
  // PR 4 ola 1: también el nombre que se propondría para el artículo nuevo («RON X ANEJO 0.75L» → «Ron x añejo 750 ml»)
  const nombre = normalizar(limpiarNombre(l.detalle))
  const nn = nombreYCodigos(l.detalle, l.codigo)
  const limpio = normalizar(nn.nombre)
  const igual = propios.filter(p => { const n = normalizar(p.nombre); return n !== null && (n === nombre || n === limpio) })
  if (igual.length === 1) {
    const prop = aProducto(l, igual[0], 'nombre', ctx)
    // ronda 2 del #482: coincide SOLO por el nombre limpio y se quitó un código de modelo («Filtro 88B3» → «Filtro»):
    // se propone, pero fuera del lote (`motivoFueraDeLote` → «codigo»)
    const soloLimpio = normalizar(igual[0].nombre) !== nombre && nn.codigos.length > 0
    return conAlt(soloLimpio && prop.tipo === 'producto' ? { ...prop, codigoQuitado: nn.codigos.join(' ') } : prop)
  }
  const sobre = propios.filter(p => coincideNombre(l.detalle, p.nombre))
  if (sobre.length === 1) return conAlt(aProducto(l, sobre[0], 'nombre', ctx))
  // 6 · producto nuevo ya llenado (menores del #482: si el nombre quedó solo un código, va marcado y fuera del lote)
  const marcaCodigo = nn.soloCodigo ? { soloCodigo: nn.codigos.join(' ') } : {}
  const nuevo = nuevoDesdeLinea(l, ctx)
  // «Arroz 50lb» por Unid: el producto nuevo va en g (o litro), no en ud; con multipack («1X24») sigue en ud
  let onzaDudosa = false
  if (nuevo.unidad === 'ud') {
    const c = contenidoDelDetalle(l.detalle, l.unidad, l.unidad_comercial, l.cabys)
    if (c.factorPropuesto !== null && c.multipack === 1 && c.base !== 'ud') {
      nuevo.unidad = c.base === 'g' ? 'g' : 'litro'
      // hallazgo 401: la onza de una BEBIDA es líquida («Jarabe 32OZ» = 0,9464 L, no 907 g); siempre «a confirmar»
      if (c.onzas !== undefined && esBebida(l.cabys, nuevo.categoria)) {
        nuevo.unidad = 'litro'
        const factor = litrosDeOnzas(c.onzas)
        return conAlt({ tipo: 'nuevo', nuevo, factor, origen: 'nuevo', leidoDelNombre: true, ...marcaCodigo,
          leido: { texto: textoLeido(c, factor, 'litro'), confianza: 'media', porque: ONZA_LIQUIDA } })
      }
      // en una botella que no es bebida la onza puede ser de peso o líquida: sigue en g, pero no entra en el lote
      onzaDudosa = c.onzas !== undefined && UC_BOTELLA.has(normalizar(l.unidad_comercial)?.replace(/[.\s]/g, '') ?? '')
    }
  }
  const fp = nuevo.unidad ? factorPara(l, nuevo.unidad) : { factor: null, leidoDelNombre: false, leido: undefined }
  const { factor, leidoDelNombre } = fp
  const leido = onzaDudosa && fp.leido?.confianza === 'alta' ? { ...fp.leido, confianza: 'media' as const, porque: ONZA_DUDOSA } : fp.leido
  return conAlt({ tipo: 'nuevo', nuevo, factor, origen: 'nuevo', ...(leidoDelNombre ? { leidoDelNombre } : {}), ...(leido ? { leido } : {}), ...marcaCodigo })
}

// ── Onza líquida en un artículo nuevo (hallazgo 401; decisión del dueño 7-dic: en compras, 29,5735 ml) ─────────────
/** El porqué de la onza leída como líquida (artículo nuevo de bebida): siempre «a confirmar», fuera del lote. */
export const ONZA_LIQUIDA = 'onza leída como líquida'
/** El porqué de una botella en onzas que no es bebida: sigue en g, «a confirmar». */
export const ONZA_DUDOSA = '¿onza de peso o líquida?'
/** Categorías de bebida (las del CABYS 24 de `CABYS_CATEGORIA`). */
const CATEGORIAS_BEBIDA: ReadonlySet<string> = new Set(['licores', 'vinos', 'cervezas', 'bebidas_sin_alcohol'])
/** ¿Bebida? CABYS de la división 24 (bebidas) o categoría propuesta de bebida. */
function esBebida(cabys: string | null, categoria: string): boolean {
  return /^24/.test(recortar(cabys)) || CATEGORIAS_BEBIDA.has(categoria)
}
/** Onzas líquidas → litros, a 4 decimales (como el galón de `factorDesdeContenido`): 32 oz = 0,9464 L. */
const litrosDeOnzas = (oz: number) => Math.round((oz * ML_POR_OZ_LIQUIDA / ML_POR_L) * 1e4) / 1e4

/** ¿Se puede aceptar tal como está? (producto + factor; nuevo con todo; cuenta elegida). */
export function propuestaCompleta(p: Propuesta): boolean {
  if (p.tipo === 'producto') return !!p.producto_id && p.factor !== null && p.factor > 0 && p.factor <= 100000
  if (p.tipo === 'cuenta') return !!p.cuenta
  if (p.tipo === 'nuevo') {
    const n = p.nuevo
    return n.nombre.trim().length >= 2 && (UNIDADES as readonly string[]).includes(n.unidad) && !!n.area && !!n.categoria && !!n.cuenta
      && p.factor !== null && p.factor > 0 && p.factor <= 100000
  }
  return false
}

/** «2 Kg → 2000 g a ₡X/g»: la cuenta que hará la base, para mostrar ANTES de aceptar. */
export function vistaPrevia(l: LineaFe, factor: number | null, tipoCambio: number | null) {
  const sub = l.subtotal ?? (l.monto_total !== null ? l.monto_total - (l.descuento ?? 0) : null)
  const c = convertirLinea(l.cantidad, sub, factor)
  if (!c) return null
  return { cantidad: c.cantidad, costoCrc: tipoCambio && tipoCambio > 0 ? Math.round(c.costoUnitario * tipoCambio * 1e6) / 1e6 : null }
}

/**
 * Ronda 2: una línea con «¿O es X?» sin resolver NO entra en el bloque (si no, crea un producto nuevo duplicado del que
 * ya existe): espera «Es ese» o «Producto nuevo». true mientras la alternativa esté pendiente.
 */
export function alternativaPendiente(p: Propuesta): boolean {
  return (p.tipo === 'producto' || p.tipo === 'nuevo') && !!p.alternativa
}
// ── Factor que contradice la descripción (ronda 2, coordinador 2-dic) ─────────────────────────────────────────────
/** Unidades del producto que son medida (el factor se puede contrastar con el contenido de la descripción). */
const UNIDADES_MEDIDA = new Set(['g', 'litro', 'galon'])
const numero = (n: number) => String(n).replace('.', ',')
/**
 * Si la descripción dice un contenido por unidad de la factura convertible a la unidad del producto (g, litro, galón;
 * con el multipack: «24 × 330 ml») y `factor` se aleja más de 1 % de eso, el porqué; si no, null. Ejemplo: «LAVAPLATOS
 * 18.9 L» a un producto en litro con factor 1000 → «el factor no coincide con la descripción (dice 18,9 L; factor 1000)».
 * Lee el contenido sin CABYS (acá se contrasta, no se propone) y sin el código del proveedor. Una línea que ya viene en una
 * medida (Kg, L…) no se contrasta: manda la tabla de §2.2. No mira reglas guardadas: solo lo que se propone o se elige.
 */
export function factorContraDescripcion(l: LineaFe, unidadProducto: string | null | undefined, factor: number | null): string | null {
  if (factor === null || !(factor > 0) || !unidadProducto || !UNIDADES_MEDIDA.has(unidadProducto)) return null
  const c = contenidoDelDetalle(sinCodigo(l.detalle, l.codigo), l.unidad, l.unidad_comercial, null)
  const esperado = factorDesdeContenido(c, unidadProducto)
  if (esperado === null || !(esperado > 0)) return null
  if (Math.abs(factor - esperado) <= esperado * TOLERANCIA_PRESENTACION) return null
  return `el factor no coincide con la descripción (dice ${c.lectura}; factor ${numero(factor)})`
}
/** El porqué de `factorContraDescripcion` para una propuesta de producto (existente o nuevo); null si no aplica. */
export function aConfirmarPorFactor(l: LineaFe, p: Propuesta, unidadDe: (productoId: string) => string | null | undefined): string | null {
  if (p.tipo === 'producto') return factorContraDescripcion(l, unidadDe(p.producto_id), p.factor)
  if (p.tipo === 'nuevo') return factorContraDescripcion(l, p.nuevo.unidad, p.factor)
  return null
}

/**
 * AUD-286: la propuesta es un producto existente de OTRA presentación (`otraPresentacion`): queda «a confirmar: otra
 * presentación» con este porqué y NUNCA entra en «Aceptar las N sugeridas» (ni en ningún lote). null si no aplica.
 */
export function aConfirmarPorPresentacion(p: Propuesta): string | null {
  return p.tipo === 'producto' && p.presentacion ? p.presentacion : null
}
/**
 * Factor leído de la descripción con confianza media o baja: la línea queda «a confirmar» con este porqué y NUNCA entra
 * en «Aceptar las N sugeridas» (se acepta en su línea). También el empaque leído con CABYS no alimentario (ronda 3,
 * siempre media). null si no aplica.
 */
export function aConfirmarPorDescripcion(p: Propuesta): string | null {
  if ((p.tipo === 'producto' || p.tipo === 'nuevo') && p.leido && p.leido.confianza !== 'alta') return p.leido.porque
  return null
}

// ── Empaque con factor 1 (hallazgos 403 y 286, SPEC-contenido-por-unidad pieza 2, decisión del dueño 7-dic) ─────────
/** Artículos que se cuentan por pieza: con «Unid», D3 les propone factor 1 (`UNIDAD_FE.unid`). */
const UNIDADES_CONTEO = new Set(['ud', 'botella', 'paquete', 'cubeta', 'orden'])
/** Cómo se nombra el empaque en el aviso («CJ» → caja). Lo que no está acá se nombra «empaque». */
const NOMBRE_EMPAQUE: Record<string, string> = {
  cj: 'caja', cja: 'caja', caja: 'caja', cajas: 'caja', pq: 'paquete', paq: 'paquete', pqt: 'paquete', paquete: 'paquete', paquetes: 'paquete',
  bolsa: 'bolsa', bolsas: 'bolsa', saco: 'saco', sacos: 'saco', bulto: 'bulto', bultos: 'bulto', fardo: 'fardo', fardos: 'fardo',
}
const claveEmpaque = (uc: string | null | undefined) => (normalizar(uc) ?? '').replace(/[.\s]/g, '')
/**
 * Línea por «Unid» cuya unidad comercial es un EMPAQUE (`UC_EMPAQUE`: CJ, PAQ, bulto, fardo…), a un artículo que se
 * cuenta (ud, botella, paquete, cubeta, orden) con factor 1 y SIN multipack legible en el detalle («1X24»): D3 propone 1,
 * pero una caja casi nunca es una unidad. Queda «a confirmar» con este porqué y NUNCA entra en «Aceptar las N sugeridas»;
 * se acepta en su línea con un toque (puede ser 1 de verdad). Vale para lo propuesto y para lo elegido a mano. No cambia
 * el factor ni mira reglas guardadas. null si no aplica. Ejemplo (ficticio): «Refresco X» Unid/CJ → «la factura dice caja
 * («CJ») y el factor es 1».
 */
export function aConfirmarPorEmpaque(l: LineaFe, p: Propuesta, unidadDe: (productoId: string) => string | null | undefined): string | null {
  if (p.tipo !== 'producto' && p.tipo !== 'nuevo') return null
  if (p.factor !== 1 || claveUnidad(l.unidad) !== 'unid') return null
  const uc = claveEmpaque(l.unidad_comercial)
  if (!UC_EMPAQUE.has(uc)) return null
  const unidad = p.tipo === 'producto' ? unidadDe(p.producto_id) : p.nuevo.unidad
  if (!unidad || !UNIDADES_CONTEO.has(unidad)) return null
  // con multipack legible («1X24») el factor ya sale de la descripción: esa línea sigue como hoy
  if (contenidoDelDetalle(sinCodigo(l.detalle, l.codigo), l.unidad, l.unidad_comercial, null).multipack > 1) return null
  return `la factura dice ${NOMBRE_EMPAQUE[uc] ?? 'empaque'} («${(l.unidad_comercial ?? '').trim()}») y el factor es 1`
}
