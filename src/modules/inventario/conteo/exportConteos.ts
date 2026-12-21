// Inventario · «Ver conteos» → descargar los conteos a Excel (.xlsx) y CSV para el contador (pedido del dueño, 14-dic).
//
// Lógica pura, sin red ni DOM (la lectura vive en `shared/api/invConteoExport.ts`, el archivo lo arma el navegador).
//   · Una fila por producto y lugar: Fecha · Área · Lugar · Producto · Unidad · Cerradas · Fracción · Cantidad ·
//     Contenido por unidad · Unidad base · Total en unidad base · Contó · Desde · Aprobado por · Estado.
//   · Contenido y total en unidad base (ml o g) solo si el producto lo tiene cargado (mig 222); si no, vacío (nunca 0).
//   · Estado: «aprobado» · «por aprobar» · «reconteo pedido» · «parcial» · «aprobado a medias» (301); con «Incluir historial importado», además
//     «importado (historial)» (los de las planillas, mig 249) y «reemplazado» (un envío que otro posterior reemplazó).
//     Sin la casilla, esos dos no salen. Los envíos «prueba» no salen nunca.
//   · Resumen: por fecha, área y producto, la suma de los lugares (Cantidad y total en unidad base).
//   · Roles: owner, manager (la base solo le da su local) y contador (lee, no cuenta). Nadie más ve los botones.
//   · CSV: UTF-8 con BOM, separador «;» y coma decimal: así lo abre bien Excel en español con doble clic.
//   · XLSX: números como número, la fecha como fecha de Excel (dd/mm/aaaa), sin pasar por la zona horaria del aparato.
import type { Area } from './conteoLogica'

export const ROLES_EXPORTAN: readonly string[] = ['owner', 'manager', 'contador']
export const puedeExportar = (rol: string): boolean => ROLES_EXPORTAN.includes(rol)

export const NOMBRE_AREA_EXPORT: Readonly<Record<Area, string>> = { barra: 'Barra', cocina: 'Cocina' }

export type EstadoExport = 'aprobado' | 'por aprobar' | 'reconteo pedido' | 'parcial' | 'aprobado a medias' | 'importado (historial)' | 'reemplazado'

/** Un envío tal como lo junta la lectura (tabla + nombres de `inv_conteo_revision`). */
export interface EnvioExport {
  id: string
  area: Area
  fecha: string                 // AAAA-MM-DD (fecha del conteo, calendario CR)
  lugar: string
  lugarOrden: number
  tipo: string                  // completo · parcial · prueba
  estado: string                // vigente · reemplazado
  origen: string                // app · importado
  conto: string | null
  desde: string                 // «aparato «Tablet»» · «sesión» · «planilla»
  aprobadoPor: string | null
  aprobadoEn: string | null
  reconteo: boolean
}
export interface LineaExport { envio_id: string; producto_id: string; cantidad: number; cerradas: number | null; fraccion: number | null }
export interface ProductoExport { id: string; nombre: string; unidad: string; unidad_base: string | null; contenido_base: number | null }

export interface FilaExport {
  fecha: string
  area: string
  lugar: string
  producto: string
  unidad: string
  cerradas: number | null
  fraccion: number | null
  cantidad: number
  contenido: number | null
  unidadBase: string | null
  totalBase: number | null
  conto: string
  desde: string
  aprobadoPor: string
  estado: EstadoExport
}
export interface ResumenExport {
  fecha: string; area: string; producto: string; unidad: string; lugares: number; cantidad: number
  unidadBase: string | null; totalBase: number | null
}

/** ¿Sale este envío? Sin la casilla: solo los vigentes de la app. Los de prueba, nunca. */
export function envioIncluido(e: Pick<EnvioExport, 'tipo' | 'estado' | 'origen'>, incluirHistorial: boolean): boolean {
  if (e.tipo === 'prueba') return false
  if (incluirHistorial) return true
  return e.estado === 'vigente' && e.origen !== 'importado'
}

export function estadoExport(e: EnvioExport): EstadoExport {
  if (e.origen === 'importado') return 'importado (historial)'
  if (e.estado === 'reemplazado') return 'reemplazado'
  if (e.reconteo) return 'reconteo pedido'
  if (e.tipo === 'parcial') return e.aprobadoEn ? 'aprobado a medias' : 'parcial'
  return e.aprobadoEn ? 'aprobado' : 'por aprobar'
}

/** Contenido por unidad en ml o g (mig 222). Otra unidad base o sin dato: null (vacío, nunca un cero inventado). */
export function contenidoBase(p: ProductoExport | undefined): { contenido: number; unidad: string } | null {
  if (!p || (p.unidad_base !== 'ml' && p.unidad_base !== 'g')) return null
  if (p.contenido_base === null || !Number.isFinite(p.contenido_base) || p.contenido_base <= 0) return null
  return { contenido: p.contenido_base, unidad: p.unidad_base }
}

const redondear = (n: number, dec = 4) => Math.round(n * 10 ** dec) / 10 ** dec

export function armarFilas(envios: readonly EnvioExport[], lineas: readonly LineaExport[], productos: readonly ProductoExport[],
  incluirHistorial: boolean): FilaExport[] {
  const prod = new Map(productos.map(p => [p.id, p]))
  const porEnvio = new Map<string, LineaExport[]>()
  for (const l of lineas) porEnvio.set(l.envio_id, [...(porEnvio.get(l.envio_id) ?? []), l])
  const orden = [...envios].filter(e => envioIncluido(e, incluirHistorial)).sort((x, y) =>
    x.fecha.localeCompare(y.fecha) || x.area.localeCompare(y.area) || x.lugarOrden - y.lugarOrden || x.lugar.localeCompare(y.lugar, 'es'))
  const out: FilaExport[] = []
  for (const e of orden) {
    const ls = [...(porEnvio.get(e.id) ?? [])].sort((x, y) =>
      (prod.get(x.producto_id)?.nombre ?? '').localeCompare(prod.get(y.producto_id)?.nombre ?? '', 'es'))
    for (const l of ls) {
      const p = prod.get(l.producto_id)
      const c = contenidoBase(p)
      out.push({
        fecha: e.fecha, area: NOMBRE_AREA_EXPORT[e.area] ?? e.area, lugar: e.lugar, producto: p?.nombre ?? '(producto sin nombre)',
        unidad: p?.unidad ?? '', cerradas: l.cerradas, fraccion: l.fraccion, cantidad: l.cantidad,
        contenido: c ? c.contenido : null, unidadBase: c ? c.unidad : null, totalBase: c ? redondear(l.cantidad * c.contenido) : null,
        conto: e.conto ?? '', desde: e.desde, aprobadoPor: e.aprobadoPor ?? '', estado: estadoExport(e),
      })
    }
  }
  return out
}

/** Suma de los lugares por fecha, área y producto (con la unidad: un producto en dos unidades no se mezcla). */
export function resumenPorProducto(filas: readonly FilaExport[]): ResumenExport[] {
  const m = new Map<string, ResumenExport>()
  for (const f of filas) {
    const k = `${f.fecha}|${f.area}|${f.producto}|${f.unidad}`
    const r = m.get(k) ?? { fecha: f.fecha, area: f.area, producto: f.producto, unidad: f.unidad, lugares: 0, cantidad: 0,
      unidadBase: f.unidadBase, totalBase: f.totalBase === null ? null : 0 }
    r.lugares++
    r.cantidad = redondear(r.cantidad + f.cantidad)
    if (r.totalBase !== null) r.totalBase = f.totalBase === null ? null : redondear(r.totalBase + f.totalBase)
    m.set(k, r)
  }
  return [...m.values()].sort((x, y) => x.fecha.localeCompare(y.fecha) || x.area.localeCompare(y.area) || x.producto.localeCompare(y.producto, 'es'))
}

// ── Columnas (encabezados en español; mismo orden en CSV y XLSX) ────────────────────────────────────────────────────
export const COLUMNAS = [
  'Fecha', 'Área', 'Lugar', 'Producto', 'Unidad', 'Cerradas', 'Fracción', 'Cantidad', 'Contenido por unidad', 'Unidad base',
  'Total en unidad base', 'Contó', 'Desde', 'Aprobado por', 'Estado',
] as const
export const COLUMNAS_RESUMEN = [
  'Fecha', 'Área', 'Producto', 'Unidad', 'Lugares', 'Cantidad total', 'Unidad base', 'Total en unidad base',
] as const

type Celda = string | number | null
const filaAValores = (f: FilaExport): Celda[] => [f.fecha, f.area, f.lugar, f.producto, f.unidad, f.cerradas, f.fraccion, f.cantidad,
  f.contenido, f.unidadBase, f.totalBase, f.conto, f.desde, f.aprobadoPor, f.estado]
const resumenAValores = (r: ResumenExport): Celda[] => [r.fecha, r.area, r.producto, r.unidad, r.lugares, r.cantidad, r.unidadBase, r.totalBase]

/** AAAA-MM-DD → dd/mm/aaaa (fecha de Costa Rica tal cual: no pasa por ninguna zona horaria). */
export const fechaCRTexto = (iso: string): string => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso)
/** AAAA-MM-DD → número de serie de Excel (días desde el 30-12-1899), sin reloj ni zona horaria. */
export function serialExcel(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number)
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000)
}

// ── CSV ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
const SEP = ';'
function celdaCsv(v: Celda, esFecha: boolean): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number') return String(v).replace('.', ',')   // coma decimal (Excel en español)
  const t = esFecha ? fechaCRTexto(v) : v
  return /[";\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
}
function bloqueCsv(cab: readonly string[], filas: Celda[][]): string[] {
  return [cab.map(c => celdaCsv(c, false)).join(SEP), ...filas.map(f => f.map((v, i) => celdaCsv(v, i === 0)).join(SEP))]
}
/** CSV: detalle, una línea en blanco y el resumen por producto. UTF-8 con BOM, «;», coma decimal y CRLF. */
export function aCsv(filas: readonly FilaExport[]): string {
  const L = [...bloqueCsv(COLUMNAS, filas.map(filaAValores)), '', 'Resumen por producto (suma de los lugares)',
    ...bloqueCsv(COLUMNAS_RESUMEN, resumenPorProducto(filas).map(resumenAValores))]
  return '﻿' + L.join('\r\n') + '\r\n'
}

// ── XLSX (hojas como matriz; la librería `xlsx` se carga recién al tocar el botón) ─────────────────────────────────
export interface HojaExport { nombre: string; filas: Celda[][]; columnaFecha: number }
export function hojasXlsx(filas: readonly FilaExport[]): HojaExport[] {
  const fecha = (vs: Celda[]) => { vs[0] = serialExcel(String(vs[0])); return vs }
  return [
    { nombre: 'Conteo', filas: [[...COLUMNAS], ...filas.map(f => fecha(filaAValores(f)))], columnaFecha: 0 },
    { nombre: 'Resumen por producto', filas: [[...COLUMNAS_RESUMEN], ...resumenPorProducto(filas).map(r => fecha(resumenAValores(r)))], columnaFecha: 0 },
  ]
}

// ── Nombres de archivo ──────────────────────────────────────────────────────────────────────────────────────────────
const limpio = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
/** Un conteo: «Conteo-<área>-<fecha>» · un rango: «Conteos-<desde>-a-<hasta>» (+ «-<área>» si se filtró una). */
export function nombreArchivo(p: { desde: string; hasta: string; area: Area | null }, ext: 'xlsx' | 'csv'): string {
  if (p.desde === p.hasta && p.area) return `Conteo-${limpio(NOMBRE_AREA_EXPORT[p.area])}-${p.desde}.${ext}`
  return `Conteos-${p.desde}-a-${p.hasta}${p.area ? `-${limpio(NOMBRE_AREA_EXPORT[p.area])}` : ''}.${ext}`
}

/** Rango válido: dos fechas AAAA-MM-DD, desde ≤ hasta y como mucho 366 días. */
export function rangoValido(desde: string, hasta: string): string | null {
  const re = /^\d{4}-\d{2}-\d{2}$/
  if (!re.test(desde) || !re.test(hasta)) return 'Elegí las dos fechas.'
  if (desde > hasta) return '«Desde» tiene que ser antes que «hasta».'
  if (serialExcel(hasta) - serialExcel(desde) > 366) return 'Elegí un rango de un año o menos.'
  return null
}
