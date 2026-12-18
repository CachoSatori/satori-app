/**
 * Mig 280 · «Recetas · lo que falta» en Satori Conteo — lógica PURA: leer la encuesta (lista blanca), las unidades que
 * admite cada pregunta, el buscador del glosario, el texto de una respuesta y el avance. Nada de acá toca una ficha.
 */
import { normalizar } from '../../../shared/fe/sugerencias'
import { UNIDAD_RECETA, type UnidadReceta } from '../logica/unidades'
import { esArea, type Area } from '../../inventario/conteo/conteoLogica'

export type TipoPregunta = 'insumo' | 'cantidad' | 'rinde' | 'combo' | 'sin_ficha' | 'sin_ingredientes'
export type TipoRespuesta = 'cantidad' | 'insumo' | 'opcion' | 'no_lleva' | 'no_se'
export interface Opcion { v: string; t: string }
export interface PreguntaReceta {
  id: string; receta: string; recetaTipo: string; tipo: TipoPregunta; texto: string; contexto: string | null
  opciones: Opcion[]; admite: TipoRespuesta[]; unidadFamilia: 'g' | 'ml' | 'ud' | null; estado: 'pendiente' | 'salteada'
  /** Parte de la venta que destraba esta ficha (en %, un decimal). 0 = sin pareja en el PoS. */
  ventaPct: number
}
export interface InsumoGlosario { id: string; nombre: string; unidadBase: string }
export interface JefeArea { id: string; nombre: string }
export interface EncuestaRecetas {
  local: string; area: Area; activa: boolean; faltan: number; destrabaPct: number
  preguntas: PreguntaReceta[]; jefes: JefeArea[]; insumos: InsumoGlosario[]
}
export type RespuestaReceta =
  | { tipo: 'cantidad'; cantidad: number | null; unidad: UnidadReceta }
  | { tipo: 'insumo'; insumo: string }
  | { tipo: 'opcion'; opcion: string }
  | { tipo: 'no_lleva' }
  | { tipo: 'no_se' }

const obj = (d: unknown): Record<string, unknown> => (d && typeof d === 'object' && !Array.isArray(d) ? d as Record<string, unknown> : {})
const arr = (d: unknown): unknown[] => (Array.isArray(d) ? d : [])
const txt = (x: unknown): string => (typeof x === 'string' ? x : '')
const num = (x: unknown): number => { const n = typeof x === 'number' ? x : Number(x); return Number.isFinite(n) ? n : 0 }
const TIPOS_P: readonly TipoPregunta[] = ['insumo', 'cantidad', 'rinde', 'combo', 'sin_ficha', 'sin_ingredientes']
const TIPOS_R: readonly TipoRespuesta[] = ['cantidad', 'insumo', 'opcion', 'no_lleva', 'no_se']

/** Lista blanca de lo que manda `recetario_encuesta`. null = ilegible. Lo que no se conoce, no pasa. */
export function parsearEncuestaRecetas(d: unknown): EncuestaRecetas | null {
  const r = obj(d)
  if (!esArea(r.area) || !txt(r.local)) return null
  const familia = (x: unknown): 'g' | 'ml' | 'ud' | null => (x === 'g' || x === 'ml' || x === 'ud' ? x : null)
  return {
    local: txt(r.local), area: r.area, activa: r.activa === true,
    faltan: num(r.faltan), destrabaPct: num(r.destraba_pct),
    preguntas: arr(r.preguntas).map(x => {
      const p = obj(x)
      return {
        id: txt(p.id), receta: txt(p.receta), recetaTipo: txt(p.receta_tipo), tipo: p.tipo as TipoPregunta, texto: txt(p.texto),
        contexto: txt(p.contexto) || null,
        opciones: arr(p.opciones).map(o => ({ v: txt(obj(o).v), t: txt(obj(o).t) })).filter(o => o.v && o.t),
        admite: arr(p.admite).map(txt).filter((a): a is TipoRespuesta => (TIPOS_R as readonly string[]).includes(a)),
        unidadFamilia: familia(p.unidad_familia), estado: p.estado === 'salteada' ? 'salteada' as const : 'pendiente' as const,
        ventaPct: num(p.venta_pct),
      }
    }).filter(p => p.id && p.receta && TIPOS_P.includes(p.tipo) && p.admite.length > 0),
    jefes: arr(r.jefes).map(x => ({ id: txt(obj(x).id), nombre: txt(obj(x).nombre) })).filter(j => j.id && j.nombre),
    insumos: arr(r.insumos).map(x => ({ id: txt(obj(x).id), nombre: txt(obj(x).nombre), unidadBase: txt(obj(x).unidad_base) }))
      .filter(i => i.id && i.nombre),
  }
}

/** Cómo se nombra cada tipo de ficha en la pantalla (la reventa no es un plato: se vende tal cual). */
export const NOMBRE_TIPO_RECETA: Readonly<Record<string, string>> = {
  plato: 'Plato', preparacion: 'Preparación', reventa: 'Reventa (se vende tal cual)',
}

/** Lo que va antes del contexto: en una preparación sin ficha es su nombre, no «lo que dice la ficha» (no hay ficha). */
export function prefijoContexto(tipo: TipoPregunta | string): string {
  return tipo === 'sin_ficha' ? 'Se llama: ' : 'En la ficha dice: '
}

export const NOMBRE_UNIDAD: Readonly<Record<UnidadReceta, string>> = {
  g: 'g', kg: 'kg', ml: 'ml', l: 'litro', gal: 'galón', oz: 'oz', cdta: 'cdta', cda: 'cda',
  ud: 'unidad', hoja: 'hoja', porcion: 'porción', dash: 'dash', pizca: 'pizca', a_gusto: 'a gusto',
}
const TODAS = Object.keys(UNIDAD_RECETA) as UnidadReceta[]

/** Unidades que acepta la pregunta: el rinde, solo las que se miden; con familia exigida, solo esa (como la base). */
export function unidadesPara(p: Pick<PreguntaReceta, 'tipo' | 'unidadFamilia'>): UnidadReceta[] {
  return TODAS.filter(u => {
    const f = UNIDAD_RECETA[u]
    const base = 'base' in f ? f.base : null
    if (p.tipo === 'rinde' && base === null) return false
    if (p.unidadFamilia && base !== p.unidadFamilia) return false
    return true
  })
}

/** ¿La respuesta de cantidad está completa? (a gusto va sin número; si no, número > 0 y ≤ 100000). */
export function cantidadValida(cantidad: number | null, unidad: UnidadReceta | null): boolean {
  if (!unidad) return false
  if (unidad === 'a_gusto') return true
  return cantidad !== null && Number.isFinite(cantidad) && cantidad > 0 && cantidad <= 100000
}

/** «1,5» o «1.5» → 1.5; vacío o basura → null. */
export function leerNumero(s: string): number | null {
  const t = s.trim().replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(t)) return null
  return Number(t)
}

/** Buscador del glosario: todas las palabras del texto (sin acentos ni mayúsculas) dentro del nombre. Máx. `tope`. */
export function buscarInsumos(insumos: readonly InsumoGlosario[], texto: string, tope = 8): InsumoGlosario[] {
  const pal = (normalizar(texto) ?? '').split(' ').filter(Boolean)
  if (pal.length === 0) return []
  return insumos.filter(i => { const n = normalizar(i.nombre) ?? ''; return pal.every(w => n.includes(w)) }).slice(0, tope)
}

/** El texto corto de una respuesta (para el resumen y la gerencia). */
export function textoRespuesta(r: RespuestaReceta | undefined, p: Pick<PreguntaReceta, 'opciones'>, insumos: readonly InsumoGlosario[]): string {
  if (!r) return 'sin responder'
  switch (r.tipo) {
    case 'cantidad': return r.unidad === 'a_gusto' ? 'a gusto' : `${String(r.cantidad).replace('.', ',')} ${NOMBRE_UNIDAD[r.unidad]}`
    case 'insumo': return insumos.find(i => i.id === r.insumo)?.nombre ?? 'insumo'
    case 'opcion': return p.opciones.find(o => o.v === r.opcion)?.t ?? r.opcion
    case 'no_lleva': return 'No lleva / ya no se usa'
    case 'no_se': return 'No sé · preguntar al dueño'
  }
}

/** Después de responder o saltar: la próxima sin respuesta de esta vuelta a partir de acá; si no hay, el final. */
export function siguienteSinRespuesta(ids: readonly string[], hechas: Readonly<Record<string, unknown>>, desde: number): number {
  for (let i = desde + 1; i < ids.length; i++) if (!hechas[ids[i]]) return i
  return ids.length
}

/** «destraba 12,5 % de la venta»: porcentaje con coma, nunca un monto. */
export function textoPct(pct: number): string {
  const r = Math.round(pct * 10) / 10
  return `${String(r).replace('.', ',')} %`
}

/** El texto de una respuesta en la lista del owner (la base ya manda el nombre del insumo). */
export function textoRespuestaGerencia(p: { opciones: readonly Opcion[]; respuesta: { tipo: string; cantidad: number | null; unidad: string | null; insumo: string | null; opcion: string | null } | null }): string {
  const a = p.respuesta
  if (!a) return '—'
  switch (a.tipo) {
    case 'cantidad': return a.unidad === 'a_gusto' ? 'a gusto'
      : `${String(a.cantidad ?? '').replace('.', ',')} ${NOMBRE_UNIDAD[a.unidad as UnidadReceta] ?? a.unidad ?? ''}`.trim()
    case 'insumo': return a.insumo ?? 'insumo'
    case 'opcion': return p.opciones.find(o => o.v === a.opcion)?.t ?? a.opcion ?? ''
    case 'no_lleva': return 'No lleva / ya no se usa'
    case 'no_se': return '❓ No sé · preguntar al dueño'
    default: return a.tipo
  }
}

