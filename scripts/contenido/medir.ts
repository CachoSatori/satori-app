/**
 * Medición de la pieza 1 de SPEC-contenido-por-unidad (§1.2, §1.3, §1.4 y P2) con la función REAL (`contenidoArticulo.ts`),
 * sobre los datos que devuelve `extraer.sql` (prod en SOLO LECTURA). Pura: recibe el JSON y devuelve SOLO conteos y
 * tiempos (ni nombres, ni detalles, ni montos). Se corre con `medir.test.ts`:
 *
 *   MEDIR_CONTENIDO_JSON=/tmp/contenido-medir/datos.json npx vitest run scripts/contenido/medir.test.ts
 */
import {
  avisoNombre, baseDeUnidad, guardaPresentacion, lecturaDelNombre, lecturasDeLinea, proponerContenido, revisarRegla,
  type ArticuloContenido, type LineaArticulo,
} from '../../src/shared/fe/contenidoArticulo'
import { contenidoDelDetalle } from '../../src/shared/fe/contenidoDelDetalle'
import { otraPresentacion, sinCodigo } from '../../src/shared/fe/sugerencias'

export interface DatosMedicion {
  hoy: string
  productos: { id: number; nombre: string; unidad: string; categoria: string; activo: boolean }[]
  reglas: { id: number; producto_id: number; proveedor: string; llave: string; factor: number }[]
  lineas: { regla_id: number; fecha: string; detalle: string | null; codigo: string | null; unidad: string | null; unidad_comercial: string | null; cabys: string | null }[]
}

export const CATEGORIAS_ORDEN = ['alimentos', 'bebidas_sin_alcohol', 'cervezas', 'licores', 'vinos', 'insumos'] as const
export const UMBRALES = [0.2, 0.25, 0.3, 0.34, 0.4, 0.45, 0.5, 0.6] as const
/** Criterio de §3.4: avisar en ≤ 5 % de las reglas vigentes. */
export const TOPE_AVISOS = 0.05

const contar = <T>(xs: readonly T[], f: (x: T) => boolean) => xs.reduce((n, x) => n + (f(x) ? 1 : 0), 0)

export function medir(d: DatosMedicion, ahora: () => number = () => performance.now()) {
  const prod = new Map(d.productos.map(p => [p.id, p]))
  const regla = new Map(d.reglas.map(r => [r.id, r]))
  const art = (p: DatosMedicion['productos'][number]): ArticuloContenido => ({ nombre: p.nombre, unidad: p.unidad, categoria: p.categoria })
  const lineasDe = new Map<number, LineaArticulo[]>()
  const lineasRegla = new Map<number, LineaArticulo[]>()
  for (const l of d.lineas) {
    const r = regla.get(l.regla_id)
    if (!r) continue
    const la: LineaArticulo = { fecha: l.fecha, proveedor: r.proveedor, llave: r.llave, factor: Number(r.factor), detalle: l.detalle, codigo: l.codigo,
      unidad: l.unidad, unidad_comercial: l.unidad_comercial, cabys: l.cabys }
    lineasDe.set(r.producto_id, [...(lineasDe.get(r.producto_id) ?? []), la])
    lineasRegla.set(r.id, [...(lineasRegla.get(r.id) ?? []), la])
  }
  const ultima = (ls: readonly LineaArticulo[]) => ls.reduce<LineaArticulo | null>((u, l) => (!u || l.fecha > u.fecha ? l : u), null)

  // §1.1 y §1.2: artículos activos de conteo, por categoría
  const activos = d.productos.filter(p => p.activo)
  const conteo = activos.filter(p => !baseDeUnidad(p.unidad))
  const porCategoria = Object.fromEntries(CATEGORIAS_ORDEN.map(cat => {
    const ps = conteo.filter(p => p.categoria === cat)
    const fila = { deConteo: ps.length, conFe: 0, ultimaFe: 0, algunaFe: 0, nombre: 0, soloEmpaque: 0, alta: 0, media: 0, baja: 0, sugerenciaSinVentana: 0 }
    for (const p of ps) {
      const a = art(p)
      const ls = lineasDe.get(p.id) ?? []
      const vale = (l: LineaArticulo) => lecturasDeLinea(l, a).some(x => x.contenido !== null && !x.empaque)
      if (ls.length) fila.conFe += 1
      const u = ultima(ls)
      if (u && vale(u)) fila.ultimaFe += 1
      const alguna = ls.some(vale)
      if (alguna) fila.algunaFe += 1
      if (lecturaDelNombre(a)?.base && lecturaDelNombre(a)?.base !== 'ud') fila.nombre += 1
      if (!alguna && ls.some(l => { const c = contenidoDelDetalle(sinCodigo(l.detalle, l.codigo), l.unidad, l.unidad_comercial, l.cabys); return c.factorPropuesto !== null && c.base === 'ud' })) fila.soloEmpaque += 1
      const pr = proponerContenido(a, ls, d.hoy)
      fila[pr.confianza] += 1
      if (proponerContenido(a, ls, d.hoy, 100000).contenido !== null) fila.sugerenciaSinVentana += 1
    }
    return [cat, fila]
  }))

  // §1.3: reglas vigentes (con su última línea)
  const reglasVig = d.reglas.filter(r => prod.has(r.producto_id))
  const factor1 = Object.fromEntries(['ud', 'botella', 'paquete', 'galon', 'litro', 'g', 'cubeta', 'orden'].map(u =>
    [u, contar(reglasVig, r => Number(r.factor) === 1 && prod.get(r.producto_id)?.unidad === u)]))
  let ambosDicen = 0, seContradicen = 0, revisarFactor = 0, sinPalabras = 0, sinPalabrasFueraInsumos = 0, avisosContenido = 0, avisosNombre = 0, avisosAlguno = 0
  const avisosPorUmbral = Object.fromEntries(UMBRALES.map(t => [String(t), 0]))
  /** contenido + nombre con cada umbral (lo que mide la pieza 2) */
  const avisosAlgunoPorUmbral = Object.fromEntries(UMBRALES.map(t => [String(t), 0]))
  /** reglas de artículos de conteo cuya lectura se descarta porque el factor no da una pieza (candidatas a «revisar factor») */
  let descartadasPorFactor = 0
  for (const r of reglasVig) {
    const p = prod.get(r.producto_id)!
    const l = ultima(lineasRegla.get(r.id) ?? [])
    const det = l ? sinCodigo(l.detalle, l.codigo) : null
    const rev = revisarRegla({ factor: Number(r.factor), detalle: det }, p)
    if (rev.includes('factor')) revisarFactor += 1
    if (rev.includes('asociacion')) { sinPalabras += 1; if (p.categoria !== 'insumos') sinPalabrasFueraInsumos += 1 }
    if (!l) continue
    const pieza = (t: string | null) => { const c = contenidoDelDetalle(t, null, null); return c.factorPropuesto !== null && c.base !== 'ud' }
    if (pieza(det) && pieza(p.nombre)) { ambosDicen += 1; if (otraPresentacion(det, p.nombre)) seContradicen += 1 }
    const g = guardaPresentacion({ punto: 'por_factura', linea: l, factor: Number(r.factor), articulo: art(p) })
    for (const t of UMBRALES) {
      const aviso = avisoNombre({ detalle: det }, p, t)
      if (aviso) avisosPorUmbral[String(t)] += 1
      if (aviso || g.contenido) avisosAlgunoPorUmbral[String(t)] += 1
    }
    if (!baseDeUnidad(p.unidad) && p.activo && lecturasDeLinea(l, art(p)).some(x => /no da el contenido de una pieza/.test(x.porque ?? ''))) descartadasPorFactor += 1
    if (g.contenido) avisosContenido += 1
    if (g.nombre) avisosNombre += 1
    if (g.fueraDeLote) avisosAlguno += 1
  }
  const n = reglasVig.length
  // umbral fijado: el MÁS ALTO de la lista con ≤ 5 % de avisos (más alto = avisa más)
  const umbralFijado = [...UMBRALES].reverse().find(t => avisosPorUmbral[String(t)] <= n * TOPE_AVISOS) ?? null

  // §1.4: unidad comercial con contenido
  let ucConContenido = 0, ucSinDetalle = 0
  for (const r of reglasVig) {
    const p = prod.get(r.producto_id)!
    const ls = lineasRegla.get(r.id) ?? []
    if (!ls.some(l => lecturasDeLinea(l, art(p)).some(x => x.fuente === 'unidad_comercial'))) continue
    ucConContenido += 1
    const detalleDice = ls.some(l => { const c = contenidoDelDetalle(sinCodigo(l.detalle, l.codigo), l.unidad, l.unidad_comercial, l.cabys); return c.factorPropuesto !== null && c.base !== 'ud' })
    if (!detalleDice) ucSinDetalle += 1
  }

  // P2: tiempo de la función sobre todas las líneas vigentes (×3)
  const t0 = ahora()
  for (let i = 0; i < 3; i += 1) for (const p of conteo) proponerContenido(art(p), lineasDe.get(p.id) ?? [], d.hoy)
  const t1 = ahora()
  for (let i = 0; i < 3; i += 1) for (const r of reglasVig) for (const l of lineasRegla.get(r.id) ?? []) {
    guardaPresentacion({ punto: 'por_factura', linea: l, factor: Number(r.factor), articulo: art(prod.get(r.producto_id)!) })
  }
  const t2 = ahora()

  return {
    hoy: d.hoy,
    catalogo: { productos: d.productos.length, activos: activos.length, deMedida: activos.length - conteo.length, deConteo: conteo.length },
    porCategoria,
    reglas: { vigentes: n, lineas: d.lineas.length, factor1, revisarFactor, sinPalabras, sinPalabrasFueraInsumos, ambosDicen, seContradicen,
      avisosContenido, avisosNombre, avisosAlguno, avisosPorUmbral, avisosAlgunoPorUmbral, umbralFijado, descartadasPorFactor },
    unidadComercial: { reglasConContenido: ucConContenido, sinContenidoEnDetalle: ucSinDetalle },
    p2: { proponerMs_x3: Math.round((t1 - t0) * 10) / 10, guardaMs_x3: Math.round((t2 - t1) * 10) / 10, articulos: conteo.length, lineas: d.lineas.length },
  }
}
