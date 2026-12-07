/**
 * Medición de la PIEZA 2 de SPEC-contenido-por-unidad (§6 fila 2): repite la cascada de «Por factura» sobre las líneas de
 * FE de los últimos 30 días, como si llegaran hoy, y mide qué cambia al sumar la guarda de presentación.
 *
 *  · «Como si llegaran»: cada línea se propone con las reglas del local MENOS la suya (misma llave de proveedor y local),
 *    para que la cascada no la dé por aprendida. Lo demás (catálogo, reglas, cuentas, proveedores de servicio, último
 *    costo) es el de hoy.
 *  · Antes = el filtro del lote de antes de la pieza 2 (solo uno · otra presentación AUD-286 · factor · descripción ·
 *    «¿O es X?»). Después = `motivoFueraDeLote` con la guarda (lo que usa la pantalla).
 *  · Fuera: los choques de dos productos nuevos con el mismo nombre (son por factura; no cambian con la guarda).
 *
 * Pura: recibe el JSON de `extraerIngesta.sql` (prod en SOLO LECTURA, archivo FUERA del repo) y devuelve SOLO conteos y
 * tiempos. Se corre con `medirIngesta.test.ts`:
 *
 *   MEDIR_INGESTA_JSON=<dir fuera del repo>/datos.json npx vitest run scripts/contenido/medirIngesta.test.ts
 *
 * El JSON puede venir tal cual lo da el SQL (compacto, con «campos») o ya armado: `aDatosIngesta` lo acepta de las dos formas.
 *
 * MEDICIÓN BASE (PR 1 de la ola 1, pieza 6 de la spec; decisión del dueño 7-dic, hallazgos 400–406): la clave `base` suma
 * conteos POR LOCAL, todos ponderados por `veces` (líneas reales) salvo los de artículos y reglas. Ver `medirBase`.
 */
import { avisoNombre } from '../../src/shared/fe/contenidoArticulo'
import { contenidoDelDetalle, UC_EMPAQUE } from '../../src/shared/fe/contenidoDelDetalle'
import type { ProductoCat } from '../../src/shared/fe/costos'
import { guardaDePropuesta, motivoFueraDeLote } from '../../src/shared/fe/guardaIngesta'
import {
  aConfirmarPorDescripcion, aConfirmarPorFactor, aConfirmarPorPresentacion, alternativaPendiente, nombreNuevo, normalizar, propuestaCompleta,
  sugerirLinea, unidadLlave, type Contexto, type EmisorServicio, type LineaFe, type Propuesta, type ReglaCuenta, type ReglaProducto,
} from '../../src/shared/fe/sugerencias'

export interface LineaIngesta extends LineaFe {
  /** cuántas líneas de los 30 días son iguales a esta (mismo texto, código, unidades, CABYS, proveedor y local) */
  veces: number
  llave: string
  tipo_cambio: number | null
}
/** El artículo con su estado de contenido (222): `contenido_origen` separa «no va en recetas» (`no_aplica`). */
export interface ProductoIngesta extends ProductoCat {
  contenido_origen?: string | null
}
export interface DatosIngesta {
  productos: ProductoIngesta[]
  reglas: ReglaProducto[]
  reglasCuenta: ReglaCuenta[]
  emisores: EmisorServicio[]
  /** último costo ₡ por unidad de cada producto (la guarda ×3 del factor leído) */
  ultimo: Record<string, number | null>
  cuentaServicios: string | null
  lineas: LineaIngesta[]
}

/** Criterios de §6 fila 2. */
export const TOPE_AVISOS = 0.05
export const TOPE_BAJA_LOTE_PUNTOS = 2
export const TOPE_P2 = 0.1
/** Umbral alternativo del aviso de nombre a reportar si el fijado (0,5) pasa del 5 %. */
export const UMBRAL_ALTERNATIVO = 0.34

/** El filtro del lote de ANTES de la pieza 2 (copia literal de `InvPorFactura` en `main` f2030f79), solo para medir. */
function fueraDeLoteAntes(l: LineaFe, p: Propuesta, unidadDe: (id: string) => string | null | undefined): boolean {
  const soloUno = (p.tipo === 'producto' || p.tipo === 'cuenta') && !!p.soloUnoPorUno
  return soloUno || !!aConfirmarPorPresentacion(p) || !!aConfirmarPorFactor(l, p, unidadDe) || !!aConfirmarPorDescripcion(p) || alternativaPendiente(p)
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 10000) / 100 : 0)
const mediana = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }

export function medirIngesta(d: DatosIngesta, ahora: () => number = () => performance.now(), vueltasP2 = 5) {
  const porId = new Map(d.productos.map(p => [p.id, p]))
  const unidadDe = (id: string) => porId.get(id)?.unidad
  const ultimoDe = new Map(Object.entries(d.ultimo))
  const base: Omit<Contexto, 'reglas' | 'reglasCuenta'> = { productos: d.productos, ultimoDe, emisores: d.emisores, cuentaServicios: d.cuentaServicios }
  const sinLaSuya = (l: LineaIngesta): Contexto => ({
    ...base, tipoCambio: l.tipo_cambio,
    reglas: d.reglas.filter(r => !(r.location_id === l.location_id && r.proveedor === l.proveedor && r.llave === l.llave)),
    reglasCuenta: d.reglasCuenta.filter(r => !(r.location_id === l.location_id && r.proveedor === l.proveedor && r.llave === l.llave)),
  })
  const ctxs = d.lineas.map(sinLaSuya)

  let total = 0, aExistente = 0, distintasAExistente = 0
  let loteAntes = 0, loteDespues = 0, salenPorGuarda = 0
  let avisos = 0, avisosContenido = 0, avisosNombre = 0, avisosAmbos = 0, avisosAlt = 0
  let aud286 = 0, aud286SinGuardaContenido = 0, guardaContenidoSinAud286 = 0
  const porOrigen: Record<string, { propuestas: number; avisos: number }> = {}
  const props = d.lineas.map((l, i) => sugerirLinea(l, ctxs[i]))
  const guardas = d.lineas.map((l, i) => guardaDePropuesta(l, props[i], id => porId.get(id)))
  // ronda 2: el grupo (misma llave de proveedor y local) con CUALQUIER renglón con aviso sale entero del lote
  const grupo = (l: LineaIngesta) => `${l.location_id}|${l.proveedor}|${l.llave}`
  const gruposConAviso = new Set(d.lineas.filter((_, i) => guardas[i]?.fueraDeLote).map(grupo))
  d.lineas.forEach((l, i) => {
    const w = l.veces
    total += w
    const p = props[i]
    const g = guardas[i]
    const completa = propuestaCompleta(p)
    const antes = completa && !fueraDeLoteAntes(l, p, unidadDe)
    const despues = completa && !gruposConAviso.has(grupo(l)) && !motivoFueraDeLote(l, p, unidadDe, g)
    if (antes) loteAntes += w
    if (despues) loteDespues += w
    if (antes && !despues && (g?.fueraDeLote || gruposConAviso.has(grupo(l)))) salenPorGuarda += w
    if (p.tipo !== 'producto' || !p.producto_id) return
    aExistente += w; distintasAExistente += 1
    const o = (porOrigen[p.origen] ??= { propuestas: 0, avisos: 0 })
    o.propuestas += w
    if (g?.fueraDeLote) { avisos += w; o.avisos += w }
    if (g?.aviso === 'otro_contenido') avisosContenido += w
    if (g?.aviso === 'nombre') avisosNombre += w
    if (g?.aviso === 'ambos') avisosAmbos += w
    const prod = porId.get(p.producto_id)
    if (prod && (g?.contenido || avisoNombre(l, prod, UMBRAL_ALTERNATIVO))) avisosAlt += w
    if (p.presentacion) { aud286 += w; if (!g?.contenido) aud286SinGuardaContenido += w }
    if (g?.contenido && !p.presentacion) guardaContenidoSinAud286 += w
  })

  // P2: la cascada como la corre la pantalla, sobre TODAS las líneas (con sus repeticiones) × 3; hoy contra con la guarda
  const expandidas = d.lineas.flatMap((l, i) => Array.from({ length: l.veces * 3 }, () => i))
  const vuelta = (conGuarda: boolean) => {
    const t0 = ahora()
    for (const i of expandidas) {
      const l = d.lineas[i]
      const p = sugerirLinea(l, ctxs[i])
      if (conGuarda) motivoFueraDeLote(l, p, unidadDe, guardaDePropuesta(l, p, id => porId.get(id)))
      else fueraDeLoteAntes(l, p, unidadDe)
    }
    return ahora() - t0
  }
  vuelta(true); vuelta(false) // calentar
  const hoy: number[] = [], con: number[] = []
  for (let k = 0; k < vueltasP2; k += 1) { hoy.push(vuelta(false)); con.push(vuelta(true)) }
  const msHoy = mediana(hoy), msCon = mediana(con)

  const porLocal = medirBase(d, props, (l, i) => propuestaCompleta(props[i]) && !gruposConAviso.has(grupo(l)) && !motivoFueraDeLote(l, props[i], unidadDe, guardas[i]))

  const pctAvisos = pct(avisos, aExistente)
  const puntosLote = Math.round((pct(loteAntes, total) - pct(loteDespues, total)) * 100) / 100
  return {
    lineas: { total, distintas: d.lineas.length, aArticuloExistente: aExistente, distintasAArticuloExistente: distintasAExistente },
    avisos: { total: avisos, pct: pctAvisos, otroContenido: avisosContenido, nombre: avisosNombre, ambos: avisosAmbos, porOrigen,
      conUmbral034: { total: avisosAlt, pct: pct(avisosAlt, aExistente) } },
    lote: { antes: loteAntes, despues: loteDespues, pctAntes: pct(loteAntes, total), pctDespues: pct(loteDespues, total), bajaPuntos: puntosLote, salenPorGuarda },
    aud286: { avisaba: aud286, sinGuardaDeContenido: aud286SinGuardaContenido, guardaContenidoNueva: guardaContenidoSinAud286 },
    p2: { lineasX3: expandidas.length, msHoy: Math.round(msHoy * 10) / 10, msConGuarda: Math.round(msCon * 10) / 10, subida: pct(msCon - msHoy, msHoy) },
    criterios: {
      avisosHasta5: pctAvisos <= TOPE_AVISOS * 100,
      loteBajaHasta2Puntos: puntosLote <= TOPE_BAJA_LOTE_PUNTOS,
      p2Hasta10: msCon <= msHoy * (1 + TOPE_P2),
    },
    base: { porLocal },
  }
}


// ── Medición base (PR 1 ola 1) ─────────────────────────────────────────────────────────────────────────────────────
/** Categorías de bebida: su base natural es ml (la misma lista que `BEBIDAS` de `contenidoArticulo.ts`). */
export const CATEGORIAS_LIQUIDAS: ReadonlySet<string> = new Set(['bebidas_sin_alcohol', 'cervezas', 'licores', 'vinos'])
/** Las formas de «caja» que un alias uniría en la llave (hallazgo 406): «cj», «cja», «caja», «cajas». Todas de `UC_EMPAQUE`. */
export const ALIAS_CAJA: ReadonlySet<string> = new Set(['cj', 'cja', 'caja', 'cajas'])
const conAliasCaja = (u: string) => (ALIAS_CAJA.has(u.replace(/\.$/, '')) ? 'caja' : u)
/** «oz» (u «onz», «onza», «onzas») como palabra en el detalle normalizado. */
const RE_OZ = /(^|[^a-z])(oz|onz|onzas?)(?![a-z])/
/** «N gl» / «N,N gl»: el galón abreviado «gl» con número delante (no está en la tabla de medidas). */
const RE_GL = /\d+(?:[.,]\d+)?\s*gl(?![a-z])/

/** Contenido en g o ml leído del detalle (lo que «da contenido»; empaque en ud no cuenta). */
const daContenido = (l: LineaFe) => {
  const c = contenidoDelDetalle(l.detalle, l.unidad, l.unidad_comercial, l.cabys)
  return c.factorPropuesto !== null && c.base !== 'ud'
}

export interface BaseLocal {
  /** (a) líneas (con repeticiones) y cuántas tienen regla vigente (misma llave de proveedor y local) */
  reglas: { lineas: number; conReglaProducto: number; conReglaCuenta: number; conRegla: number; pct: number }
  /** (b) líneas SIN regla vigente: con propuesta completa (aceptable tal cual) y las que entran en «Aceptar las N sugeridas» */
  lote: { sinRegla: number; completas: number; entran: number }
  /** (c) artículos activos sin unidad base, aparte los «no va en recetas» */
  articulos: { activos: number; sinUnidadBase: number; noAplica: number }
  /** (d) categoría líquida con base g, y alimentos con base ml */
  baseRara: { liquidaEnG: number; alimentoEnMl: number }
  /** (e) líneas con «oz» y con «N gl» en el detalle, y cuántas de cada una dan contenido (g o ml) */
  detalle: { oz: number; ozConContenido: number; gl: number; glConContenido: number }
  /** (f) unidad comercial de empaque con factor 1: en la propuesta (como si llegaran) y en las reglas vigentes */
  empaqueFactor1: { propuestas: number; reglas: number }
  /** (g) pares de artículos activos con el mismo `nombreNuevo()` (y en cuántos grupos) */
  mismoNombre: { pares: number; grupos: number }
  /** (h) códigos (proveedor + código) con más de una unidad en líneas y reglas, y cuántos uniría el alias de caja */
  codigos: { conMasDeUnaUnidad: number; aliasCajaUne: number; quedanEnUna: number }
}

const vacio = (): BaseLocal => ({
  reglas: { lineas: 0, conReglaProducto: 0, conReglaCuenta: 0, conRegla: 0, pct: 0 },
  lote: { sinRegla: 0, completas: 0, entran: 0 },
  articulos: { activos: 0, sinUnidadBase: 0, noAplica: 0 },
  baseRara: { liquidaEnG: 0, alimentoEnMl: 0 },
  detalle: { oz: 0, ozConContenido: 0, gl: 0, glConContenido: 0 },
  empaqueFactor1: { propuestas: 0, reglas: 0 },
  mismoNombre: { pares: 0, grupos: 0 },
  codigos: { conMasDeUnaUnidad: 0, aliasCajaUne: 0, quedanEnUna: 0 },
})

/**
 * Conteos base por local (pieza 6 de la spec; solo números). `props` = la propuesta de cada línea «como si llegara»
 * (sin su propia regla); `entraEnLote` = el criterio de «Aceptar las N sugeridas» de la pantalla (con la guarda y el grupo).
 * Para una línea SIN regla vigente, «como si llegara» es la cascada de hoy: no hay regla propia que sacar.
 */
export function medirBase(d: DatosIngesta, props: readonly Propuesta[], entraEnLote: (l: LineaIngesta, i: number) => boolean): Record<string, BaseLocal> {
  const out: Record<string, BaseLocal> = {}
  const de = (loc: string) => (out[loc] ??= vacio())
  const k3 = (loc: string, prov: string, llave: string) => `${loc}|${prov}|${llave}`
  const conProd = new Set(d.reglas.map(r => k3(r.location_id, r.proveedor, r.llave)))
  const conCuenta = new Set(d.reglasCuenta.map(r => k3(r.location_id, r.proveedor, r.llave)))
  const unidadesDe = new Map<string, Set<string>>()
  const anotarUnidad = (loc: string, prov: string, codigo: string | null, u: string) => {
    const c = (codigo ?? '').trim()
    if (!c) return
    const k = k3(loc, prov, c)
    const s = unidadesDe.get(k) ?? new Set<string>()
    s.add(u)
    unidadesDe.set(k, s)
  }

  d.lineas.forEach((l, i) => {
    const b = de(l.location_id)
    const w = l.veces
    const p = props[i]
    // (a)
    const rp = conProd.has(k3(l.location_id, l.proveedor, l.llave))
    const rc = conCuenta.has(k3(l.location_id, l.proveedor, l.llave))
    b.reglas.lineas += w
    if (rp) b.reglas.conReglaProducto += w
    if (rc) b.reglas.conReglaCuenta += w
    if (rp || rc) b.reglas.conRegla += w
    // (b)
    if (!rp && !rc) {
      b.lote.sinRegla += w
      if (propuestaCompleta(p)) b.lote.completas += w
      if (entraEnLote(l, i)) b.lote.entran += w
    }
    // (e)
    const det = normalizar(l.detalle) ?? ''
    const oz = RE_OZ.test(det), gl = RE_GL.test(det)
    if (oz || gl) {
      const da = daContenido(l)
      if (oz) { b.detalle.oz += w; if (da) b.detalle.ozConContenido += w }
      if (gl) { b.detalle.gl += w; if (da) b.detalle.glConContenido += w }
    }
    // (f) propuesta a artículo (existente o nuevo) con factor 1 sobre una unidad comercial de empaque
    if (UC_EMPAQUE.has(normalizar(l.unidad_comercial) ?? '') && (p.tipo === 'producto' || p.tipo === 'nuevo') && p.factor === 1) b.empaqueFactor1.propuestas += w
    // (h)
    anotarUnidad(l.location_id, l.proveedor, l.codigo, unidadLlave(l.unidad, l.unidad_comercial))
  })

  for (const r of d.reglas) {
    if (UC_EMPAQUE.has(r.unidad) && r.factor === 1) de(r.location_id).empaqueFactor1.reglas += 1
    anotarUnidad(r.location_id, r.proveedor, r.codigo_comercial, r.unidad)
  }

  const nombres = new Map<string, Map<string, number>>()
  for (const p of d.productos) {
    const b = de(p.location_id)
    // (c)
    b.articulos.activos += 1
    if (p.contenido_origen === 'no_aplica') b.articulos.noAplica += 1
    else if (!p.unidad_base) b.articulos.sinUnidadBase += 1
    // (d)
    if (CATEGORIAS_LIQUIDAS.has(p.categoria) && p.unidad_base === 'g') b.baseRara.liquidaEnG += 1
    if (p.categoria === 'alimentos' && p.unidad_base === 'ml') b.baseRara.alimentoEnMl += 1
    // (g)
    const n = normalizar(nombreNuevo(p.nombre))
    if (!n) continue
    const m = nombres.get(p.location_id) ?? new Map<string, number>()
    m.set(n, (m.get(n) ?? 0) + 1)
    nombres.set(p.location_id, m)
  }
  for (const [loc, m] of nombres) {
    for (const c of m.values()) if (c > 1) { de(loc).mismoNombre.pares += (c * (c - 1)) / 2; de(loc).mismoNombre.grupos += 1 }
  }

  for (const [k, us] of unidadesDe) {
    if (us.size < 2) continue
    const b = de(k.slice(0, k.indexOf('|')))
    b.codigos.conMasDeUnaUnidad += 1
    const unidas = new Set([...us].map(conAliasCaja)).size
    if (unidas < us.size) b.codigos.aliasCajaUne += 1
    if (unidas === 1) b.codigos.quedanEnUna += 1
  }

  for (const b of Object.values(out)) b.reglas.pct = pct(b.reglas.conRegla, b.reglas.lineas)
  return out
}

// ── El JSON compacto de `extraerIngesta.sql` → DatosIngesta ─────────────────────────────────────────────────────────
type Fila = readonly unknown[]
interface Compacto {
  campos: unknown; servicios: boolean
  productos: Fila[] | null; reglas: Fila[] | null; reglasCuenta: Fila[] | null; emisores: Fila[] | null
  ultimo: Record<string, number | null> | null; lineas: Fila[] | null
}
const txt = (v: unknown) => (v === null || v === undefined ? null : String(v))
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v))

/** Acepta el JSON tal cual sale de `extraerIngesta.sql` (listas por posición, con «campos») o ya armado como `DatosIngesta`. */
export function aDatosIngesta(crudo: unknown): DatosIngesta {
  const c = crudo as Compacto
  if (!c || typeof c !== 'object' || !('campos' in c)) return crudo as DatosIngesta
  return {
    productos: (c.productos ?? []).map(f => ({
      id: String(f[0]), location_id: String(f[1]), nombre: String(f[2] ?? ''), unidad: String(f[3] ?? ''), area: String(f[4] ?? ''),
      categoria: String(f[5] ?? ''), cuenta_pl: String(f[6] ?? ''),
      unidad_base: (txt(f[7]) as ProductoIngesta['unidad_base']) ?? null, contenido_base: num(f[8]), contenido_origen: txt(f[9]),
    })),
    reglas: (c.reglas ?? []).map(f => ({
      location_id: String(f[0]), proveedor: String(f[1]), llave: String(f[2]), codigo_comercial: txt(f[3]), cabys: txt(f[4]),
      unidad: String(f[5]), producto_id: String(f[6]), factor: Number(f[7]),
    })),
    reglasCuenta: (c.reglasCuenta ?? []).map(f => ({
      location_id: String(f[0]), proveedor: String(f[1]), llave: String(f[2]), cuenta_pl: String(f[3]), creado_en: String(f[4]),
    })),
    emisores: (c.emisores ?? []).map(f => ({ location_id: String(f[0]), cedula: String(f[1]), es_servicio: !!f[2], cuenta_pl: txt(f[3]) })),
    ultimo: c.ultimo ?? {},
    cuentaServicios: c.servicios ? 'servicios' : null,
    lineas: (c.lineas ?? []).map((f, i) => {
      const cantidad = num(f[11]), sub = num(f[12])
      return {
        location_id: String(f[0]), proveedor: String(f[1]), numero_linea: i + 1, codigo: txt(f[2]), cabys: txt(f[3]), detalle: txt(f[4]),
        unidad: txt(f[5]), unidad_comercial: txt(f[6]), impuesto_tarifa: num(f[7]), llave: String(f[8]), veces: Number(f[9]), tipo_cambio: num(f[10]),
        cantidad, subtotal: sub, monto_total: sub, precio_unitario: cantidad && sub !== null ? sub / cantidad : null,
        descuento: null, impuesto_monto: null, total_linea: null,
      }
    }),
  }
}
