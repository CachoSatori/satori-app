/**
 * Inventario C4 — arranque del conteo desde las planillas de Drive (mig 249, `inv_conteo_importar`).
 *
 * Lee las planillas (libros de SheetJS), mapea cada producto de la planilla a un `inv_productos` del local y arma el
 * PLAN que carga la 249: lugares de guardado con su orden, qué productos van en cada uno (en el orden de la planilla) y
 * los conteos COMPLETOS como historia importada. Pura: no escribe nada ni habla con la base.
 *
 * Fuentes que entiende (las del local hoy; el formato se reconoce por los encabezados, no por la posición fija):
 *  · «Gerencia» (una por área): hoja «Productos» (ID, Activo, Producto y una columna «Sí» por lugar, entre «Par» y
 *    «Notas») y hoja «Conteos» (una fila por producto, lugar y fecha; «Prueba» y «Reemplazado» no cuentan).
 *  · «Vieja» (barra): una hoja por mes con bloques «… FECHA d/m»; en cada bloque una columna por lugar hasta «TOTALES».
 *
 * Reglas (no se adivina nada):
 *  · Mapeo con certeza: las palabras significativas (las de `palabras()` de sugerencias.ts: sin acentos, plurales ni
 *    medidas) son las MISMAS en la planilla y en la app, de los dos lados, y los números también (salvo los de medida de
 *    la app: «750 ml»), ver `coincideExacto`; ese producto es el ÚNICO que cumple entre los activos que admite el área
 *    (barra ← barra · cocina ← cocina, sushi · general → cualquiera, igual que la 247) y ningún otro producto de las
 *    planillas cae en el mismo. Lo demás va a «sin mapear» con su motivo y hasta tres parecidos (por `similitud`) para
 *    que lo resuelva una persona. Además la unidad tiene que ser de la misma clase (`claseUnidad`): 3 botellas no son
 *    3 litros. Todos los pares mapeados salen en «mapeados.json» para que los jefes los firmen antes de la carga.
 *  · Vacío no es cero: un lugar se importa en una fecha solo si TODOS sus productos mapeados tienen número; si no, es
 *    parcial y no entra (no ancla). Un producto contado dos veces en el mismo lugar y fecha: ese lugar no entra.
 *  · Una fecha en la que un producto mapeado tiene número > 0 en un lugar que no es el suyo (según «Productos») no
 *    entra en ningún lugar: el ancla de ese día dejaría afuera ese número.
 *  · Fechas de la planilla vieja: «FECHA d/m» del encabezado, del mes de la hoja; una fecha de otro mes o repetida con
 *    números distintos no entra (repetida con los mismos números: una sola vez). Si la gerencia ya tiene esa fecha,
 *    manda la gerencia.
 *  · Repetible: el origen de cada pieza es archivo|hoja|fila (|columna)|fecha; la 249 saltea lo que ya cargó.
 */
import * as XLSX from 'xlsx'
import { normalizar, palabras, similitud } from '../../src/shared/fe/sugerencias'

export type Area = 'barra' | 'cocina'
export interface ProductoPlanilla { area: Area; id: string; fila: number; nombre: string; unidad: string; activo: boolean; lugares: string[] }
export interface CatalogoPlanilla { area: Area; archivo: string; hoja: string; lugares: string[]; productos: ProductoPlanilla[] }
/** Una celda contada: producto de la planilla (por su ID) en un lugar y una fecha. cantidad null = vacío. */
export interface Obs { archivo: string; hoja: string; bloque: string; fila: number; col: number; fecha: string; lugar: string; producto: string; cantidad: number | null }
export interface ProductoApp { id: string; nombre: string; unidad: string; area: string; activo: boolean }
export interface Fuente { obs: Obs[]; omitidos: Record<string, number> }

type Fila = unknown[]
const filas = (ws: XLSX.WorkSheet): Fila[] => XLSX.utils.sheet_to_json<Fila>(ws, { header: 1, raw: true, defval: null, blankrows: true })
const txt = (v: unknown) => (v == null ? '' : String(v).trim())
const norm = (v: unknown) => normalizar(txt(v)) ?? ''
const sumar = (r: Record<string, number>, k: string, n = 1) => { r[k] = (r[k] ?? 0) + n }
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const iso = (y: number, m: number, d: number) => {
  const f = new Date(Date.UTC(y, m - 1, d))
  return f.getUTCFullYear() === y && f.getUTCMonth() === m - 1 && f.getUTCDate() === d
    ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null
}
/** Fecha de una celda: número de serie de la planilla o texto AAAA-MM-DD. */
export function fechaCelda(v: unknown): string | null {
  if (typeof v === 'number') {
    const p = XLSX.SSF.parse_date_code(v)
    return p ? iso(p.y, p.m, p.d) : null
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(txt(v))
  return m ? iso(+m[1], +m[2], +m[3]) : null
}

// ── Gerencia ───────────────────────────────────────────────────────────────────────────────────────────────────────
export function leerCatalogo(wb: XLSX.WorkBook, area: Area, archivo: string, hoja = 'Productos'): CatalogoPlanilla {
  const ws = wb.Sheets[hoja]
  if (!ws) throw new Error(`falta la hoja «${hoja}»`)
  const fs = filas(ws)
  const h = fs.findIndex(f => f.some(c => txt(c) === 'ID') && f.some(c => txt(c) === 'Producto'))
  if (h < 0) throw new Error(`«${hoja}» sin encabezado ID / Producto`)
  const cab = fs[h].map(txt)
  const col = (n: string) => cab.indexOf(n)
  const [cId, cAct, cProd, cUni, cPar, cNotas] = [col('ID'), col('Activo'), col('Producto'), col('Unidad'), col('Par'), col('Notas')]
  if ([cId, cAct, cProd, cUni, cPar, cNotas].some(c => c < 0) || cNotas <= cPar + 1) throw new Error(`«${hoja}» sin las columnas esperadas`)
  const lugares = cab.slice(cPar + 1, cNotas).filter(l => l !== '')
  const productos: ProductoPlanilla[] = []
  fs.forEach((f, i) => {
    if (i <= h || !/^[A-Z]{2,5}-\d+$/.test(txt(f[cId]))) return
    productos.push({
      area, id: txt(f[cId]), fila: i + 1, nombre: txt(f[cProd]), unidad: txt(f[cUni]), activo: norm(f[cAct]) === 'si',
      lugares: lugares.filter((_, k) => norm(f[cPar + 1 + k]) === 'si'),
    })
  })
  return { area, archivo, hoja, lugares, productos }
}

export function leerConteosGerencia(wb: XLSX.WorkBook, cat: CatalogoPlanilla, archivo: string, hoja = 'Conteos'): Fuente {
  const ws = wb.Sheets[hoja]
  if (!ws) throw new Error(`falta la hoja «${hoja}»`)
  const fs = filas(ws)
  const h = fs.findIndex(f => f.some(c => txt(c) === 'Fecha del conteo'))
  if (h < 0) throw new Error(`«${hoja}» sin encabezado`)
  const cab = fs[h].map(txt)
  const [cF, cL, cId, cC, cE] = ['Fecha del conteo', 'Lugar', 'ID', 'Cantidad', 'Estado'].map(n => cab.indexOf(n))
  if ([cF, cL, cId, cC, cE].some(c => c < 0)) throw new Error(`«${hoja}» sin las columnas esperadas`)
  const ids = new Set(cat.productos.map(p => p.id))
  const obs: Obs[] = []
  const omitidos: Record<string, number> = {}
  fs.forEach((f, i) => {
    if (i <= h || f.every(c => c == null || txt(c) === '')) return
    const estado = norm(f[cE])
    if (estado === 'prueba' || estado === 'reemplazado') return sumar(omitidos, `filas_${estado}`)
    const fecha = fechaCelda(f[cF])
    if (!fecha) return sumar(omitidos, 'filas_sin_fecha')
    if (!cat.lugares.includes(txt(f[cL]))) return sumar(omitidos, 'filas_lugar_desconocido')
    if (!ids.has(txt(f[cId]))) return sumar(omitidos, 'filas_producto_desconocido')
    obs.push({ archivo, hoja, bloque: 'conteos', fila: i + 1, col: cC + 1, fecha, lugar: txt(f[cL]), producto: txt(f[cId]), cantidad: num(f[cC]) })
  })
  return { obs, omitidos }
}

// ── Planilla vieja (bloques por fecha) ─────────────────────────────────────────────────────────────────────────────
const MESES: [RegExp, number][] = [[/enero/, 1], [/febrero/, 2], [/marzo/, 3], [/abril/, 4], [/mayo/, 5], [/junio/, 6],
  [/julio/, 7], [/agosto/, 8], [/sep(tiembre)?\b/, 9], [/oct(ubre)?\b/, 10], [/nov(iembre)?\b/, 11], [/dic(iembre)?\b/, 12]]
export const mesDeHoja = (titulo: string) => MESES.find(([r]) => r.test(norm(titulo)))?.[1] ?? null

export function leerPlanillaVieja(wb: XLSX.WorkBook, cat: CatalogoPlanilla, archivo: string, anio: number): Fuente {
  const omitidos: Record<string, number> = {}
  const porNombre = new Map<string, ProductoPlanilla[]>()
  for (const p of cat.productos) porNombre.set(norm(p.nombre), [...(porNombre.get(norm(p.nombre)) ?? []), p])
  const lugarDe = new Map(cat.lugares.map(l => [norm(l), l]))
  const bloques: { fecha: string; obs: Obs[] }[] = []
  for (const hoja of wb.SheetNames) {
    const mes = mesDeHoja(hoja)
    if (!mes) { sumar(omitidos, 'hojas_sin_mes'); continue }
    const fs = filas(wb.Sheets[hoja])
    ;(fs[0] ?? []).forEach((cel, c) => {
      const t = txt(cel)
      if (t === '') return
      const m = /FECHA\s*:?\s*(\d{1,2})\s*\/\s*(\d{1,2})\b/i.exec(t)
      if (!m) return sumar(omitidos, 'bloques_sin_fecha')
      const fecha = iso(anio, +m[2], +m[1])
      if (!fecha) return sumar(omitidos, 'bloques_fecha_invalida')
      if (+m[2] !== mes) return sumar(omitidos, 'bloques_fecha_de_otro_mes')
      const cols: [number, string][] = []
      for (let k = c + 1; k < (fs[2] ?? []).length; k++) {
        const v = norm(fs[2][k])
        if (v === '' || v === 'totales') break
        const l = lugarDe.get(v)
        if (l) cols.push([k, l])
        else sumar(omitidos, 'columnas_lugar_desconocido')
      }
      if (!cols.length) return sumar(omitidos, 'bloques_sin_lugares')
      const obs: Obs[] = []
      for (let i = 3; i < fs.length; i++) {
        const nombre = norm(fs[i][c])
        if (!nombre) continue
        const ps = porNombre.get(nombre)
        if (!ps || ps.length !== 1) {
          if (cols.some(([k]) => num(fs[i][k]) !== null)) sumar(omitidos, 'filas_con_numero_sin_producto')
          continue
        }
        for (const [k, l] of cols) obs.push({ archivo, hoja, bloque: `C${c + 1}`, fila: i + 1, col: k + 1, fecha, lugar: l, producto: ps[0].id, cantidad: num(fs[i][k]) })
      }
      if (!obs.some(o => o.cantidad !== null)) return sumar(omitidos, 'bloques_vacios')
      bloques.push({ fecha, obs })
    })
  }
  // una fecha en dos bloques: con los mismos números, una vez; con números distintos, ninguna
  const firma = (os: Obs[]) => os.map(o => `${o.producto}|${o.lugar}|${o.cantidad}`).sort().join(';')
  const obs: Obs[] = []
  for (const fecha of [...new Set(bloques.map(b => b.fecha))]) {
    const bs = bloques.filter(b => b.fecha === fecha)
    if (bs.every(b => firma(b.obs) === firma(bs[0].obs))) {
      obs.push(...bs[0].obs)
      if (bs.length > 1) sumar(omitidos, 'bloques_repetidos_iguales', bs.length - 1)
    } else sumar(omitidos, 'bloques_fecha_repetida_distinta', bs.length)
  }
  return { obs, omitidos }
}

/** Une fuentes por prioridad: una fecha la aporta SOLO la primera fuente que la tiene. */
export function unirFuentes(fuentes: Fuente[]): Fuente {
  const vistas = new Set<string>()
  const obs: Obs[] = []
  const omitidos: Record<string, number> = {}
  for (const f of fuentes) {
    for (const [k, n] of Object.entries(f.omitidos)) sumar(omitidos, k, n)
    const propias = new Set(f.obs.map(o => o.fecha))
    for (const fecha of propias) if (vistas.has(fecha)) sumar(omitidos, 'fechas_ya_en_otra_fuente')
    obs.push(...f.obs.filter(o => !vistas.has(o.fecha)))
    for (const fecha of propias) vistas.add(fecha)
  }
  return { obs, omitidos }
}

// ── Mapeo ──────────────────────────────────────────────────────────────────────────────────────────────────────────
/** El área del lugar admite el producto: misma regla que `_inv_area_admite` (247) y `_inv_importado_admite` (249). */
export const areaAdmite = (lugar: Area, producto: string) =>
  producto === 'general' || (lugar === 'barra' && producto === 'barra') || (lugar === 'cocina' && (producto === 'cocina' || producto === 'sushi'))
const numeros = (s: string) => new Set((normalizar(s) ?? '').match(/\d+/g) ?? [])
/** Números que son medida o empaque («750 ml», «1L», «1x24»): no dicen QUÉ producto es (sí cuál presentación). */
const MEDIDA_NUM = /\d+(?:[.,]\d+)?\s*(?:kgs?|grs?|gramos?|g|lbs?|mls?|lts?|litros?|l|cc|oz|gal|gl[sn]?)(?![a-z])|\d+x\d+[a-z]*/g
const numerosQueDicenQue = (s: string) => numeros((normalizar(s) ?? '').replace(MEDIDA_NUM, ' '))
/**
 * Coincidencia EXACTA de los dos lados (ronda 2, verificador 11-dic: el mapeo de un solo lado asignaba «Leche» a «Leche de
 * coco»). Las palabras significativas (`palabras()`: sin acentos, plurales, medidas ni empaques) son las MISMAS en la
 * planilla y en la app; los números de la planilla están en la app, y los números de la app que no son medida («7» de
 * «Ron 7 años», «0» de «Marca 0.0») están en la planilla. Una palabra o un número de más en cualquiera de los dos lados =
 * dudoso = no coincide (va a «sin mapear» con sus parecidos para que lo resuelva una persona).
 */
export function coincideExacto(nombrePlanilla: string, nombreApp: string): boolean {
  const P = palabras(nombrePlanilla)
  const A = palabras(nombreApp)
  if (!P.size || P.size !== A.size || ![...P].every(w => A.has(w))) return false
  const NP = numeros(nombrePlanilla)
  const NA = numeros(nombreApp)
  return [...NP].every(n => NA.has(n)) && [...numerosQueDicenQue(nombreApp)].every(n => NP.has(n))
}

/**
 * Unidad en la que se cuenta. Lo que se cuenta «por pieza» (botella, unidad, paquete, cubeta, orden) es la misma clase,
 * como en sugerencias.ts (D3: «Unid» = 1 ud = 1 botella = 1 paquete…); gramos, litros y galones, cada uno la suya. Una
 * unidad que no está en la tabla: null (no se mapea).
 */
const CLASE_UNIDAD: Record<string, string> = {
  botella: 'pieza', bot: 'pieza', unidad: 'pieza', ud: 'pieza', paq: 'pieza', paquete: 'pieza', cubeta: 'pieza', orden: 'pieza',
  ordenes: 'pieza', g: 'g', gramos: 'g', lt: 'litro', litro: 'litro', l: 'litro', gal: 'galon', galon: 'galon',
}
export const claseUnidad = (u: string | null | undefined) => CLASE_UNIDAD[norm(u)] ?? null

export type Motivo = 'sin_candidato' | 'ambiguo' | 'compartido' | 'unidad_distinta' | 'rechazado_por_jefe' | 'manual_invalido'
export interface SinMapear { area: Area; id: string; fila: number; nombre: string; motivo: Motivo; candidatos: number; parecidos: { id: string; nombre: string; similitud: number }[] }
export interface Mapeo { mapa: Map<string, string>; sinMapear: SinMapear[]; inactivos: number; manuales: Set<string> }
/**
 * Lo que firmó el jefe en la planilla de revisión (fuera del repo: `mapeo-manual.json`). Clave área|ID de la planilla →
 * id de `inv_productos`, o null = «No / no está en la app» (también rechaza un par automático). Manda sobre el mapeo
 * automático, pero pasa por las MISMAS guardas: producto activo de la app, área que lo admite, misma clase de unidad y
 * nadie más de las planillas en el mismo producto; si no, queda sin mapear con motivo `manual_invalido`.
 */
export type MapeoManual = Map<string, string | null>

/** Mapea los productos de TODAS las planillas juntas (así un producto de la app no queda en dos áreas). Clave: área|ID. */
export function mapearProductos(planilla: ProductoPlanilla[], app: ProductoApp[], manual: MapeoManual = new Map()): Mapeo {
  const activos = app.filter(a => a.activo)
  const tent = new Map<string, string>()
  const sinMapear: SinMapear[] = []
  const manuales = new Set<string>()
  const parecidos = (p: ProductoPlanilla) => activos.filter(a => areaAdmite(p.area, a.area))
    .map(a => ({ id: a.id, nombre: a.nombre, similitud: Math.round(similitud(p.nombre, a.nombre) * 100) / 100 }))
    .filter(x => x.similitud > 0).sort((x, y) => y.similitud - x.similitud || x.nombre.localeCompare(y.nombre)).slice(0, 3)
  const vivos = planilla.filter(p => p.activo)
  for (const p of vivos) {
    const k = `${p.area}|${p.id}`
    if (manual.has(k)) {
      const elegido = manual.get(k)
      const a = elegido == null ? undefined : activos.find(x => x.id === elegido)
      if (elegido == null) sinMapear.push({ area: p.area, id: p.id, fila: p.fila, nombre: p.nombre, motivo: 'rechazado_por_jefe', candidatos: 0, parecidos: parecidos(p) })
      else if (!a || !areaAdmite(p.area, a.area) || claseUnidad(p.unidad) === null || claseUnidad(p.unidad) !== claseUnidad(a.unidad))
        sinMapear.push({ area: p.area, id: p.id, fila: p.fila, nombre: p.nombre, motivo: 'manual_invalido', candidatos: a ? 1 : 0, parecidos: parecidos(p) })
      else { tent.set(k, a.id); manuales.add(k) }
      continue
    }
    const c = activos.filter(a => areaAdmite(p.area, a.area) && coincideExacto(p.nombre, a.nombre))
    const cu = claseUnidad(p.unidad)
    if (c.length === 1 && cu !== null && cu === claseUnidad(c[0].unidad)) tent.set(`${p.area}|${p.id}`, c[0].id)
    else if (c.length === 1) sinMapear.push({ area: p.area, id: p.id, fila: p.fila, nombre: p.nombre, motivo: 'unidad_distinta', candidatos: 1, parecidos: parecidos(p) })
    else sinMapear.push({ area: p.area, id: p.id, fila: p.fila, nombre: p.nombre, motivo: c.length ? 'ambiguo' : 'sin_candidato', candidatos: c.length, parecidos: parecidos(p) })
  }
  const usos = new Map<string, number>()
  for (const v of tent.values()) usos.set(v, (usos.get(v) ?? 0) + 1)
  const mapa = new Map<string, string>()
  for (const p of vivos) {
    const k = `${p.area}|${p.id}`
    const v = tent.get(k)
    if (v === undefined) continue
    if (usos.get(v) === 1) mapa.set(k, v)
    else sinMapear.push({ area: p.area, id: p.id, fila: p.fila, nombre: p.nombre, motivo: 'compartido', candidatos: 1, parecidos: parecidos(p) })
  }
  for (const k of manuales) if (!mapa.has(k)) manuales.delete(k)
  return { mapa, sinMapear, inactivos: planilla.length - vivos.length, manuales }
}

// ── Plan para la 249 ───────────────────────────────────────────────────────────────────────────────────────────────
export interface PlanLugar { nombre: string; orden: number; origen: string; productos: { p: number; orden: number; origen: string }[] }
export interface PlanEnvio { l: number; f: string; a: number; h: string; b: string; x: [number, number, number, number][] }
export interface Plan { version: 1; local: string; area: Area; archivos: string[]; productos: string[]; lugares: PlanLugar[]; envios: PlanEnvio[] }
export interface Resumen {
  area: Area; lugares: number; lugares_sin_productos: number; asignaciones: number; productos_mapeados: number
  conteos_completos: number; conteos_parciales: number; conteos_conflicto: number; conteos_fecha_con_fuera: number
  fechas_con_fuera: number; lineas: number; celdas_fuera_del_lugar: number
  desde: string | null; hasta: string | null; fechas: number
}

export function armarPlan(local: string, cat: CatalogoPlanilla, fuente: Fuente, mapeo: Mapeo): { plan: Plan; resumen: Resumen } {
  const appDe = (id: string) => mapeo.mapa.get(`${cat.area}|${id}`)
  const productos: string[] = []
  const idx = (uuid: string) => { let i = productos.indexOf(uuid); if (i < 0) { productos.push(uuid); i = productos.length - 1 } return i }
  const lugares: PlanLugar[] = []
  let sinProductos = 0
  cat.lugares.forEach((nombre, k) => {
    const ps = cat.productos.filter(p => p.activo && p.lugares.includes(nombre) && appDe(p.id))
    if (!ps.length) { sinProductos += 1; return }
    lugares.push({
      nombre, orden: (k + 1) * 10, origen: `${cat.archivo}|${cat.hoja}|lugar|${nombre}`,
      productos: ps.map((p, j) => ({ p: idx(appDe(p.id)!), orden: j + 1, origen: `${cat.archivo}|${cat.hoja}|R${p.fila}|${nombre}` })),
    })
  })
  const archivos: string[] = []
  const aIdx = (a: string) => { let i = archivos.indexOf(a); if (i < 0) { archivos.push(a); i = archivos.length - 1 } return i }
  const grupos = new Map<string, Obs[]>()
  for (const o of fuente.obs) {
    const k = [o.archivo, o.hoja, o.bloque, o.lugar, o.fecha].join('|')
    grupos.set(k, [...(grupos.get(k) ?? []), o])
  }
  // Una fecha en la que un producto mapeado tiene un número > 0 en un lugar que no es el suyo no entra ENTERA: si
  // entrara, el total de ese producto en el ancla quedaría corto (el número se perdería).
  const lugaresDe = new Map<string, Set<string>>()
  for (const x of lugares) for (const y of x.productos) lugaresDe.set(productos[y.p], new Set([...(lugaresDe.get(productos[y.p]) ?? []), x.nombre]))
  const fechasFuera = new Set(fuente.obs.filter(o => {
    const u = appDe(o.producto)
    return u !== undefined && (o.cantidad ?? 0) > 0 && !lugaresDe.get(u)?.has(o.lugar)
  }).map(o => o.fecha))
  const envios: PlanEnvio[] = []
  let parciales = 0, conflicto = 0, fuera = 0, porFechaFuera = 0
  const porLugarFecha = new Set<string>()
  for (const os of grupos.values()) {
    const o0 = os[0]
    const l = lugares.findIndex(x => x.nombre === o0.lugar)
    if (l < 0) continue
    const esperados = new Set(lugares[l].productos.map(x => x.p))
    const lin = new Map<number, Obs[]>()
    for (const o of os) {
      const u = appDe(o.producto)
      const p = u === undefined ? -1 : productos.indexOf(u)
      if (!esperados.has(p)) { if ((o.cantidad ?? 0) > 0) fuera += 1; continue }
      lin.set(p, [...(lin.get(p) ?? []), o])
    }
    if ([...lin.values()].some(v => v.length > 1)) { conflicto += 1; continue }
    if ([...esperados].some(p => lin.get(p)?.[0].cantidad == null)) { parciales += 1; continue }
    if (fechasFuera.has(o0.fecha)) { porFechaFuera += 1; continue }
    const clave = `${o0.lugar}|${o0.fecha}`
    if (porLugarFecha.has(clave)) throw new Error(`dos conteos para ${clave}: las fuentes no se unieron bien`)
    porLugarFecha.add(clave)
    envios.push({
      l, f: o0.fecha, a: aIdx(o0.archivo), h: o0.hoja, b: o0.bloque,
      x: [...lin.entries()].sort((a, b) => a[0] - b[0]).map(([p, [o]]) => [p, o.cantidad!, o.fila, o.col]),
    })
  }
  envios.sort((a, b) => a.f.localeCompare(b.f) || a.l - b.l)
  const fechas = [...new Set(envios.map(e => e.f))].sort()
  return {
    plan: { version: 1, local, area: cat.area, archivos, productos, lugares, envios },
    resumen: {
      area: cat.area, lugares: lugares.length, lugares_sin_productos: sinProductos,
      asignaciones: lugares.reduce((n, x) => n + x.productos.length, 0), productos_mapeados: productos.length,
      conteos_completos: envios.length, conteos_parciales: parciales, conteos_conflicto: conflicto,
      conteos_fecha_con_fuera: porFechaFuera, fechas_con_fuera: fechasFuera.size,
      lineas: envios.reduce((n, e) => n + e.x.length, 0), celdas_fuera_del_lugar: fuera,
      desde: fechas[0] ?? null, hasta: fechas.at(-1) ?? null, fechas: fechas.length,
    },
  }
}

// ── Sugerencias para «Ubicar productos» (mig 251, `inv_ubicar_propuestas_cargar`) ────────────────────────────────────
export interface PlanPropuestas {
  version: 1; local: string; area: Area
  propuestas: { origen: string; producto_id: string; lugar_origen: string; nombre: string }[]
}
/**
 * Un producto «sin mapear» de la planilla se propone en sus lugares con su parecido más alto (el primero de
 * `parecidos`, ya ordenado por similitud) para que el jefe lo confirme con un toque. No se propone: lo que no tiene
 * parecido, un parecido que ya quedó mapeado (ya está ubicado por la 249) ni un producto de la planilla sin lugares.
 * El lugar va por su origen de la 249 (`archivo|hoja|lugar|nombre`); si ese lugar no se creó, la 251 lo saltea.
 */
export function armarPropuestas(local: string, cat: CatalogoPlanilla, mapeo: Mapeo): PlanPropuestas {
  const mapeados = new Set(mapeo.mapa.values())
  const propuestas: PlanPropuestas['propuestas'] = []
  for (const s of mapeo.sinMapear) {
    if (s.area !== cat.area || !s.parecidos.length || mapeados.has(s.parecidos[0].id)) continue
    const p = cat.productos.find(x => x.id === s.id && x.fila === s.fila)
    for (const lugar of p?.lugares ?? []) {
      propuestas.push({
        origen: `${cat.archivo}|${cat.hoja}|R${s.fila}|${lugar}|sugerencia`, producto_id: s.parecidos[0].id,
        lugar_origen: `${cat.archivo}|${cat.hoja}|lugar|${lugar}`, nombre: s.nombre,
      })
    }
  }
  return { version: 1, local, area: cat.area, propuestas }
}
