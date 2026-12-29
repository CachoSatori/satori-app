// ── Compras F3-mín (mig 208): línea del proveedor → producto o cuenta, ledger y costo ───────────────────────────────
//
// La base valida rol y local en cada función (42501 si no corresponde) y escribe el ledger. Nada de acá toca la Caja,
// la Bandeja ni las facturas electrónicas. Contrato de campos: invCompras.contrato208.test.ts. Los errores vuelven con
// un texto para la pantalla; nunca se inventa un costo.

import type { SupabaseClient } from '@supabase/supabase-js'
import { conForma } from '../fe/formaLectura'
import { supabase } from './supabase'
import { parsearAvisos, parsearCola, parsearCostos, type AvisoPrecio, type Cola, type Costos } from '../fe/costos'
import { armarFacturas, claveGrupo, type CabeceraFe, type Factura, type FilaLinea } from '../fe/porFactura'
import type { EmisorServicio, ReglaCuenta, ReglaProducto } from '../fe/sugerencias'
import type { Asociacion, CompraProducto } from '../fe/productosAsociaciones'
import { dateCR } from '../utils'
import { parsearPendientes, type Pendientes } from '../fe/completarContenido'
import { parsearReasignaciones, parsearVista, type Reasignacion, type VistaReasignar } from '../fe/reasignar'
import { frenoDeVista, parsearDeshacer, parsearLote, type CambiosEdicion, type DatosEditables, type ItemLote, type ResultadoDeshacer, type ResultadoLote } from '../fe/catalogo'

const sb = supabase as unknown as SupabaseClient

export type Resultado<T> = { ok: true; data: T } | { ok: false; error: string }

interface ErrorPg { code?: string; message?: string }
function textoError(e: ErrorPg | null, porDefecto: string): string {
  if (!e) return porDefecto
  if (e.code === '42501') return 'No tenés permiso para esto (o ese local no es tuyo).'
  if (e.code === '22023' && e.message) return e.message   // los motivos los escribe la 208 en español
  return porDefecto
}

async function rpc<T>(fn: string, args: Record<string, unknown>, porDefecto: string, leer: (d: unknown) => T): Promise<Resultado<T>> {
  try {
    const { data, error } = await sb.rpc(fn, args)
    if (error) return { ok: false, error: textoError(error, porDefecto) }
    return { ok: true, data: leer(data) }
  } catch {
    return { ok: false, error: porDefecto }
  }
}
const resultadoDe = (d: unknown) => (d && typeof d === 'object' ? (d as Record<string, unknown>) : {})

export const getCola = (local: string | null = null, exige = false): Promise<Resultado<Cola>> =>
  rpc('inv_cola', { p_local: local }, 'No se pudo leer la cola de líneas.', conForma(exige, { grupos: 'lista', a_confirmar: 'lista', fotos: 'lista' }, parsearCola))
export const getCostos = (local: string | null = null): Promise<Resultado<Costos>> =>
  rpc('inv_costos', { p_local: local }, 'No se pudieron leer los costos.', parsearCostos)
export const getAvisosPrecio = (local: string | null = null, umbral = 8, exige = false): Promise<Resultado<AvisoPrecio[]>> =>
  rpc('inv_avisos_precio', { p_local: local, p_umbral: umbral }, 'No se pudieron leer los avisos de precio.', conForma(exige, { avisos: 'lista' }, parsearAvisos))

/** Aplica lo aprendido a las facturas nuevas (idempotente: correrlo N veces no suma nada). */
export const sincronizarCompras = (local: string | null = null) =>
  rpc('inv_compras_sincronizar', { p_local: local }, 'No se pudo actualizar.', resultadoDe)

export interface LineaAResolver { local: string; proveedor: string; codigo: string | null; cabys: string | null; detalle: string | null; unidad: string }
/** Asocia la llave (proveedor + código + unidad) a un producto con factor, o a una cuenta. Resuelve también las pasadas. */
export function resolverLinea(l: LineaAResolver, destino: 'producto' | 'cuenta', producto: string | null, factor: number | null, cuenta: string | null) {
  return rpc('inv_linea_resolver', {
    p_local: l.local, p_proveedor: l.proveedor, p_codigo: l.codigo, p_cabys: l.cabys, p_detalle: l.detalle, p_unidad: l.unidad,
    p_destino: destino, p_producto: producto, p_factor: factor, p_cuenta: cuenta,
  }, 'No se pudo guardar la asociación.', resultadoDe)
}

export interface ProductoNuevo { local: string; nombre: string; unidad: string; area: string; categoria: string; cuenta: string }
export const crearProducto = (p: ProductoNuevo) =>
  rpc('inv_producto_crear', { p_local: p.local, p_nombre: p.nombre, p_unidad: p.unidad, p_area: p.area, p_categoria: p.categoria, p_cuenta: p.cuenta },
      'No se pudo crear el producto.', resultadoDe)
export const activarProducto = (id: string, activo: boolean) =>
  rpc('inv_producto_activo', { p_id: id, p_activo: activo }, 'No se pudo cambiar el producto.', resultadoDe)
/** Owner y contador: costo a mano (₡ sin IVA por unidad del producto). null lo quita. */
export const costoManual = (id: string, costo: number | null) =>
  rpc('inv_producto_costo_manual', { p_id: id, p_costo: costo }, 'No se pudo guardar el costo.', resultadoDe)

// ── Mig 224 (hallazgo 291): pasar un artículo a otro y desactivarlo; deshacer exacto. Owner y contador (42501 si no). ──
/** Solo dice qué pasaría (no toca nada). */
export const verReasignar = (origen: string, destino: string): Promise<Resultado<VistaReasignar>> =>
  rpc('inv_producto_reasignar', { p_origen: origen, p_destino: destino, p_aplicar: false, p_nota: null, p_confirmar_contenido: false },
      'No se pudo calcular qué pasaría.', d => ({ ...parsearVista(d), freno: frenoDeVista(d) }))
/** Pasa las asociaciones vigentes del origen al destino (mismo factor), lo desactiva y recalcula las compras.
 *  Con contenidos distintos (D-291-4) la base frena salvo `confirmarContenido` con nota de 3 a 500 caracteres. */
export const reasignarProducto = (origen: string, destino: string, nota: string | null, confirmarContenido = false) =>
  rpc('inv_producto_reasignar', { p_origen: origen, p_destino: destino, p_aplicar: true, p_nota: nota && nota.trim() ? nota.trim() : null,
                                  p_confirmar_contenido: confirmarContenido },
      'No se pudo pasar el artículo.', resultadoDe)
/** Vuelve exacto lo que hizo una reasignación (la base frena si alguna asociación cambió después). */
export const deshacerReasignacion = (id: string, nota: string) =>
  rpc('inv_producto_reasignacion_deshacer', { p_id: id, p_nota: nota.trim() }, 'No se pudo deshacer.', resultadoDe)
/** Reasignaciones donde el artículo es origen o destino, la más nueva primero (RLS: owner, contador; manager su local). */
export async function getReasignaciones(productoId: string): Promise<Resultado<Reasignacion[]>> {
  const error = 'No se pudo leer el historial de reasignaciones.'
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(productoId)) return { ok: false, error }
  try {
    const { data, error: e } = await sb.from('inv_producto_reasignacion')
      .select('id, origen_id, destino_id, en, rol, vigente, deshecho_en, reglas_nuevas, nota')
      .or(`origen_id.eq.${productoId},destino_id.eq.${productoId}`).order('en', { ascending: false }).order('id').limit(50)
    if (e) return { ok: false, error }
    return { ok: true, data: parsearReasignaciones((data ?? []) as Record<string, unknown>[]) }
  } catch {
    return { ok: false, error }
  }
}

// ── Mig 229 (ítem 42): editar artículo, aceptar en lote con deshacer. La base valida rol y local (42501 / 22023). ──
/** Owner y contador: nombre, área, categoría e inventariable (null = no cambia). Deja fila en la bitácora de ediciones. */
export const editarProducto = (id: string, c: CambiosEdicion, nota: string | null) =>
  rpc('inv_producto_editar', { p_id: id, p_nombre: c.nombre, p_area: c.area, p_categoria: c.categoria, p_inventariable: c.inventariable,
                               p_nota: nota && nota.trim() ? nota.trim() : null },
      'No se pudo guardar el artículo.', resultadoDe)
/** Lo editable de un artículo, tal como está hoy (RLS de inv_productos). */
export async function getEditable(id: string): Promise<Resultado<DatosEditables>> {
  const error = 'No se pudo leer el artículo.'
  try {
    const { data, error: e } = await sb.from('inv_productos').select('nombre, area, categoria, inventariable').eq('id', id).maybeSingle()
    if (e || !data) return { ok: false, error }
    const d = data as Record<string, unknown>
    return { ok: true, data: { nombre: String(d.nombre ?? ''), area: String(d.area ?? ''), categoria: String(d.categoria ?? ''),
                               inventariable: d.inventariable !== false } }
  } catch {
    return { ok: false, error }
  }
}
/** Texto cuando la base todavía no tiene la 229 (la pantalla vuelve a aceptar en fila, como antes, sin «Deshacer»). */
export const LOTE_NO_DISPONIBLE = 'inv_lote_aceptar no está en esta base'
/** «Aceptar las N sugeridas» en UNA transacción: o entran todas o ninguna. `op` igual en un reintento = no duplica. */
export async function aceptarLote(local: string, items: readonly ItemLote[], op: string): Promise<Resultado<ResultadoLote>> {
  const porDefecto = 'No se pudo aceptar: no se guardó nada. Probá de nuevo.'
  try {
    const { data, error } = await sb.rpc('inv_lote_aceptar', { p_local: local, p_items: items, p_op: op })
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883') return { ok: false, error: LOTE_NO_DISPONIBLE }
      return { ok: false, error: textoError(error, porDefecto) }
    }
    return { ok: true, data: parsearLote(data) }
  } catch {
    return { ok: false, error: porDefecto }
  }
}
/** Un solo «Deshacer» del lote: vuelve exacto lo que no se cambió después; lo cambiado después no se pisa (la base lo dice). */
export const deshacerLote = (id: string, nota: string | null = null): Promise<Resultado<ResultadoDeshacer>> =>
  rpc('inv_lote_deshacer', { p_id: id, p_nota: nota && nota.trim() ? nota.trim() : null }, 'No se pudo deshacer el lote.', parsearDeshacer)

// ── Mig 222 (contenido por unidad, pieza 4): «Completar contenido». La base valida rol, local y D6-bis (42501 / 22023). ──
/** Artículos de conteo ACTIVOS sin contenido, con sus líneas de FE de 90 días (owner, contador; manager su local). */
export const getContenidoPendientes = (local: string | null = null, exige = false): Promise<Resultado<Pendientes>> =>
  rpc('inv_contenido_pendientes', { p_local: local }, 'No se pudo leer la lista de contenido.', conForma(exige, { productos: 'lista' }, parsearPendientes))
/** Completa (o corrige / quita, owner y contador) el contenido de un artículo; deja la fila en la bitácora de la 222.
 *  base y contenido null + origen null: lo vuelve a vacío (deshacer). origen «no_aplica»: «No va en recetas». */
export const guardarContenido = (id: string, base: string | null, contenido: number | null, origen: string | null, lectura: string | null = null) =>
  rpc('inv_producto_contenido', { p_id: id, p_base: base, p_contenido: contenido, p_origen: origen, p_lectura: lectura },
      'No se pudo guardar el contenido.', resultadoDe)

export interface FotoAConfirmar { document_id: string; indice: number; item: number }
export function confirmarFoto(f: FotoAConfirmar, destino: 'producto' | 'cuenta', producto: string | null, factor: number | null,
                              cantidad: number | null, costo: number | null, cuenta: string | null, tipoCambio: number | null = null) {
  return rpc('inv_foto_confirmar', {
    p_document_id: f.document_id, p_indice: f.indice, p_item: f.item, p_destino: destino, p_producto: producto, p_factor: factor,
    p_cantidad: cantidad, p_costo: costo, p_cuenta: cuenta, p_tipo_cambio: tipoCambio,
  }, 'No se pudo confirmar la línea de la foto.', resultadoDe)
}
// ── Mig 262: regla por proveedor para las fotos («Todo lo de este proveedor va a…») ──────────────────────────────
/** destino: el id de una cuenta de gasto, o 'no_compra' (planilla). Resuelve YA las líneas pendientes del proveedor. */
export function crearReglaFoto(local: string, proveedor: string, destino: string, nota: string | null = null) {
  const noCompra = destino === 'no_compra'
  return rpc('inv_foto_regla_crear', {
    p_local: local, p_proveedor: proveedor, p_destino: noCompra ? 'no_compra' : 'cuenta', p_cuenta: noCompra ? null : destino, p_nota: nota,
  }, 'No se pudo guardar la regla del proveedor.', resultadoDe)
}
/** Deshace la regla: sus líneas vuelven a la cola. */
export const quitarReglaFoto = (id: string, nota: string | null = null) =>
  rpc('inv_foto_regla_quitar', { p_id: id, p_nota: nota }, 'No se pudo deshacer la regla.', resultadoDe)
/** Aplica las reglas a las fotos que llegaron después (idempotente). Base sin la 262: no hace nada (ok, 0 líneas). */
export async function aplicarReglasFoto(local: string | null = null): Promise<Resultado<Record<string, unknown>>> {
  try {
    const { data, error } = await sb.rpc('inv_foto_reglas_aplicar', { p_local: local })
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883') return { ok: true, data: { lineas: 0 } }
      return { ok: false, error: textoError(error, 'No se pudieron aplicar las reglas de proveedor a las fotos nuevas.') }
    }
    return { ok: true, data: resultadoDe(data) }
  } catch {
    return { ok: false, error: 'No se pudieron aplicar las reglas de proveedor a las fotos nuevas.' }
  }
}

/**
 * Contenido por unidad, pieza 2 (D10): «Asociar igual» deja una fila en la bitácora de la migración que la crea (222;
 * la spec la llamaba 219) con `inv_asociar_igual_registrar`. Mientras no esté aplicada la función no existe: se detecta
 * por el error (PGRST202 / 42883) y no se vuelve a llamar por `REPROBAR_ASOCIAR_IGUAL_MS` (o hasta
 * `reintentarAsociarIgual()`, que la pantalla llama al recargar sus datos).
 * Grok 326 (mig 228): la base verifica que la línea esté asociada a ese artículo y es idempotente (misma línea, artículo
 * y aviso → «ya_estaba»), así que un error pasajero (red, 40001, 5xx) se reintenta UNA vez, corto. 42501 y 22023 no se
 * reintentan (no cambian). Si al final no quedó, devuelve `fallo: true` para que la pantalla lo diga; NUNCA frena la
 * asociación, que ya entró.
 */
/** No está en la 208 (la crea una migración con firma, todavía no escrita): por constante, fuera del contrato de la 208. */
export const FN_ASOCIAR_IGUAL = 'inv_asociar_igual_registrar'
export const REPROBAR_ASOCIAR_IGUAL_MS = 10 * 60 * 1000
/** Espera antes del único reintento. */
export const REINTENTO_ASOCIAR_IGUAL_MS = 600
const ASOCIAR_IGUAL_DEFINITIVOS = ['42501', '22023']
let asociarIgualNoExisteHasta = 0
export async function registrarAsociarIgual(linea: string, producto: string, aviso: 'otro_contenido' | 'nombre' | 'ambos',
                                            ahora: () => number = Date.now,
                                            esperar: (ms: number) => Promise<void> = ms => new Promise(r => setTimeout(r, ms)),
): Promise<{ registrado: boolean; fallo: boolean }> {
  if (ahora() < asociarIgualNoExisteHasta) return { registrado: false, fallo: false }
  let motivo = ''
  for (let intento = 0; intento < 2; intento++) {
    if (intento > 0) await esperar(REINTENTO_ASOCIAR_IGUAL_MS)
    try {
      const { error } = await sb.rpc(FN_ASOCIAR_IGUAL, { p_linea: linea, p_producto: producto, p_aviso: aviso })
      if (!error) return { registrado: true, fallo: false }
      if (error.code === 'PGRST202' || error.code === '42883') {
        asociarIgualNoExisteHasta = ahora() + REPROBAR_ASOCIAR_IGUAL_MS
        return { registrado: false, fallo: false }
      }
      motivo = error.code || 'sin código'
      if (ASOCIAR_IGUAL_DEFINITIVOS.includes(error.code)) break
    } catch {
      motivo = 'red'
    }
  }
  console.warn(`[compras-diag] «Asociar igual» no quedó anotado (${motivo})`)
  return { registrado: false, fallo: true }
}
/** Vuelve a probar si la función existe (al recargar los datos de la pantalla). */
export const reintentarAsociarIgual = () => { asociarIgualNoExisteHasta = 0 }

export const confirmarMovimiento = (id: string) =>
  rpc('inv_movimiento_confirmar', { p_id: id }, 'No se pudo confirmar.', resultadoDe)
/** Mig 242: «Factor solo para esta compra» (owner, contador y el manager de su local). La compra «a confirmar» se rearma
 *  con ese factor y cuenta; la regla sigue igual para las demás. La base guarda quién, cuándo y los dos factores. */
export const factorSoloCompra = (id: string, factor: number, nota: string | null = null) =>
  rpc('inv_movimiento_factor_compra', { p_id: id, p_factor: factor, p_nota: nota && nota.trim() ? nota.trim() : null },
      'No se pudo corregir esta compra.', resultadoDe)
/** Mig 242: «Es producto, está bien» (owner y contador): la regla sale de «Servicios asociados a un producto», con rastro. */
export const servicioProductoRevisado = (regla: string, nota: string | null = null) =>
  rpc('inv_servicio_producto_revisar', { p_regla: regla, p_nota: nota && nota.trim() ? nota.trim() : null },
      'No se pudo guardar.', resultadoDe)
/** Owner y contador: descartar una compra cuya foto se borró en Caja (queda «reemplazado», no se borra). */
export const descartarMovimiento = (id: string) =>
  rpc('inv_movimiento_descartar', { p_id: id }, 'No se pudo descartar.', resultadoDe)
export const avisoVisto = (movimiento: string) =>
  rpc('inv_aviso_visto', { p_movimiento: movimiento }, 'No se pudo marcar como visto.', resultadoDe)

// ── v2 Fase 0 (spec SPEC-lineas-y-costos-v2 §3, sin migración): la factura se dibuja desde los datos ─────────────────
// Lee `fe_comprobantes_pl` (lo que cuenta para el P&L, con el local efectivo), `fe_comprobantes` (emisor y consecutivo),
// `fe_lineas` y las reglas vigentes de la 208, TODO por RLS (199/207/208: owner y contador todo; manager su local; el
// resto, nada). No abre Storage. Solo las facturas de proveedores con algo pendiente en la cola.

export const PAGINA_FACTURAS = 200
export const MAX_PAGINAS = 5
const TROZO = 40
/** Filas por pedido a PostgREST (su tope por defecto es 1000): se pide de a esto hasta que vuelva menos. */
export const FILAS_POR_PEDIDO = 1000
export const MAX_PEDIDOS = 50

type Pedido = PromiseLike<{ data: unknown[] | null; error: unknown }>
/**
 * Lee TODAS las filas de una consulta, de a FILAS_POR_PEDIDO (ronda 2, hallazgo 6: una factura de 30+ líneas con el
 * histórico se cortaba sin aviso). `armar(desde, hasta)` arma la misma consulta con su `.range`. Error o tope → null.
 */
export async function leerTodo(armar: (desde: number, hasta: number) => Pedido): Promise<Record<string, unknown>[] | null> {
  const filas: Record<string, unknown>[] = []
  for (let i = 0; i < MAX_PEDIDOS; i += 1) {
    const r = await armar(i * FILAS_POR_PEDIDO, (i + 1) * FILAS_POR_PEDIDO - 1)
    if (r.error) return null
    const d = (r.data ?? []) as Record<string, unknown>[]
    filas.push(...d)
    if (d.length < FILAS_POR_PEDIDO) return filas
  }
  return null   // más de MAX_PEDIDOS × FILAS_POR_PEDIDO: se avisa en vez de mostrar algo cortado
}
const n = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
const t = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)

export interface DatosFacturas {
  facturas: Factura[]
  reglas: ReglaProducto[]
  reglasCuenta: ReglaCuenta[]
  /** 211: proveedores de servicios decididos (vigentes), para el 💡 y el «ya tiene cuenta del proveedor» */
  emisores: EmisorServicio[]
  /** grupos pendientes de la cola que no aparecieron en las facturas leídas (más de MAX_PAGINAS páginas) */
  sinFactura: number
}

async function paginaCabeceras(provs: string[], desde: number, corte: string) {
  // mig 214 (ronda 2): solo lo emitido desde el corte; sin fecha de emisión entra y se mira su llegada en armarFacturas
  return sb.from('fe_comprobantes_pl')
    .select('id, location_id, clave, tipo, fecha_emision, emisor_cedula, moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante')
    .in('emisor_cedula', provs)
    .or(`fecha_emision.gte.${corte},fecha_emision.is.null`)
    .order('fecha_emision', { ascending: false }).order('clave', { ascending: true })
    .range(desde, desde + PAGINA_FACTURAS - 1)
}

/**
 * Facturas con algo pendiente, más nueva primero. Lee de a PAGINA_FACTURAS comprobantes de los proveedores con grupos
 * pendientes hasta cubrir todos los grupos (o MAX_PAGINAS páginas: lo que falte se cuenta en `sinFactura`).
 */
export async function getFacturasPorAsociar(pendientes: readonly { location_id: string; proveedor: string; llave: string }[],
                                           historicos: readonly { location_id: string; proveedor: string; llave: string }[] = []): Promise<Resultado<DatosFacturas>> {
  const error = 'No se pudieron leer las facturas.'
  try {
    const [rp, rc, re, rk] = await Promise.all([
      leerTodo((a, b) => sb.from('inv_linea_producto').select('location_id, proveedor, llave, codigo_comercial, cabys, unidad, producto_id, factor')
        .eq('vigente', true).order('id').range(a, b)),
      leerTodo((a, b) => sb.from('fe_linea_cuenta').select('location_id, proveedor, llave, cuenta_pl, creado_en').eq('vigente', true).order('id').range(a, b)),
      // 211: si la tabla todavía no existe (base vieja), sigue sin ella: solo se pierde el texto «cuenta del proveedor»
      leerTodo((a, b) => sb.from('fe_emisor_servicio').select('location_id, cedula, es_servicio, cuenta_pl').eq('vigente', true).order('id').range(a, b)),
      // mig 214 (ronda 2): el corte FE, de la base (nunca escrito acá)
      sb.rpc('fe_corte_historico'),
    ])
    const corteMs = typeof rk.data === 'string' ? Date.parse(rk.data) : NaN
    if (!rp || !rc || rk.error || !Number.isFinite(corteMs)) return { ok: false, error }
    const corte = new Date(corteMs).toISOString()
    const emisores: EmisorServicio[] = (re ?? []).map(r => ({
      location_id: String(r.location_id), cedula: String(r.cedula), es_servicio: r.es_servicio === true, cuenta_pl: t(r.cuenta_pl),
    }))
    const reglas: ReglaProducto[] = rp.map(r => ({
      location_id: String(r.location_id), proveedor: String(r.proveedor), llave: String(r.llave), codigo_comercial: t(r.codigo_comercial),
      cabys: t(r.cabys), unidad: String(r.unidad), producto_id: String(r.producto_id), factor: Number(r.factor),
    }))
    const reglasCuenta: ReglaCuenta[] = rc.map(r => ({
      location_id: String(r.location_id), proveedor: String(r.proveedor), llave: String(r.llave), cuenta_pl: String(r.cuenta_pl),
      creado_en: String(r.creado_en),
    }))
    const grupos = new Set(pendientes.map(g => claveGrupo(g.location_id, g.proveedor, g.llave)))
    // mig 214: los de antes del corte no traen facturas, pero dentro de una que entra siguen pendientes
    const historicosSet = new Set(historicos.map(g => claveGrupo(g.location_id, g.proveedor, g.llave)))
    const provs = [...new Set(pendientes.map(g => g.proveedor))].filter(Boolean)
    const facturas: Factura[] = []
    const cubiertos = new Set<string>()
    for (let pag = 0; provs.length && pag < MAX_PAGINAS && cubiertos.size < grupos.size; pag += 1) {
      const cab = await paginaCabeceras(provs, pag * PAGINA_FACTURAS, corte)
      if (cab.error) return { ok: false, error }
      const filas = (cab.data ?? []) as Record<string, unknown>[]
      const ids = filas.map(c => String(c.id))
      const extra = new Map<string, Record<string, unknown>>()
      const lineas: FilaLinea[] = []
      for (let i = 0; i < ids.length; i += TROZO) {
        const trozo = ids.slice(i, i + TROZO)
        const [e, l] = await Promise.all([
          sb.from('fe_comprobantes').select('id, consecutivo, emisor_nombre, emisor_nombre_comercial, total_descuentos, recibido_en').in('id', trozo),
          leerTodo((a, b) => sb.from('fe_lineas').select('comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, unidad_comercial, '
            + 'precio_unitario, monto_total, descuento, subtotal, impuesto_tarifa, impuesto_monto, total_linea')
            .in('comprobante_id', trozo).order('comprobante_id').order('numero_linea').range(a, b) as unknown as Pedido),
        ])
        if (e.error || !l) return { ok: false, error: 'No se pudieron leer todas las líneas de las facturas: no se muestra una factura incompleta.' }
        for (const x of (e.data ?? []) as Record<string, unknown>[]) extra.set(String(x.id), x)
        for (const x of l) {
          lineas.push({
            comprobante_id: String(x.comprobante_id), numero_linea: Number(x.numero_linea), cabys: t(x.cabys), codigo_comercial: t(x.codigo_comercial),
            detalle: t(x.detalle), cantidad: n(x.cantidad), unidad: t(x.unidad), unidad_comercial: t(x.unidad_comercial),
            precio_unitario: n(x.precio_unitario), monto_total: n(x.monto_total), descuento: n(x.descuento), subtotal: n(x.subtotal),
            impuesto_tarifa: n(x.impuesto_tarifa), impuesto_monto: n(x.impuesto_monto), total_linea: n(x.total_linea),
          })
        }
      }
      const cabeceras: CabeceraFe[] = filas.map(c => {
        const x = extra.get(String(c.id)) ?? {}
        const f = t(c.fecha_emision)
        return {
          id: String(c.id), location_id: String(c.location_id), clave: String(c.clave), tipo: String(c.tipo),
          fecha: f ? dateCR(f) || null : null, proveedor: String(c.emisor_cedula), emisor_nombre: t(x.emisor_nombre_comercial) ?? t(x.emisor_nombre),
          consecutivo: t(x.consecutivo), moneda: t(c.moneda) ?? 'CRC', tipo_cambio: n(c.tipo_cambio), total_venta_neta: n(c.total_venta_neta),
          total_descuentos: n(x.total_descuentos), total_impuesto: n(c.total_impuesto), total_comprobante: n(c.total_comprobante),
          emitida: f ?? t(x.recibido_en),
        }
      })
      for (const f of armarFacturas(cabeceras, lineas, grupos, historicosSet, corte)) {
        facturas.push(f)
        for (const r of f.renglones) if (grupos.has(r.grupo)) cubiertos.add(r.grupo)
      }
      if (filas.length < PAGINA_FACTURAS) break
    }
    return { ok: true, data: { facturas, reglas, reglasCuenta, emisores, sinFactura: grupos.size - cubiertos.size } }
  } catch {
    return { ok: false, error }
  }
}

// ── «Productos» (sin migración): asociaciones vigentes y compras de UN producto, por RLS ──────────────────────────────
// inv_linea_producto e inv_movimientos: owner y contador todo; manager solo su local (puede_ver_local); el resto, nada
// (políticas de la 208). Se lee al abrir un producto, nunca todo el catálogo junto. La corrección va por resolverLinea.

/** Compras que se muestran al abrir un producto (las más nuevas). */
export const COMPRAS_POR_PRODUCTO = 20

export interface DetalleProducto {
  asociaciones: Asociacion[]
  compras: CompraProducto[]
  /** regla → compras que cuentan hoy (no reemplazadas): la N de la confirmación */
  comprasPorRegla: Map<string, number>
  /** cédula → nombre del emisor (de las compras ya registradas) */
  nombreProveedor: Map<string, string>
}

export async function getDetalleProducto(productoId: string): Promise<Resultado<DetalleProducto>> {
  const error = 'No se pudieron leer las asociaciones del producto.'
  try {
    const [ra, rc] = await Promise.all([
      leerTodo((a, b) => sb.from('inv_linea_producto')
        .select('id, location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor, creado_en, creado_rol')
        .eq('producto_id', productoId).eq('vigente', true).order('creado_en', { ascending: false }).order('id').range(a, b)),
      sb.from('inv_movimientos')
        .select('id, fecha, proveedor, proveedor_nombre, cantidad, cantidad_original, unidad_original, costo_crc, factor_usado, estado, regla_id, origen, tipo, motivo_estado')
        .eq('producto_id', productoId).order('fecha', { ascending: false }).order('creado_en', { ascending: false }).order('id')
        .limit(COMPRAS_POR_PRODUCTO),
    ])
    if (!ra || rc.error) return { ok: false, error }
    const asociaciones: Asociacion[] = ra.map(r => ({
      id: String(r.id), location_id: String(r.location_id), proveedor: String(r.proveedor), llave: String(r.llave),
      codigo_comercial: t(r.codigo_comercial), cabys: t(r.cabys), detalle_norm: t(r.detalle_norm), unidad: String(r.unidad),
      producto_id: String(r.producto_id), factor: Number(r.factor), creado_en: String(r.creado_en), creado_rol: String(r.creado_rol),
    }))
    const compras: CompraProducto[] = ((rc.data ?? []) as Record<string, unknown>[]).map(r => ({
      id: String(r.id), fecha: String(r.fecha), proveedor: String(r.proveedor), proveedor_nombre: t(r.proveedor_nombre),
      cantidad: Number(r.cantidad), cantidad_original: n(r.cantidad_original), unidad_original: t(r.unidad_original),
      costo_crc: n(r.costo_crc), factor_usado: Number(r.factor_usado), estado: String(r.estado), regla_id: t(r.regla_id), origen: String(r.origen),
      tipo: t(r.tipo) ?? 'compra', motivo_estado: t(r.motivo_estado),   // 212
    }))
    const comprasPorRegla = new Map<string, number>()
    const nombreProveedor = new Map<string, string>()
    for (const c of compras) if (c.proveedor_nombre && !nombreProveedor.has(c.proveedor)) nombreProveedor.set(c.proveedor, c.proveedor_nombre)
    const ids = asociaciones.map(a => a.id)
    for (let i = 0; i < ids.length; i += TROZO) {
      const trozo = ids.slice(i, i + TROZO)
      const m = await leerTodo((a, b) => sb.from('inv_movimientos').select('regla_id, proveedor, proveedor_nombre')
        .in('regla_id', trozo).neq('estado', 'reemplazado').order('id').range(a, b))
      if (!m) return { ok: false, error }
      for (const x of m) {
        const k = String(x.regla_id)
        comprasPorRegla.set(k, (comprasPorRegla.get(k) ?? 0) + 1)
        const nom = t(x.proveedor_nombre)
        if (nom && !nombreProveedor.has(String(x.proveedor))) nombreProveedor.set(String(x.proveedor), nom)
      }
    }
    return { ok: true, data: { asociaciones, compras, comprasPorRegla, nombreProveedor } }
  } catch {
    return { ok: false, error }
  }
}
