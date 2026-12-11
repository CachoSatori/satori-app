// ── Inventario C2 (mig 244): conteo físico de Barra y Cocina — configuración, aparatos y envíos ──────────────────────
//
// La base valida rol, local y área en cada función (42501 si no corresponde); acá no se decide ningún permiso.
// Contrato de nombres y argumentos: invConteo.contrato244.test.ts (lee la migración).
// Nada de acá lee stock, costo ni proveedor: el catálogo del conteo pasa por `parsearCatalogo` (lista blanca) y la
// lectura de productos para armar un lugar pide SOLO id, nombre, unidad y área.

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import {
  esArea, parsearCatalogo, type Area, type CatalogoConteo, type EnvioConteo,
} from '../../modules/inventario/conteo/conteoLogica'
import { clasificarError, type AConfirmar, type ResultadoEnvio } from '../../modules/inventario/conteo/colaConteo'

const sb = supabase as unknown as SupabaseClient

export type Resultado<T> = { ok: true; data: T } | { ok: false; error: string; code?: string; red?: boolean }

interface ErrorPg { code?: string; message?: string }
function textoError(e: ErrorPg, porDefecto: string): string {
  // Los motivos de la 244 están escritos en español para la pantalla (42501, 22023, P0001, 23505).
  if (e.message && ['42501', '22023', 'P0001', '23505'].includes(e.code ?? '')) {
    return e.message.charAt(0).toUpperCase() + e.message.slice(1) + (/[.:!?]$/.test(e.message) ? '' : '.')
  }
  if (e.code === '42501') return 'No tenés permiso para esto.'
  return porDefecto
}

async function rpc<T>(fn: string, args: Record<string, unknown>, porDefecto: string, leer: (d: unknown) => T): Promise<Resultado<T>> {
  try {
    const { data, error } = await sb.rpc(fn, args)
    if (error) {
      const red = clasificarError(error).tipo === 'red'
      return { ok: false, error: red ? 'Sin señal: probá de nuevo en un rato.' : textoError(error, porDefecto), code: error.code, red }
    }
    return { ok: true, data: leer(data) }
  } catch {
    return { ok: false, error: 'Sin señal: probá de nuevo en un rato.', red: true }
  }
}

const o = (d: unknown): Record<string, unknown> => (d && typeof d === 'object' && !Array.isArray(d) ? d as Record<string, unknown> : {})
const a = (d: unknown): unknown[] => (Array.isArray(d) ? d : [])
const s = (x: unknown): string => (typeof x === 'string' ? x : '')
const sn = (x: unknown): string | null => (typeof x === 'string' ? x : null)

function catalogoO(d: unknown): CatalogoConteo {
  const c = parsearCatalogo(d)
  if (!c) throw new Error('catálogo ilegible')
  return c
}
async function catalogoRpc(fn: string, args: Record<string, unknown>): Promise<Resultado<CatalogoConteo>> {
  const r = await rpc(fn, args, 'No se pudo leer la lista para contar.', d => d)
  if (!r.ok) return r
  try { return { ok: true, data: catalogoO(r.data) } } catch { return { ok: false, error: 'La lista para contar vino ilegible.' } }
}

const nOnull = (x: unknown): number | null => {
  const n = typeof x === 'number' ? x : x == null ? NaN : Number(x)
  return Number.isFinite(n) ? n : null
}
/** «a_confirmar» de la 247: solo producto, cantidad y la vez pasada de esas líneas. */
function aConfirmar(d: unknown): AConfirmar[] {
  return a(d).map(x => { const r = o(x); return { producto_id: s(r.producto_id), cantidad: nOnull(r.cantidad) ?? NaN,
    fecha: sn(r.fecha), vez_pasada: nOnull(r.vez_pasada) } }).filter(x => x.producto_id && Number.isFinite(x.cantidad))
}

async function enviarRpc(fn: string, args: Record<string, unknown>): Promise<ResultadoEnvio> {
  try {
    const { data, error } = await sb.rpc(fn, args)
    if (error) {
      const c = clasificarError(error)
      return c.tipo === 'rechazo' ? { tipo: 'rechazo', motivo: textoError(error, c.motivo), credencial: c.credencial } : c
    }
    const r = o(data)
    return { tipo: 'ok', repetido: r.repetido === true, tipo_guardado: s(r.tipo), a_confirmar: aConfirmar(r.a_confirmar) }
  } catch {
    return { tipo: 'red' }
  }
}

// ── Contar con sesión ───────────────────────────────────────────────────────────────────────────────────────────────
export const conteoCatalogo = (local: string, area: Area) => catalogoRpc('inv_conteo_catalogo', { p_local: local, p_area: area })
export const conteoEnviar = (local: string, envio: EnvioConteo) => enviarRpc('inv_conteo_enviar', { p_local: local, p_envio: envio })
/** «La vez pasada» con sesión (mig 247): mismo contrato que la del aparato. */
export const conteoVezPasada = (local: string, lugar: string, producto: string, valor: number) =>
  rpc('inv_conteo_vez_pasada', { p_local: local, p_lugar: lugar, p_producto: producto, p_valor: valor },
    'No se pudo ver la vez pasada.', leerVezPasada)

// ── Aparato sin sesión ──────────────────────────────────────────────────────────────────────────────────────────────
export interface Activacion { credencial: string; local: string; areas: Area[]; nombre: string; vence_en: string }
export async function aparatoActivar(codigo: string): Promise<Resultado<Activacion>> {
  const r = await rpc('inv_aparato_activar', { p_codigo: codigo }, 'No se pudo habilitar el aparato.', d => o(d))
  if (!r.ok) return r
  if (r.data.ok !== true) return { ok: false, error: s(r.data.motivo) || 'Código inválido o vencido: pedile uno nuevo al gerente.' }
  const cred = s(r.data.credencial)
  const local = s(r.data.local)
  const areas = a(r.data.areas).filter(esArea)
  if (cred.length < 32 || !local || areas.length === 0) return { ok: false, error: 'La habilitación vino incompleta: pedí otro código.' }
  return { ok: true, data: { credencial: cred, local, areas, nombre: s(r.data.nombre), vence_en: s(r.data.vence_en) } }
}
export const aparatoCatalogo = (credencial: string, area: Area) =>
  catalogoRpc('inv_aparato_catalogo', { p_credencial: credencial, p_area: area })
export interface VezPasada { fuera: boolean; fecha: string | null; cantidad: number | null }
function leerVezPasada(d: unknown): VezPasada {
  const x = o(d)
  return { fuera: x.fuera === true, fecha: sn(x.fecha), cantidad: nOnull(x.cantidad) }
}
export const aparatoVezPasada = (credencial: string, lugar: string, producto: string, valor: number) =>
  rpc('inv_aparato_vez_pasada', { p_credencial: credencial, p_lugar: lugar, p_producto: producto, p_valor: valor },
    'No se pudo ver la vez pasada.', leerVezPasada)
export const aparatoEnviar = (credencial: string, envio: EnvioConteo) =>
  enviarRpc('inv_aparato_enviar', { p_credencial: credencial, p_envio: envio })

// ── Configuración: lugares y productos ──────────────────────────────────────────────────────────────────────────────
export interface ProductoLugar { id: string; nombre: string; unidad: string; orden: number }
export interface LugarConfig { id: string; nombre: string; orden: number; productos: ProductoLugar[] }
export const lugaresLeer = (local: string, area: Area) =>
  rpc('inv_lugares', { p_local: local, p_area: area }, 'No se pudieron leer los lugares.', (d): LugarConfig[] =>
    a(d).map(x => {
      const l = o(x)
      return {
        id: s(l.id), nombre: s(l.nombre), orden: Number(l.orden) || 0,
        productos: a(l.productos).map(y => { const p = o(y); return { id: s(p.id), nombre: s(p.nombre), unidad: s(p.unidad), orden: Number(p.orden) || 0 } }),
      }
    }))
export const lugarGuardar = (p: { local: string; area: Area; id: string | null; nombre: string | null; orden: number | null }) =>
  rpc('inv_lugar_guardar', { p_local: p.local, p_area: p.area, p_id: p.id, p_nombre: p.nombre, p_orden: p.orden },
    'No se pudo guardar el lugar.', d => s(d))
export const lugarBaja = (id: string) => rpc('inv_lugar_baja', { p_id: id }, 'No se pudo dar de baja el lugar.', () => true)
export const lugarProductos = (lugar: string, productos: string[]) =>
  rpc('inv_lugar_productos', { p_lugar: lugar, p_productos: productos }, 'No se pudieron guardar los productos del lugar.', d => Number(d) || 0)

/**
 * Productos para sumar a un lugar (mig 247, `inv_lugar_catalogo`): owner, manager del local y jefe de ESA área. Solo los
 * activos que admite el área (barra ← barra y general; cocina ← cocina, sushi y general), con id, nombre, unidad, área y
 * en qué lugares están hoy. Nada de costo, proveedor ni stock (la función no los manda y acá no se leen).
 */
export interface LugarDeProducto { id: string; nombre: string; area: Area }
export interface ProductoElegible { id: string; nombre: string; unidad: string; area: string; lugares: LugarDeProducto[] }
export const lugarCatalogo = (local: string, area: Area) =>
  rpc('inv_lugar_catalogo', { p_local: local, p_area: area }, 'No se pudieron leer los productos.', (d): ProductoElegible[] =>
    a(d).map(x => {
      const p = o(x)
      return { id: s(p.id), nombre: s(p.nombre), unidad: s(p.unidad), area: s(p.area),
        lugares: a(p.lugares).map(y => { const l = o(y); return { id: s(l.id), nombre: s(l.nombre), area: l.area as Area } }).filter(l => l.id && esArea(l.area)) }
    }).filter(p => p.id))

// ── Ubicar productos (mig 251): «por confirmar», «sin ubicar», buscar y mover ───────────────────────────────────────
// Tocan: owner, manager del local y jefe de ESA área. Leen además owner, contador y manager del local (`puede` = false:
// sin botones). Al resto, 42501 (la base decide). Lista blanca: solo id, nombre, unidad, lugar, fuente, el nombre de la
// planilla y en qué otros lugares está («también está en»). Ni costo, ni proveedor, ni stock.
export interface LugarUbicar { id: string; nombre: string; orden: number }
export interface PorConfirmar { productoId: string; nombre: string; unidad: string; lugarId: string; fuente: 'planilla' | 'sugerencia'; nombreOrigen: string | null; yaEn: LugarDeProducto[] }
export interface SinUbicar { productoId: string; nombre: string; unidad: string }
export interface Pendientes { puede: boolean; lugares: LugarUbicar[]; porConfirmar: PorConfirmar[]; sinUbicar: SinUbicar[] }
export type AccionUbicar = 'aca' | 'otro' | 'sacar' | 'fuera'
export interface ResultadoUbicar { accion: string; productoId: string; lugares: LugarDeProducto[] }
const lugaresDe = (v: unknown): LugarDeProducto[] =>
  a(v).map(y => { const l = o(y); return { id: s(l.id), nombre: s(l.nombre), area: l.area as Area } }).filter(l => l.id && esArea(l.area))
export function parsearPendientes(d: unknown): Pendientes {
  const r = o(d)
  return {
    puede: r.puede === true,
    lugares: a(r.lugares).map(x => { const l = o(x); return { id: s(l.id), nombre: s(l.nombre), orden: Number(l.orden) || 0 } }).filter(l => l.id),
    porConfirmar: a(r.por_confirmar).map(x => {
      const p = o(x)
      return { productoId: s(p.producto_id), nombre: s(p.nombre), unidad: s(p.unidad), lugarId: s(p.lugar_id),
        fuente: (p.fuente === 'sugerencia' ? 'sugerencia' : 'planilla') as PorConfirmar['fuente'], nombreOrigen: sn(p.nombre_origen),
        yaEn: lugaresDe(p.ya_en) }
    }).filter(p => p.productoId && p.lugarId),
    sinUbicar: a(r.sin_ubicar).map(x => { const p = o(x); return { productoId: s(p.producto_id), nombre: s(p.nombre), unidad: s(p.unidad) } }).filter(p => p.productoId),
  }
}
const resultadoUbicar = (d: unknown): ResultadoUbicar => {
  const r = o(d)
  return { accion: s(r.accion), productoId: s(r.producto_id), lugares: lugaresDe(r.lugares) }
}
export const ubicarPendientes = (local: string, area: Area) =>
  rpc('inv_ubicar_pendientes', { p_local: local, p_area: area }, 'No se pudo leer qué falta ubicar.', parsearPendientes)
/** «Buscar producto» (`inv_ubicar_buscar`): los productos que admite el área con todos sus lugares; la gerencia también lee. */
export const ubicarBuscar = (local: string, area: Area) =>
  rpc('inv_ubicar_buscar', { p_local: local, p_area: area }, 'No se pudieron leer los productos.', (d): ProductoElegible[] =>
    a(d).map(x => { const p = o(x); return { id: s(p.id), nombre: s(p.nombre), unidad: s(p.unidad), area: s(p.area), lugares: lugaresDe(p.lugares) } })
      .filter(p => p.id))
export const ubicar = (p: { local: string; area: Area; producto: string; accion: AccionUbicar; de: string | null; a: string | null }) =>
  rpc('inv_ubicar', { p_local: p.local, p_area: p.area, p_producto: p.producto, p_accion: p.accion, p_de: p.de, p_a: p.a },
    'No se pudo guardar dónde va.', resultadoUbicar)
export const ubicarDeshacer = (accion: string) =>
  rpc('inv_ubicar_deshacer', { p_accion: accion }, 'No se pudo deshacer.', resultadoUbicar)

// ── Áreas habilitadas y jefes ───────────────────────────────────────────────────────────────────────────────────────
export interface AreaConfig { area: Area; arranque: string; activo: boolean }
export async function areasLeer(local: string): Promise<Resultado<AreaConfig[]>> {
  try {
    const { data, error } = await sb.from('inv_conteo_areas').select('area, arranque, activo').eq('location_id', local)
    if (error) return { ok: false, error: textoError(error, 'No se pudieron leer las áreas.'), code: error.code }
    return { ok: true, data: a(data).map(x => { const r = o(x); return { area: r.area as Area, arranque: s(r.arranque), activo: r.activo === true } }).filter(r => esArea(r.area)) }
  } catch { return { ok: false, error: 'Sin señal: probá de nuevo en un rato.', red: true } }
}
export const areaConfigurar = (local: string, area: Area, arranque: string, activo: boolean) =>
  rpc('inv_conteo_area_configurar', { p_local: local, p_area: area, p_arranque: arranque, p_activo: activo },
    'No se pudo guardar el área.', () => true)

export interface JefeArea { local: string; area: Area }
export async function jefesDeEmpleado(empleado: string): Promise<Resultado<JefeArea[]>> {
  try {
    const { data, error } = await sb.from('inv_jefes_area').select('location_id, area').eq('employee_id', empleado).eq('vigente', true)
    if (error) return { ok: false, error: textoError(error, 'No se pudieron leer las marcas de jefe.'), code: error.code }
    return { ok: true, data: a(data).map(x => { const r = o(x); return { local: s(r.location_id), area: r.area as Area } }).filter(r => esArea(r.area)) }
  } catch { return { ok: false, error: 'Sin señal: probá de nuevo en un rato.', red: true } }
}
export const jefeMarcar = (empleado: string, local: string, area: Area, jefe: boolean) =>
  rpc('inv_jefe_area_marcar', { p_empleado: empleado, p_local: local, p_area: area, p_jefe: jefe }, 'No se pudo guardar la marca.', () => true)

// ── Aparatos ────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface Aparato { id: string; nombre: string; areas: Area[]; habilitado_en: string; ultimo_uso: string | null; revocado_en: string | null }
export const aparatosLeer = (local: string) =>
  rpc('inv_aparatos', { p_local: local }, 'No se pudieron leer los aparatos.', (d): Aparato[] =>
    a(d).map(x => { const r = o(x); return { id: s(r.id), nombre: s(r.nombre), areas: a(r.areas).filter(esArea),
      habilitado_en: s(r.habilitado_en), ultimo_uso: sn(r.ultimo_uso), revocado_en: sn(r.revocado_en) } }))
export const aparatoCodigo = (local: string, areas: Area[], nombre: string) =>
  rpc('inv_aparato_codigo', { p_local: local, p_areas: areas, p_nombre: nombre }, 'No se pudo generar el código.',
    d => ({ codigo: s(o(d).codigo), vence_en: s(o(d).vence_en) }))
export const aparatoRevocar = (id: string) => rpc('inv_aparato_revocar', { p_id: id }, 'No se pudo revocar el aparato.', () => true)

// ── Locales visibles (estrictos, D-G28-3: sin local asignado, ninguno) ───────────────────────────────────────────────
export interface LocalVisible { id: string; nombre: string }
export async function misLocales(): Promise<Resultado<LocalVisible[]>> {
  const ids = await rpc('mis_locales_estricto', {}, 'No se pudieron leer tus locales.', d => a(d).map(s).filter(Boolean))
  if (!ids.ok) return ids
  try {
    const { data } = await sb.from('locations').select('id, name, is_active')
    const nombres = new Map(a(data).map(x => [s(o(x).id), { nombre: s(o(x).name), activo: o(x).is_active !== false }]))
    return { ok: true, data: ids.data.filter(id => nombres.get(id)?.activo !== false)
      .map(id => ({ id, nombre: nombres.get(id)?.nombre || id })) }
  } catch {
    return { ok: true, data: ids.data.map(id => ({ id, nombre: id })) }
  }
}
