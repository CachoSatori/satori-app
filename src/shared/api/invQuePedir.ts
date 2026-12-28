// «Qué pedir» (mig 310). Dos rpc: `inv_que_pedir` (solo lectura: lista de proveedores o el pedido de uno) y
// `inv_que_pedir_dias` (días de pedido y demora). La base decide rol y local (42501) y hace toda la cuenta. Nada de esto
// guarda ni manda un pedido. Contrato: invQuePedir.contrato310.test.ts (lee la migración).
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { misLocales } from './invConteo'
import { todayCR } from '../utils'
import { clasificarError } from '../../modules/inventario/conteo/colaConteo'
import { deHoy, parsearLista, parsearPedido, textoErrorPedido, type ListaPedidos, type Pedido } from '../../modules/inventario/conteo/quePedirLogica'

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

/** Sin días = se saca de «Qué pedir». El Inicio vuelve a leer a quién toca pedirle hoy. */
export async function pedidoDiasGuardar(local: string, proveedor: string, dias: number[], demora: number | null): Promise<ResultadoPedido<null>> {
  const r = await leer(() => sb.rpc('inv_que_pedir_dias', { p_local: local, p_supplier: proveedor, p_dias: dias, p_demora: demora }), () => null)
  olvidarPedidosDeHoy()
  return r
}

// ── A quién toca pedirle hoy, para «Para hacer hoy» del Inicio ────────────────────────────────────────────────────────
export interface PedidosDeHoy { local: string; nombreLocal: string; hoy: string; proveedores: { id: string; nombre: string }[] }
const MEMORIA_MS = 5 * 60 * 1000
let memoria: { usuario: string; en: number; datos: PedidosDeHoy[] } | null = null   // en memoria: los nombres no quedan en el equipo
export function olvidarPedidosDeHoy(): void { memoria = null }
/** Lo leído hace menos de 5 minutos por esta persona y para el día de hoy; si no, null. */
export const pedidosDeHoyGuardados = (usuario: string): PedidosDeHoy[] | null =>
  memoria && memoria.usuario === usuario && Date.now() - memoria.en < MEMORIA_MS && memoria.datos.every(x => x.hoy === todayCR()) ? memoria.datos : null
/** Todos los locales de la persona, de a uno. Si uno solo no se pudo leer, falla: nunca «hoy no hay que pedir» por un dato que falta. */
export async function pedidosDeHoy(usuario: string): Promise<PedidosDeHoy[]> {
  const locales = await misLocales()
  if (!locales.ok) throw new Error(locales.error)
  const datos: PedidosDeHoy[] = []
  for (const l of locales.data) {
    const r = await pedidosLista(l.id)
    if (!r.ok) throw new Error(r.error)
    if (!r.data.hoy) throw new Error('la lista de pedidos vino sin fecha')
    datos.push({ local: l.id, nombreLocal: l.nombre, hoy: r.data.hoy, proveedores: deHoy(r.data).map(p => ({ id: p.id, nombre: p.nombre })) })
  }
  memoria = { usuario, en: Date.now(), datos }
  return datos
}
