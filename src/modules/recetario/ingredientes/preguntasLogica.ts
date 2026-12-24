/**
 * «Preguntas de gerencia» del lado del jefe (PR 8, §2.5): lista blanca de lo que llega, qué opciones se ofrecen, y el envío
 * de lo contestado. Contestar guarda PRIMERO en el aparato y después manda: sin señal queda «sin enviar» y sale cuando
 * vuelve, con el mismo id de pregunta (no duplica). Se borra del aparato recién cuando la base la confirmó.
 */
import { similitud } from '../../../shared/fe/sugerencias'
import type { ResultadoPregunta } from '../../../shared/api/recetarioPreguntas'
import {
  borrarRespuesta, guardarPreguntas, guardarRespuesta, leerPreguntasGuardadas, respuestasGuardadas, type Donde, type Modo, type RespuestaGuardada,
} from '../jefe/almacenJefe'
import { baseDeTexto, textoPregunta, type AreaPregunta, type TipoPregunta } from './ingredientesLogica'

export interface PreguntaJefe { id: string; tipo: TipoPregunta; ingrediente: string; producto: string | null }
export interface OpcionProducto { id: string; nombre: string }
export interface DatosPreguntas {
  jefes: { id: string; nombre: string }[]
  /** null = todavía no se eligió quién contesta (tablet). */
  preguntas: PreguntaJefe[] | null
  productos: OpcionProducto[]
}
export interface RespuestaJefe { productos?: string[]; numero?: number; noSe?: boolean }

const ob = (d: unknown): Record<string, unknown> => (d && typeof d === 'object' && !Array.isArray(d) ? d as Record<string, unknown> : {})
const lista = (d: unknown): Record<string, unknown>[] => (Array.isArray(d) ? d.map(ob) : [])
const par = (x: Record<string, unknown>) => ({ id: String(x.id ?? ''), nombre: String(x.nombre ?? '') })
const TIPOS: readonly string[] = ['con_que_producto', 'peso_litro', 'peso_unidad', 'ml_unidad']

/** Lista blanca (RC-7): solo ids y nombres. Cualquier otra clave que llegara (costo, proveedor…) no pasa de acá. */
export function parsearPreguntasJefe(d: unknown): DatosPreguntas | null {
  const x = ob(d)
  if (!('preguntas' in x)) return null
  return {
    jefes: lista(x.jefes).map(par).filter(j => j.id),
    preguntas: x.preguntas === null ? null : lista(x.preguntas).flatMap((q): PreguntaJefe[] => {
      const i = ob(q.ingrediente)
      if (typeof q.id !== 'string' || !TIPOS.includes(String(q.tipo)) || !baseDeTexto(i.unidad_base)) return []
      const p = q.producto ? par(ob(q.producto)).nombre : null
      if (q.tipo !== 'con_que_producto' && !p) return []
      return [{ id: q.id, tipo: q.tipo as TipoPregunta, ingrediente: String(i.nombre ?? ''), producto: p }]
    }),
    productos: lista(x.productos).map(par).filter(p => p.id),
  }
}

export const textoDe = (q: PreguntaJefe) => (q.tipo === 'con_que_producto' ? `¿Con qué hacen «${q.ingrediente}»?` : textoPregunta(q.tipo, q.producto ?? ''))
/** Los productos que más se parecen al ingrediente, para contestar de un toque. */
export const opcionesDe = (q: PreguntaJefe, productos: readonly OpcionProducto[], tope = 4): OpcionProducto[] =>
  productos.map(p => ({ p, s: similitud(q.ingrediente, p.nombre) })).filter(x => x.s > 0)
    .sort((a, b) => b.s - a.s || a.p.nombre.localeCompare(b.p.nombre, 'es')).slice(0, tope).map(x => x.p)

/** El teclado del conteo sobre un texto: hasta 6 cifras y 3 decimales. */
export function conTeclaDato(t: string, k: string): string {
  if (k === 'borrar') return t.slice(0, -1)
  if (k === ',') return t.includes(',') ? t : `${t || '0'},`
  const [ent, dec] = t.split(',')
  if (dec !== undefined) return dec.length >= 3 ? t : t + k
  return ent === '0' ? k : ent.length >= 6 ? t : t + k
}

// ── La fuente (tablet o sesión), contar y mandar ─────────────────────────────────────────────────────────────────────
export interface FuentePreguntas {
  modo: Modo; quien: string; local: string
  leer: (area: AreaPregunta, empleado: string | null) => Promise<ResultadoPregunta<DatosPreguntas>>
  responder: (area: AreaPregunta, empleado: string | null, id: string, r: RespuestaJefe) => Promise<ResultadoPregunta<{ ok: boolean; motivo: string | null }>>
  /** El aparato perdió la habilitación: lo guardado ya se borró (`sinEnviar` = qué no se había mandado). */
  onNoHabilitado?: (sinEnviar: string[]) => void
}
export const dondeDe = (f: FuentePreguntas, area: AreaPregunta): Donde => ({ modo: f.modo, quien: f.quien, local: f.local, area })

export interface Envio { red: boolean; noHabilitado: string | null }
/** Manda lo que quedó en el aparato. Lo confirmado se borra; lo que ya no se puede mandar queda como «cerrada», con su motivo. */
export async function mandarGuardadas(f: FuentePreguntas, area: AreaPregunta, soloId?: string): Promise<Envio> {
  const donde = dondeDe(f, area)
  for (const g of respuestasGuardadas(donde)) {
    if (g.cerrada || (soloId && g.id !== soloId)) continue
    const r = await f.responder(area, g.empleado, g.id, { productos: g.productos, numero: g.numero, noSe: g.noSe })
    const queda = (x: Partial<RespuestaGuardada>) => {
      // si mientras tanto la cambiaron o se borró todo (revocado, cerró sesión), no se pisa ni se revive
      const ahora = respuestasGuardadas(donde).find(y => y.id === g.id)
      if (ahora && !ahora.cerrada && ahora.dice === g.dice) guardarRespuesta(donde, { ...ahora, porSenal: false, error: null, ...x })
    }
    if (r.ok && r.data.ok) {
      borrarRespuesta(donde, g.id)
      const l = guardadas(donde)   // sin señal, la lista guardada tampoco la vuelve a preguntar
      if (l?.preguntas) guardarPreguntas(donde, { ...l, preguntas: l.preguntas.filter(q => q.id !== g.id) })
      continue
    }
    if (r.ok) {
      queda({ cerrada: true, error: r.data.motivo === 'anulada' ? 'Gerencia retiró esta pregunta: no hacía falta contestarla.'
        : r.data.motivo === 'ya_respondida' ? 'Ya la había contestado otra persona: vale la primera respuesta.' : 'La base no aceptó la respuesta.' })
      continue
    }
    if (r.red || r.noDisponible) { queda({ porSenal: true }); return { red: true, noHabilitado: null } }
    if (r.noHabilitado) return { red: false, noHabilitado: r.error }
    queda({ error: r.error })
  }
  return { red: false, noHabilitado: null }
}

/** Lo que queda para el jefe: las preguntas sin contestar acá, más lo contestado que todavía no llegó. */
export function cuantas(donde: Donde, preguntas: readonly PreguntaJefe[]): number {
  const g = respuestasGuardadas(donde)
  return preguntas.filter(q => !g.some(x => x.id === q.id)).length + g.length
}
export const guardadas = (donde: Donde): DatosPreguntas | null => {
  const x = ob(leerPreguntasGuardadas(donde))
  return Array.isArray(x.preguntas) && Array.isArray(x.productos) && Array.isArray(x.jefes) ? x as unknown as DatosPreguntas : null
}

/** Cuenta para «Pendientes del jefe». Sin permiso en la base (tablet, hoy) o sin preguntas: 0, y no aparece nada. */
export async function contarPreguntas(f: FuentePreguntas, area: AreaPregunta): Promise<{ ok: true; data: number } | { ok: false }> {
  const donde = dondeDe(f, area)
  const local = () => ({ ok: true as const, data: cuantas(donde, guardadas(donde)?.preguntas ?? []) })
  await mandarGuardadas(f, area)
  let r = await f.leer(area, null)
  // con varios jefes, para contar alcanza con uno: las preguntas son del área
  if (r.ok && r.data.preguntas === null) {
    if (r.data.jefes.length === 0) return { ok: true, data: 0 }
    const jefes = r.data.jefes
    r = await f.leer(area, jefes[0].id)
    if (r.ok) r = { ok: true, data: { ...r.data, jefes } }
  }
  if (!r.ok) return r.red ? (guardadas(donde) || respuestasGuardadas(donde).length ? local() : { ok: false }) : r.noDisponible ? { ok: true, data: 0 } : { ok: false }
  if (r.data.preguntas) guardarPreguntas(donde, r.data)
  return { ok: true, data: cuantas(donde, r.data.preguntas ?? []) }
}
