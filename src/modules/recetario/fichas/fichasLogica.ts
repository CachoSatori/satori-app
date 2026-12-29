/**
 * Recetario → «Fichas» (PR 1 de docs/specs/SPEC-recetario-consumo-por-producto.md §5): lógica pura de la vista de SOLO
 * LECTURA. Junta lo que la base deja leer por RLS (246: recetas, versiones, líneas, glosario; 248: la ficha de origen,
 * solo dueño y contador) y arma, por receta, su estado, sus líneas, las líneas que NO entraron al borrador y de dónde
 * vino. Sin plata: ninguna de estas tablas tiene columnas de plata (RC-1) y acá tampoco se agrega ninguna.
 *
 * «No entró» (la regla de la 248): una línea de la ficha de origen con `valida = false` (el lector la marcó dudosa) o
 * con una duda de la base («base: …») sobre su orden. Medido en staging (clon de prod): por ficha, las líneas que no
 * entraron = líneas de origen − líneas del borrador, sin excepción.
 */

import type { ItemAlergenos } from '../alergenos/alergenosLogica'

export type Area = 'cocina' | 'sushi' | 'barra'
export type TipoReceta = 'plato' | 'preparacion' | 'reventa'
export type EstadoFicha = 'publicada' | 'borrador' | 'sin_escribir'

export interface RecetaFila {
  id: string
  nombre: string
  area: Area
  tipo: TipoReceta
  activa: boolean
  id_origen: string | null
  categoria: string | null
}

export interface VersionFila {
  id: string
  receta_id: string
  location_id: string | null
  numero: number | null
  estado: string
  vigente_desde: string | null
  rinde_cantidad: number | null
  rinde_unidad: string | null
  porcion_texto: string | null
  pasos: unknown
  actualizado_en: string
}

export interface LineaFila {
  version_id: string
  orden: number
  insumo_id: string | null
  subreceta_id: string | null
  cantidad: number | null
  unidad: string
  nota: string | null
}

export interface InsumoFila { id: string; nombre: string; unidad_base: string }

/** Lo que la app lee de `inv_receta_importacion` (lista blanca: nada de la cabecera ni de plata). */
export interface ImportacionFila {
  receta_id: string
  referida: boolean
  estado: string
  resultado: string
  corrida_id: number
  actualizado_en: string
  version_id: string | null
  carpeta: string | null
  estado_fuente: string | null
  /** `fuente->lineas` de la 248. */
  lineas_origen: unknown
  dudas: unknown
}

export interface LineaVista {
  /** El ingrediente o la preparación que nombra. */
  refId: string | null
  orden: number
  /** Nombre del ingrediente o de la preparación. */
  nombre: string
  esPreparacion: boolean
  /** La preparación que lleva no tiene ninguna versión (está «sin escribir»). */
  preparacionSinEscribir: boolean
  cantidad: number | null
  unidad: string
  nota: string | null
}

export interface LineaAfuera {
  orden: number
  texto: string
  cantidad: number | null
  unidad: string | null
  motivo: string
}

export interface OrigenVista {
  /** `drive`: ficha con archivo propio · `referida`: la nombra otra ficha y no tiene archivo · `app`: hecha en la app. */
  tipo: 'drive' | 'referida' | 'app'
  idDrive: string | null
  carpeta: string | null
  estadoFuente: string | null
  corrida: number | null
  importadaEn: string | null
}

export interface FichaVista {
  id: string
  nombre: string
  area: Area
  tipo: TipoReceta
  categoria: string | null
  activa: boolean
  estado: EstadoFicha
  numero: number | null
  vigenteDesde: string | null
  rinde: string | null
  pasos: string[]
  /** 311: lo conocido, en todos los niveles. null = no se pudo leer. */
  alergenos: ItemAlergenos | null
  lineas: LineaVista[]
  /** null = quien mira no puede leer la ficha de origen (el manager): no se sabe, nunca «completa». */
  afuera: LineaAfuera[] | null
  origen: OrigenVista
}

export interface Conteos {
  total: number
  platos: number
  preparaciones: number
  conBorrador: number
  publicadas: number
  sinEscribir: number
  /** null = quien mira no lee la ficha de origen. */
  lineasAfuera: number | null
  fichasConLineasAfuera: number | null
}

const MOTIVO: Record<string, string> = {
  unidad_desconocida: 'Unidad que no se reconoce',
  cantidad_invalida: 'Cantidad que no se entiende',
  insumo_fuera_glosario: 'Ingrediente que no está en el glosario',
  unidad_incompatible: 'Unidad de otra medida que el ingrediente',
  subreceta_sin_ficha: 'Preparación sin ficha',
  subreceta_no_preparacion: 'Lleva otro plato',
  ciclo: 'Preparaciones en ciclo',
  profundidad: 'Demasiados niveles de preparación',
}
export const motivoTexto = (tipo: string | undefined) => (tipo && MOTIVO[tipo]) || 'El importador la dejó afuera'

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/** Dudas que la base o el lector dejaron sobre una línea (por su orden). */
function dudasPorLinea(dudas: unknown): Map<number, { tipo: string; base: boolean }[]> {
  const m = new Map<number, { tipo: string; base: boolean }[]>()
  for (const d of arr(dudas)) {
    if (typeof d !== 'object' || d === null) continue
    const o = d as Record<string, unknown>
    const linea = typeof o.linea === 'number' ? o.linea : typeof o.linea === 'string' ? Number(o.linea) : NaN
    if (!Number.isInteger(linea)) continue
    const lista = m.get(linea) ?? []
    lista.push({ tipo: String(o.tipo ?? ''), base: String(o.detalle ?? '').startsWith('base:') })
    m.set(linea, lista)
  }
  return m
}

/** Las líneas de la ficha de origen que no entraron al borrador, con su motivo. */
export function lineasAfuera(imp: Pick<ImportacionFila, 'lineas_origen' | 'dudas'>): LineaAfuera[] {
  const porLinea = dudasPorLinea(imp.dudas)
  const out: LineaAfuera[] = []
  for (const x of arr(imp.lineas_origen)) {
    if (typeof x !== 'object' || x === null) continue
    const o = x as Record<string, unknown>
    const orden = num(o.orden) ?? -1
    const dudas = porLinea.get(orden) ?? []
    const noEntro = o.valida !== true || dudas.some(d => d.base)
    if (!noEntro) continue
    out.push({
      orden,
      texto: str(o.texto) ?? str(o.insumo) ?? '(sin texto)',
      cantidad: num(o.cantidad),
      unidad: str(o.unidad),
      motivo: motivoTexto((dudas.find(d => d.base) ?? dudas[0])?.tipo),
    })
  }
  return out.sort((a, b) => a.orden - b.orden)
}

const pasosTexto = (p: unknown): string[] =>
  arr(p).map(x => (typeof x === 'string' ? x : typeof x === 'object' && x !== null ? str((x as Record<string, unknown>).texto) : null))
    .filter((t): t is string => !!t)

/** La versión base (de la marca) que se muestra: la última publicada; si no hay, el borrador del importador o el más nuevo. */
function versionAMostrar(vs: VersionFila[], imp: ImportacionFila | undefined): VersionFila | null {
  const base = vs.filter(v => v.location_id === null)
  const pub = base.filter(v => v.estado === 'publicada').sort((a, b) => (b.numero ?? 0) - (a.numero ?? 0))[0]
  if (pub) return pub
  const borr = base.filter(v => v.estado === 'borrador')
  return borr.find(v => v.id === imp?.version_id) ?? borr.sort((a, b) => b.actualizado_en.localeCompare(a.actualizado_en))[0] ?? null
}

export interface Entrada {
  recetas: RecetaFila[]
  versiones: VersionFila[]
  lineas: LineaFila[]
  insumos: InsumoFila[]
  /** null = quien mira no lee la 248 (el manager). [] = la lee y no hay nada importado. */
  importacion: ImportacionFila[] | null
  /** 311: por receta. Sin leer, null. */
  alergenos?: readonly ItemAlergenos[] | null
}

export function armarFichas(e: Entrada): FichaVista[] {
  const insumo = new Map(e.insumos.map(i => [i.id, i.nombre]))
  const receta = new Map(e.recetas.map(r => [r.id, r]))
  const versionesPor = new Map<string, VersionFila[]>()
  for (const v of e.versiones) versionesPor.set(v.receta_id, [...(versionesPor.get(v.receta_id) ?? []), v])
  const lineasPor = new Map<string, LineaFila[]>()
  for (const l of e.lineas) lineasPor.set(l.version_id, [...(lineasPor.get(l.version_id) ?? []), l])
  const alergenos = new Map((e.alergenos ?? []).map(a => [a.id, a]))
  const imp = new Map((e.importacion ?? []).map(i => [i.receta_id, i]))
  const conVersion = new Set(e.versiones.filter(v => v.location_id === null).map(v => v.receta_id))

  return e.recetas.map(r => {
    const i = imp.get(r.id)
    const v = versionAMostrar(versionesPor.get(r.id) ?? [], i)
    const estado: EstadoFicha = !v ? 'sin_escribir' : v.estado === 'publicada' ? 'publicada' : 'borrador'
    const lineas: LineaVista[] = (v ? lineasPor.get(v.id) ?? [] : [])
      .sort((a, b) => a.orden - b.orden)
      .map(l => {
        const sub = l.subreceta_id ? receta.get(l.subreceta_id) : undefined
        return {
          orden: l.orden,
          refId: l.subreceta_id ?? l.insumo_id,
          nombre: l.subreceta_id ? sub?.nombre ?? '(preparación que no podés ver)' : insumo.get(l.insumo_id ?? '') ?? '(ingrediente)',
          esPreparacion: !!l.subreceta_id,
          preparacionSinEscribir: !!l.subreceta_id && !conVersion.has(l.subreceta_id),
          cantidad: l.cantidad === null ? null : Number(l.cantidad),
          unidad: l.unidad,
          nota: l.nota,
        }
      })
    // La unión con la ficha de origen es lo que dice qué quedó afuera. Sin poder leerla (manager): null, nunca [].
    const afuera: LineaAfuera[] | null = e.importacion === null ? null : i && estado !== 'publicada' ? lineasAfuera(i) : []
    const rinde = v?.rinde_cantidad ? `${Number(v.rinde_cantidad)} ${unidadTexto(v.rinde_unidad ?? '')}`.trim() : v?.porcion_texto ?? null
    const origen: OrigenVista = r.id_origen?.startsWith('ref:')
      ? { tipo: 'referida', idDrive: null, carpeta: null, estadoFuente: null, corrida: i?.corrida_id ?? null, importadaEn: i?.actualizado_en ?? null }
      : r.id_origen
        ? { tipo: 'drive', idDrive: r.id_origen, carpeta: i?.carpeta ?? null, estadoFuente: i?.estado_fuente ?? null,
            corrida: i?.corrida_id ?? null, importadaEn: i?.actualizado_en ?? null }
        : { tipo: 'app', idDrive: null, carpeta: null, estadoFuente: null, corrida: null, importadaEn: null }
    return {
      id: r.id, nombre: r.nombre, area: r.area, tipo: r.tipo, categoria: r.categoria, activa: r.activa,
      estado, numero: v?.numero ?? null, vigenteDesde: v?.vigente_desde ?? null, rinde,
      pasos: pasosTexto(v?.pasos), alergenos: alergenos.get(r.id) ?? null,
      lineas, afuera, origen,
    }
  }).sort((a, b) => ORDEN_AREA[a.area] - ORDEN_AREA[b.area] || a.nombre.localeCompare(b.nombre, 'es'))
}

const ORDEN_AREA: Record<Area, number> = { cocina: 0, sushi: 1, barra: 2 }

export function contar(fichas: FichaVista[]): Conteos {
  const sabe = fichas.every(f => f.afuera !== null)
  return {
    total: fichas.length,
    platos: fichas.filter(f => f.tipo === 'plato').length,
    preparaciones: fichas.filter(f => f.tipo === 'preparacion').length,
    conBorrador: fichas.filter(f => f.estado !== 'sin_escribir').length,
    publicadas: fichas.filter(f => f.estado === 'publicada').length,
    sinEscribir: fichas.filter(f => f.estado === 'sin_escribir').length,
    lineasAfuera: sabe ? fichas.reduce((s, f) => s + (f.afuera?.length ?? 0), 0) : null,
    fichasConLineasAfuera: sabe ? fichas.filter(f => (f.afuera?.length ?? 0) > 0).length : null,
  }
}

/** El renglón de estado de cada ficha, como se lee en la lista. */
export function estadoTexto(f: FichaVista): string {
  if (f.estado === 'sin_escribir') return 'Sin escribir'
  if (f.estado === 'publicada') return `Publicada · versión ${f.numero ?? '?'}`
  if (f.afuera === null) return 'Borrador'
  if (f.afuera.length === 0) return 'Borrador · entraron todas las líneas'
  return `Borrador · ${f.afuera.length === 1 ? 'falta 1 línea' : `faltan ${f.afuera.length} líneas`}`
}

export type Filtro = 'todas' | 'borrador' | 'sin_escribir' | 'publicadas' | 'con_afuera'

export function filtrar(fichas: FichaVista[], filtro: Filtro, area: Area | 'todas', texto: string): FichaVista[] {
  const hallo = texto.trim() ? buscar(fichas, texto) : null
  return fichas.filter(f =>
    (area === 'todas' || f.area === area)
    && (filtro === 'todas'
      || (filtro === 'borrador' && f.estado === 'borrador')
      || (filtro === 'sin_escribir' && f.estado === 'sin_escribir')
      || (filtro === 'publicadas' && f.estado === 'publicada')
      || (filtro === 'con_afuera' && (f.afuera?.length ?? 0) > 0))
    && (hallo === null || hallo.has(f.id)))
}

/**
 * Qué recetas nombran lo buscado: por su nombre (null) o por lo que llevan, con el porqué en palabras. Mira también adentro de
 * las preparaciones y las líneas de Drive que no entraron (esas, solo quien las puede leer). Reemplaza a la lista de alérgenos
 * por ingrediente: nadie tiene que saber de memoria qué receta usa cada uno.
 */
export function buscar(fichas: readonly FichaVista[], texto: string): Map<string, string | null> {
  const q = sinAcentos(texto.trim()), por = new Map(fichas.map(f => [f.id, f]))
  const esta = (t: string) => sinAcentos(t).includes(q)
  const lleva = (f: FichaVista, camino: readonly string[]): string | null => {
    const l = f.lineas.find(x => esta(x.nombre))
    if (l) return `Lleva «${l.nombre}»`
    const a = f.afuera?.find(x => esta(x.texto))
    if (a) return `Lleva «${a.texto}», que no entró al borrador`
    for (const x of f.lineas) {
      const sub = x.esPreparacion && x.refId && !camino.includes(x.refId) ? por.get(x.refId) : undefined   // `camino` corta un círculo
      const r = sub && lleva(sub, [...camino, sub.id])
      if (r) return `${r}, en «${sub.nombre}»`
    }
    return null
  }
  const hallo = new Map<string, string | null>()
  for (const f of fichas) {
    const r = esta(f.nombre) ? null : lleva(f, [f.id])
    if (r || esta(f.nombre)) hallo.set(f.id, r)
  }
  return hallo
}

const sinAcentos = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

const UNIDAD: Record<string, string> = { porcion: 'porción', a_gusto: 'a gusto', cdta: 'cdta', cda: 'cda' }
export const unidadTexto = (u: string) => UNIDAD[u] ?? u

export function cantidadTexto(cantidad: number | null, unidad: string | null): string {
  if (unidad === 'a_gusto') return 'a gusto'
  if (cantidad === null) return unidad ? unidadTexto(unidad) : '—'
  const n = new Intl.NumberFormat('es-CR', { maximumFractionDigits: 3 }).format(cantidad)
  return unidad ? `${n} ${unidadTexto(unidad)}` : n
}

/**
 * Claves de plata que nunca pueden aparecer en lo que lee esta pantalla (criterio de aceptación del PR 1 y RC-7).
 * Devuelve las claves encontradas, recorriendo objetos y listas anidadas.
 */
export const CLAVE_PLATA = /cost|precio|price|monto|colon|crc|usd|valor|margen|total_/i
export function clavesDePlata(x: unknown, ruta = ''): string[] {
  if (Array.isArray(x)) return x.flatMap((y, i) => clavesDePlata(y, `${ruta}[${i}]`))
  if (typeof x !== 'object' || x === null) return []
  return Object.entries(x as Record<string, unknown>).flatMap(([k, v]) =>
    [...(CLAVE_PLATA.test(k) ? [`${ruta}.${k}`] : []), ...clavesDePlata(v, `${ruta}.${k}`)])
}
