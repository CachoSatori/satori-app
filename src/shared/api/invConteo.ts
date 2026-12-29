// ── Inventario C2 (mig 244): conteo físico de Barra y Cocina — configuración, aparatos y envíos ──────────────────────
//
// La base valida rol, local y área en cada función (42501 si no corresponde); acá no se decide ningún permiso.
// Contrato de nombres y argumentos: invConteo.contrato244.test.ts (lee la migración).
// Nada de acá lee stock, costo ni proveedor: el catálogo del conteo pasa por `parsearCatalogo` (lista blanca) y la
// lectura de productos para armar un lugar pide SOLO id, nombre, unidad y área.

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import {
  AREAS, esArea, parsearCatalogo, type Area, type CatalogoConteo, type EnvioConteo, type ProductoConteo,
} from '../../modules/inventario/conteo/conteoLogica'
import { clasificarError, NO_ENTRO_POR_PEDIDO, type AConfirmar, type Cambiada, type Descartada, type ResultadoEnvio } from '../../modules/inventario/conteo/colaConteo'
import {
  SIN_SENAL, parsearLineas, parsearRevision, parsearStock, textoErrorAprobar, textoErrorConfirmar, textoErrorReconteo,
  type MovimientoFlujo,
} from '../../modules/inventario/conteo/revisionLogica'

const sb = supabase as unknown as SupabaseClient

export type Resultado<T> = { ok: true; data: T } | { ok: false; error: string; code?: string; red?: boolean }

interface ErrorPg { code?: string; message?: string }
function textoError(e: ErrorPg, porDefecto: string): string {
  // Los motivos de la 244 están escritos en español para la pantalla (42501, 22023, P0001, 23505).
  if (e.message && ['42501', '22023', 'P0001', '23505', '54000'].includes(e.code ?? '')) {   // 54000: tope de la 265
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
/** 267 · «descartadas»: líneas que la base no guardó porque tenía un dato más nuevo (producto y su nombre). */
export function descartadas(d: unknown): Descartada[] {
  return a(d).map(x => { const r = o(x); return { producto_id: s(r.producto_id), nombre: s(r.nombre), ...(r.motivo === 'ya_recontado' || r.motivo === 'ya_no_esta' || r.motivo === 'ya_no_pedido' ? { motivo: r.motivo } : {}) } as Descartada }).filter(x => x.producto_id)
}
/** 302 · «cambiadas»: respuestas de otro que este envío cambió (número ↔ «no está en este lugar»). */
export function cambiadas(d: unknown): Cambiada[] {
  return a(d).map(x => { const r = o(x); return { producto_id: s(r.producto_id), nombre: s(r.nombre), antes: nOnull(r.antes) } }).filter(x => x.producto_id)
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
      if (!error.code) return { tipo: 'red' }      // 323: sin código contestó la puerta (502, 504) y no la base: pudo guardarlo. Se reintenta con el mismo id
      const c = clasificarError(error)
      return c.tipo === 'rechazo' ? { tipo: 'rechazo', motivo: /reconteo de un lugar ya aprobado|pidieron recontar solo algunos/i.test(error.message ?? '') ? NO_ENTRO_POR_PEDIDO : textoError(error, c.motivo), credencial: c.credencial } : c
    }
    const r = o(data)
    return { tipo: 'ok', repetido: r.repetido === true, tipo_guardado: s(r.tipo), a_confirmar: aConfirmar(r.a_confirmar),
      descartadas: descartadas(r.descartadas), cambiadas: cambiadas(r.cambiadas) }
  } catch {
    return { tipo: 'red' }
  }
}

// ── Contar con sesión ───────────────────────────────────────────────────────────────────────────────────────────────
export const conteoCatalogo = (local: string, area: Area) => catalogoRpc('inv_conteo_catalogo', { p_local: local, p_area: area })
export const conteoEnviar = (local: string, envio: EnvioConteo) => enviarRpc('inv_conteo_enviar', { p_local: local, p_envio: envio })
/**
 * Áreas que la sesión cuenta en ese local (mig 256, `inv_conteo_mis_areas`: la misma regla de la 254 que frena el envío;
 * barra ← barman, barback; cocina ← cocina; jefe vigente del área; owner y manager del local, las dos). Solo lo que la
 * base reconoce: lo desconocido no pasa.
 */
export const conteoMisAreas = (local: string) =>
  rpc('inv_conteo_mis_areas', { p_local: local }, 'No se pudo leer qué áreas contás.',
    (d): Area[] => AREAS.filter(x => a(d).includes(x)))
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
/** 265: productos del área que se pueden sumar a un lugar desde el aparato (nunca stock, costo ni proveedor). */
export interface ProductoAgregable { id: string; nombre: string; unidad: string; lugares: string[] }
export const aparatoProductos = (credencial: string, area: Area) =>
  rpc('inv_aparato_productos', { p_credencial: credencial, p_area: area }, 'No se pudo leer el catálogo del área.',
    (d): ProductoAgregable[] => a(d).map(x => { const p = o(x); return { id: s(p.id), nombre: s(p.nombre), unidad: s(p.unidad), lugares: a(p.lugares).map(s).filter(Boolean) } })
      .filter(p => p.id))
/** 265: suma el producto al lugar «por confirmar» (lo confirma o lo saca el jefe del área en Ubicar productos). */
export interface Agregado { yaEstaba: boolean; producto: ProductoConteo }
export const aparatoAgregar = (credencial: string, lugar: string, producto: string, empleado: string) =>
  rpc('inv_aparato_agregar', { p_credencial: credencial, p_lugar: lugar, p_producto: producto, p_empleado: empleado },
    'No se pudo agregar el producto.', (d): Agregado => {
      const r = o(d); const p = o(r.producto)
      return { yaEstaba: r.ya_estaba === true, producto: { id: s(p.id), nombre: s(p.nombre), unidad: s(p.unidad), orden: Number(p.orden) || 0 } }
    })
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
export interface PorConfirmar {
  productoId: string; nombre: string; unidad: string; lugarId: string; fuente: 'planilla' | 'sugerencia' | 'aparato'; nombreOrigen: string | null
  yaEn: LugarDeProducto[]
  /** 265: agregado en el conteo desde un aparato: quién eligió «Soy…», qué aparato y cuándo. */
  agregado?: { por: string | null; aparato: string | null; en: string | null }
}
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
        fuente: (p.fuente === 'sugerencia' || p.fuente === 'aparato' ? p.fuente : 'planilla') as PorConfirmar['fuente'], nombreOrigen: sn(p.nombre_origen),
        yaEn: lugaresDe(p.ya_en),
        ...(p.fuente === 'aparato' ? { agregado: { por: sn(p.agregado_por), aparato: sn(p.aparato), en: sn(p.agregado_en) } } : {}) }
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

// ── Inventario C3: revisión del encargado, aprobación, reconteo (254) y stock ─────────────────────────────────────
// Lecturas directas por RLS de gerencia de la 244/208 (owner y contador: todos; manager: su local). Ninguna pide costo
// ni proveedor: de inv_movimientos solo producto, cantidad, tipo, estado y fechas (contrato244 lo cuida).
export const conteoRevision = (local: string, area: Area, fecha: string) =>
  rpc('inv_conteo_revision', { p_local: local, p_area: area, p_fecha: fecha }, 'No se pudieron leer los conteos.',
    d => parsearRevision(d))

export interface Aprobacion { aprobado: boolean; area_anclada: boolean; tipo?: string; sacados?: number; sinLugar?: string[]; siguen?: string[] }
/** Aprobar (I16 en la base). `sacar` (302): de los que «dicen que no está acá», los que salen del lugar; se manda solo si el envío trae alguno.
 *  El error vuelve ya traducido para la pantalla: nunca el texto crudo de Postgres. */
export async function conteoAprobar(envio: string, sacar?: string[]): Promise<Resultado<Aprobacion>> {
  try {
    const { data, error } = await sb.rpc('inv_conteo_aprobar', sacar ? { p_envio: envio, p_sacar: sacar } : { p_envio: envio })
    if (error) {
      const red = clasificarError(error).tipo === 'red'
      return { ok: false, error: red ? SIN_SENAL : textoErrorAprobar(error.code, error.message ?? ''), code: error.code, red }
    }
    const r = o(data)
    return { ok: true, data: { aprobado: r.aprobado === true, area_anclada: r.area_anclada === true, tipo: s(r.tipo),
      sacados: Number(r.sacados) || 0, sinLugar: a(r.sin_lugar).map(s).filter(Boolean), siguen: a(r.siguen).map(s).filter(Boolean) } }
  } catch {
    return { ok: false, error: 'Sin señal: probá de nuevo en un rato.', red: true }
  }
}

export interface Confirmacion { confirmadas: number; pendientes: number }
/**
 * 247 · El encargado confirma líneas «a confirmar» (el owner, o un manager del local que no contó; I16 en la base). El error
 * vuelve traducido para la pantalla: nunca el texto crudo de Postgres.
 */
export async function conteoConfirmarFuera(envio: string, productos: string[]): Promise<Resultado<Confirmacion>> {
  try {
    const { data, error } = await sb.rpc('inv_conteo_confirmar_fuera', { p_envio: envio, p_productos: productos })
    if (error) {
      const red = clasificarError(error).tipo === 'red'
      return { ok: false, error: red ? SIN_SENAL : textoErrorConfirmar(error.code, error.message ?? ''), code: error.code, red }
    }
    const r = o(data)
    return { ok: true, data: { confirmadas: Number(r.confirmadas) || 0, pendientes: a(r.a_confirmar).length } }
  } catch {
    return { ok: false, error: SIN_SENAL, red: true }
  }
}

export interface PedidoReconteo { repetido: boolean; motivo: string; aprobado: boolean }
/**
 * 254 · «Pedir reconteo» de un lugar (owner o manager del local, con motivo). El envío queda marcado y el aparato o la
 * sesión pueden mandar uno nuevo para ese lugar y fecha. El error vuelve traducido para la pantalla, nunca crudo.
 */
export async function conteoPedirReconteo(envio: string, motivo: string, productos?: string[]): Promise<Resultado<PedidoReconteo>> {
  try {
    // 323: qué productos. Sin elegir, todo el lugar (así también anda con una base sin la 323)
    const { data, error } = productos ? await sb.rpc('inv_conteo_pedir_reconteo', { p_envio: envio, p_motivo: motivo, p_productos: productos })
      : await sb.rpc('inv_conteo_pedir_reconteo', { p_envio: envio, p_motivo: motivo })
    if (error) {
      const red = clasificarError(error).tipo === 'red'
      return { ok: false, error: red ? SIN_SENAL : textoErrorReconteo(error.code, error.message ?? ''), code: error.code, red }
    }
    const r = o(data)
    return { ok: true, data: { repetido: r.repetido === true, motivo: s(r.motivo), aprobado: r.aprobado === true } }
  } catch {
    return { ok: false, error: SIN_SENAL, red: true }
  }
}

export const stockLeer = (local: string, area: Area, fecha: string) =>
  rpc('inv_stock', { p_local: local, p_area: area, p_fecha: fecha }, 'No se pudo leer el stock.', d => parsearStock(d))

async function leerTabla<T>(q: PromiseLike<{ data: unknown; error: ErrorPg | null }>, porDefecto: string, leer: (d: unknown[]) => T): Promise<Resultado<T>> {
  try {
    const { data, error } = await q
    if (error) return { ok: false, error: textoError(error, porDefecto), code: error.code }
    return { ok: true, data: leer(a(data)) }
  } catch { return { ok: false, error: 'Sin señal: probá de nuevo en un rato.', red: true } }
}

/** Fechas de conteo con algún envío del área (más nuevas primero). */
export const fechasConEnvios = (local: string, area: Area) =>
  leerTabla(sb.from('inv_conteo_envios').select('fecha_conteo').eq('location_id', local).eq('area', area)
    .order('fecha_conteo', { ascending: false }).limit(500), 'No se pudieron leer las fechas.',
  d => [...new Set(d.map(x => s(o(x).fecha_conteo)).filter(Boolean))])

export const lineasDeEnvio = (envio: string) =>
  leerTabla(sb.from('inv_conteo_lineas').select('producto_id, cantidad, gramos_confirmado, fuera_banda, fuera_confirmado, contado_en')
    .eq('envio_id', envio).limit(2000), 'No se pudieron leer las líneas del conteo.', d => parsearLineas(d))

/** «La vez pasada» de un lugar: el último envío vigente y APROBADO de una fecha anterior (301: también a medias; lo que no se contó ahí queda «—»). */
export const envioAprobadoPrevio = (lugar: string, fecha: string) =>
  leerTabla(sb.from('inv_conteo_envios').select('id, fecha_conteo').eq('lugar_id', lugar).lt('fecha_conteo', fecha)
    .eq('estado', 'vigente').in('tipo', ['completo', 'parcial']).not('aprobado_en', 'is', null)
    .order('fecha_conteo', { ascending: false }).limit(1), 'No se pudo leer la vez pasada.',
  d => (d.length ? { id: s(o(d[0]).id), fecha: s(o(d[0]).fecha_conteo) } : null))

/** Compras y demás flujos de unos productos desde una fecha (día CR de recibido_en, o fecha de emisión). */
export function movimientosFlujo(local: string, productos: string[], desde: string) {
  const inicioCR = `${desde}T06:00:00Z` // 00:00 de Costa Rica (UTC−6, sin horario de verano)
  return leerTabla(sb.from('inv_movimientos').select('producto_id, cantidad, tipo, estado, fecha, recibido_en')
    .eq('location_id', local).in('producto_id', productos.length ? productos : ['00000000-0000-0000-0000-000000000000'])
    .or(`recibido_en.gte.${inicioCR},and(recibido_en.is.null,fecha.gte.${desde})`).limit(5000),
  'No se pudieron leer las compras.', d => d.map((x): MovimientoFlujo => {
    const m = o(x)
    return { producto_id: s(m.producto_id), cantidad: Number(m.cantidad) || 0, tipo: s(m.tipo), estado: s(m.estado),
      fecha: sn(m.fecha), recibido_en: sn(m.recibido_en) }
  }))
}

export const productosPorId = (ids: string[]) =>
  leerTabla(sb.from('inv_productos').select('id, nombre, unidad').in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']).limit(2000),
    'No se pudieron leer los productos.', d => d.map(x => { const p = o(x); return { id: s(p.id), nombre: s(p.nombre), unidad: s(p.unidad) } }))

/** Fichas de empleado de la sesión (para no ofrecer «Aprobar» a quien contó con su nombre en el aparato). */
export const misEmpleados = (usuario: string) =>
  leerTabla(sb.from('employees').select('id').eq('profile_id', usuario || '00000000-0000-0000-0000-000000000000').limit(20),
    'No se pudo leer tu ficha.', d => d.map(x => s(o(x).id)).filter(Boolean))
