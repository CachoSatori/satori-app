/**
 * Factor automático desde la DESCRIPCIÓN de la línea de factura (hallazgos G017-04 / 269, mejoras B-1 y B-2 del auditor).
 * Lógica PURA: no lee la base ni escribe nada; la cascada de `sugerencias.ts` la usa para una línea por «Unid» (o con una
 * unidad que la tabla de §2.2 no conoce) y decide con el producto destino.
 *
 * Qué lee del detalle («Arroz p/sushi 50lb», «Cerveza 330ML 1X24», «Salsa 6x1L»…):
 *  · contenido: kg, g, lb (453,592 g), oz (28,3495 g), gal (3785 ml; también «gl», «gls», «gln», hallazgo 402: siempre con
 *    número delante, «1GL», «4X1GL», o como unidad comercial; la palabra suelta no se lee), L, cl (10 ml), ml y cc, con coma
 *    o punto decimal;
 *  · empaque (multipack): «NxM» con uno de los dos en 1 («1X24»), «x12», «6x1L», «caja/cj N», «paq N», «N ud/und/unid».
 * MEDIDA FÍSICA (cola P0 ítem 6, 3-dic): «85X120», «20X30 CM», «26,8X27,3CM», «26 8X27 3CM», «40 X 1 MT», «14X4"»: un
 * «N x M» (o «N x M x P») con unidad de longitud (cm, mm, m, mt, metro, pulgada) o con decimales es una DIMENSIÓN, no un
 * empaque: se saca antes de leer y ninguno de sus números es factor ni cantidad por empaque. «85X120» sin unidad (los dos
 * mayores que 1) sigue ambiguo como antes y, con CABYS no alimentario, también cuenta como medida. Si después de sacar la
 * medida no queda contenido ni empaque, baja con el porqué (sin factor: a confirmar, fuera del lote; no el 1 de D3). Un
 * pack con unidad de contenido («6X1L», «12X355ML», «2X5KG») no es medida: se lee como siempre.
 * Qué NO lee: pulgadas (″, ", «pulg»), porcentajes («13%», «5,2 %»), «p/» (= «para») y «c/u»; «14X4» sin unidad es ambiguo
 * (medida de herramienta o 14 paquetes de 4): baja. Un número pegado a «/» o «-» no se lee solo («1/2 lb» no es «2 lb»):
 * las fracciones simples (1/2, 1/3, 3/4, 1/8, «1 1/2») con unidad se leen enteras; otra fracción, baja. Con un CABYS que no
 * es de alimento ni bebida (limpieza, descartables, maquinaria…) NO se lee el contenido (puede ser capacidad: «3/4 galón»,
 * «50 lb»), pero sí el empaque en unidades («paq 100», «caja 24», «1X24»), siempre con confianza media (ronda 3).
 *
 * Confianza:
 *  · alta: un único contenido y empaque, y la unidad COMERCIAL lo respalda (CJ, caja, PQ, paquete, saco, bolsa: el empaque;
 *    BOT: una botella sin multipack; LB, GAL, KG…: la misma cantidad que dice el detalle). La cascada además exige el ×3.
 *  · media: se lee un único contenido pero la unidad comercial no dice nada («Unid» o vacía): se propone «a confirmar».
 *  · baja: ambiguo, contradictorio o sin contenido: NO se propone (factorPropuesto null).
 */
import { MEDIDA_BASE, ML_POR_GALON } from './conversiones'

export type BaseContenido = 'g' | 'ml' | 'ud'
export type Confianza = 'alta' | 'media' | 'baja'
export interface Contenido {
  /** g o ml si el detalle dice el contenido; ud si solo dice el empaque */
  base: BaseContenido
  /** contenido de UNA pieza en la base (g, ml) o 1 si base = ud */
  porUnidad: number
  /** piezas por unidad de la factura (1X24 → 24; «24X12U» → 288); 1 si no hay */
  multipack: number
  /** paquetes por unidad de la factura cuando el detalle dice «N paquetes de M unidades» («24X12U» → 24); si no, null */
  paquetes: number | null
  /** porUnidad × multipack: cuántas g, ml o ud trae 1 unidad de la factura. null = no se propone */
  factorPropuesto: number | null
  confianza: Confianza
  /** por qué esa confianza, en palabras para el personal */
  porque: string
  /** lo leído, para mostrar («50 lb», «24 × 330 ml», «24 unidades»); '' si nada */
  lectura: string
  /** el detalle no trae contenido ni empaque legible (la cascada sigue como antes) */
  sinContenido: boolean
  /**
   * Hallazgo 401: onzas de UNA pieza cuando el contenido se leyó en oz (la base sigue en g, onza de peso); solo viene en ese
   * caso. La usa la cascada para un artículo nuevo de bebida (onza líquida, `ML_POR_OZ_LIQUIDA`).
   */
  onzas?: number
}

// ── Tablas ────────────────────────────────────────────────────────────────────────────────────────────────────────
interface UnidadMedida { base: 'g' | 'ml'; mult: number; texto: string }
// los multiplicadores salen de la tabla única de `conversiones.ts` (AUD-296: gemela con la §2.2 de `sugerencias.ts`)
const fila = (k: keyof typeof MEDIDA_BASE, texto: string): UnidadMedida => ({ ...MEDIDA_BASE[k], texto })
const KG = fila('kg', 'kg'), G = fila('g', 'g'), LB = fila('lb', 'lb'), OZ = fila('oz', 'oz'), GAL = fila('gal', 'gal'), L = fila('l', 'L'), CL = fila('cl', 'cl'), ML = fila('ml', 'ml')
const MEDIDAS: Record<string, UnidadMedida> = {
  kg: KG, kgs: KG, kilo: KG, kilos: KG, kilogramo: KG, kilogramos: KG,
  g: G, gr: G, grs: G, gramo: G, gramos: G,
  lb: LB, lbs: LB, libra: LB, libras: LB,
  oz: OZ, onz: OZ, onza: OZ, onzas: OZ,
  // hallazgo 402: «GL» es como escriben el galón muchas facturas («Salsa 4X1GL»); solo con número delante (regex de abajo)
  gal: GAL, galon: GAL, galones: GAL, gl: GAL, gls: GAL, gln: GAL,
  l: L, lt: L, lts: L, ltr: L, litro: L, litros: L,
  cl: CL, cls: CL, centilitro: CL, centilitros: CL,
  ml: ML, mls: ML, cc: ML, mililitro: ML, mililitros: ML,
}
/** PR 4 ola 1: las palabras de contenido que se leen («kg», «ml», «gl»…), para que el nombre nuevo las saque del detalle. */
export const UNIDADES_CONTENIDO: readonly string[] = Object.keys(MEDIDAS)
// más largas primero: «kgs» antes que «kg», «lts» antes que «l»
const UNIDAD_RE = Object.keys(MEDIDAS).sort((a, b) => b.length - a.length).join('|')
const NUM = String.raw`\d+(?:[.,]\d+)?`
const FIN_U = String.raw`(?![a-z0-9])`
const PULG = String.raw`(?:"|″|''|pulg(?:adas?)?\b\.?)`
// medida física: número con decimal de punto o coma; con unidad de longitud también «26 8» (la coma perdida en el XML)
const NUM_DIM = String.raw`\d+(?:[.,]\d+)?`
const NUM_DIM_U = String.raw`\d+(?:[.,]\d+| \d(?!\d))?`
const LONGITUD = String.raw`(?:cms?|mm|mts?|metros?|m(?![a-z0-9])|${PULG})`
// compiladas una vez (P2: la cascada corre por cada línea)
const RE = {
  // «20X30 CM», «85 x 120cm», «26 8X27 3CM», «40 X 1 MT», «14X4"», «20x30x10 cm»: con unidad de longitud
  dimensionU: new RegExp(String.raw`(?<![\w.,/-])${NUM_DIM_U}\s*x\s*${NUM_DIM_U}(?:\s*x\s*${NUM_DIM_U})?\s*${LONGITUD}(?![a-z0-9])`, 'g'),
  // «26,8X27,3», «85.5x120»: con decimales y sin unidad de contenido detrás (no es «1.5x2L»)
  dimensionDec: new RegExp(String.raw`(?<![\w.,/-])(?:\d+[.,]\d+\s*x\s*${NUM_DIM}|\d+\s*x\s*\d+[.,]\d+)(?:\s*x\s*${NUM_DIM})?(?![\d.,])(?!\s*(?:${UNIDAD_RE})(?![a-z0-9]))`, 'g'),
  pulgDoble: new RegExp(String.raw`${NUM}\s*x\s*${NUM}\s*${PULG}`, 'g'),
  pulg: new RegExp(String.raw`\d+(?:\s*\/\s*\d+|[.,]\d+)?\s*${PULG}`, 'g'),
  porcentaje: new RegExp(String.raw`${NUM}\s*%`, 'g'),
  nxContenido: new RegExp(String.raw`(?<![\w.,/-])(\d+)\s*x\s*(${NUM})\s*(${UNIDAD_RE})${FIN_U}`, 'g'),
  contenidoXn: new RegExp(String.raw`(?<![\w.,/-])(${NUM})\s*(${UNIDAD_RE})\s*x\s*(\d+)(?![\d.,])`, 'g'),
  contenido: new RegExp(String.raw`(?<![\w.,/-])(${NUM})\s*(${UNIDAD_RE})${FIN_U}`, 'g'),
  // «1/2 lb», «3/4 galón», «1 1/2 kg», «1-1/2 lb»: fracción simple (denominador 2, 3, 4 u 8) con unidad
  fraccion: new RegExp(String.raw`(?<![\w.,/-])(?:(\d+)[\s-]+)?(\d+)\s*\/\s*(\d+)\s*(${UNIDAD_RE})${FIN_U}`, 'g'),
}

/** Unidad comercial que es un EMPAQUE de varias piezas o a granel (respalda el contenido y el multipack). */
export const UC_EMPAQUE: ReadonlySet<string> = new Set(['cj', 'cja', 'caja', 'cajas', 'pq', 'paq', 'pqt', 'paquete', 'paquetes', 'bolsa', 'bolsas', 'saco', 'sacos',
  'bulto', 'bultos', 'fardo', 'fardos', 'pack', 'six', 'sixpack', 'display'])
/** Unidad comercial botella: una pieza (respalda el contenido, nunca un multipack). */
export const UC_BOTELLA: ReadonlySet<string> = new Set(['bot', 'bt', 'btl', 'botella', 'botellas'])
/**
 * Hallazgo 313 (3-dic): ENVASE de una pieza (lata, frasco, garrafa, bidón, tarro, cubeta, balde). Como la botella: respalda el
 * contenido de esa pieza, nunca un multipack («LATA» con «1X24» no son 24 latas en una lata). Antes vivía en UC_EMPAQUE.
 */
export const UC_ENVASE: ReadonlySet<string> = new Set(['lata', 'latas', 'frasco', 'frascos', 'garrafa', 'garrafas', 'bidon', 'bidones', 'tarro', 'tarros',
  'cubeta', 'cubetas', 'balde', 'baldes'])
/** Unidad de medida del XML que ya es una medida: manda la tabla de §2.2, no el detalle. */
const UM_MEDIDA = new Set(['kg', 'g', 'oz', 'l', 'ml', 'gal', 'lb'])

const norm = (s: string | null | undefined) =>
  (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

/**
 * CABYS que NO es alimento ni bebida (ronda 2: en una bolsa de basura «30 gal» o un detergente la medida es capacidad o
 * presentación, no el contenido que se consume). Solo se lee la descripción con CABYS vacío o de las divisiones de la CPC
 * verificadas (unstats.un.org, CPC v2): 01, 02, 04 (agro, animales, pesca), 21, 22, 23 (alimentos) y 24 (bebidas).
 */
export function cabysNoAlimento(cabys: string | null | undefined): boolean {
  const c = (cabys ?? '').trim()
  if (!/^\d{2,}$/.test(c)) return false
  return !/^(01|02|04|21|22|23|24)/.test(c)
}

/** Número con coma o punto decimal. «1.000» (1 a 3 dígitos, punto o coma, 3 dígitos) es ambiguo: ¿mil o uno? → NaN. */
function leerNumero(t: string): number {
  if (/^[1-9]\d{0,2}[.,]\d{3}$/.test(t)) return Number.NaN
  return Number(t.replace(',', '.'))
}
const r6 = (n: number) => Math.round(n * 1e6) / 1e6
/** Redondeo de lo propuesto: enteros desde 1000 (50 lb = 22 680 g, como lo escribe el dueño); desde 10, un decimal
 * (1 lb = 453,6 g); si no, 6 decimales. */
export function redondearBase(n: number): number {
  return n >= 1000 ? Math.round(n) : n >= 10 ? Math.round(n * 10) / 10 : r6(n)
}
const numTexto = (n: number) => String(r6(n)).replace('.', ',')

/** oz: onzas leídas (solo si la unidad fue onza) */
interface Leido { base: 'g' | 'ml'; cantidad: number; texto: string; oz?: number }

const resultado = (o: Partial<Contenido> & Pick<Contenido, 'confianza' | 'porque'>): Contenido => ({
  base: 'ud', porUnidad: 1, multipack: 1, paquetes: null, factorPropuesto: null, lectura: '', sinContenido: false, ...o,
})

/**
 * Lo que dice el detalle de una línea sobre cuánto trae UNA unidad de la factura.
 * `unidadMedida` = `UnidadMedida` del XML; `unidadComercial` = `UnidadMedidaComercial` (pista); `cabys` opcional.
 */
export function contenidoDelDetalle(detalle: string | null, unidadMedida: string | null, unidadComercial: string | null, cabys?: string | null): Contenido {
  const um = norm(unidadMedida)
  if (UM_MEDIDA.has(um)) {
    return resultado({ confianza: 'baja', sinContenido: true, porque: `la cantidad ya viene en ${unidadMedida}: manda la unidad de la factura` })
  }
  // ronda 3: con CABYS no alimentario NO se lee el contenido (g/ml: puede ser capacidad), pero SÍ el empaque en unidades
  // («paq 100», «caja 24», «1X24»); si no hay empaque legible, como antes
  const noAlimento = cabysNoAlimento(cabys)
  const sinLecturaNoAlimento = () =>
    resultado({ confianza: 'baja', sinContenido: true, porque: 'el CABYS no es de alimento ni bebida: la medida de la descripción puede ser capacidad, no contenido' })
  let s = ` ${norm(detalle)} `
  // «p/» = para, «c/u» = cada uno: palabras, no medidas
  s = s.replace(/\bc\s*\/\s*u\b/g, ' ').replace(/\bp\s*\/\s*/g, ' para ')
  // medida física (ítem 6): «85X120 CM», «26,8X27,3CM», «14X4"»: se saca entera y se anota; sus números no son empaque
  s = s.replace(/×/g, 'x')
  const medidas: string[] = []
  const anotarMedida = (m: string) => { medidas.push(m.trim().replace(/\s*x\s*/g, '×')); return ' ; ' }
  s = s.replace(RE.dimensionU, anotarMedida).replace(RE.dimensionDec, anotarMedida)
  // pulgadas: «1/2"», «3 pulg», «2″» (la doble ya salió como medida)
  s = s.replace(RE.pulgDoble, ' ').replace(RE.pulg, ' ')
  // porcentajes: «13%», «5,2 %»
  s = s.replace(RE.porcentaje, ' ')

  const contenidos: Leido[] = []
  const multipacks: number[] = []
  let paquetes = null as number | null
  let ambiguo = null as string | null
  /** «85x120» sin unidad (los dos mayores que 1): ambiguo como antes; con CABYS no alimentario, medida */
  const sinUnidadDudosas: string[] = []
  let ambiguoOtro = false
  const medida = (nTxt: string, uTxt: string): Leido | null => {
    const u = MEDIDAS[uTxt]
    const n = leerNumero(nTxt)
    if (!u) return null
    if (!Number.isFinite(n)) { ambiguo = `«${nTxt} ${uTxt}»: ¿mil o uno?`; ambiguoOtro = true; return null }
    if (!(n > 0)) return null
    return { base: u.base, cantidad: n * u.mult, texto: `${numTexto(n)} ${u.texto}`, ...(u === OZ ? { oz: n } : {}) }
  }
  const empaque = (nTxt: string) => {
    const n = Number(nTxt)
    if (Number.isInteger(n) && n > 0 && n <= 1000) multipacks.push(n)
  }
  // F0 · fracciones simples con unidad; otra fracción («5/7 kg») no se adivina
  s = s.replace(RE.fraccion, (_m, ent: string | undefined, a: string, b: string, u: string) => {
    const na = Number(a)
    const nb = Number(b)
    const n0 = ent ? Number(ent) : 0
    const um = MEDIDAS[u]
    if (!um || ![2, 3, 4, 8].includes(nb) || !(na > 0 && na < nb)) { ambiguo = `«${ent ? `${ent} ` : ''}${a}/${b} ${u}»: fracción no reconocida`; ambiguoOtro = true; return ' ; ' }
    const n = n0 + na / nb
    contenidos.push({ base: um.base, cantidad: n * um.mult, texto: `${ent ? `${ent} ` : ''}${a}/${b} ${um.texto}`, ...(um === OZ ? { oz: n } : {}) })
    return ' ; '
  })
  // A · «6x1L», «12 x 355 ml»: N piezas de M
  s = s.replace(RE.nxContenido, (_m, n: string, c: string, u: string) => {
    const l = medida(c, u)
    if (l) { contenidos.push(l); empaque(n) }
    return ' ; '
  })
  // A' · «330ml x 24», «1 L x 6»: M por N piezas
  s = s.replace(RE.contenidoXn, (_m, c: string, u: string, n: string) => {
    const l = medida(c, u)
    if (l) { contenidos.push(l); empaque(n) }
    return ' ; '
  })
  // B · contenido suelto: «50lb», «2.5kg», «750 ml»
  s = s.replace(RE.contenido, (_m, c: string, u: string) => {
    const l = medida(c, u)
    if (l) contenidos.push(l)
    return ' ; '
  })
  // C0 · «24X12U», «4 x 6 und»: N paquetes de M unidades = N × M unidades
  s = s.replace(/(?<![\w.,/-])(\d+)\s*x\s*(\d+)\s*(?:u|uds?|unds?|unid|unidades)\b/g, (_m, a: string, b: string) => {
    const na = Number(a)
    const nb = Number(b)
    if (na > 0 && nb > 0) { empaque(String(na * nb)); if (na > 1 && nb > 1) paquetes = na }
    return ' ; '
  })
  // C · «1X24», «24x1»: un lado en 1. «14X4»: ambiguo (herramienta o 14 paquetes de 4)
  s = s.replace(/(?<![\w.,/-])(\d+)\s*x\s*(\d+)(?![\w.,/])/g, (_m, a: string, b: string) => {
    const na = Number(a)
    const nb = Number(b)
    if (na === 1) empaque(b)
    else if (nb === 1) empaque(a)
    else { ambiguo = `«${a}x${b}» no dice si es empaque o medida`; sinUnidadDudosas.push(`${a}×${b}`) }
    return ' ; '
  })
  // D · «caja 12», «cj/24», «paq x 6», «pack de 6»
  s = s.replace(/\b(?:cajas?|cja|cj|bultos?|fardos?|paquetes?|paq|pqt|pq|pack|six)\s*(?:de|x|\/)?\s*(\d+)(?![\w.,/])/g, (_m, n: string) => {
    empaque(n)
    return ' ; '
  })
  // E · «x12», «x 24»
  s = s.replace(/(?<![\w.,/-])x\s*(\d+)(?![\w.,/])/g, (_m, n: string) => { empaque(n); return ' ; ' })
  // F · «24 und», «12 unidades»
  for (const m of s.matchAll(/(?<![\w.,/-])(\d+)\s*(?:uds?|unds?|unid|unidad|unidades)\b/g)) empaque(m[1])

  /** ítem 6: hay medida física y no queda otro dato: sin factor (a confirmar), con el porqué */
  const soloMedida = (ms: readonly string[]) => resultado({ confianza: 'baja',
    porque: `la descripción trae una medida (${ms.join(', ')}): no es la cantidad por empaque; escribí el factor` })
  if (noAlimento) {
    // solo el empaque, siempre «a confirmar» (media): nunca alta, aunque la unidad comercial diga CJ o PQ
    const packsNa = [...new Set(multipacks.filter(n => n > 1))]
    // ítem 6: con CABYS no alimentario, «85X120» sin unidad también es medida (bolsas, papel, mallas)
    const medidasNa = [...medidas, ...sinUnidadDudosas]
    if (medidasNa.length && (ambiguoOtro || packsNa.length !== 1)) return soloMedida(medidasNa)
    if (medidasNa.length) ambiguo = null
    if (ambiguo || packsNa.length !== 1) return sinLecturaNoAlimento()
    const n = packsNa[0]
    const lecturaNa = paquetes ? `${paquetes} × ${n / paquetes} unidades` : `${n} unidades`
    return resultado({ base: 'ud', porUnidad: 1, multipack: n, paquetes, factorPropuesto: n, confianza: 'media', lectura: lecturaNa,
      porque: `el CABYS no es de alimento: se leyó el empaque (${lecturaNa}), confirmalo` })
  }
  if (ambiguo) return resultado({ confianza: 'baja', porque: `ambiguo: ${ambiguo}` })
  // contenidos distintos («350 ml y 473 ml») o de dos clases (g y ml): no se adivina
  const unicos = new Map<string, Leido>()
  for (const c of contenidos) unicos.set(`${c.base}|${r6(c.cantidad)}`, c)
  if (unicos.size > 1) return resultado({ confianza: 'baja', porque: `la descripción trae más de un contenido (${[...unicos.values()].map(c => c.texto).join(', ')})` })
  const packs = [...new Set(multipacks.filter(n => n > 1))]
  if (packs.length > 1) return resultado({ confianza: 'baja', porque: `la descripción trae más de un empaque (${packs.join(' y ')})` })
  const c = unicos.size === 1 ? [...unicos.values()][0] : null
  const m = packs[0] ?? 1

  // la unidad comercial como pista
  const uc = norm(unidadComercial).replace(/[.\s]/g, '')
  const ucMedida = MEDIDAS[uc]
  const ucTexto = unidadComercial?.trim() || ''

  if (!c && m === 1) {
    if (medidas.length) return soloMedida(medidas)
    if (ucMedida) {
      const cant = ucMedida.mult
      return resultado({ base: ucMedida.base, porUnidad: redondearBase(cant), factorPropuesto: redondearBase(cant), confianza: 'media',
        lectura: `1 ${ucMedida.texto}`, porque: `solo la unidad comercial («${ucTexto}») lo dice; la descripción no trae el contenido` })
    }
    return resultado({ confianza: 'baja', sinContenido: true, porque: 'la descripción no dice el contenido ni el empaque' })
  }

  const base: BaseContenido = c ? c.base : 'ud'
  const porUnidad = c ? redondearBase(c.cantidad) : 1
  const factor = c ? redondearBase(c.cantidad * m) : m
  const lectura = c ? (m > 1 ? `${m} × ${c.texto}` : c.texto) : paquetes ? `${paquetes} × ${m / paquetes} unidades` : `${m} unidades`
  const leido = { base, porUnidad, multipack: m, lectura, paquetes: base === 'ud' ? paquetes : null, ...(c?.oz ? { onzas: c.oz } : {}) }

  if (ucMedida) {
    // «Arroz 50lb» con unidad comercial LB: ¿se factura por libra o por saco? Solo si coincide con 1 LB, alta.
    const una = ucMedida.mult
    if (c && m === 1 && c.base === ucMedida.base && Math.abs(c.cantidad - una) <= una * 0.01) {
      return resultado({ ...leido, factorPropuesto: factor, confianza: 'alta', porque: `la descripción y la unidad comercial («${ucTexto}») dicen lo mismo` })
    }
    return resultado({ confianza: 'baja', porque: `la unidad comercial dice «${ucTexto}» y la descripción ${lectura}: ¿por unidad de medida o por empaque?` })
  }
  if (UC_BOTELLA.has(uc)) {
    if (m > 1) return resultado({ confianza: 'baja', porque: `la unidad comercial es una botella («${ucTexto}») y la descripción dice ${lectura}` })
    return resultado({ ...leido, factorPropuesto: factor, confianza: 'alta', porque: `una botella («${ucTexto}») de ${lectura}` })
  }
  if (UC_ENVASE.has(uc)) {
    if (m > 1) return resultado({ confianza: 'baja', porque: `la unidad comercial es un envase de una pieza («${ucTexto}») y la descripción dice ${lectura}` })
    return resultado({ ...leido, factorPropuesto: factor, confianza: 'alta', porque: `un envase («${ucTexto}») de ${lectura}` })
  }
  if (UC_EMPAQUE.has(uc)) {
    return resultado({ ...leido, factorPropuesto: factor, confianza: 'alta', porque: `la unidad comercial («${ucTexto}») es el empaque de ${lectura}` })
  }
  return resultado({ ...leido, factorPropuesto: factor, confianza: 'media',
    porque: `la unidad de la factura es «${ucTexto || unidadMedida || 'sin unidad'}»: no confirma que sea el empaque de ${lectura}` })
}

// ── Del contenido al factor de un producto ─────────────────────────────────────────────────────────────────────────
const SIMBOLO: Record<string, string> = { g: 'g', litro: 'L', galon: 'gal', ud: 'ud', botella: 'botellas', paquete: 'paquetes' }
/** Mililitros en un galón: de la tabla única (`conversiones.ts`). Se reexporta por compatibilidad. */
export { ML_POR_GALON }

/**
 * Factor «1 unidad de la factura = N <unidad del producto>» desde lo leído, si la unidad del producto es compatible:
 * g ← g · litro y galón ← ml · ud y botella ← el multipack (si es mayor que 1). Otro par: null (sigue la tabla o se pide).
 */
export function factorDesdeContenido(c: Contenido, unidadProducto: string | null | undefined): number | null {
  if (c.factorPropuesto === null || !unidadProducto) return null
  if (unidadProducto === 'g') return c.base === 'g' ? c.factorPropuesto : null
  if (unidadProducto === 'litro') return c.base === 'ml' ? r6(c.factorPropuesto / 1000) : null
  if (unidadProducto === 'galon') return c.base === 'ml' ? Math.round((c.factorPropuesto / ML_POR_GALON) * 1e4) / 1e4 : null
  if (unidadProducto === 'ud' || unidadProducto === 'botella') return c.multipack > 1 ? c.multipack : null
  // «24X12U» a un producto en paquete: 24 paquetes (de 12)
  if (unidadProducto === 'paquete') return c.paquetes
  return null
}

/** «50 lb = 22 680 g», «24 × 330 ml = 24 ud»: lo que ve el personal. Espacio duro de miles (no el punto, que confunde). */
export function textoLeido(c: Contenido, factor: number, unidadProducto: string): string {
  const [ent, dec] = String(factor).split('.')
  const n = ent.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + (dec ? `,${dec}` : '')
  return `${c.lectura} = ${n} ${SIMBOLO[unidadProducto] ?? unidadProducto}`
}
