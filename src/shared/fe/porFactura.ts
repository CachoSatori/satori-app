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

/** Facturas con algo pendiente, más nueva primero (desempate fijo por clave, R06); renglones en su orden. */
export function armarFacturas(cabeceras: readonly CabeceraFe[], lineas: readonly FilaLinea[], gruposPendientes: ReadonlySet<string>): Factura[] {
  const porComp = new Map<string, FilaLinea[]>()
  for (const l of lineas) porComp.set(l.comprobante_id, [...(porComp.get(l.comprobante_id) ?? []), l])
  const out: Factura[] = []
  for (const c of cabeceras) {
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
        pendiente: gruposPendientes.has(grupo),
      }
    })
    const pendientes = renglones.filter(r => r.pendiente).length
    if (pendientes > 0) out.push({ ...c, renglones, pendientes })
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
export interface ResultadoFila { hechas: number; frenoEn: { numero_linea: number; error: string } | null }

/**
 * Una llamada por grupo (los renglones iguales comparten la decisión: la base los resuelve todos juntos). Un producto
 * nuevo con el mismo nombre (normalizado, por local) se crea una sola vez y se reusa. Se frena en el primer error.
 */
export async function aceptarEnFila(items: readonly ItemAceptar[], deps: Deps): Promise<ResultadoFila> {
  const hechos = new Set<string>()
  const creados = new Map<string, string>()
  let hechas = 0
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
        id = creados.get(k) ?? null
        if (!id) {
          const c = await deps.crearProducto({ local: it.linea.local, nombre: d.nuevo.nombre.trim(), unidad: d.nuevo.unidad,
                                               area: d.nuevo.area, categoria: d.nuevo.categoria, cuenta: d.nuevo.cuenta })
          if (!c.ok) return { hechas, frenoEn: { numero_linea: it.numero_linea, error: c.error } }
          id = typeof c.data.id === 'string' && c.data.id ? c.data.id : null
          if (!id) return { hechas, frenoEn: { numero_linea: it.numero_linea, error: 'La base no devolvió el producto creado.' } }
          creados.set(k, id)
        }
      }
      r = await deps.resolverLinea(it.linea, 'producto', id, d.factor, null)
    }
    if (!r.ok) return { hechas, frenoEn: { numero_linea: it.numero_linea, error: r.error } }
    hechos.add(it.grupo)
    hechas += 1
  }
  return { hechas, frenoEn: null }
}
