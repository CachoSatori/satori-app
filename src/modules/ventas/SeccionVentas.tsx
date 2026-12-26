// Una sección de Ventas (rediseño de usabilidad, dic-2026): nombre y titular siempre a la vista; lo de adentro se monta
// recién al abrirla. Cerrada no lee nada. La usan las pestañas (`SeccionesVentas`) y los bloques de cada pantalla.
import type { ReactNode } from 'react'
import { idSeccion } from './pestanas'

export default function SeccionVentas({ id, nombre, titular, abierta, onAlternar, pantalla, children }: {
  id: string
  nombre: string
  /** Qué hay adentro, en una línea. */
  titular: string
  abierta: boolean
  onAlternar: () => void
  /** Solo las secciones que son una vista entera de la pestaña: cuál. */
  pantalla?: string
  children: ReactNode
}) {
  const boton = idSeccion(id), cuerpo = `${boton}-cuerpo`, que = `${boton}-que`
  return (
    <section className="vt-seccion" data-seccion={id}>
      <h2 className="vt-seccion-cab">
        <button type="button" id={boton} aria-expanded={abierta} aria-controls={abierta ? cuerpo : undefined}
          aria-describedby={que} aria-label={nombre} onClick={onAlternar}>
          <span className="vt-seccion-txt">
            <b>{nombre}</b>
            <small id={que}>{titular}</small>
          </span>
          <span className="vt-seccion-flecha" aria-hidden="true" />
        </button>
      </h2>
      {abierta && (
        <div id={cuerpo} role="region" aria-labelledby={boton} className="vt-seccion-cuerpo" data-pantalla={pantalla}>
          {children}
        </div>
      )}
    </section>
  )
}
