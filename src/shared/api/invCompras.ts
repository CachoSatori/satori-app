// ── Compras F3-mín (mig 208): línea del proveedor → producto o cuenta, ledger y costo ───────────────────────────────
//
// La base valida rol y local en cada función (42501 si no corresponde) y escribe el ledger. Nada de acá toca la Caja,
// la Bandeja ni las facturas electrónicas. Contrato de campos: invCompras.contrato208.test.ts. Los errores vuelven con
// un texto para la pantalla; nunca se inventa un costo.

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { parsearAvisos, parsearCola, parsearCostos, type AvisoPrecio, type Cola, type Costos } from '../fe/costos'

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

export const getCola = (local: string | null = null): Promise<Resultado<Cola>> =>
  rpc('inv_cola', { p_local: local }, 'No se pudo leer la cola de líneas.', parsearCola)
export const getCostos = (local: string | null = null): Promise<Resultado<Costos>> =>
  rpc('inv_costos', { p_local: local }, 'No se pudieron leer los costos.', parsearCostos)
export const getAvisosPrecio = (local: string | null = null, umbral = 8): Promise<Resultado<AvisoPrecio[]>> =>
  rpc('inv_avisos_precio', { p_local: local, p_umbral: umbral }, 'No se pudieron leer los avisos de precio.', parsearAvisos)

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

export interface FotoAConfirmar { document_id: string; indice: number; item: number }
export function confirmarFoto(f: FotoAConfirmar, destino: 'producto' | 'cuenta', producto: string | null, factor: number | null,
                              cantidad: number | null, costo: number | null, cuenta: string | null, tipoCambio: number | null = null) {
  return rpc('inv_foto_confirmar', {
    p_document_id: f.document_id, p_indice: f.indice, p_item: f.item, p_destino: destino, p_producto: producto, p_factor: factor,
    p_cantidad: cantidad, p_costo: costo, p_cuenta: cuenta, p_tipo_cambio: tipoCambio,
  }, 'No se pudo confirmar la línea de la foto.', resultadoDe)
}
export const confirmarMovimiento = (id: string) =>
  rpc('inv_movimiento_confirmar', { p_id: id }, 'No se pudo confirmar.', resultadoDe)
/** Owner y contador: descartar una compra cuya foto se borró en Caja (queda «reemplazado», no se borra). */
export const descartarMovimiento = (id: string) =>
  rpc('inv_movimiento_descartar', { p_id: id }, 'No se pudo descartar.', resultadoDe)
export const avisoVisto = (movimiento: string) =>
  rpc('inv_aviso_visto', { p_movimiento: movimiento }, 'No se pudo marcar como visto.', resultadoDe)
