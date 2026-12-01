/**
 * Factor automático desde la DESCRIPCIÓN de la línea de factura (hallazgos G017-04 / 269, mejoras B-1 y B-2 del auditor).
 * Lógica PURA: no lee la base ni escribe nada; la cascada de `sugerencias.ts` la usa para una línea por «Unid» (o con una
 * unidad que la tabla de §2.2 no conoce) y decide con el producto destino.
 *
 * Qué lee del detalle («Arroz p/sushi 50lb», «Cerveza 330ML 1X24», «Salsa 6x1L»…):
 *  · contenido: kg, g, lb (453,592 g), oz (28,3495 g), gal (3785 ml), L, ml y cc, con coma o punto decimal;
 *  · empaque (multipack): «NxM» con uno de los dos en 1 («1X24»), «x12», «6x1L», «caja/cj N», «paq N», «N ud/und/unid».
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
}

// ── Tablas ────────────────────────────────────────────────────────────────────────────────────────────────────────
interface UnidadMedida { base: 'g' | 'ml'; mult: number; texto: string }
const MEDIDAS: Record<string, UnidadMedida> = {
  kg: { base: 'g', mult: 1000, texto: 'kg' }, kgs: { base: 'g', mult: 1000, texto: 'kg' }, kilo: { base: 'g', mult: 1000, texto: 'kg' },
  kilos: { base: 'g', mult: 1000, texto: 'kg' }, kilogramo: { base: 'g', mult: 1000, texto: 'kg' }, kilogramos: { base: 'g', mult: 1000, texto: 'kg' },
  g: { base: 'g', mult: 1, texto: 'g' }, gr: { base: 'g', mult: 1, texto: 'g' }, grs: { base: 'g', mult: 1, texto: 'g' },
  gramo: { base: 'g', mult: 1, texto: 'g' }, gramos: { base: 'g', mult: 1, texto: 'g' },
  lb: { base: 'g', mult: 453.592, texto: 'lb' }, lbs: { base: 'g', mult: 453.592, texto: 'lb' },
  libra: { base: 'g', mult: 453.592, texto: 'lb' }, libras: { base: 'g', mult: 453.592, texto: 'lb' },
  oz: { base: 'g', mult: 28.3495, texto: 'oz' }, onz: { base: 'g', mult: 28.3495, texto: 'oz' },
  onza: { base: 'g', mult: 28.3495, texto: 'oz' }, onzas: { base: 'g', mult: 28.3495, texto: 'oz' },
  gal: { base: 'ml', mult: 3785, texto: 'gal' }, galon: { base: 'ml', mult: 3785, texto: 'gal' }, galones: { base: 'ml', mult: 3785, texto: 'gal' },
  l: { base: 'ml', mult: 1000, texto: 'L' }, lt: { base: 'ml', mult: 1000, texto: 'L' }, lts: { base: 'ml', mult: 1000, texto: 'L' },
  ltr: { base: 'ml', mult: 1000, texto: 'L' }, litro: { base: 'ml', mult: 1000, texto: 'L' }, litros: { base: 'ml', mult: 1000, texto: 'L' },
  ml: { base: 'ml', mult: 1, texto: 'ml' }, mls: { base: 'ml', mult: 1, texto: 'ml' }, cc: { base: 'ml', mult: 1, texto: 'ml' },
  mililitro: { base: 'ml', mult: 1, texto: 'ml' }, mililitros: { base: 'ml', mult: 1, texto: 'ml' },
}
// más largas primero: «kgs» antes que «kg», «lts» antes que «l»
const UNIDAD_RE = Object.keys(MEDIDAS).sort((a, b) => b.length - a.length).join('|')
const NUM = String.raw`\d+(?:[.,]\d+)?`
const FIN_U = String.raw`(?![a-z0-9])`
const PULG = String.raw`(?:"|″|''|pulg(?:adas?)?\b\.?)`
// compiladas una vez (P2: la cascada corre por cada línea)
const RE = {
  pulgDoble: new RegExp(String.raw`${NUM}\s*x\s*${NUM}\s*${PULG}`, 'g'),
  pulg: new RegExp(String.raw`\d+(?:\s*\/\s*\d+|[.,]\d+)?\s*${PULG}`, 'g'),
  porcentaje: new RegExp(String.raw`${NUM}\s*%`, 'g'),
  nxContenido: new RegExp(String.raw`(?<![\w.,/-])(\d+)\s*x\s*(${NUM})\s*(${UNIDAD_RE})${FIN_U}`, 'g'),
  contenidoXn: new RegExp(String.raw`(?<![\w.,/-])(${NUM})\s*(${UNIDAD_RE})\s*x\s*(\d+)(?![\d.,])`, 'g'),
  contenido: new RegExp(String.raw`(?<![\w.,/-])(${NUM})\s*(${UNIDAD_RE})${FIN_U}`, 'g'),
  // «1/2 lb», «3/4 galón», «1 1/2 kg», «1-1/2 lb»: fracción simple (denominador 2, 3, 4 u 8) con unidad
  fraccion: new RegExp(String.raw`(?<![\w.,/-])(?:(\d+)[\s-]+)?(\d+)\s*\/\s*(\d+)\s*(${UNIDAD_RE})${FIN_U}`, 'g'),
}

/** Unidad comercial que es un EMPAQUE (respalda el contenido y el multipack). */
const UC_EMPAQUE = new Set(['cj', 'cja', 'caja', 'cajas', 'pq', 'paq', 'pqt', 'paquete', 'paquetes', 'bolsa', 'bolsas', 'saco', 'sacos',
  'bulto', 'bultos', 'fardo', 'fardos', 'pack', 'six', 'sixpack', 'display', 'tarro', 'cubeta', 'balde', 'lata', 'frasco', 'garrafa', 'bidon'])
/** Unidad comercial botella: una pieza (respalda el contenido, nunca un multipack). */
const UC_BOTELLA = new Set(['bot', 'bt', 'btl', 'botella', 'botellas'])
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

interface Leido { base: 'g' | 'ml'; cantidad: number; texto: string }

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
  // pulgadas: «14X4"», «1/2"», «3 pulg», «2″»; primero la medida doble, después la simple
  s = s.replace(RE.pulgDoble, ' ').replace(RE.pulg, ' ')
  // porcentajes: «13%», «5,2 %»
  s = s.replace(RE.porcentaje, ' ')

  const contenidos: Leido[] = []
  const multipacks: number[] = []
  let paquetes = null as number | null
  let ambiguo = null as string | null
  const medida = (nTxt: string, uTxt: string): Leido | null => {
    const u = MEDIDAS[uTxt]
    const n = leerNumero(nTxt)
    if (!u) return null
    if (!Number.isFinite(n)) { ambiguo = `«${nTxt} ${uTxt}»: ¿mil o uno?`; return null }
    if (!(n > 0)) return null
    return { base: u.base, cantidad: n * u.mult, texto: `${numTexto(n)} ${u.texto}` }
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
    if (!um || ![2, 3, 4, 8].includes(nb) || !(na > 0 && na < nb)) { ambiguo = `«${ent ? `${ent} ` : ''}${a}/${b} ${u}»: fracción no reconocida`; return ' ; ' }
    const n = n0 + na / nb
    contenidos.push({ base: um.base, cantidad: n * um.mult, texto: `${ent ? `${ent} ` : ''}${a}/${b} ${um.texto}` })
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
    else ambiguo = `«${a}x${b}» no dice si es empaque o medida`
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

  if (noAlimento) {
    // solo el empaque, siempre «a confirmar» (media): nunca alta, aunque la unidad comercial diga CJ o PQ
    const packsNa = [...new Set(multipacks.filter(n => n > 1))]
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
  const leido = { base, porUnidad, multipack: m, lectura, paquetes: base === 'ud' ? paquetes : null }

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
  if (UC_EMPAQUE.has(uc)) {
    return resultado({ ...leido, factorPropuesto: factor, confianza: 'alta', porque: `la unidad comercial («${ucTexto}») es el empaque de ${lectura}` })
  }
  return resultado({ ...leido, factorPropuesto: factor, confianza: 'media',
    porque: `la unidad de la factura es «${ucTexto || unidadMedida || 'sin unidad'}»: no confirma que sea el empaque de ${lectura}` })
}

// ── Del contenido al factor de un producto ─────────────────────────────────────────────────────────────────────────
const SIMBOLO: Record<string, string> = { g: 'g', litro: 'L', galon: 'gal', ud: 'ud', botella: 'botellas', paquete: 'paquetes' }
/** Litros en un galón: el mismo 3,785 de la tabla de §2.2. */
export const ML_POR_GALON = 3785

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
