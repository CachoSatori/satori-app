// «Pendientes del jefe» (decisión del dueño 18-dic): UNA entrada en el inicio de Satori Conteo que junta las listas del
// jefe del área, en orden: 1) «Recetas por revisar» (Recetario PR 4, mig 292: la ficha entera), 2) «Recetas · lo que
// falta» (mig 280, la encuesta que queda de puente) y 3) «Ubicar productos nuevos» (mig 269).
// Entre las recetas y la ubicación, «Preguntas de gerencia» (Recetario PR 8, mig 298: con qué hacen un ingrediente, cuánto pesa).
// «Recetas por revisar» cuenta solo si hay un jefe del área marcado: con uno, el número; con varios, la entrada sin número
// (las recetas son secreto: la tablet no las recibe hasta que se elige quién revisa).
// Solo cambia la entrada: cada lista se abre con su propia pantalla, sus datos y su bandera de siempre. Recetas solo
// cuenta si el owner la prendió en el local (`activa`); ubicación, si hay productos sin lugar. Si ninguna tiene algo, no
// aparece la entrada.
import { useEffect, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { NOMBRE_AREA, type Area } from './conteoLogica'
import type { FuenteEncuesta } from './EncuestaUbicacion'
import type { FuenteRecetas } from './EncuestaRecetas'

interface CuentaPendientes { revisar: number | 'varios'; recetas: number; preguntas: number; ubicacion: number }
type R<T> = { ok: true; data: T } | { ok: false }
/** Recetario PR 4: cuántas fichas le quedan al jefe (null = hay varios jefes: se sabe al elegir quién revisa). */
export interface FuenteRevisar { contar: (a: Area) => Promise<R<number | null>> }
const SIN_REVISAR: FuenteRevisar = { contar: async () => ({ ok: true, data: 0 }) }
/** Recetario PR 8: cuántas preguntas de gerencia hay para el jefe (con las contestadas que todavía no llegaron). */
export interface FuenteCuentaPreguntas { contar: (a: Area) => Promise<R<number>> }
const SIN_PREGUNTAS: FuenteCuentaPreguntas = { contar: async () => ({ ok: true, data: 0 }) }

/** Lo pendiente por área (recetas solo si está prendida). Un área sin respuesta todavía no está en el mapa. */
function usePendientes(fuenteRecetas: FuenteRecetas, fuenteEncuesta: FuenteEncuesta, areas: Area[], fuenteRevisar: FuenteRevisar, fuentePreguntas: FuenteCuentaPreguntas) {
  const [revisar, setRevisar] = useState<Partial<Record<Area, number | 'varios'>>>({})
  const [recetas, setRecetas] = useState<Partial<Record<Area, number>>>({})
  const [preguntas, setPreguntas] = useState<Partial<Record<Area, number>>>({})
  const [ubicacion, setUbicacion] = useState<Partial<Record<Area, number>>>({})
  // un área con alguna lectura fallida (sin señal o error): no se puede decir «no queda nada»
  const [fallo, setFallo] = useState<Partial<Record<Area, boolean>>>({})
  const [intento, setIntento] = useState(0)
  useEffect(() => {
    let vivo = true
    const falla = (a: Area) => setFallo(f => ({ ...f, [a]: true }))
    for (const a of areas) {
      void fuenteRevisar.contar(a).then(
        r => { if (!vivo) return; if (!r.ok) falla(a); setRevisar(c => ({ ...c, [a]: r.ok ? (r.data === null ? 'varios' : r.data) : 0 })) },
        () => { if (vivo) { falla(a); setRevisar(c => ({ ...c, [a]: 0 })) } })
      void fuentePreguntas.contar(a).then(
        r => { if (!vivo) return; if (!r.ok) falla(a); setPreguntas(c => ({ ...c, [a]: r.ok ? r.data : 0 })) },
        () => { if (vivo) { falla(a); setPreguntas(c => ({ ...c, [a]: 0 })) } })
      void fuenteRecetas.abrir(a).then(
        r => { if (!vivo) return; if (!r.ok) falla(a); setRecetas(c => ({ ...c, [a]: r.ok && r.data.activa ? r.data.faltan : 0 })) },
        () => { if (vivo) { falla(a); setRecetas(c => ({ ...c, [a]: 0 })) } })
      void fuenteEncuesta.abrir(a).then(
        r => { if (!vivo) return; if (!r.ok) falla(a); setUbicacion(c => ({ ...c, [a]: r.ok ? r.data.productos.length : 0 })) },
        () => { if (vivo) { falla(a); setUbicacion(c => ({ ...c, [a]: 0 })) } })
    }
    return () => { vivo = false }
  }, [fuenteRecetas, fuenteEncuesta, fuenteRevisar, fuentePreguntas, areas, intento])
  const cuenta = (a: Area): CuentaPendientes => ({ revisar: revisar[a] ?? 0, recetas: recetas[a] ?? 0, preguntas: preguntas[a] ?? 0, ubicacion: ubicacion[a] ?? 0 })
  const listo = (a: Area) => a in recetas && a in ubicacion && a in revisar && a in preguntas
  const fallida = (a: Area) => fallo[a] === true
  const reintentar = () => { setRevisar({}); setRecetas({}); setPreguntas({}); setUbicacion({}); setFallo({}); setIntento(i => i + 1) }
  return { cuenta, listo, fallida, reintentar }
}

const nRevisar = (c: CuentaPendientes) => (c.revisar === 'varios' ? 0 : c.revisar)
const total = (c: CuentaPendientes) => nRevisar(c) + c.recetas + c.preguntas + c.ubicacion
const hayAlgo = (c: CuentaPendientes) => c.revisar === 'varios' || total(c) > 0
/** «(N)» con el total; con varios jefes y nada más contado, sin número. */
const entre = (c: CuentaPendientes) => (total(c) > 0 ? ` (${total(c)})` : '')

/** Botón del inicio: «Pendientes del jefe (N)», uno por área del aparato con algo pendiente. */
export function BotonesPendientes({ fuenteRecetas, fuenteEncuesta, fuenteRevisar = SIN_REVISAR, fuentePreguntas = SIN_PREGUNTAS, areas, onAbrir }: {
  fuenteRecetas: FuenteRecetas; fuenteEncuesta: FuenteEncuesta; fuenteRevisar?: FuenteRevisar; fuentePreguntas?: FuenteCuentaPreguntas; areas: Area[]; onAbrir: (a: Area) => void
}) {
  const { cuenta } = usePendientes(fuenteRecetas, fuenteEncuesta, areas, fuenteRevisar, fuentePreguntas)
  const conAlgo = areas.filter(a => hayAlgo(cuenta(a)))
  if (conAlgo.length === 0) return null
  return (
    <div className="cnt-mensaje enc-inicio" data-testid="botones-pendientes">
      {conAlgo.map(a => (
        <button key={a} type="button" className="cnt-accion enc-boton" onClick={() => onAbrir(a)}>
          Pendientes del jefe{areas.length > 1 ? ` de ${NOMBRE_AREA[a]}` : ''}{entre(cuenta(a))}
        </button>
      ))}
    </div>
  )
}

/** Pantalla «Pendientes del jefe · Área»: primero recetas, después ubicación; cada una solo si tiene algo. */
export function PendientesJefe({ fuenteRecetas, fuenteEncuesta, fuenteRevisar = SIN_REVISAR, fuentePreguntas = SIN_PREGUNTAS, area, onRevisar, onPreguntas, onRecetas, onUbicacion, onSalir }: {
  fuenteRecetas: FuenteRecetas; fuenteEncuesta: FuenteEncuesta; fuenteRevisar?: FuenteRevisar; fuentePreguntas?: FuenteCuentaPreguntas; area: Area
  onRevisar?: () => void; onPreguntas?: () => void; onRecetas: () => void; onUbicacion: () => void; onSalir: () => void
}) {
  const [areas] = useState<Area[]>(() => [area])
  const { cuenta, listo, fallida, reintentar } = usePendientes(fuenteRecetas, fuenteEncuesta, areas, fuenteRevisar, fuentePreguntas)
  const titulo = `Pendientes del jefe · ${NOMBRE_AREA[area]}`
  if (!listo(area)) return <p className="cnt-nota" role="status">Cargando…</p>
  const c = cuenta(area)
  const volver = <div className="cnt-pie"><button type="button" className="cnt-accion" onClick={onSalir}>Volver al inicio</button></div>
  // sin señal: nunca «no quedan pendientes»; se ofrece probar de nuevo (si algo sí cargó y tiene preguntas, se muestra igual)
  if (fallida(area) && !hayAlgo(c)) return (
    <section className="cnt est cnt-paso enc pend" data-testid="pendientes-jefe">
      <h2 className="cnt-titulo">{titulo}</h2>
      <Aviso tipo="error" titulo="Sin señal, probá de nuevo." />
      <div className="pend-lista">
        <button type="button" className="cnt-accion primaria" data-testid="pendientes-reintentar" onClick={reintentar}>Probar de nuevo</button>
      </div>
      {volver}
    </section>
  )
  return (
    <section className="cnt est cnt-paso enc pend" data-testid="pendientes-jefe">
      <h2 className="cnt-titulo">{titulo}</h2>
      {!hayAlgo(c) ? (
        <p>No quedan pendientes en {NOMBRE_AREA[area]}. ¡Gracias!</p>
      ) : (
        <>
          {c.revisar !== 0 && (
            <p className="cnt-nota" data-testid="pendientes-nota-revisar">Primero revisá las recetas: la ficha entera, tocando solo lo que está distinto.</p>
          )}
          {c.revisar === 0 && c.recetas > 0 && (
            <p className="cnt-nota" data-testid="pendientes-nota">Primero las recetas (lo que más se vende){c.ubicacion > 0 ? ', después ubicar los productos nuevos' : ''}. Responde el jefe de {NOMBRE_AREA[area]}.</p>
          )}
          {fallida(area) && <Aviso tipo="error" titulo="Una de las listas no cargó (sin señal)." />}
          <div className="pend-lista">
            {c.revisar !== 0 && onRevisar && (
              <button type="button" className="cnt-accion rec-boton" data-testid="pendiente-revisar" onClick={onRevisar}>
                Recetas por revisar{c.revisar === 'varios' ? '' : ` (${c.revisar})`}
              </button>
            )}
            {c.recetas > 0 && (
              <button type="button" className="cnt-accion rec-boton" data-testid="pendiente-recetas" onClick={onRecetas}>
                Recetas · lo que falta ({c.recetas})
              </button>
            )}
            {c.preguntas > 0 && onPreguntas && (
              <button type="button" className="cnt-accion rec-boton" data-testid="pendiente-preguntas" onClick={onPreguntas}>
                Preguntas de gerencia ({c.preguntas})
              </button>
            )}
            {c.ubicacion > 0 && (
              <button type="button" className="cnt-accion enc-boton" data-testid="pendiente-ubicacion" onClick={onUbicacion}>
                Ubicar productos nuevos ({c.ubicacion})
              </button>
            )}
            {fallida(area) && (
              <button type="button" className="cnt-accion" data-testid="pendientes-reintentar" onClick={reintentar}>Probar de nuevo</button>
            )}
          </div>
        </>
      )}
      {volver}
    </section>
  )
}
