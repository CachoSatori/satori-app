// «Qué pedir» (mig 310). Dos rpc: `inv_que_pedir` (solo lectura: lista de proveedores o el pedido de uno) y
// `inv_que_pedir_dias` (días de pedido y demora). La base decide rol y local (42501) y hace toda la cuenta. Nada de esto
// guarda ni manda un pedido. Contrato: invQuePedir.contrato310.test.ts (lee la migración).
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { clasificarError } from '../../modules/inventario/conteo/colaConteo'
import { parsearLista, parsearPedido, textoErrorPedido, type ListaPedidos, type Pedido } from '../../modules/inventario/conteo/quePedirLogica'

const sb = supabase as unknown as SupabaseClient
const SIN_SENAL = 'Sin señal: probá de nuevo en un rato.'
export type ResultadoPedido<T> = { ok: true; data: T } | { ok: false; error: string }

async function leer<T>(pedido: () => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>, f: (d: unknown) => T): Promise<ResultadoPedido<T>> {
  try {
    const { data, error } = await pedido()
    if (error) return { ok: false, error: clasificarError(error).tipo === 'red' ? SIN_SENAL : textoErrorPedido(error.code, error.message ?? '') }
    return { ok: true, data: f(data) }
  } catch { return { ok: false, error: SIN_SENAL } }
}

export const pedidosLista = (local: string): Promise<ResultadoPedido<ListaPedidos>> =>
  leer(() => sb.rpc('inv_que_pedir', { p_local: local, p_supplier: null, p_hay: {} }), parsearLista)

/** `hay`: {producto_id: cuánto hay, en la unidad del producto}. Viaja para la cuenta; la base no lo guarda. */
export const pedidoLeer = (local: string, proveedor: string, hay: Record<string, number>): Promise<ResultadoPedido<Pedido>> =>
  leer(() => sb.rpc('inv_que_pedir', { p_local: local, p_supplier: proveedor, p_hay: hay }), parsearPedido)

/** Sin días = se saca de «Qué pedir». */
export const pedidoDiasGuardar = (local: string, proveedor: string, dias: number[], demora: number | null): Promise<ResultadoPedido<null>> =>
  leer(() => sb.rpc('inv_que_pedir_dias', { p_local: local, p_supplier: proveedor, p_dias: dias, p_demora: demora }), () => null)
