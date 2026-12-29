// Inventario C2 · conteo físico de Barra y Cocina por lugar (mig 244, SPEC-recetas-inventario-2026-12-10 carril C).
//
// Lógica pura, sin red ni DOM. Reglas que manda la spec y que esta capa hace cumplir antes de mandar nada:
//   · VACÍO NO ES CERO: un producto sin número no viaja (no se manda como 0). «No hay (0)» es un cero explícito.
//   · «Muy distinto a la vez pasada» lo decide el SERVIDOR (mig 247: el aparato no recibe la banda). Con señal se le
//     pregunta al confirmar cada valor; si dijo «fuera», la línea no sale sin «Sí, son N». Sin señal, la línea sale y el
//     servidor responde «a_confirmar» (ver colaConteo).
//   · «¿Son gramos?» (unidad g con un número chico: ¿contó en kilos?) tampoco se manda sin respuesta, ni (287)
//     «¿Son N paquetes?» (paquete de 5 kg con 22 540 tecleado).
//   · El aparato NUNCA ve stock, costo ni proveedor: el parser del catálogo copia solo los campos permitidos, aunque
//     el servidor mandara otros (la 244 no los manda; esto es la segunda llave).
//   · La fecha del conteo la pone la base (conteo a la APERTURA, D-G22-2): acá solo viaja la hora del envío.

export type Area = 'barra' | 'cocina'
export const AREAS: readonly Area[] = ['barra', 'cocina']
export const NOMBRE_AREA: Readonly<Record<Area, string>> = { barra: 'Barra', cocina: 'Cocina' }
export const esArea = (x: unknown): x is Area => x === 'barra' || x === 'cocina'

export type Fraccion = 0.25 | 0.5 | 0.75
export const FRACCIONES: readonly { valor: Fraccion; texto: string }[] = [
  { valor: 0.25, texto: '¼' }, { valor: 0.5, texto: '½' }, { valor: 0.75, texto: '¾' },
]

/**
 * ¿El producto se cuenta en un envase que puede quedar abierto? Solo ahí van ¼ ½ ¾ («Botella abierta»). Unidades de la 208:
 *   · botella, paquete, litro, galón y cubeta: sí;
 *   · «ud»: sí si tiene contenido de paquete (222: «ud» de 750 ml) o si nadie lo cargó (o el catálogo del aparato es viejo): puede
 *     ser un frasco. No, si consta que es una unidad suelta (contenido 1 ud);
 *   · g, orden y cualquier otra medida de peso o volumen (kg, ml): no. Los decimales se escriben con la coma.
 */
const ENVASES = new Set(['botella', 'paquete', 'litro', 'galon', 'galón', 'cubeta'])
export function admiteFraccion(p: Pick<ProductoConteo, 'unidad' | 'unidad_base' | 'contenido_base'>): boolean {
  const u = p.unidad.trim().toLowerCase()
  if (u === 'ud') return !(p.unidad_base === 'ud' && typeof p.contenido_base === 'number' && p.contenido_base <= 1)
  return ENVASES.has(u)
}

export interface ProductoConteo {
  id: string
  nombre: string
  unidad: string
  orden: number
  /**
   * 287: contenido del paquete (columnas de la 222). «ud» de 5000 g = un paquete de 5 kg. Opcionales: un catálogo
   * guardado en el aparato antes de la 287 (o un servidor sin la 287) no los trae, y entonces solo se muestra la unidad.
   */
  unidad_base?: UnidadBase | null
  contenido_base?: number | null
}
export type UnidadBase = 'g' | 'ml' | 'ud'
const esUnidadBase = (x: unknown): x is UnidadBase => x === 'g' || x === 'ml' || x === 'ud'
/**
 * Lo que la base dice del envío vigente del lugar. 254: `reconteo` = el encargado pidió volver a contarlo (con motivo).
 * 267: `lineas` = lo ya contado HOY en ese lugar (solo si no está aprobado), para mostrarlo al reabrir el lugar.
 */
export interface EnvioServidor { tipo: string; aprobado: boolean; reconteo: boolean; reconteo_motivo: string | null; lineas?: LineaServidor[]
  /** 302: productos que hoy ya respondieron «No está en este lugar» (sin aprobar). */
  no_esta?: string[] }
/** 267: una línea ya enviada hoy (lista blanca: producto, número y confirmaciones; nada de stock, costo ni proveedor). */
export interface LineaServidor {
  producto_id: string; cantidad: number; cerradas: number | null; fraccion: Fraccion | null
  gramos_confirmado: boolean; fuera_confirmado: boolean
}
export interface LugarConteo {
  id: string
  nombre: string
  orden: number
  envio: EnvioServidor | null
  productos: ProductoConteo[]
}
export interface EmpleadoConteo { id: string; nombre: string }
export interface CatalogoConteo {
  local: string
  area: Area
  hoy: string
  fecha_conteo: string
  abierta: boolean
  empleados: EmpleadoConteo[]
  lugares: LugarConteo[]
  /** 302: la base guarda «No está en este lugar». Sin esto (base vieja) no se ofrece: la respuesta se perdería callada. */
  acepta_no_esta?: boolean
}

/** Lo que la persona tecleó para un producto. `cantidad: null` = vacío (no se manda). */
export interface ValorLinea {
  cantidad: number | null
  cerradas: number | null
  fraccion: Fraccion | null
  /**
   * Respondió la duda de unidad: «Sí, son N g» (unidad g) o, desde la 287, «Sí, son N paquetes» (paquete con contenido en
   * g/ml). La base solo lo guarda; viaja y vuelve igual, así la pregunta no se repite al reabrir el lugar.
   */
  gramos_confirmado: boolean
  /** El servidor dijo que ESTE número cae fuera de la banda de la vez pasada (con señal). */
  fuera: boolean
  fuera_confirmado: boolean
  /** 302: «No está en este lugar». Con esto `cantidad` es null: no es un 0 ni viaja como línea. */
  no_esta?: true
  /** De dónde salió, si no se tecleó tal cual («+ Sumar», «Lo pesé»). Para `propuestaPeso`. Solo vive en el aparato: no viaja. */
  de?: Origen
}
/** El número que se tecleó, en qué medida (sin ella, paquetes; `sola`: la adivinó la app) y, si se sumó, lo que ya había. */
export interface Origen { n: number; antes: ValorLinea | null; medida?: Medida; sola?: boolean }
export const VACIO: ValorLinea = Object.freeze({
  cantidad: null, cerradas: null, fraccion: null, gramos_confirmado: false, fuera: false, fuera_confirmado: false,
}) as ValorLinea

export interface LineaEnvio {
  producto_id: string
  cantidad: number
  cerradas: number | null
  fraccion: Fraccion | null
  gramos_confirmado: boolean
  fuera_confirmado: boolean
}
/** 302: una respuesta ya dada, número o «no está en este lugar» (lo que va en camino desde este aparato). */
export type Respuesta = LineaEnvio | { producto_id: string; no_esta: true }
export const respuestasDe = (e: Pick<EnvioConteo, 'lineas' | 'no_esta'>): Respuesta[] =>
  [...e.lineas, ...(e.no_esta ?? []).map(producto_id => ({ producto_id, no_esta: true as const }))]
export type TipoEnvio = 'completo' | 'parcial'
export interface EnvioConteo {
  id: string
  lugar_id: string
  empleado_id: string
  tipo: TipoEnvio
  /** Reloj del aparato al GUARDAR (al tocar «Guardar y seguir» / «Terminar»). */
  enviado_en: string
  /**
   * 267 · reloj del aparato al MANDAR (lo pone la cola en cada intento; no se guarda en el aparato). La base usa
   * reloj_aparato − enviado_en (lo que esperó en el aparato, con el mismo reloj) y la hora del servidor: un aparato
   * adelantado o atrasado no decide qué dato es más nuevo.
   */
  reloj_aparato?: string
  lineas: LineaEnvio[]
  /** 302: ids que «no están en este lugar». Sin ninguno, la clave no viaja. */
  no_esta?: string[]
}

// ── Parser del catálogo: lista blanca de campos ─────────────────────────────────────────────────────────────────────
const txt = (x: unknown): string => (typeof x === 'string' ? x : '')
const num = (x: unknown): number | null => {
  if (x === null || x === undefined || x === '') return null
  const n = typeof x === 'number' ? x : Number(x)
  return Number.isFinite(n) ? n : null
}
const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {})
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : [])

export function parsearProducto(x: unknown): ProductoConteo | null {
  const o = obj(x)
  if (!txt(o.id)) return null
  const contenido = num(o.contenido_base)
  const base = esUnidadBase(o.unidad_base) && contenido !== null && contenido > 0 ? { unidad_base: o.unidad_base, contenido_base: contenido } : {}
  return {
    id: txt(o.id), nombre: txt(o.nombre), unidad: txt(o.unidad), orden: num(o.orden) ?? 0, ...base,
  }
}

const esFraccion = (n: number | null): n is Fraccion => n === 0.25 || n === 0.5 || n === 0.75
/** 267: líneas ya enviadas hoy, copiando solo los campos permitidos. Sin número legible, la línea no entra. */
export function parsearLineas(x: unknown): LineaServidor[] {
  return arr(x).flatMap(l => {
    const o = obj(l)
    const cantidad = num(o.cantidad)
    if (!txt(o.producto_id) || cantidad === null || cantidad < 0) return []
    const fr = num(o.fraccion)
    return [{ producto_id: txt(o.producto_id), cantidad, cerradas: num(o.cerradas), fraccion: esFraccion(fr) ? fr : null,
      gramos_confirmado: o.gramos_confirmado === true, fuera_confirmado: o.fuera_confirmado === true }]
  })
}

export function parsearCatalogo(x: unknown): CatalogoConteo | null {
  const o = obj(x)
  if (!txt(o.local) || !esArea(o.area) || !txt(o.fecha_conteo)) return null
  return {
    local: txt(o.local), area: o.area, hoy: txt(o.hoy), fecha_conteo: txt(o.fecha_conteo), abierta: o.abierta === true,
    ...(o.acepta_no_esta === true ? { acepta_no_esta: true } : {}),
    empleados: arr(o.empleados).map(e => ({ id: txt(obj(e).id), nombre: txt(obj(e).nombre) })).filter(e => e.id),
    lugares: arr(o.lugares).map(l => {
      const lo = obj(l)
      const env = lo.envio ? obj(lo.envio) : null
      return {
        id: txt(lo.id), nombre: txt(lo.nombre), orden: num(lo.orden) ?? 0,
        envio: env && txt(env.tipo) ? { tipo: txt(env.tipo), aprobado: env.aprobado === true, reconteo: env.reconteo === true,
          reconteo_motivo: txt(env.reconteo_motivo) || null, lineas: parsearLineas(env.lineas),
          ...(arr(env.no_esta).some(txt) ? { no_esta: arr(env.no_esta).map(txt).filter(Boolean) } : {}) } : null,
        productos: arr(lo.productos).map(parsearProducto).filter((p): p is ProductoConteo => p !== null),
      }
    }).filter(l => l.id),
  }
}

// ── Teclado ─────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Texto del teclado → número. Coma o punto decimal. Vacío o ilegible → null (vacío no es cero). */
export function leerTecleado(t: string): number | null {
  const s = t.trim().replace(',', '.')
  if (!s || s === '.') return null
  if (!/^\d{0,6}(\.\d{0,3})?$/.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 && n < 1_000_000 ? n : null
}

/** Arma el valor de una línea desde lo tecleado y la fracción de botella abierta. Sin número ni fracción: vacío. */
export function valorDesde(tecleado: string, fraccion: Fraccion | null): ValorLinea {
  const n = leerTecleado(tecleado)
  if (fraccion !== null) {
    // botella abierta: lo tecleado son las cerradas (enteras); la fracción se suma
    const cerradas = n === null ? 0 : Math.trunc(n)
    return { ...VACIO, cerradas, fraccion, cantidad: cerradas + fraccion }
  }
  if (n === null) return VACIO
  return { ...VACIO, cantidad: n }
}

export const NO_HAY: ValorLinea = Object.freeze({ ...VACIO, cantidad: 0 }) as ValorLinea
/** 302: «No está en este lugar». */
export const NO_ESTA: ValorLinea = Object.freeze({ ...VACIO, no_esta: true }) as ValorLinea
/** ¿El producto ya tiene respuesta? Un número (también 0) o «no está en este lugar». Vacío no. */
export const resuelto = (v: ValorLinea | null | undefined): boolean => !!v && (v.cantidad !== null || v.no_esta === true)
export const sinResponder = (lugar: LugarConteo, valores: Readonly<Record<string, ValorLinea>>): ProductoConteo[] =>
  lugar.productos.filter(p => !resuelto(valores[p.id]))

// ── Avisos ──────────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * «¿Son gramos?»: un producto que se cuenta en gramos (unidad `g` de la 208) con un número chico es, casi siempre,
 * alguien que contó en kilos («2» de harina = 2 kg). Por debajo de este número se pregunta.
 */
export const UMBRAL_GRAMOS = 50
export const enGramos = (unidad: string): boolean => unidad.trim().toLowerCase() === 'g'
/** ¿Hay que preguntar «¿Son gramos?»? Solo unidad g, número mayor que 0 y menor que el umbral, sin respuesta todavía. */
export function pideGramos(v: ValorLinea, unidad: string): boolean {
  return v.cantidad !== null && !v.gramos_confirmado && enGramos(unidad) && v.cantidad > 0 && v.cantidad < UMBRAL_GRAMOS
}
/** «No, son kilos»: pasa a gramos (× 1000) y queda respondido. */
export function eranKilos(v: ValorLinea): ValorLinea {
  if (v.cantidad === null) return v
  return { ...VACIO, cantidad: Math.round(v.cantidad * 1000 * 1000) / 1000, gramos_confirmado: true }
}

// ── 287: contenido del paquete y «¿Contaste en gramos?» ──────────────────────────────────────────────────────────────
/** Contenido para leer: 640 g · 5 kg · 1,5 kg · 750 ml · 1 L · 3,785 L · 24 ud. Sin contenido (o 1 o menos): ''. */
export function contenidoTexto(p: Pick<ProductoConteo, 'unidad_base' | 'contenido_base'>): string {
  const c = p.contenido_base
  if (!p.unidad_base || c === null || c === undefined || !Number.isFinite(c) || c <= 1) return ''
  if (p.unidad_base === 'g') return c >= 1000 ? `${numeroTexto(c / 1000)} kg` : `${numeroTexto(c)} g`
  if (p.unidad_base === 'ml') return c >= 1000 ? `${numeroTexto(c / 1000)} L` : `${numeroTexto(c)} ml`
  return `${numeroTexto(c)} ud`
}
/** Unidad con el contenido del paquete cuando aplica: «ud · 5 kg». Sin contenido (catálogo viejo): solo «ud». */
export function unidadTexto(p: ProductoConteo): string {
  const c = contenidoTexto(p)
  return c ? `${p.unidad} · ${c}` : p.unidad
}

/**
 * ¿Ese número puede ser de paquetes? Se pregunta si pasa cualquiera de los dos topes:
 *   · es al menos el contenido de UN paquete (22 540 en uno de 5000 g). El piso de 150 evita preguntar en paquetes chicos:
 *     de bolsas de 70 g ya hay 78 en un lugar, y el único error visto en un paquete chico fue 182;
 *   · juntos pesarían 100 kg o más, o 100 L o más, en un solo lugar (28-dic: 235 de 2268 g, 540 de 1000 g, 12,5 cubetas de 20 L).
 *     En los conteos reales de diciembre lo más grande bien contado dio 78; lo más chico mal contado, 250.
 */
export const PISO_PAQUETE = 150
export const TOPE_LUGAR = 100_000
/** Se cuenta por paquete/botella/litro con contenido en g o ml: el aviso aplica. La unidad g (o ml) ya cuenta en gramos. */
const porPaquete = (p: ProductoConteo): p is ProductoConteo & { unidad_base: 'g' | 'ml'; contenido_base: number } =>
  (p.unidad_base === 'g' || p.unidad_base === 'ml') && typeof p.contenido_base === 'number' && p.contenido_base > 1
  && !['g', 'ml'].includes(p.unidad.trim().toLowerCase())
/** Desde qué número se pregunta (null = este producto no lleva el aviso, p. ej. catálogo viejo sin contenido). */
export const umbralPaquete = (p: ProductoConteo): number | null =>
  (porPaquete(p) ? Math.min(Math.max(p.contenido_base, PISO_PAQUETE), TOPE_LUGAR / p.contenido_base) : null)
/** ¿Demasiados para ser paquetes? */
export const dudoso = (n: number, p: ProductoConteo): boolean => { const u = umbralPaquete(p); return u !== null && n >= u }
/**
 * Un número pesado se puede leer de dos formas. Cada una es posible o no:
 *   · en gramos (o ml): si es entero y de 10 para arriba, o si llega a la centésima parte de un paquete;
 *   · en kilos (o litros): si no da demasiados paquetes (`dudoso`).
 */
function lecturas(n: number, p: ProductoConteo): { chica: boolean; grande: boolean } {
  if (!porPaquete(p) || n <= 0) return { chica: true, grande: false }
  return { chica: (Number.isInteger(n) && n >= 10) || n / p.contenido_base >= 0.01, grande: !dudoso(n * 1000 / p.contenido_base, p) }
}
/** La medida la adivinó la app y pueden ser las dos: 20 en uno de 2,268 kg. */
export const ambiguo = (n: number, p: ProductoConteo): boolean => { const l = lecturas(n, p); return l.chica && l.grande }
const enChica = (de: Origen | undefined): de is Origen => de?.medida === 'g' || de?.medida === 'ml'
/** Lo adivinado pregunta si es ambiguo; lo que eligió la persona, solo si da imposible (1,5 g de un paquete de 1 kg). */
const dudaDeMedida = (de: Origen | undefined, p: ProductoConteo): boolean =>
  !!de?.medida && (de.sola ? ambiguo(de.n, p) : enChica(de) && !lecturas(de.n, p).chica)
/** ¿Hay que preguntar «¿Son N paquetes?» o «¿Eran N kilos?»? No bloquea: con «Sí / No, son N» queda respondido (gramos_confirmado). */
export function pidePaquete(v: ValorLinea, p: ProductoConteo): boolean {
  return v.cantidad !== null && !v.gramos_confirmado && (dudoso(v.cantidad, p) || dudaDeMedida(v.de, p))
}

// ── «Lo pesé» / «Lo medí» (28-dic) ───────────────────────────────────────────────────────────────────────────────────
export type Medida = 'g' | 'kg' | 'ml' | 'L'
const FACTOR: Readonly<Record<Medida, number>> = { g: 1, kg: 1000, ml: 1, L: 1000 }
const NOMBRE_MEDIDA: Readonly<Record<Medida, string>> = { g: 'gramos', kg: 'kilos', ml: 'ml', L: 'litros' }
export const nombreMedida = (m: Medida): string => NOMBRE_MEDIDA[m]
/** En qué se puede decir lo pesado o medido (la chica y la grande). Vacío: no aplica. */
export const medidasDe = (p: ProductoConteo): readonly Medida[] => (!porPaquete(p) ? [] : p.unidad_base === 'g' ? ['g', 'kg'] : ['ml', 'L'])
/** «Lo pesé» elige sola: gramos (o ml) si puede ser, y si no, kilos o litros (1,5 en uno de 1 kg). Si es `ambiguo`, después pregunta. */
export function medidaSola(n: number, p: ProductoConteo): Medida | null {
  if (!porPaquete(p)) return null
  const [chica, grande] = medidasDe(p)
  return lecturas(n, p).chica ? chica : grande
}
/**
 * Lo pesado → cuántos paquetes son (1500 g de uno de 1 kg → 1,5). Tres decimales, como el teclado: en uno de 5 kg el redondeo es
 * de 2,5 g como mucho. Algo que hay nunca queda en 0 (0 es «no hay»): lo mínimo es 0,001. null: no entra en la base.
 */
export function enPaquetes(n: number, m: Medida, p: ProductoConteo): number | null {
  if (!porPaquete(p)) return null
  const c = Math.round(n * FACTOR[m] / p.contenido_base * 1000) / 1000
  return c >= 1_000_000 ? null : n > 0 ? Math.max(c, 0.001) : 0
}
/**
 * En el aviso: lo tecleado, leído como peso («Son 1500 g: guardar 1,5»), en las `lecturas` posibles. `probable` (botón destacado):
 * solo si hay una; con 40 galones no se destaca ninguna. Si se estaba sumando, se convierte SOLO lo sumado (3 + 1500 g = 4,5).
 * Vacío: ninguna sirve.
 */
export interface Propuesta { texto: string; valor: ValorLinea; probable: boolean }
export function propuestasPeso(v: ValorLinea, p: ProductoConteo): Propuesta[] {
  if (v.cantidad === null || !porPaquete(p)) return []
  const { n, antes, medida, sola } = v.de ?? { n: v.cantidad, antes: null }
  if (antes && !medida && !dudoso(n, p)) return []
  const l = lecturas(n, p)
  const [chica, grande] = medidasDe(p)
  const posibles = [...(l.chica ? [chica] : []), ...(l.grande ? [grande] : [])]
  return posibles.flatMap(m => {
    const c = enPaquetes(n, m, p)
    if (c === null) return []
    const nuevo: ValorLinea = { ...VACIO, cantidad: c }
    const valor = antes ? sumarValores(antes, nuevo, admiteFraccion(p)) : nuevo
    if (!sola && valor.cantidad === v.cantidad) return []
    const imposible = pidePaquete(valor, p)
    if (imposible && !sola) return []
    // entre dos lecturas se ofrecen siempre las dos; si la elegida suma demasiado (90 + 20 kg de 1 kg), eso se pregunta después
    return [{ texto: `${numeroTexto(n)} ${m}`, valor: imposible ? { ...valor, de: { n, antes, medida: m } } : valor, probable: posibles.length === 1 }]
  })
}
const PLURAL: Readonly<Record<string, [string, string]>> = {
  ud: ['ud', 'ud'], paquete: ['paquete', 'paquetes'], botella: ['botella', 'botellas'],
  cubeta: ['cubeta', 'cubetas'], litro: ['litro', 'litros'], galon: ['galón', 'galones'], 'galón': ['galón', 'galones'],
}
const esUd = (u: string): boolean => u.trim().toLowerCase() === 'ud'
/** «paquete»/«paquetes», «botella»/«botellas»… para el aviso. */
export function nombreUnidad(unidad: string, n: number | null): string {
  const par = PLURAL[unidad.trim().toLowerCase()] ?? [unidad, unidad]
  return n === 1 ? par[0] : par[1]
}
/** Textos del aviso (título, explicación y botón de confirmar; sin él, se elige una de las dos lecturas). El título pregunta lo mismo que contesta «Sí, son N». */
export function textoPaquete(p: ProductoConteo, v: ValorLinea): { titulo: string; cuerpo: string; si: string | null } {
  const nombre = (n: number | null) => (esUd(p.unidad) ? (n === 1 ? 'unidad' : 'unidades') : nombreUnidad(p.unidad, n))
  const antes = v.de?.antes?.cantidad ?? null
  const sumado = antes === null || v.cantidad === null ? null : Math.round((v.cantidad - antes) * 1000) / 1000
  const son = (n: number | null) => `${numeroTexto(n)} ${nombre(n)}`
  if (v.de && dudaDeMedida(v.de, p)) {
    const { n, medida, sola } = v.de
    const [chica, grande] = medidasDe(p).map(m => `${numeroTexto(n)} ${nombreMedida(m)}`)
    const cada = `ada ${nombre(1)} es de ${contenidoTexto(p)}.`
    return sola ? { titulo: `¿${chica} o ${grande}?`, cuerpo: `C${cada}`, si: null }
      : { titulo: `¿Eran ${grande}?`, cuerpo: `${numeroTexto(n)} ${medida} es muy poco: c${cada}`, si: `No, son ${numeroTexto(n)} ${medida}` }
  }
  return {
    titulo: sumado === null ? `¿Son ${son(v.cantidad)}?` : `¿Sumaste ${son(sumado)}?`,
    // «ud» puede ser paquete, lata o frasco: «unidad», sin inventar «paquete»
    cuerpo: `Cada ${nombre(1)} es de ${contenidoTexto(p)}.${sumado === null ? '' : ` Ya había ${numeroTexto(antes)}.`}`,
    si: `Sí, son ${son(v.cantidad)}`,
  }
}

export type Pendiente = 'gramos' | 'paquete' | 'fuera'
/** Qué le falta responder a una línea antes de poder viajar. */
export function pendienteDe(v: ValorLinea, p: ProductoConteo): Pendiente | null {
  if (v.cantidad === null) return null
  if (pideGramos(v, p.unidad)) return 'gramos'
  if (pidePaquete(v, p)) return 'paquete'
  if (v.fuera && !v.fuera_confirmado) return 'fuera'
  return null
}

/** Al cambiar el número, el «fuera» del servidor y la confirmación «Sí, son N» dejan de valer (eran para otro N). */
export function conNuevoValor(anterior: ValorLinea, nuevo: ValorLinea): ValorLinea {
  if (anterior.cantidad === nuevo.cantidad) return { ...nuevo, fuera: anterior.fuera === true, fuera_confirmado: anterior.fuera_confirmado,
    gramos_confirmado: nuevo.gramos_confirmado || anterior.gramos_confirmado, ...(anterior.de && !nuevo.de ? { de: anterior.de } : {}) }   // la duda es de ese número
  return { ...nuevo, fuera: false, fuera_confirmado: false }
}

// ── Lo ya contado hoy (267) ─────────────────────────────────────────────────────────────────────────────────────────
/** Una línea ya guardada (en la base o en camino) → el valor que muestra la pantalla. */
export function lineaAValor(l: LineaServidor | Respuesta): ValorLinea {
  if ('no_esta' in l) return NO_ESTA
  return { ...VACIO, cantidad: l.cantidad, fraccion: l.fraccion, cerradas: l.fraccion !== null ? (l.cerradas ?? 0) : null,
    gramos_confirmado: l.gramos_confirmado, fuera_confirmado: l.fuera_confirmado }
}

/**
 * Lo que la pantalla muestra al abrir un lugar (B1: lo ya contado SIEMPRE se ve, también tras cerrar y abrir la app), en
 * capas, cada una pisa a la anterior producto por producto:
 *   1. lo ya GUARDADO en la base hoy (viene en el catálogo, si no está aprobado);
 *   2. lo guardado desde ESTE aparato que todavía no está en esa lista (`enCamino`: cola sin señal y recién enviados),
 *      en el orden en que se guardó;
 *   3. lo tecleado en este aparato y todavía sin guardar (`borrador`: SOLO lo tocado acá, A1).
 * Solo productos del lugar.
 */
export function valoresIniciales(lugar: LugarConteo, borrador: Readonly<Record<string, ValorLinea>> | null | undefined,
  enCamino: readonly (readonly Respuesta[])[] = []): Record<string, ValorLinea> {
  const ids = new Set(lugar.productos.map(p => p.id))
  const out: Record<string, ValorLinea> = {}
  if (lugar.envio && !lugar.envio.aprobado) {
    for (const l of lugar.envio.lineas ?? []) if (ids.has(l.producto_id)) out[l.producto_id] = lineaAValor(l)
    for (const id of lugar.envio.no_esta ?? []) if (ids.has(id)) out[id] = NO_ESTA
  }
  for (const lineas of enCamino) for (const l of lineas) if (ids.has(l.producto_id)) out[l.producto_id] = lineaAValor(l)
  for (const [k, v] of Object.entries(borrador ?? {})) if (ids.has(k) && resuelto(v)) out[k] = v
  return out
}

/** Cuántos productos del lugar tienen respuesta (B4: «guardado (N de M)»). «No hay (0)» y «No está» (302) cuentan; vacío no. */
export const contadosDe = (lugar: LugarConteo, valores: Readonly<Record<string, ValorLinea>>): number =>
  lugar.productos.filter(p => resuelto(valores[p.id])).length

/**
 * «+ Sumar» (14-dic): lo tecleado se SUMA a lo ya contado (12 + 3 = 15; «me faltó una caja que estaba atrás»). Si el
 * total cae en ¼ ½ ¾, queda como botellas cerradas + fracción; si no, como número. Vacío no suma nada.
 * `conFraccion: false` (producto en peso, `admiteFraccion`): el mismo total, siempre como número (3,5 y no 3 ½).
 */
export function sumarValores(base: ValorLinea, agregado: ValorLinea, conFraccion = true): ValorLinea {
  if (agregado.cantidad === null) return base
  const total = Math.round(((base.cantidad ?? 0) + agregado.cantidad) * 1000) / 1000
  const entero = Math.trunc(total)
  const resto = Math.round((total - entero) * 1000) / 1000
  const nuevo: ValorLinea = conFraccion && esFraccion(resto) ? { ...VACIO, cantidad: total, cerradas: entero, fraccion: resto } : { ...VACIO, cantidad: total }
  // la confirmación de unidad («Sí, son N g» / «Sí, son N paquetes») era para ESE número: si el total cambia, se vuelve a preguntar
  return conNuevoValor(base, { ...nuevo, gramos_confirmado: total === base.cantidad ? base.gramos_confirmado : false })
}

// ── Envío ───────────────────────────────────────────────────────────────────────────────────────────────────────────
export type ArmadoEnvio =
  | { ok: true; envio: EnvioConteo }
  | { ok: false; motivo: 'sin_lineas' | 'faltan' | 'pendientes' | 'sin_nombre'; productos: string[]; texto: string }

/**
 * Arma lo que viaja. `completo` exige un número en cada producto del lugar (si no hay, «No hay (0)»); `parcial`
 * («Seguir después») manda lo que haya. En los dos, lo vacío no viaja y nada pendiente de responder sale.
 */
export function armarEnvio(a: {
  id: string; lugar: LugarConteo; empleado_id: string | null; tipo: TipoEnvio
  valores: Readonly<Record<string, ValorLinea>>; enviado_en: string
}): ArmadoEnvio {
  if (!a.empleado_id) return { ok: false, motivo: 'sin_nombre', productos: [], texto: 'Elegí quién cuenta.' }
  const pendientes = a.lugar.productos.filter(p => pendienteDe(a.valores[p.id] ?? VACIO, p) !== null)
  if (pendientes.length > 0) {
    return { ok: false, motivo: 'pendientes', productos: pendientes.map(p => p.id),
      texto: `Hay ${pendientes.length === 1 ? 'un número' : `${pendientes.length} números`} para revisar: corregilo o confirmalo.` }
  }
  const lineas: LineaEnvio[] = []
  const noEsta: string[] = []
  const faltan: string[] = []
  for (const p of a.lugar.productos) {
    const v = a.valores[p.id] ?? VACIO
    if (v.no_esta) { noEsta.push(p.id); continue }               // 302: ni línea ni 0
    if (v.cantidad === null) { faltan.push(p.id); continue }     // vacío no es cero: no viaja
    lineas.push({
      producto_id: p.id, cantidad: v.cantidad, cerradas: v.fraccion !== null ? v.cerradas : null,
      fraccion: v.fraccion, gramos_confirmado: v.gramos_confirmado, fuera_confirmado: v.fuera_confirmado,
    })
  }
  if (a.tipo === 'completo' && faltan.length > 0) {
    return { ok: false, motivo: 'faltan', productos: faltan,
      texto: `${faltan.length === 1 ? 'Falta un producto' : `Faltan ${faltan.length} productos`} sin número. Si no hay, tocá «No hay (0)».` }
  }
  if (lineas.length === 0 && noEsta.length === 0) {
    return { ok: false, motivo: 'sin_lineas', productos: [], texto: 'Todavía no anotaste ningún número.' }
  }
  return { ok: true, envio: { id: a.id, lugar_id: a.lugar.id, empleado_id: a.empleado_id, tipo: a.tipo,
    enviado_en: a.enviado_en, lineas, ...(noEsta.length > 0 ? { no_esta: noEsta } : {}) } }
}

/**
 * La lista del lugar cambió (el servidor dijo «un producto no está en este lugar»): se queda con las líneas de los
 * productos que siguen en el lugar. Lo tecleado de los que siguen no se pierde; el id del envío es el mismo (el
 * rechazo no guardó nada, así que reenviarlo con ese id sigue siendo un reintento seguro).
 */
export function ajustarALista(envio: EnvioConteo, lugar: LugarConteo | undefined): EnvioConteo | null {
  if (!lugar) return null
  const ids = new Set(lugar.productos.map(p => p.id))
  const lineas = envio.lineas.filter(l => ids.has(l.producto_id))
  const noEsta = (envio.no_esta ?? []).filter(id => ids.has(id))
  if (lineas.length === 0 && noEsta.length === 0) return null
  const nuevo: EnvioConteo = { ...envio, lineas }
  if (noEsta.length > 0) nuevo.no_esta = noEsta; else delete nuevo.no_esta
  return nuevo
}

// ── Estado de un lugar en la lista ──────────────────────────────────────────────────────────────────────────────────
// B4 (dueño, 14-dic): en la lista, «sin contar» / «guardado (N de M)» / «terminado». Lo que pide hacer algo (no se
// pudo enviar, números para confirmar, aprobado, volver a contar) sigue ganando: es un aviso, no un avance.
export type EstadoLugar = 'sin_contar' | 'guardado' | 'terminado' | 'a_confirmar' | 'aprobado' | 'reconteo' | 'rechazado'
export const TEXTO_ESTADO: Readonly<Record<EstadoLugar, string>> = {
  sin_contar: 'Sin contar',
  guardado: 'Guardado',
  terminado: 'Terminado',
  a_confirmar: 'Hay números para confirmar',
  aprobado: 'Aprobado: no se vuelve a contar',
  reconteo: '↺ Volver a contar',
  rechazado: 'No se pudo enviar: mirá el aviso',
}
export function estadoLugar(l: LugarConteo, o: {
  rechazado: boolean; aConfirmar?: boolean; contados: number
  /** Hay algo de este lugar sin guardar en la base todavía (borrador o cola), que no sea un «terminar». */
  pendiente?: boolean
  /** En la cola hay un «terminar» (completo) de este lugar esperando señal. */
  terminadoEnCola?: boolean
}): EstadoLugar {
  if (o.rechazado) return 'rechazado'
  if (o.aConfirmar) return 'a_confirmar'
  if (l.envio?.reconteo && !o.pendiente && !o.terminadoEnCola) return 'reconteo'
  if (l.envio?.aprobado && !l.envio.reconteo) return 'aprobado'
  if (o.terminadoEnCola || (l.envio?.tipo === 'completo' && !l.envio.aprobado && !o.pendiente)) return 'terminado'
  if (o.contados > 0) return 'guardado'
  return 'sin_contar'
}
/** Texto del estado; «guardado» lleva cuántos de cuántos. */
export const textoEstado = (e: EstadoLugar, contados: number, total: number): string =>
  e === 'guardado' ? `Guardado (${contados} de ${total})` : TEXTO_ESTADO[e]

/**
 * B3 · «Terminar conteo»: arma el envío COMPLETO de un lugar con lo que todavía no está en la base (cola sin señal +
 * borrador). Puede ir sin líneas: la base (267) completa con lo ya guardado y, si no falta ninguno, queda completo; si
 * falta alguno queda a medias («sin dato», nunca 0). Lo pendiente de responder no sale. `null` = no hay nada que mandar
 * (lugar sin nada guardado, o ya terminado y sin cambios).
 */
export function armarCierre(a: {
  id: string; lugar: LugarConteo; empleado_id: string; valores: Readonly<Record<string, ValorLinea>>; enviado_en: string
}): { ok: true; envio: EnvioConteo | null } | { ok: false; productos: string[]; texto: string } {
  const pend = a.lugar.productos.filter(p => pendienteDe(a.valores[p.id] ?? VACIO, p) !== null)
  if (pend.length > 0) {
    return { ok: false, productos: pend.map(p => p.id),
      texto: `${a.lugar.nombre}: ${pend.length === 1 ? 'un número' : `${pend.length} números`} para revisar. Entrá, corregilo o confirmalo, y volvé a terminar.` }
  }
  const lineas: LineaEnvio[] = []
  const noEsta: string[] = []
  for (const p of a.lugar.productos) {
    const v = a.valores[p.id] ?? VACIO
    if (v.no_esta) { noEsta.push(p.id); continue }
    if (v.cantidad === null) continue
    lineas.push({ producto_id: p.id, cantidad: v.cantidad, cerradas: v.fraccion !== null ? v.cerradas : null,
      fraccion: v.fraccion, gramos_confirmado: v.gramos_confirmado, fuera_confirmado: v.fuera_confirmado })
  }
  const enBase = !!a.lugar.envio && !a.lugar.envio.aprobado
  if (lineas.length === 0 && noEsta.length === 0 && (!enBase || a.lugar.envio?.tipo === 'completo')) return { ok: true, envio: null }
  return { ok: true, envio: { id: a.id, lugar_id: a.lugar.id, empleado_id: a.empleado_id, tipo: 'completo', enviado_en: a.enviado_en, lineas,
    ...(noEsta.length > 0 ? { no_esta: noEsta } : {}) } }
}

/**
 * Parte un envío por quién dio cada respuesta: la base guarda un nombre por envío y los fusiona (267). El de quien manda va al final y
 * conserva el tipo; los de antes van a medias, así un completo llega cuando ya está todo. `entero` (un reconteo: el de un lugar aprobado la
 * base lo acepta solo completo, 256, y en cualquiera, si el jefe cierra entre un envío y otro, rechaza el segundo): no se parte; si todo es de una persona, sale a su nombre.
 */
export function porAutor(envio: EnvioConteo, autor: (producto: string) => string | null, nuevoId: () => string, entero = false): EnvioConteo[] {
  const de = (p: string) => autor(p) ?? envio.empleado_id
  const autores = [...new Set([...envio.lineas.map(l => l.producto_id), ...(envio.no_esta ?? [])].map(de))]
  if (autores.length === 0) return [envio]
  if (autores.length === 1) return [{ ...envio, empleado_id: autores[0] }]
  if (entero) return [envio]
  const orden = [...autores.filter(a => a !== envio.empleado_id), ...autores.filter(a => a === envio.empleado_id)]
  return orden.map((a, i) => {
    const ultimo = i === orden.length - 1
    const { no_esta, ...resto } = envio
    const suyos = (no_esta ?? []).filter(p => de(p) === a)
    return { ...resto, id: ultimo ? envio.id : nuevoId(), empleado_id: a, tipo: ultimo ? envio.tipo : 'parcial', lineas: envio.lineas.filter(l => de(l.producto_id) === a), ...(suyos.length > 0 ? { no_esta: suyos } : {}) }
  })
}

/** «Lunes 7 de diciembre» desde AAAA-MM-DD (sin zona: es una fecha de calendario). */
export function fechaLarga(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return iso
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  const dias = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
  const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'setiembre', 'octubre', 'noviembre', 'diciembre']
  const dia = dias[d.getUTCDay()]
  return `${dia[0].toUpperCase()}${dia.slice(1)} ${d.getUTCDate()} de ${meses[d.getUTCMonth()]}`
}

/** Número para mostrar: coma decimal, sin ceros de más. */
export function numeroTexto(n: number | null): string {
  if (n === null) return '—'
  return String(Math.round(n * 1000) / 1000).replace('.', ',')
}
export function valorTexto(v: ValorLinea): string {
  if (v.no_esta) return 'No está acá'
  if (v.cantidad === null) return '—'
  if (v.fraccion !== null) {
    const f = FRACCIONES.find(x => x.valor === v.fraccion)?.texto ?? ''
    return v.cerradas ? `${v.cerradas} ${f}` : f
  }
  return numeroTexto(v.cantidad)
}

/** Mueve un elemento de una posición a otra (el orden de la estantería). Índices fuera de rango: sin cambio. */
export function mover<T>(lista: readonly T[], desde: number, hasta: number): T[] {
  if (desde === hasta || desde < 0 || hasta < 0 || desde >= lista.length || hasta >= lista.length) return [...lista]
  const n = [...lista]
  const [x] = n.splice(desde, 1)
  n.splice(hasta, 0, x)
  return n
}

/** Ruta del conteo en el aparato sin sesión. */
export const RUTA_APARATO = '/aparato/conteo'

/** Subpestañas de «Stock y conteos» por rol: Aparatos y Áreas solo owner y manager (la base igual valida). */
export type SubConteo = 'contar' | 'lugares' | 'aparatos' | 'areas' | 'revision'
export const SUBS_CONTEO: readonly { id: SubConteo; label: string; roles: readonly string[] | null; sin?: readonly string[] }[] = [
  // 254: el contador lee (Lugares y Ver conteos) pero no cuenta; la base lo rechaza igual.
  { id: 'contar', label: 'Contar', roles: null, sin: ['contador', 'proveedor'] },
  { id: 'lugares', label: 'Lugares', roles: null },
  { id: 'aparatos', label: 'Aparatos', roles: ['owner', 'manager'] },
  { id: 'areas', label: 'Áreas', roles: ['owner', 'manager'] },
  // C3: revisión del encargado y aprobación. Owner y manager aprueban; el contador lee.
  { id: 'revision', label: 'Ver conteos', roles: ['owner', 'manager', 'contador'] },
]
export const subsDeRol = (rol: string): SubConteo[] =>
  SUBS_CONTEO.filter(x => (!x.roles || x.roles.includes(rol)) && !x.sin?.includes(rol)).map(x => x.id)

/** Buscador del lugar (14-dic): minúsculas y sin tildes, para comparar «Jalapeño» con «jalapeno». */
export const textoBusqueda = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim()

/**
 * ¿El nombre coincide con lo buscado? Cada palabra buscada tiene que estar dentro del nombre (en cualquier parte):
 * «pils» → Pilsen, «don jul» → Don Julio, «julio don» también. Búsqueda vacía: no coincide (no hay filtro).
 */
export function coincide(nombre: string, buscado: string): boolean {
  const palabras = textoBusqueda(buscado).split(/\s+/).filter(Boolean)
  if (palabras.length === 0) return false
  const n = textoBusqueda(nombre)
  return palabras.every(p => n.includes(p))
}

/** Productos del lugar que coinciden, en el orden de la estantería. */
export const buscarEnLugar = (lugar: LugarConteo, buscado: string): ProductoConteo[] =>
  lugar.productos.filter(p => coincide(p.nombre, buscado))

/**
 * Lo buscado que NO está en este lugar pero sí en otro del área: «Está en <lugar>» (no se cuenta desde acá).
 * Un producto que ya está en este lugar no se repite; hasta `max` filas.
 */
export function buscarEnOtros(catalogo: CatalogoConteo, lugarId: string, buscado: string, max = 5): { producto: ProductoConteo; lugar: string }[] {
  const aca = new Set(catalogo.lugares.find(l => l.id === lugarId)?.productos.map(p => p.id) ?? [])
  const out: { producto: ProductoConteo; lugar: string }[] = []
  for (const l of catalogo.lugares) {
    if (l.id === lugarId) continue
    for (const p of l.productos) {
      if (aca.has(p.id) || !coincide(p.nombre, buscado)) continue
      out.push({ producto: p, lugar: l.nombre })
      if (out.length >= max) return out
    }
  }
  return out
}

// ── 265: agregar en el momento un producto que falta en el lugar ───────────────────────────────────────────────────
/** Productos del área que coinciden con lo buscado y NO están en este lugar (para «Agregar a <lugar>»). */
export function candidatosAgregar<T extends { id: string; nombre: string }>(productos: T[], lugar: LugarConteo, buscado: string, max = 8): T[] {
  const aca = new Set(lugar.productos.map(p => p.id))
  return productos.filter(p => !aca.has(p.id) && coincide(p.nombre, buscado)).slice(0, max)
}

/** El catálogo con el producto sumado al final del lugar (si ya estaba, igual). No toca los otros lugares. */
export function conProductoAgregado(c: CatalogoConteo, lugarId: string, p: ProductoConteo): CatalogoConteo {
  return {
    ...c,
    lugares: c.lugares.map(l => {
      if (l.id !== lugarId || l.productos.some(x => x.id === p.id)) return l
      const orden = p.orden || Math.max(0, ...l.productos.map(x => x.orden)) + 1
      return { ...l, productos: [...l.productos, { ...p, orden }] }
    }),
  }
}
