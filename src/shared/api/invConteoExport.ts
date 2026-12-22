// Inventario · descarga de conteos (Excel y CSV) para el contador y la gerencia. SOLO LECTURA.
//
// Permisos: los de la base, sin cambios (mig 244/249/254): `inv_conteo_envios`, `inv_conteo_lineas`, `inv_lugares` e
// `inv_productos` se leen por RLS (owner y contador, todo; manager, su local), y los nombres (quién contó, aprobó, aparato)
// salen de `inv_conteo_revision` (SECURITY DEFINER, `_inv_conteo_gerencia`: owner, contador, manager de su local).
// De productos se pide solo nombre, unidad y contenido (mig 222): ni costo ni proveedor.
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { conteoRevision, type Resultado } from './invConteo'
import { cierreEstado } from './invCierre'
import { esArea, type Area } from '../../modules/inventario/conteo/conteoLogica'
import {
  envioIncluido, type EnvioExport, type LineaExport, type ProductoExport,
} from '../../modules/inventario/conteo/exportConteos'

const sb = supabase as unknown as SupabaseClient
const o = (d: unknown): Record<string, unknown> => (d && typeof d === 'object' && !Array.isArray(d) ? d as Record<string, unknown> : {})
const s = (x: unknown): string => (typeof x === 'string' ? x : '')
const nOrNull = (x: unknown): number | null => {
  if (x === null || x === undefined || x === '') return null
  const n = Number(x)
  return Number.isFinite(n) ? n : null
}
const SIN_SENAL = 'Sin señal: probá de nuevo en un rato.'
const TROZO = 150   // ids por pedido (largo de la URL de PostgREST)

async function leer(q: PromiseLike<{ data: unknown; error: { code?: string } | null }>, porDefecto: string): Promise<Resultado<unknown[]>> {
  try {
    const { data, error } = await q
    if (error) return { ok: false, error: error.code === '42501' ? 'No tenés permiso para ver estos conteos.' : porDefecto, code: error.code }
    return { ok: true, data: Array.isArray(data) ? data : [] }
  } catch { return { ok: false, error: SIN_SENAL, red: true } }
}
async function enTrozos(ids: string[], f: (trozo: string[]) => PromiseLike<{ data: unknown; error: { code?: string } | null }>, porDefecto: string) {
  const out: unknown[] = []
  for (let i = 0; i < ids.length; i += TROZO) {
    const r = await leer(f(ids.slice(i, i + TROZO)), porDefecto)
    if (!r.ok) return r
    out.push(...r.data)
  }
  return { ok: true as const, data: out }
}

export interface DatosExport { envios: EnvioExport[]; lineas: LineaExport[]; productos: ProductoExport[] }

/** Conteos de un local entre dos fechas (inclusive), de un área o de las dos. */
export async function conteosExportLeer(p: { local: string; area: Area | null; desde: string; hasta: string; incluirHistorial: boolean }): Promise<Resultado<DatosExport>> {
  let q = sb.from('inv_conteo_envios')
    .select('id, area, lugar_id, fecha_conteo, tipo, estado, origen, aprobado_en, reconteo_en')
    .eq('location_id', p.local).gte('fecha_conteo', p.desde).lte('fecha_conteo', p.hasta).neq('tipo', 'prueba')
  if (p.area) q = q.eq('area', p.area)
  const env = await leer(q.order('fecha_conteo').limit(5000), 'No se pudieron leer los conteos.')
  if (!env.ok) return env
  const crudos = env.data.map(o).filter(e => esArea(s(e.area)))
    .filter(e => envioIncluido({ tipo: s(e.tipo), estado: s(e.estado), origen: s(e.origen) || 'app' }, p.incluirHistorial))

  // Nombres de la app: inv_conteo_revision por área y fecha (los importados no pasan por ahí: no los contó nadie de la app).
  const claves = [...new Set(crudos.filter(e => s(e.origen) !== 'importado').map(e => `${s(e.area)}|${s(e.fecha_conteo)}`))]
  const nombres = new Map<string, { conto: string | null; desde: string; aprobadoPor: string | null }>()
  for (const k of claves) {
    const [area, fecha] = k.split('|')
    const r = await conteoRevision(p.local, area as Area, fecha)
    if (!r.ok) return r
    // 307: lo que hizo valer el jefe al cerrar. Una base sin la 307 no tiene cierres; otra falla no se calla.
    const ci = await cierreEstado(p.local, area as Area, fecha)
    if (!ci.ok && !ci.falta) return { ok: false, error: ci.error, red: ci.red }
    const cerro = ci.ok ? ci.data.envios : {}
    for (const e of r.data) {
      const desde = e.origen === 'aparato' ? `aparato «${e.aparato?.nombre ?? '?'}»` : 'sesión'
      nombres.set(e.id, { conto: e.conto ?? e.sesion?.nombre ?? null, desde, aprobadoPor: cerro[e.id] ? `Cerró ${cerro[e.id]}` : e.aprobado_por?.nombre ?? null })
    }
  }

  const lugarIds = [...new Set(crudos.map(e => s(e.lugar_id)))]
  const lug = await enTrozos(lugarIds, t => sb.from('inv_lugares').select('id, nombre, orden').in('id', t), 'No se pudieron leer los lugares.')
  if (!lug.ok) return lug
  const lugares = new Map(lug.data.map(o).map(l => [s(l.id), { nombre: s(l.nombre), orden: nOrNull(l.orden) ?? 0 }]))

  const envios: EnvioExport[] = crudos.map(e => {
    const id = s(e.id)
    const importado = s(e.origen) === 'importado'
    const n = nombres.get(id)
    const l = lugares.get(s(e.lugar_id))
    return {
      id, area: s(e.area) as Area, fecha: s(e.fecha_conteo), lugar: l?.nombre ?? '(lugar sin nombre)', lugarOrden: l?.orden ?? 0,
      tipo: s(e.tipo), estado: s(e.estado), origen: s(e.origen) || 'app',
      conto: importado ? null : n?.conto ?? null, desde: importado ? 'planilla' : n?.desde ?? '',
      aprobadoPor: n?.aprobadoPor ?? null, aprobadoEn: s(e.aprobado_en) || null, reconteo: !!e.reconteo_en,
    }
  })

  const lin = await enTrozos(envios.map(e => e.id), t => sb.from('inv_conteo_lineas')
    .select('envio_id, producto_id, cantidad, cerradas, fraccion').in('envio_id', t).limit(20000), 'No se pudieron leer las líneas de los conteos.')
  if (!lin.ok) return lin
  const lineas: LineaExport[] = lin.data.map(o).map(l => ({ envio_id: s(l.envio_id), producto_id: s(l.producto_id),
    cantidad: nOrNull(l.cantidad) ?? 0, cerradas: nOrNull(l.cerradas), fraccion: nOrNull(l.fraccion) }))

  const prodIds = [...new Set(lineas.map(l => l.producto_id))]
  const pr = await enTrozos(prodIds, t => sb.from('inv_productos').select('id, nombre, unidad, unidad_base, contenido_base').in('id', t),
    'No se pudieron leer los productos.')
  if (!pr.ok) return pr
  const productos: ProductoExport[] = pr.data.map(o).map(x => ({ id: s(x.id), nombre: s(x.nombre), unidad: s(x.unidad),
    unidad_base: s(x.unidad_base) || null, contenido_base: nOrNull(x.contenido_base) }))
  return { ok: true, data: { envios, lineas, productos } }
}
