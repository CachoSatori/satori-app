// «Se compra y no se cuenta»: lecturas directas por RLS de gerencia (208 y 244: owner y contador; manager, su local). Sin función ni
// permiso nuevo, y solo lectura. Si UNA lectura falla o viene cortada, falla todo: nunca una lista vacía ni a medias.
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { leerTodo } from './invCompras'
import { frecuenciasLeer } from './invFrecuencia'
import { AREAS, esArea, type Area } from '../../modules/inventario/conteo/conteoLogica'
import { ultimoAprobado, type DatosSinContar } from '../../modules/inventario/conteo/sinContarLogica'

const sb = supabase as unknown as SupabaseClient
const s = (x: unknown): string => (typeof x === 'string' ? x : '')
const sn = (x: unknown): string | null => (typeof x === 'string' && x ? x : null)
const n = (x: unknown): number | null => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x))
const TROZO = 150   // ids por pedido (largo de la URL)
const NO_SE_PUDO = 'No se pudo leer qué se compra y no se cuenta. Probá de nuevo; si sigue, avisá al owner.'

export type ResultadoSinContar = { ok: true; data: DatosSinContar } | { ok: false; error: string }

/** `desde`: primer día (Costa Rica) de las compras que se leen. */
export async function sinContarLeer(local: string, desde: string): Promise<ResultadoSinContar> {
  try {
    const [compras, productos, lugares, ubicaciones, envios, frec] = await Promise.all([
      leerTodo((a, b) => sb.from('inv_movimientos').select('producto_id, cantidad, costo_crc, estado, fecha')
        .eq('location_id', local).eq('tipo', 'compra').in('estado', ['vigente', 'a_confirmar'])
        .gte('fecha', desde).order('id').range(a, b)),
      leerTodo((a, b) => sb.from('inv_productos').select('id, nombre, unidad, area, activo, inventariable').eq('location_id', local).order('id').range(a, b)),
      leerTodo((a, b) => sb.from('inv_lugares').select('id, nombre, area').eq('location_id', local).is('baja_en', null).order('id').range(a, b)),
      leerTodo((a, b) => sb.from('inv_producto_lugar').select('producto_id, lugar_id, en, origen_id').eq('location_id', local).eq('activo', true).order('id').range(a, b)),
      leerTodo((a, b) => sb.from('inv_conteo_envios').select('id, area, fecha_conteo, aprobado_en, origen').eq('location_id', local)
        .eq('estado', 'vigente').neq('tipo', 'prueba').order('id').range(a, b)),
      frecuenciasLeer(local),   // 337: cuáles no se cuentan y cuáles son mensuales (null = una base sin la 332)
    ])
    if (!frec.ok) return { ok: false, error: frec.red ? 'Sin señal: probá de nuevo en un rato.' : NO_SE_PUDO }
    if (!compras || !productos || !lugares || !ubicaciones || !envios) return { ok: false, error: NO_SE_PUDO }
    const conocidos = new Set(productos.map(p => s(p.id)))
    // una compra de un producto que no se puede leer: la lista saldría incompleta sin decirlo
    if (compras.some(c => !conocidos.has(s(c.producto_id)))) return { ok: false, error: NO_SE_PUDO }

    const es = envios.map(e => ({ id: s(e.id), area: s(e.area), fecha: s(e.fecha_conteo), aprobado: !!e.aprobado_en || e.origen === 'importado' }))
    const ultimo = Object.fromEntries(AREAS.map(a => [a, ultimoAprobado(es, a)])) as Record<Area, string | null>
    const ids = es.filter(e => esArea(e.area) && ultimo[e.area] === e.fecha).map(e => e.id)
    const contados = new Set<string>()
    for (let i = 0; i < ids.length; i += TROZO) {
      const lin = await leerTodo((a, b) => sb.from('inv_conteo_lineas').select('envio_id, producto_id').in('envio_id', ids.slice(i, i + TROZO))
        .order('envio_id').order('producto_id').range(a, b))
      if (!lin) return { ok: false, error: NO_SE_PUDO }
      for (const l of lin) contados.add(s(l.producto_id))
    }
    return { ok: true, data: {
      compras: compras.map(c => ({ producto_id: s(c.producto_id), cantidad: n(c.cantidad) ?? 0, costo_crc: n(c.costo_crc), estado: s(c.estado), fecha: sn(c.fecha) })),
      productos: productos.map(p => ({ id: s(p.id), nombre: s(p.nombre), unidad: s(p.unidad), area: s(p.area), activo: p.activo !== false, inventariable: p.inventariable !== false })),
      lugares: lugares.flatMap(l => { const area = s(l.area); return esArea(area) ? [{ id: s(l.id), nombre: s(l.nombre), area }] : [] }),
      ubicaciones: ubicaciones.map(u => ({ producto_id: s(u.producto_id), lugar_id: s(u.lugar_id), desde: u.origen_id ? null : sn(u.en) })),
      ultimo, contados: [...contados],
      frecuencias: new Map([...(frec.data?.productos ?? [])].flatMap(([id, f]) => (f.ahora ? [[id, f.ahora.frecuencia] as const] : []))),
    } }
  } catch { return { ok: false, error: 'Sin señal: probá de nuevo en un rato.' } }
}
