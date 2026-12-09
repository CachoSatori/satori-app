/**
 * «🧮 Líneas y costos» v2, Fase 0 — armar la lista de facturas con algo pendiente y aceptar en fila (spec §3.1 y §8).
 *
 *  · `armarFacturas`: cabecera + líneas (de `fe_comprobantes_pl`/`fe_comprobantes`/`fe_lineas`, por RLS) y los grupos
 *    pendientes de `inv_cola`. Un renglón está pendiente si su (local, proveedor, llave) es un grupo de la cola; si no,
 *    ya tiene regla (✓). Solo entran las facturas con al menos un renglón pendiente, de la más nueva a la más vieja.
 *  · `aceptarEnFila`: «Aceptar las N sugeridas» = llamadas EN FILA a las funciones de la 208 (`inv_producto_crear` e
 *    `inv_linea_resolver`), cada una su propia transacción. Si una falla, se frena ahí y lo dice; lo anterior queda.
 *    Manda exactamente la lista que recibe (la que estaba en pantalla): no completa ni agrega nada (§2.4).
 */
import type { LineaFe, NuevoProducto } from './sugerencias'
import { llave, normalizar, unidadLlave } from './sugerencias'

export interface CabeceraFe {
  id: string
  location_id: string
  clave: string
  tipo: string
  fecha: string | null
  proveedor: string
  emisor_nombre: string | null
  consecutivo: string | null
  moneda: string
  tipo_cambio: number | null
  total_venta_neta: number | null
  total_descuentos: number | null
  total_impuesto: number | null
  total_comprobante: number | null
  /** mig 214 (ronda 2): fecha de emisión con hora, o la de llegada si no hay (ISO); la que se compara con el corte */
  emitida?: string | null
}
export interface RenglonFe extends LineaFe {
  /** unidad de la llave (comercial o de medida, normalizada): la que espera `inv_linea_resolver` */
  unidad_llave: string
  llave: string
  /** JSON de [local, proveedor, llave]: un grupo de la cola; renglones iguales comparten decisión */
  grupo: string
  pendiente: boolean
}
export interface Factura extends CabeceraFe { renglones: RenglonFe[]; pendientes: number }

export const claveGrupo = (local: string, proveedor: string, ll: string) => JSON.stringify([local, proveedor, ll])

export interface FilaLinea {
  comprobante_id: string
  numero_linea: number
  cabys: string | null
  codigo_comercial: string | null
  detalle: string | null
  cantidad: number | null
  unidad: string | null
  unidad_comercial: string | null
  precio_unitario: number | null
  monto_total: number | null
  descuento: number | null
  subtotal: number | null
  impuesto_tarifa: number | null
  impuesto_monto: number | null
  total_linea: number | null
}

/**
 * Facturas con algo pendiente, más nueva primero (desempate fijo por clave, R06); renglones en su orden.
 * Mig 214: `gruposPendientes` = los de desde el corte (deciden qué factura entra); `gruposHistoricos` = los de antes del
 * corte: un renglón de esos dentro de una factura que ya entró sigue pendiente (no se muestra ✓ algo sin asociar), pero
 * no hace entrar una factura por sí solo. `corte` (ronda 2, `fe_corte_historico()`): una factura emitida (o, sin fecha,
 * llegada) ANTES del corte no entra aunque comparta una llave con una nueva: es histórica.
 */
export function armarFacturas(cabeceras: readonly CabeceraFe[], lineas: readonly FilaLinea[], gruposPendientes: ReadonlySet<string>,
                              gruposHistoricos: ReadonlySet<string> = new Set(), corte: string | null = null): Factura[] {
  const corteMs = corte ? Date.parse(corte) : NaN
  const porComp = new Map<string, FilaLinea[]>()
  for (const l of lineas) porComp.set(l.comprobante_id, [...(porComp.get(l.comprobante_id) ?? []), l])
  const out: Factura[] = []
  for (const c of cabeceras) {
    if (Number.isFinite(corteMs) && c.emitida && Date.parse(c.emitida) < corteMs) continue
    const renglones = (porComp.get(c.id) ?? []).slice().sort((a, b) => a.numero_linea - b.numero_linea).map((l): RenglonFe => {
      const uni = unidadLlave(l.unidad, l.unidad_comercial)
      const ll = llave(l.codigo_comercial, l.cabys, l.detalle, uni)
      const grupo = claveGrupo(c.location_id, c.proveedor, ll)
      return {
        location_id: c.location_id, proveedor: c.proveedor, numero_linea: l.numero_linea,
        codigo: l.codigo_comercial && l.codigo_comercial.trim() ? l.codigo_comercial.trim() : null, cabys: l.cabys, detalle: l.detalle,
        unidad: l.unidad, unidad_comercial: l.unidad_comercial, cantidad: l.cantidad, precio_unitario: l.precio_unitario,
        descuento: l.descuento, subtotal: l.subtotal, monto_total: l.monto_total, impuesto_tarifa: l.impuesto_tarifa,
        impuesto_monto: l.impuesto_monto, total_linea: l.total_linea, unidad_llave: uni, llave: ll, grupo,
        pendiente: gruposPendientes.has(grupo) || gruposHistoricos.has(grupo),
      }
    })
    const pendientes = renglones.filter(r => r.pendiente).length
    if (renglones.some(r => gruposPendientes.has(r.grupo))) out.push({ ...c, renglones, pendientes })
  }
  return out.sort((a, b) => ((a.fecha ?? '') < (b.fecha ?? '') ? 1 : (a.fecha ?? '') > (b.fecha ?? '') ? -1 : a.clave.localeCompare(b.clave)))
}

// ── Aceptar en fila ────────────────────────────────────────────────────────────────────────────────────────────────
export interface LlaveResolver { local: string; proveedor: string; codigo: string | null; cabys: string | null; detalle: string | null; unidad: string }
export type Decision =
  | { tipo: 'producto'; producto_id: string; factor: number }
  | { tipo: 'nuevo'; nuevo: NuevoProducto; factor: number }
  | { tipo: 'cuenta'; cuenta: string }
export interface ItemAceptar { grupo: string; numero_linea: number; linea: LlaveResolver; decision: Decision }

type Res = { ok: true; data: Record<string, unknown> } | { ok: false; error: string }
export interface Deps {
  crearProducto: (p: { local: string; nombre: string; unidad: string; area: string; categoria: string; cuenta: string }) => Promise<Res>
  resolverLinea: (l: LlaveResolver, destino: 'producto' | 'cuenta', producto: string | null, factor: number | null, cuenta: string | null) => Promise<Res>
}
export interface ResultadoFila {
  hechas: number
  /** productos creados en esta corrida (aunque después se frene): la pantalla relee el catálogo antes de reintentar */
  creados: number
  frenoEn: { numero_linea: number; error: string } | null
}

/**
 * Ronda 2 (hallazgo 1 del verificador): dos grupos que proponen un producto NUEVO con el mismo nombre (normalizado, por
 * local) y distinta unidad no se pueden aceptar juntos («Tomate» por Kg en g y «Tomate» por Unid en ud daría 1 Unid =
 * 1 g, y la base no deja dos productos con el mismo nombre). Devuelve los grupos en conflicto: quedan ✏️ hasta decidir.
 */
export function conflictosNuevos(propuestas: readonly { grupo: string; local: string; nombre: string; unidad: string }[]): Set<string> {
  const unidades = new Map<string, Set<string>>()
  for (const p of propuestas) {
    const k = JSON.stringify([p.local, normalizar(p.nombre)])
    unidades.set(k, (unidades.get(k) ?? new Set()).add(p.unidad))
  }
  return new Set(propuestas.filter(p => (unidades.get(JSON.stringify([p.local, normalizar(p.nombre)]))?.size ?? 0) > 1).map(p => p.grupo))
}

/**
 * Cola (7), 9-dic: dos o más grupos de la misma factura que proponen un producto NUEVO con el mismo nombre (normalizado,
 * por local) y LA MISMA unidad. Al aceptar se crea UN solo artículo y se asocian todos (lote 229 y en fila): acá solo se
 * dice, en cada tarjeta, con qué otras líneas se une. Devuelve grupo → { otras: números de las OTRAS líneas (en orden),
 * nombre: el de la primera línea de la factura (el que se manda para todas: `unificarNombresNuevos`) }. Los de distinta
 * unidad son `conflictosNuevos`, no esto.
 */
export function nuevosCompartidos(propuestas: readonly { grupo: string; local: string; nombre: string; unidad: string; numero_linea: number }[]):
  Map<string, { otras: number[]; nombre: string }> {
  const porNombre = new Map<string, { grupos: Set<string>; unidades: Set<string>; lineas: { grupo: string; n: number; nombre: string }[] }>()
  for (const p of propuestas) {
    const k = JSON.stringify([p.local, normalizar(p.nombre)])
    const e = porNombre.get(k) ?? { grupos: new Set(), unidades: new Set(), lineas: [] }
    e.grupos.add(p.grupo); e.unidades.add(p.unidad); e.lineas.push({ grupo: p.grupo, n: p.numero_linea, nombre: p.nombre })
    porNombre.set(k, e)
  }
  const out = new Map<string, { otras: number[]; nombre: string }>()
  for (const e of porNombre.values()) {
    if (e.grupos.size < 2 || e.unidades.size !== 1) continue
    const orden = [...e.lineas].sort((a, b) => a.n - b.n)
    for (const g of e.grupos) out.set(g, { otras: orden.filter(l => l.grupo !== g).map(l => l.n), nombre: orden[0].nombre.trim() })
  }
  return out
}

/** Cola (7): lo que dice la tarjeta de una línea que se une con otras (`otras` = sus números, en orden). */
export function textoSeUne(nombre: string, otras: readonly number[]): string {
  const n = nombre.trim()
  if (otras.length === 1) return `La línea ${otras[0]} también propone el producto nuevo «${n}»: al aceptar se crea uno solo y las dos quedan asociadas a él.`
  const lista = `${otras.slice(0, -1).join(', ')} y ${otras[otras.length - 1]}`
  return `Las líneas ${lista} también proponen el producto nuevo «${n}»: al aceptar se crea uno solo y todas quedan asociadas a él.`
}

/**
 * Cola (7): el nombre de los productos nuevos que se unen (mismo local, nombre normalizado y unidad) se deja IGUAL al del
 * primero antes de mandarlos. La base (`inv_lote_aceptar`) reusa el artículo creado en el mismo lote comparando
 * `lower(btrim(nombre))`, sin sacar tildes: «Limón» y «Limon» crearían dos artículos aunque la pantalla diga que se unen.
 */
export function unificarNombresNuevos(items: readonly ItemAceptar[]): ItemAceptar[] {
  const primero = new Map<string, string>()
  return items.map(it => {
    const d = it.decision
    if (d.tipo !== 'nuevo') return it
    const k = JSON.stringify([it.linea.local, normalizar(d.nuevo.nombre), d.nuevo.unidad])
    const ya = primero.get(k)
    if (ya === undefined) { primero.set(k, d.nuevo.nombre); return it }
    return ya === d.nuevo.nombre ? it : { ...it, decision: { ...d, nuevo: { ...d.nuevo, nombre: ya } } }
  })
}

/**
 * Una llamada por grupo (los renglones iguales comparten la decisión: la base los resuelve todos juntos). Un producto
 * nuevo con el mismo nombre (normalizado, por local) Y LA MISMA UNIDAD se crea una sola vez y se reusa; con otra unidad
 * se frena (nunca asocia una línea a un producto de otra unidad con su propio factor). Se frena en el primer error.
 */
export async function aceptarEnFila(items: readonly ItemAceptar[], deps: Deps): Promise<ResultadoFila> {
  const hechos = new Set<string>()
  // nombre (normalizado, por local) → { unidad, id }: se reusa SOLO con la misma unidad; con otra, se frena
  const creados = new Map<string, { unidad: string; id: string }>()
  let hechas = 0
  let nCreados = 0
  for (const it of items) {
    if (hechos.has(it.grupo)) continue
    const d = it.decision
    let r: Res
    if (d.tipo === 'cuenta') {
      r = await deps.resolverLinea(it.linea, 'cuenta', null, null, d.cuenta)
    } else {
      let id = d.tipo === 'producto' ? d.producto_id : null
      if (d.tipo === 'nuevo') {
        const k = JSON.stringify([it.linea.local, normalizar(d.nuevo.nombre)])
        const ya = creados.get(k)
        if (ya && ya.unidad !== d.nuevo.unidad) {
          return { hechas, creados: nCreados, frenoEn: { numero_linea: it.numero_linea,
            error: `«${d.nuevo.nombre.trim()}» ya se creó en esta tanda con otra unidad: elegí otro nombre o el producto a mano.` } }
        }
        id = ya?.id ?? null
        if (!id) {
          const c = await deps.crearProducto({ local: it.linea.local, nombre: d.nuevo.nombre.trim(), unidad: d.nuevo.unidad,
                                               area: d.nuevo.area, categoria: d.nuevo.categoria, cuenta: d.nuevo.cuenta })
          if (!c.ok) return { hechas, creados: nCreados, frenoEn: { numero_linea: it.numero_linea, error: c.error } }
          id = typeof c.data.id === 'string' && c.data.id ? c.data.id : null
          if (!id) return { hechas, creados: nCreados, frenoEn: { numero_linea: it.numero_linea, error: 'La base no devolvió el producto creado.' } }
          nCreados += 1
          creados.set(k, { unidad: d.nuevo.unidad, id })
        }
      }
      r = await deps.resolverLinea(it.linea, 'producto', id, d.factor, null)
    }
    if (!r.ok) return { hechas, creados: nCreados, frenoEn: { numero_linea: it.numero_linea, error: r.error } }
    hechos.add(it.grupo)
    hechas += 1
  }
  return { hechas, creados: nCreados, frenoEn: null }
}

// ── Fotos en costos (D4/D5, ronda 2) ───────────────────────────────────────────────────────────────────────────────
export const DIAS_FOTOS = 45
const diasAntes = (fecha: string, hoy: string) => Math.round((Date.parse(`${hoy}T00:00:00Z`) - Date.parse(`${fecha}T00:00:00Z`)) / 86400000)
/**
 * Lo que `inv_cola` (con la 209) ofrece en `fotos`, filtrado en el cliente: SOLO «recibo sin FE» (proveedor marcado que
 * no emite FE). `recientes` = de los últimos 45 días (hoy CR de la base incluido); `anteriores` = más viejas o sin fecha
 * legible (detrás de «Ver anteriores»). Las «falta FE» no se confirman acá (`esperanFe` solo las cuenta).
 */
export function fotosDeCostos<T extends { estado: string; fecha: string | null }>(fotos: readonly T[], hoy: string | null) {
  const recientes: T[] = []
  const anteriores: T[] = []
  let esperanFe = 0
  for (const f of fotos) {
    if (f.estado !== 'recibo_sin_fe') { esperanFe += 1; continue }
    const fecha = f.fecha && /^\d{4}-\d{2}-\d{2}/.test(f.fecha) ? f.fecha.slice(0, 10) : null
    const d = fecha && hoy ? diasAntes(fecha, hoy) : null
    if (d !== null && Number.isFinite(d) && d < DIAS_FOTOS) recientes.push(f)
    else anteriores.push(f)
  }
  return { recientes, anteriores, esperanFe }
}

// ── «Es gasto o equipo → a una cuenta» (9-dic; D3 del dueño: gasto = el documento ENTERO a una cuenta) ───────────────
/** Las cuentas a las que puede ir un documento de gasto: activas y que no son costo de ventas (comida y bebida se inventarían). */
export function cuentasDeGasto<T extends { id: string; tipo: string }>(cuentas: readonly T[]): T[] {
  return cuentas.filter(c => c.tipo !== 'costo_ventas')
}
/** Quién puede «recordar para este proveedor» (fe_emisor_gasto_confirmar, 217): owner y contador; el manager, no (42501). */
export const puedeRecordarGasto = (rol: string | null | undefined) => rol === 'owner' || rol === 'contador'
/**
 * Toda la factura a UNA cuenta: un ítem «cuenta» por cada grupo PENDIENTE (los renglones iguales comparten decisión), en
 * el orden de la factura. Lo ya asociado (✓) no se toca: `yaAsociadas` lo cuenta para decirlo. Va por el mismo lote que
 * «Aceptar las N sugeridas» (229: una transacción, con «Deshacer»). Sin cuenta, nada.
 */
export function itemsGastoFactura(f: Pick<Factura, 'renglones'>, cuenta: string): { items: ItemAceptar[]; yaAsociadas: number } {
  const items: ItemAceptar[] = []
  const vistos = new Set<string>()
  let yaAsociadas = 0
  for (const r of f.renglones) {
    if (!r.pendiente) { yaAsociadas += 1; continue }
    if (!cuenta || vistos.has(r.grupo)) continue
    vistos.add(r.grupo)
    items.push({ grupo: r.grupo, numero_linea: r.numero_linea, decision: { tipo: 'cuenta', cuenta },
      linea: { local: r.location_id, proveedor: r.proveedor, codigo: r.codigo, cabys: r.cabys, detalle: r.detalle, unidad: r.unidad_llave } })
  }
  return { items, yaAsociadas }
}
