/**
 * Compras F3-mín (mig 208) — lógica PURA de líneas, costos y avisos de precio, del lado de la app.
 *
 * La base manda: asocia, convierte, escribe el ledger y calcula los costos (`inv_cola`, `inv_costos`,
 * `inv_avisos_precio`, SECURITY DEFINER, con rol y local adentro). Acá solo:
 *  · `convertirLinea`: la vista previa que se muestra ANTES de aceptar un factor («3 caja × 24 = 72 Ud · ₡1.000 c/u»),
 *    con la misma cuenta que hace `inv_compras_sincronizar` (spec §6.1 y riesgo de §13: se ve factor y resultado);
 *  · `guardaFactor`: la misma guarda de 3× de la base («factor a confirmar»);
 *  · `promedio90` / `costoReferencia`: el costo de referencia de §12.1 (promedio de 90 días sin IVA; si no, el último;
 *    si no, el cargado a mano; si no, «sin precio»: null, NUNCA cero, §7.4);
 *  · `avisoPrecio`: suba o baja contra el promedio de las tres compras anteriores (umbral 8 %; sin aviso con factor nuevo);
 *  · `valorizar`: cantidades × costo, que SEÑALA lo que no tiene precio en vez de contarlo como ₡0 (§7.4);
 *  · `parsearCola`, `parsearCostos`, `parsearAvisos`: leen la respuesta sin inventar nada (lo que no es número, null).
 * Spec: docs/inventario/SPEC-compras-stock-costos.md §6, §6.7, §7.4 y §12.1.
 */

export const UNIDADES = ['g', 'ud', 'botella', 'paquete', 'litro', 'galon', 'cubeta', 'orden'] as const
export type Unidad = typeof UNIDADES[number]
export const UNIDAD_TEXTO: Record<Unidad, string> = {
  g: 'gramos', ud: 'unidad', botella: 'botella', paquete: 'paquete', litro: 'litro', galon: 'galón', cubeta: 'cubeta', orden: 'orden',
}
export const AREAS = ['barra', 'cocina', 'sushi', 'salon', 'general'] as const
export const AREA_TEXTO: Record<typeof AREAS[number], string> = { barra: 'Barra', cocina: 'Cocina', sushi: 'Sushi', salon: 'Salón', general: 'General' }
export const CATEGORIAS = ['alimentos', 'licores', 'cervezas', 'vinos', 'bebidas_sin_alcohol', 'insumos'] as const
export const CATEGORIA_TEXTO: Record<typeof CATEGORIAS[number], string> = {
  alimentos: 'Alimentos', licores: 'Licores', cervezas: 'Cervezas', vinos: 'Vinos', bebidas_sin_alcohol: 'Bebidas sin alcohol', insumos: 'Insumos',
}
export const UMBRAL_PRECIO = 8
export const DIAS_PROMEDIO = 90

const num = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v)
  return null
}
const txt = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const r6 = (n: number) => Math.round(n * 1e6) / 1e6

// ── Conversión de unidades (§6.1) ───────────────────────────────────────────────────────────────────────────────
export interface Conversion { cantidad: number; costoUnitario: number }
/**
 * Línea del proveedor → unidad del producto: cantidad × factor; costo = subtotal sin IVA ÷ (cantidad × factor).
 * null si falta algo o no es mayor que cero (la base no escribe esa línea: va a «sin cantidad»).
 */
export function convertirLinea(cantidad: number | null, subtotalSinIva: number | null, factor: number | null): Conversion | null {
  if (cantidad === null || subtotalSinIva === null || factor === null) return null
  if (!(cantidad > 0) || !(subtotalSinIva > 0) || !(factor > 0) || !Number.isFinite(cantidad * factor)) return null
  const cant = cantidad * factor
  return { cantidad: cant, costoUnitario: r6(subtotalSinIva / cant) }
}

/** La guarda de 3× (§6.1): el costo resultante se aleja más de 3 veces del último del producto → «a_confirmar». */
export function guardaFactor(costoNuevo: number, ultimo: number | null): 'vigente' | 'a_confirmar' {
  if (ultimo === null || !(ultimo > 0)) return 'vigente'
  return costoNuevo > ultimo * 3 || costoNuevo * 3 < ultimo ? 'a_confirmar' : 'vigente'
}

// ── Costo de referencia (§6.3, §12.1) ───────────────────────────────────────────────────────────────────────────
export interface Compra { fecha: string; cantidad: number; costo: number; factor?: number }

const diasEntre = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000)

/** Promedio ponderado por cantidad de las compras con fecha dentro de los últimos `dias` (hoy = fecha CR). null si no hay. */
export function promedio90(compras: readonly Compra[], hoy: string, dias = DIAS_PROMEDIO): number | null {
  let q = 0
  let v = 0
  for (const c of compras) {
    if (!(c.cantidad > 0) || !(c.costo > 0)) continue
    if (diasEntre(c.fecha, hoy) >= dias) continue
    q += c.cantidad
    v += c.cantidad * c.costo
  }
  return q > 0 ? r6(v / q) : null
}

export type FuenteCosto = 'promedio_90' | 'ultimo' | 'manual'
export const FUENTE_TEXTO: Record<FuenteCosto, string> = { promedio_90: 'promedio 90 d', ultimo: 'último (sin compras en 90 d)', manual: 'a mano' }
/** AUD-262: tope de un costo por unidad escrito a mano (₡). Más que eso es un cero de más. */
export const TOPE_COSTO_CRC = 2_000_000
export interface CostoRef { valor: number | null; fuente: FuenteCosto | null; sinPrecio: boolean }
/** Promedio de 90 días → último → costo a mano → «sin precio» (valor null, NUNCA 0). */
export function costoReferencia(promedio: number | null, ultimo: number | null, manual: number | null): CostoRef {
  const ok = (n: number | null): n is number => n !== null && Number.isFinite(n) && n > 0
  if (ok(promedio)) return { valor: promedio, fuente: 'promedio_90', sinPrecio: false }
  if (ok(ultimo)) return { valor: ultimo, fuente: 'ultimo', sinPrecio: false }
  if (ok(manual)) return { valor: manual, fuente: 'manual', sinPrecio: false }
  return { valor: null, fuente: null, sinPrecio: true }
}

// ── Aviso de precio (§6.3) ─────────────────────────────────────────────────────────────────────────────────────
export interface AvisoCalculado { antes: number; despues: number; pct: number; sentido: 'suba' | 'baja' }
/**
 * La compra `actual` contra el promedio de las (hasta) tres anteriores del mismo producto y proveedor (`previas`, la
 * más nueva primero). Sin anteriores, o con un factor distinto en alguna (factor nuevo: primero se confirma), no hay aviso.
 */
export function avisoPrecio(actual: Compra, previas: readonly Compra[], umbral = UMBRAL_PRECIO): AvisoCalculado | null {
  const tres = previas.slice(0, 3)
  if (!tres.length) return null
  if (tres.some(p => (p.factor ?? null) !== (actual.factor ?? null))) return null
  const antes = tres.reduce((s, p) => s + p.costo, 0) / tres.length
  if (!(antes > 0)) return null
  const pct = ((actual.costo - antes) / antes) * 100
  if (!(Math.abs(pct) > umbral)) return null
  return { antes: r6(antes), despues: actual.costo, pct: Math.round(pct * 10) / 10, sentido: actual.costo > antes ? 'suba' : 'baja' }
}

// ── Valorizar sin esconder lo que no tiene precio (§7.4) ───────────────────────────────────────────────────────
export interface ItemValorizar { id: string; nombre: string; cantidad: number; costo: number | null }
export interface Valorizado { total: number; sinPrecio: ItemValorizar[]; cantidadSinValorizar: number; valorizados: number }
/** Suma cantidad × costo de lo que tiene precio; lo «sin precio» va aparte con su cantidad (nunca como ₡0). */
export function valorizar(items: readonly ItemValorizar[]): Valorizado {
  let total = 0
  let valorizados = 0
  let cantidadSinValorizar = 0
  const sinPrecio: ItemValorizar[] = []
  for (const it of items) {
    if (it.costo === null || !Number.isFinite(it.costo) || !(it.costo > 0)) {
      sinPrecio.push(it)
      cantidadSinValorizar += it.cantidad
      continue
    }
    total += it.cantidad * it.costo
    valorizados += 1
  }
  return { total: Math.round(total * 100) / 100, sinPrecio, cantidadSinValorizar, valorizados }
}

/** «₡1.043,24» para costos (con decimales: el costo por gramo vive en céntimos); «sin precio» si no hay. */
export function costoTexto(v: number | null, moneda = 'CRC'): string {
  if (v === null || !Number.isFinite(v)) return 'sin precio'
  const dec = Math.abs(v) < 10 ? 4 : 2
  const [ent, frac] = Math.abs(v).toFixed(dec).split('.')
  const s = `${v < 0 ? '-' : ''}${ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${frac.replace(/0+$/, '').padEnd(dec === 4 ? 1 : 2, '0')}`
  return moneda === 'CRC' ? `₡${s}` : `${moneda} ${s}`
}

// ── Lectura de las respuestas de la base ───────────────────────────────────────────────────────────────────────
export interface Antecedente { unidad: string; factor: number | null; producto_id: string; producto: string | null; producto_unidad: string | null }
export interface GrupoCola {
  location_id: string
  proveedor: string
  emisor_nombre: string | null
  llave: string
  codigo: string | null
  cabys: string | null
  detalle: string | null
  unidad: string
  cantidad: number | null
  costo_linea: number | null
  moneda: string
  tipo_cambio: number | null
  lineas: number
  ultima_fecha: string | null
  antecedentes: Antecedente[]
  /** 211: clase según fe_clase_linea (unidad cruda del XML); null = mercancía */
  clase: string | null
  /** 211: UnidadMedida del XML tal cual */
  unidad_fe: string | null
}
export interface FotoCola {
  location_id: string
  document_id: string
  indice: number
  item: number
  estado: string
  proveedor: string | null
  fecha: string | null
  moneda: string
  descripcion: string | null
  codigo: string | null
  unidad: string | null
  cantidad: number | null
  precio_unitario: number | null
  total: number | null
  /** 262: el proveedor del pago (el que queda, si se unió) y su nombre en la ficha. Base vieja: null */
  supplier_id?: string | null
  proveedor_ficha?: string | null
}
/** 262: regla vigente «todo lo de este proveedor va a…» (cuenta de gasto o «no es compra»), por local. */
export interface ReglaFoto {
  id: string
  location_id: string
  supplier_id: string
  proveedor: string | null
  destino: 'cuenta' | 'no_compra'
  cuenta: string | null
  en: string | null
  rol: string | null
  lineas: number
}
/** 262: regla que se dio de baja al unir proveedores porque el que queda tenía otra (aviso 30 días). */
export interface AvisoReglaFoto { id: string; location_id: string; supplier_id: string; proveedor: string | null; nota_baja: string | null; baja_en: string | null }
export interface AConfirmar {
  id: string
  /** a_confirmar: la guarda del factor (3×) · sin_documento: la foto se borró en Caja (deciden owner o contador) */
  estado: 'a_confirmar' | 'sin_documento'
  location_id: string
  producto_id: string
  producto: string | null
  unidad: string | null
  fecha: string | null
  proveedor_nombre: string | null
  origen: string
  cantidad: number | null
  cantidad_original: number | null
  unidad_original: string | null
  factor: number | null
  costo_crc: number | null
  ultimo_crc: number | null
  motivo: string | null
  /** La llave de la regla que lo generó (solo FE): para corregir el factor. null en las de foto. */
  regla: { proveedor: string; codigo: string | null; cabys: string | null; detalle: string | null; unidad: string } | null
}
export interface ProductoCat {
  id: string; location_id: string; nombre: string; unidad: string; area: string; categoria: string; cuenta_pl: string
  /** 222: `inv_cola` no los manda; los completa `conContenido` desde `inv_costos` (pieza 4: la guarda compara contra el contenido real) */
  unidad_base?: 'g' | 'ml' | 'ud' | null
  contenido_base?: number | null
}
export interface CuentaPl { id: string; nombre: string; tipo: string; finance_account_id: string | null }
export interface SinCantidad { location_id: string; proveedor: string; emisor_nombre: string | null; clave_fin: string | null; linea: number | null; detalle: string | null }
/** 211 (hallazgo 265): línea con regla cuyo costo por unidad del producto redondea a 0: no entra al costo. */
export interface CostoCero extends SinCantidad { factor: number | null; producto_id: string | null }
/** 211 (D11): regla vigente a PRODUCTO sobre líneas que Hacienda clasifica como servicio. */
export interface ServicioAProducto {
  location_id: string
  proveedor: string
  emisor_nombre: string | null
  producto_id: string
  producto: string | null
  clase: string | null
  lineas: number
  regla: { proveedor: string; codigo: string | null; cabys: string | null; detalle: string | null; unidad: string }
  /** 242: id de la regla, para «Es producto, está bien». Base vieja: null (sin el botón) */
  regla_id?: string | null
}
/** 217: decisión vigente de gasto por proveedor; reglas_producto = lo que D5 tocaría; pase_id = pase de lo anterior vigente. */
export interface GastoEmisor {
  decision_id: string
  location_id: string
  proveedor: string
  emisor_nombre: string | null
  cuenta: string
  decidido_en: string | null
  rol: string | null
  reglas_producto: number
  pase_id: string | null
}
export interface Cola {
  hoy: string | null
  rol: string | null
  /** pendientes: líneas sin asociar desde el corte FE (mig 214) */
  grupos: GrupoCola[]
  /** 214 (D6): líneas sin asociar ANTERIORES al corte (facturas, tiquetes y facturas de compra); solo para ver */
  historico: GrupoCola[]
  fotos: FotoCola[]
  /** 262: reglas por proveedor de las fotos y avisos de la unión de proveedores. Base vieja: [] */
  reglas_foto?: ReglaFoto[]
  reglas_foto_avisos?: AvisoReglaFoto[]
  a_confirmar: AConfirmar[]
  sin_cantidad: SinCantidad[]
  /** 211 (M2): líneas con regla de una FE sin fecha legible */
  sin_fecha: SinCantidad[]
  costo_cero: CostoCero[]
  servicios_producto: ServicioAProducto[]
  /** 217 (§3.4): decisiones vigentes de «todo lo de este proveedor es gasto de…». Base vieja: [] */
  gastos_emisor: GastoEmisor[]
  productos: ProductoCat[]
  cuentas: CuentaPl[]
}

export function parsearSinCantidad(x: unknown): SinCantidad {
  const s = obj(x)
  return { location_id: txt(s.location_id) ?? '', proveedor: txt(s.proveedor) ?? '', emisor_nombre: txt(s.emisor_nombre),
           clave_fin: txt(s.clave_fin), linea: num(s.linea), detalle: txt(s.detalle) }
}
export function parsearCola(d: unknown): Cola {
  const r = obj(d)
  const grupo = (x: unknown): GrupoCola => {
    const g = obj(x)
    return {
      location_id: txt(g.location_id) ?? '', proveedor: txt(g.proveedor) ?? '', emisor_nombre: txt(g.emisor_nombre),
      llave: txt(g.llave) ?? '', codigo: txt(g.codigo), cabys: txt(g.cabys), detalle: txt(g.detalle), unidad: txt(g.unidad) ?? 's/u',
      cantidad: num(g.cantidad), costo_linea: num(g.costo_linea), moneda: txt(g.moneda) ?? 'CRC', tipo_cambio: num(g.tipo_cambio),
      lineas: num(g.lineas) ?? 0, ultima_fecha: txt(g.ultima_fecha),
      antecedentes: arr(g.antecedentes).map(y => {
        const a = obj(y)
        return { unidad: txt(a.unidad) ?? '', factor: num(a.factor), producto_id: txt(a.producto_id) ?? '', producto: txt(a.producto),
                 producto_unidad: txt(a.producto_unidad) }
      }),
      clase: txt(g.clase), unidad_fe: txt(g.unidad_fe),
    }
  }
  return {
    hoy: txt(r.hoy),
    rol: txt(r.rol),
    grupos: arr(r.grupos).map(grupo),
    // 214 (D6): líneas anteriores al corte sin asociar, aparte; sin antecedentes (lista vacía). Base vieja: []
    historico: arr(r.historico).map(grupo),
    fotos: arr(r.fotos).map(x => {
      const f = obj(x)
      return {
        location_id: txt(f.location_id) ?? '', document_id: txt(f.document_id) ?? '', indice: num(f.indice) ?? 0, item: num(f.item) ?? 0,
        estado: txt(f.estado) ?? '', proveedor: txt(f.proveedor), fecha: txt(f.fecha), moneda: txt(f.moneda) ?? 'CRC',
        descripcion: txt(f.descripcion), codigo: txt(f.codigo), unidad: txt(f.unidad), cantidad: num(f.cantidad),
        precio_unitario: num(f.precio_unitario), total: num(f.total),
        supplier_id: txt(f.supplier_id), proveedor_ficha: txt(f.proveedor_ficha),   // 262
      }
    }),
    // 262: base vieja (sin las listas) → []
    reglas_foto: arr(r.reglas_foto).map(x => {
      const g = obj(x)
      return {
        id: txt(g.id) ?? '', location_id: txt(g.location_id) ?? '', supplier_id: txt(g.supplier_id) ?? '', proveedor: txt(g.proveedor),
        destino: g.destino === 'no_compra' ? 'no_compra' as const : 'cuenta' as const, cuenta: txt(g.cuenta), en: txt(g.en), rol: txt(g.rol),
        lineas: num(g.lineas) ?? 0,
      }
    }).filter(x => x.id && x.supplier_id),
    reglas_foto_avisos: arr(r.reglas_foto_avisos).map(x => {
      const g = obj(x)
      return { id: txt(g.id) ?? '', location_id: txt(g.location_id) ?? '', supplier_id: txt(g.supplier_id) ?? '', proveedor: txt(g.proveedor),
               nota_baja: txt(g.nota_baja), baja_en: txt(g.baja_en) }
    }).filter(x => x.id),
    a_confirmar: arr(r.a_confirmar).map(x => {
      const m = obj(x)
      return {
        id: txt(m.id) ?? '', estado: m.estado === 'sin_documento' ? 'sin_documento' : 'a_confirmar',
        location_id: txt(m.location_id) ?? '', producto_id: txt(m.producto_id) ?? '', producto: txt(m.producto),
        unidad: txt(m.unidad), fecha: txt(m.fecha), proveedor_nombre: txt(m.proveedor_nombre), origen: txt(m.origen) ?? '',
        cantidad: num(m.cantidad), cantidad_original: num(m.cantidad_original), unidad_original: txt(m.unidad_original),
        factor: num(m.factor), costo_crc: num(m.costo_crc), ultimo_crc: num(m.ultimo_crc), motivo: txt(m.motivo),
        regla: txt(m.regla_proveedor) && txt(m.regla_unidad)
          ? { proveedor: txt(m.regla_proveedor) ?? '', codigo: txt(m.regla_codigo), cabys: txt(m.regla_cabys), detalle: txt(m.regla_detalle),
              unidad: txt(m.regla_unidad) ?? '' }
          : null,
      }
    }),
    sin_cantidad: arr(r.sin_cantidad).map(parsearSinCantidad),
    sin_fecha: arr(r.sin_fecha).map(parsearSinCantidad),
    costo_cero: arr(r.costo_cero).map(x => ({ ...parsearSinCantidad(x), factor: num(obj(x).factor), producto_id: txt(obj(x).producto_id) })),
    servicios_producto: arr(r.servicios_producto).map(x => {
      const m = obj(x)
      return {
        location_id: txt(m.location_id) ?? '', proveedor: txt(m.proveedor) ?? '', emisor_nombre: txt(m.emisor_nombre),
        producto_id: txt(m.producto_id) ?? '', producto: txt(m.producto), clase: txt(m.clase), lineas: num(m.lineas) ?? 0,
        regla: { proveedor: txt(m.proveedor) ?? '', codigo: txt(m.regla_codigo), cabys: txt(m.regla_cabys), detalle: txt(m.regla_detalle),
                 unidad: txt(m.regla_unidad) ?? '' },
        regla_id: txt(m.regla_id),   // 242
      }
    }).filter(x => x.proveedor && x.regla.unidad),
    // 217 (§3.4): base vieja (sin la lista) → []
    gastos_emisor: arr(r.gastos_emisor).map(x => {
      const ge = obj(x)
      return {
        decision_id: txt(ge.decision_id) ?? '', location_id: txt(ge.location_id) ?? '', proveedor: txt(ge.proveedor) ?? '',
        emisor_nombre: txt(ge.emisor_nombre), cuenta: txt(ge.cuenta) ?? '', decidido_en: txt(ge.decidido_en), rol: txt(ge.rol),
        reglas_producto: num(ge.reglas_producto) ?? 0, pase_id: txt(ge.pase_id),
      }
    }).filter(x => x.decision_id && x.proveedor),
    productos: arr(r.productos).map(x => {
      const p = obj(x)
      return { id: txt(p.id) ?? '', location_id: txt(p.location_id) ?? '', nombre: txt(p.nombre) ?? '', unidad: txt(p.unidad) ?? '',
               area: txt(p.area) ?? '', categoria: txt(p.categoria) ?? '', cuenta_pl: txt(p.cuenta_pl) ?? '' }
    }),
    cuentas: arr(r.cuentas).map(x => {
      const c = obj(x)
      return { id: txt(c.id) ?? '', nombre: txt(c.nombre) ?? '', tipo: txt(c.tipo) ?? '', finance_account_id: txt(c.finance_account_id) }
    }),
  }
}

export interface CostoProducto {
  id: string
  location_id: string
  nombre: string
  unidad: string
  area: string
  categoria: string
  cuenta_pl: string
  activo: boolean
  costo_manual: number | null
  ultimo: number | null
  ultimo_fecha: string | null
  ultimo_proveedor: string | null
  promedio_90: number | null
  compras_90: number
  cantidad_30d: number
  referencia: number | null
  fuente: FuenteCosto | null
  sin_precio: boolean
  /** 222: g · ml · ud; null si falta el contenido o «no va en recetas» (base vieja: null) */
  unidad_base?: 'g' | 'ml' | 'ud' | null
  /** 222: cuántas unidades base trae UNA unidad de stock; null si falta */
  contenido_base?: number | null
}
export interface Costos { hoy: string | null; productos: CostoProducto[] }

const BASES = new Set(['g', 'ml', 'ud'])
function baseYContenido(b: unknown, c: unknown): { unidad_base: 'g' | 'ml' | 'ud' | null; contenido_base: number | null } {
  const n = num(c)
  return typeof b === 'string' && BASES.has(b) && n !== null && n > 0
    ? { unidad_base: b as 'g' | 'ml' | 'ud', contenido_base: n } : { unidad_base: null, contenido_base: null }
}

/**
 * Pieza 4 (residual de 312/314): el catálogo de `inv_cola` con la base y el contenido de `inv_costos`, para que la guarda
 * de presentación compare contra el contenido REAL del artículo y no contra su nombre. Lo que no está en costos, sin contenido.
 */
export function conContenido(productos: readonly ProductoCat[], costos: readonly Pick<CostoProducto, 'id' | 'unidad_base' | 'contenido_base'>[]): ProductoCat[] {
  const por = new Map(costos.map(c => [c.id, c]))
  return productos.map(p => {
    const c = por.get(p.id)
    return { ...p, unidad_base: c?.unidad_base ?? null, contenido_base: c?.contenido_base ?? null }
  })
}

export function parsearCostos(d: unknown): Costos {
  const r = obj(d)
  return {
    hoy: txt(r.hoy),
    productos: arr(r.productos).map(x => {
      const p = obj(x)
      const referencia = num(p.referencia)
      const fuente = txt(p.fuente)
      return {
        id: txt(p.id) ?? '', location_id: txt(p.location_id) ?? '', nombre: txt(p.nombre) ?? '', unidad: txt(p.unidad) ?? '',
        area: txt(p.area) ?? '', categoria: txt(p.categoria) ?? '', cuenta_pl: txt(p.cuenta_pl) ?? '', activo: p.activo !== false,
        costo_manual: num(p.costo_manual), ultimo: num(p.ultimo), ultimo_fecha: txt(p.ultimo_fecha), ultimo_proveedor: txt(p.ultimo_proveedor),
        promedio_90: num(p.promedio_90), compras_90: num(p.compras_90) ?? 0, cantidad_30d: num(p.cantidad_30d) ?? 0,
        referencia: referencia !== null && referencia > 0 ? referencia : null,
        fuente: fuente === 'promedio_90' || fuente === 'ultimo' || fuente === 'manual' ? fuente : null,
        // «sin precio» si la base lo dice o si no hay un número mayor que cero (nunca se toma un 0 como precio)
        sin_precio: p.sin_precio === true || referencia === null || !(referencia > 0),
        // 222: base y contenido van juntos o ninguno (un contenido sin base, o ≤ 0, no se toma)
        ...baseYContenido(p.unidad_base, p.contenido_base),
      }
    }),
  }
}

export interface AvisoPrecio {
  movimiento_id: string
  location_id: string
  producto_id: string
  producto: string | null
  unidad: string | null
  proveedor: string | null
  proveedor_nombre: string | null
  fecha: string | null
  antes: number | null
  despues: number | null
  pct: number | null
  sentido: 'suba' | 'baja'
  cantidad_30d: number | null
  impacto_mensual: number | null
}
export function parsearAvisos(d: unknown): AvisoPrecio[] {
  return arr(obj(d).avisos).map(x => {
    const a = obj(x)
    return {
      movimiento_id: txt(a.movimiento_id) ?? '', location_id: txt(a.location_id) ?? '', producto_id: txt(a.producto_id) ?? '',
      producto: txt(a.producto), unidad: txt(a.unidad), proveedor: txt(a.proveedor), proveedor_nombre: txt(a.proveedor_nombre),
      fecha: txt(a.fecha), antes: num(a.antes), despues: num(a.despues), pct: num(a.pct), sentido: a.sentido === 'baja' ? 'baja' : 'suba',
      cantidad_30d: num(a.cantidad_30d), impacto_mensual: num(a.impacto_mensual),
    }
  })
}

/** 27-dic: un cambio de precio es «chico» si mueve menos de esto por mes (₡) Y el precio cambió menos de este %, para arriba
 *  o para abajo. Un salto grande de precio se mira aunque hoy se compre poco. */
export const CAMBIO_CHICO_CRC = 5_000
export const CAMBIO_CHICO_PCT = 15
/** La regla, como la lee la persona en la pantalla. */
export const TEXTO_CAMBIO_CHICO = 'Chico: el precio cambió menos de 15 % y mueve menos de ₡5.000 por mes, según lo comprado en los últimos 30 días.'
/** Aparta los cambios chicos sin perder ninguno y sin cambiar el orden de la base (por plata). Si en 30 días no se compró,
 *  o el impacto o el % no vinieron, no se sabe cuánto pesa: NO es chico y queda a la vista. */
export function separarCambios(avisos: readonly AvisoPrecio[]): { grandes: AvisoPrecio[]; chicos: AvisoPrecio[] } {
  const chico = (a: AvisoPrecio) => a.impacto_mensual !== null && (a.cantidad_30d ?? 0) > 0 && Math.abs(a.impacto_mensual) < CAMBIO_CHICO_CRC
    && a.pct !== null && Math.abs(a.pct) < CAMBIO_CHICO_PCT
  return { grandes: avisos.filter(a => !chico(a)), chicos: avisos.filter(chico) }
}

/** Texto para COPIAR y mandar a mano al proveedor (principio 6: la app nunca envía). Con «usted» (R21). */
export function textoAvisoProveedor(a: AvisoPrecio): string {
  return `Buenas, le escribimos de Satori. En la última factura${a.fecha ? ` (${a.fecha})` : ''} el precio de «${a.producto ?? 'el producto'}» `
    + `pasó de ${costoTexto(a.antes)} a ${costoTexto(a.despues)} por ${a.unidad ?? 'unidad'}, sin IVA`
    + `${a.pct !== null ? ` (${a.pct > 0 ? '+' : ''}${String(a.pct).replace('.', ',')} %)` : ''}. ¿Nos confirma si es correcto? Muchas gracias.`
}
