// «Pendientes del jefe» (decisión del dueño 18-dic): UNA entrada en el inicio de Satori Conteo que junta las dos listas del
// jefe del área, en orden: 1) «Recetas · lo que falta» (mig 280, por venta) y 2) «Ubicar productos nuevos» (mig 269).
// Solo cambia la entrada: cada lista se abre con su propia pantalla, sus datos y su bandera de siempre. Recetas solo
// cuenta si el owner la prendió en el local (`activa`); ubicación, si hay productos sin lugar. Si ninguna tiene algo, no
// aparece la entrada.
import { useEffect, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { NOMBRE_AREA, type Area } from './conteoLogica'
import type { FuenteEncuesta } from './EncuestaUbicacion'
import type { FuenteRecetas } from './EncuestaRecetas'

interface CuentaPendientes { recetas: number; ubicacion: number }

/** Lo pendiente por área (recetas solo si está prendida). Un área sin respuesta todavía no está en el mapa. */
function usePendientes(fuenteRecetas: FuenteRecetas, fuenteEncuesta: FuenteEncuesta, areas: Area[]) {
  const [recetas, setRecetas] = useState<Partial<Record<Area, number>>>({})
  const [ubicacion, setUbicacion] = useState<Partial<Record<Area, number>>>({})
  // un área con alguna lectura fallida (sin señal o error): no se puede decir «no queda nada»
  const [fallo, setFallo] = useState<Partial<Record<Area, boolean>>>({})
  const [intento, setIntento] = useState(0)
  useEffect(() => {
    let vivo = true
    const falla = (a: Area) => setFallo(f => ({ ...f, [a]: true }))
    for (const a of areas) {
      void fuenteRecetas.abrir(a).then(
        r => { if (!vivo) return; if (!r.ok) falla(a); setRecetas(c => ({ ...c, [a]: r.ok && r.data.activa ? r.data.faltan : 0 })) },
        () => { if (vivo) { falla(a); setRecetas(c => ({ ...c, [a]: 0 })) } })
      void fuenteEncuesta.abrir(a).then(
        r => { if (!vivo) return; if (!r.ok) falla(a); setUbicacion(c => ({ ...c, [a]: r.ok ? r.data.productos.length : 0 })) },
        () => { if (vivo) { falla(a); setUbicacion(c => ({ ...c, [a]: 0 })) } })
    }
    return () => { vivo = false }
  }, [fuenteRecetas, fuenteEncuesta, areas, intento])
  const cuenta = (a: Area): CuentaPendientes => ({ recetas: recetas[a] ?? 0, ubicacion: ubicacion[a] ?? 0 })
  const listo = (a: Area) => a in recetas && a in ubicacion
  const fallida = (a: Area) => fallo[a] === true
  const reintentar = () => { setRecetas({}); setUbicacion({}); setFallo({}); setIntento(i => i + 1) }
  return { cuenta, listo, fallida, reintentar }
}

const total = (c: CuentaPendientes) => c.recetas + c.ubicacion

/** Botón del inicio: «Pendientes del jefe (N)», uno por área del aparato con algo pendiente. */
export function BotonesPendientes({ fuenteRecetas, fuenteEncuesta, areas, onAbrir }: {
  fuenteRecetas: FuenteRecetas; fuenteEncuesta: FuenteEncuesta; areas: Area[]; onAbrir: (a: Area) => void
}) {
  const { cuenta } = usePendientes(fuenteRecetas, fuenteEncuesta, areas)
  const conAlgo = areas.filter(a => total(cuenta(a)) > 0)
  if (conAlgo.length === 0) return null
  return (
    <div className="cnt-mensaje enc-inicio" data-testid="botones-pendientes">
      {conAlgo.map(a => (
        <button key={a} type="button" className="cnt-accion enc-boton" onClick={() => onAbrir(a)}>
          Pendientes del jefe{areas.length > 1 ? ` de ${NOMBRE_AREA[a]}` : ''} ({total(cuenta(a))})
        </button>
      ))}
    </div>
  )
}

/** Pantalla «Pendientes del jefe · Área»: primero recetas, después ubicación; cada una solo si tiene algo. */
export function PendientesJefe({ fuenteRecetas, fuenteEncuesta, area, onRecetas, onUbicacion, onSalir }: {
  fuenteRecetas: FuenteRecetas; fuenteEncuesta: FuenteEncuesta; area: Area
  onRecetas: () => void; onUbicacion: () => void; onSalir: () => void
}) {
  const [areas] = useState<Area[]>(() => [area])
  const { cuenta, listo, fallida, reintentar } = usePendientes(fuenteRecetas, fuenteEncuesta, areas)
  const titulo = `Pendientes del jefe · ${NOMBRE_AREA[area]}`
  if (!listo(area)) return <p className="cnt-nota" role="status">Cargando…</p>
  const c = cuenta(area)
  const volver = <div className="cnt-pie"><button type="button" className="cnt-accion" onClick={onSalir}>Volver al inicio</button></div>
  // sin señal: nunca «no quedan pendientes»; se ofrece probar de nuevo (si algo sí cargó y tiene preguntas, se muestra igual)
  if (fallida(area) && total(c) === 0) return (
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
      {total(c) === 0 ? (
        <p>No quedan pendientes en {NOMBRE_AREA[area]}. ¡Gracias!</p>
      ) : (
        <>
          {c.recetas > 0 && (
            <p className="cnt-nota" data-testid="pendientes-nota">Primero las recetas (lo que más se vende){c.ubicacion > 0 ? ', después ubicar los productos nuevos' : ''}. Responde el jefe de {NOMBRE_AREA[area]}.</p>
          )}
          {fallida(area) && <Aviso tipo="error" titulo="Una de las listas no cargó (sin señal)." />}
          <div className="pend-lista">
            {c.recetas > 0 && (
              <button type="button" className="cnt-accion rec-boton" data-testid="pendiente-recetas" onClick={onRecetas}>
                Recetas · lo que falta ({c.recetas})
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
