// Las secciones de una pestaña de Ventas (rediseño de usabilidad, dic-2026, PR 3): lo que antes era una sub-pestaña. Cada
// una muestra su titular y se abre con un toque. Cerrada, su pantalla no está montada: no lee nada.
import { useEffect, useRef, type ReactNode } from 'react'
import type { Foco } from './useSecciones'
import { labelDe, type Tab } from './ventasTabs'

const idBoton = (v: Tab) => `vt-sec-${v}`
const idCuerpo = (v: Tab) => `vt-sec-${v}-cuerpo`

/** Lo que hace la persona para mirar otra cosa: desde ahí la pantalla no se le mueve más. */
const DE_LA_PERSONA = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
/** Tope para seguir acomodando la pantalla mientras cargan las lecturas de arriba. */
const ACOMODAR_MS = 30_000

/**
 * Deja a la vista la sección que abrió la dirección. Lo de arriba sigue cargando y la empuja hacia abajo: se vuelve a
 * acomodar en cada cambio de alto, hasta que la persona toca algo.
 */
function useALaVista(foco: Foco | null) {
  const caja = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!foco?.vista) return
    const boton = document.getElementById(idBoton(foco.vista))
    const contenido = caja.current?.parentElement
    if (!boton || !contenido) return
    const acomodar = () => boton.scrollIntoView?.({ block: 'start' })
    acomodar()
    const ojo = new ResizeObserver(acomodar)
    const soltar = () => {
      ojo.disconnect()
      clearTimeout(reloj)
      for (const t of DE_LA_PERSONA) window.removeEventListener(t, soltar)
    }
    const reloj = setTimeout(soltar, ACOMODAR_MS)
    ojo.observe(contenido)
    for (const t of DE_LA_PERSONA) window.addEventListener(t, soltar, { passive: true })
    return soltar
  }, [foco])
  return caja
}

export default function SeccionesVentas({ vistas, abiertas, foco, titular, onAlternar, children }: {
  vistas: Tab[]
  abiertas: readonly Tab[]
  foco: Foco | null
  titular: (v: Tab) => string
  onAlternar: (v: Tab) => void
  /** La pantalla de una sección: se llama solo para las abiertas. */
  children: (v: Tab) => ReactNode
}) {
  const caja = useALaVista(foco)
  if (vistas.length === 0) return null
  return (
    <div ref={caja} className="vt-secciones">
      {vistas.map(v => {
        const abierta = abiertas.includes(v)
        return (
          <section key={v} className="vt-seccion" data-seccion={v}>
            <h2 className="vt-seccion-cab">
              <button type="button" id={idBoton(v)} aria-expanded={abierta} aria-controls={abierta ? idCuerpo(v) : undefined}
                aria-describedby={`${idBoton(v)}-que`} aria-label={labelDe(v)} onClick={() => onAlternar(v)}>
                <span className="vt-seccion-txt">
                  <b>{labelDe(v)}</b>
                  <small id={`${idBoton(v)}-que`}>{titular(v)}</small>
                </span>
                <span className="vt-seccion-flecha" aria-hidden="true" />
              </button>
            </h2>
            {abierta && (
              <div id={idCuerpo(v)} role="region" aria-labelledby={idBoton(v)} className="vt-seccion-cuerpo" data-pantalla={v}>
                {children(v)}
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}
