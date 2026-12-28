// Recetario PR 4 · una base de mentira con las reglas de la 292 que importan acá: una sola revisión abierta por ficha
// («otra_abierta»), guardar una enviada o devuelta la reabre, publicada y descartada no cambian. La comparten dos tablets.
// Cada tablet tiene su señal y su memoria (localStorage aparte). Datos ficticios.
import { parsearDatosJefe, type AccionJefe, type DatosJefe } from './jefeLogica'
import type { FuenteJefe } from './RecetasRevisar'
import type { Guardado, ResultadoJefe } from '../../../shared/api/recetarioJefe'
import { RESPUESTA_292 } from './fixture292.testutil'
import { guardarEstacion, type Modo } from './almacenJefe'
import type { Estacion } from './estaciones'

type Cont = { lineas?: Record<string, unknown>[]; rinde?: unknown; dudas?: unknown[] }
interface Propuesta { id: string; receta: string; estado: string; accion: AccionJefe; cont: Cont; motivo: string | null; empezo: string; en: number }
export type Senal = 'bien' | 'sin' | 'pierde_guardar' | 'pierde_enviar'
export const NOMBRES: Record<string, string> = { '00000000-0000-4000-8000-000000000001': 'Ana P.', '00000000-0000-4000-8000-000000000002': 'Beto R.' }
const RED = { ok: false as const, error: 'Sin señal.', red: true }
const REVOCADO = { ok: false as const, error: 'Este aparato ya no está habilitado: avisá al gerente.', code: '42501', noHabilitado: true }

export function servidor292(crudo: unknown = RESPUESTA_292) {
  const base = structuredClone(crudo) as { insumos: { id: string; nombre: string; unidad_base: string }[]; preparaciones: { id: string; nombre: string }[]; fichas: Record<string, unknown>[] }
  const props: Propuesta[] = []
  let reloj = 0
  const S = {
    props, base, guardados: [] as { id: string; receta: string; accion: string; cont: unknown; sobre: string | null }[], enviados: [] as string[],
    /** Algo que pasa en la base justo antes de atender el próximo «guardar» (otra tablet se adelanta después de la lectura). */
    antesDeGuardar: null as (() => void) | null,
    abierta: (receta: string) => props.find(p => p.receta === receta && ['abierta', 'enviada', 'devuelta'].includes(p.estado)) ?? null,
    poner(receta: string, estado: string, x: Partial<Propuesta> = {}) {
      const p: Propuesta = { id: `a0000000-0000-4000-8000-${String(++reloj).padStart(12, '0')}`, receta, estado, accion: 'asi_lo_hacemos', cont: { lineas: [], dudas: [] }, motivo: null, empezo: 'Beto R.', en: reloj, ...x }
      props.push(p); return p
    },
    cambiar(p: Propuesta, x: Partial<Propuesta>) { Object.assign(p, x, { en: ++reloj }) },
    publicar(receta: string, cantidad: number) {
      const p = S.abierta(receta); if (p) S.cambiar(p, { estado: 'publicada' })
      const f = base.fichas.find(y => y.id === receta)!
      f.estado = 'publicada'; f.fuente_version = `b0000000-0000-4000-8000-${String(++reloj).padStart(12, '0')}`; f.afuera = []; f.huecos = []
      ;(f.lineas as { cantidad: number }[])[0].cantidad = cantidad
    },
    respuesta(): unknown {
      const linea = (l: Record<string, unknown>) => {
        const i = base.insumos.find(y => y.id === l.insumo_id); const s = base.preparaciones.find(y => y.id === l.subreceta_id)
        const nuevo = l.insumo_nuevo as { nombre: string; unidad_base: string } | undefined
        return { insumo_id: i?.id ?? null, insumo: i?.nombre ?? nuevo?.nombre ?? null, unidad_base: i?.unidad_base ?? nuevo?.unidad_base ?? null, insumo_nuevo: !!nuevo,
          subreceta_id: s?.id ?? null, subreceta: s?.nombre ?? null, sub_publicada: s ? false : null, cantidad: l.cantidad, unidad: l.unidad, nota: l.nota ?? null }
      }
      return { ...base, fichas: base.fichas.map(f => {
        const p = S.abierta(f.id as string)
        return p ? { ...f, estado: p.estado, revision: { id: p.id, estado: p.estado, accion: p.accion, motivo: p.motivo, empezo: p.empezo, en: String(p.en),
          contenido: { lineas: (p.cont.lineas ?? []).map(linea), rinde: p.cont.rinde ?? null, dudas: p.cont.dudas ?? [] } } } : f
      }) }
    },
  }
  return S
}

/** Una tablet (o un usuario) contra esa base. */
export function tablet(S: ReturnType<typeof servidor292>, modo: 'aparato' | 'sesion' = 'aparato', quien = 'tablet') {
  const T = { senal: 'bien' as Senal, revocada: false, lecturas: 0, perdidas: null as string[] | null }
  const g = (x: Partial<Guardado>): ResultadoJefe<Guardado> => ({ ok: true, data: { ok: true, id: '', motivo: null, empezo: null, ...x } })
  const fuente: FuenteJefe = {
    modo, quien, local: 'local-ficticio',
    onNoHabilitado: p => { T.perdidas = p },
    leer: async (_a, emp): Promise<ResultadoJefe<DatosJefe>> => {
      T.lecturas++
      if (T.senal === 'sin') return RED
      if (T.revocada) return REVOCADO
      const crudo = S.respuesta() as object
      const r = modo === 'sesion' || emp ? crudo : { ...crudo, fichas: null }
      return { ok: true, data: parsearDatosJefe(structuredClone(r))!, crudo: r }
    },
    guardar: async (_a, emp, id, receta, accion, cont, sobre) => {
      if (T.senal === 'sin') return RED
      if (T.revocada) return REVOCADO
      S.antesDeGuardar?.(); S.antesDeGuardar = null
      S.guardados.push({ id, receta, accion, cont, sobre })
      const c = structuredClone(cont) as Cont
      const p = S.props.find(y => y.id === id)
      let r: ResultadoJefe<Guardado>
      if (p) {
        if (p.estado === 'publicada' || p.estado === 'descartada') r = g({ ok: false, id, motivo: p.estado === 'publicada' ? 'ya_publicada' : 'descartada' })
        else { S.cambiar(p, { cont: c, accion, estado: 'abierta' }); r = g({ id }) }
      } else {
        const o = S.abierta(receta)
        if (o) r = g({ ok: false, id: o.id, motivo: 'otra_abierta', empezo: o.empezo })
        else { S.poner(receta, 'abierta', { id, cont: c, accion, empezo: NOMBRES[emp ?? ''] ?? 'Ana P.' }); r = g({ id }) }
      }
      if (T.senal === 'pierde_guardar') { T.senal = 'sin'; return RED }
      return r
    },
    enviar: async (_a, _e, id) => {
      if (T.senal === 'sin') return RED
      const p = S.props.find(y => y.id === id)!
      if (p.estado === 'publicada' || p.estado === 'descartada') return g({ ok: false, id, motivo: p.estado === 'publicada' ? 'ya_publicada' : 'descartada' })
      S.cambiar(p, { estado: 'enviada' }); S.enviados.push(id)
      if (T.senal === 'pierde_enviar') { T.senal = 'sin'; return RED }
      return g({ id })
    },
  }
  return Object.assign(T, { fuente })
}

/** Este equipo ya eligió su estación de Cocina (la pregunta tiene sus pruebas en `estaciones.render.test.tsx`). */
export const yaEligio = (f: { modo: Modo; quien: string; local: string }, e: Estacion = 'cocina') =>
  guardarEstacion({ modo: f.modo, quien: f.quien, local: f.local, area: 'cocina' }, e)
