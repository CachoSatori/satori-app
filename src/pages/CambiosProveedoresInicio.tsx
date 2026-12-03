// Hallazgo 297: «Cambios en proveedores» en el Inicio del owner y del contador.
// Cambios de nombre y alias hechos por otro rol (cajero, manager…) en los últimos 7 días: quién, cuándo, de → a.
// «Visto» la saca hasta que haya un cambio más nuevo (marca por usuario en este navegador). Sin cambios, no se muestra nada.
// Si la lectura falla, lo dice («sin comprobar»): nunca se calla como si no hubiera cambios.
import { useEffect, useState } from 'react'
import { leerCambiosProveedores, type CambiosProveedores } from '../shared/api/cambiosProveedores'
import { cambiosParaAvisar, guardarVisto, leerVisto, textoCambio, veCambiosProveedores } from '../shared/utils/cambiosProveedores'
import { ROLE_LABELS } from '../shared/constants'
import { fmtDate, dateCR, horaCR } from '../shared/utils'

/** Caja → pestaña «Proveedores» (owner y contador la ven). */
export const RUTA_CAJA_PROVEEDORES = '/caja?vista=proveedores'

export function CambiosProveedoresInicio({ rol, usuario, onIr }: {
  rol:     string
  usuario: string
  onIr:    (path: string) => void
}) {
  const ve = veCambiosProveedores(rol)
  const [datos, setDatos] = useState<CambiosProveedores | 'fallo' | null>(null)
  const [visto, setVisto] = useState<string | null>(() => (ve && usuario ? leerVisto(usuario) : null))

  useEffect(() => {
    if (!ve) return
    let vivo = true
    leerCambiosProveedores()
      .then(d => { if (vivo) setDatos(d) })
      .catch(() => { if (vivo) setDatos('fallo') })
    return () => { vivo = false }
  }, [ve])

  if (!ve || datos === null) return null
  if (datos === 'fallo') {
    return (
      <section className="inicio-seccion" aria-labelledby="inicio-cambios-proveedores">
        <h2 id="inicio-cambios-proveedores" className="inicio-subtitulo">Cambios en proveedores</h2>
        <p className="inicio-vacio">
          <span className="pildora pildora-pendiente">sin comprobar</span> No se pudieron leer los cambios de proveedores.
        </p>
      </section>
    )
  }

  const cambios = cambiosParaAvisar(datos.filas, visto, new Date())
  if (cambios.length === 0) return null

  const marcarVisto = () => {
    const masNuevo = cambios[0].en   // vienen de la más nueva a la más vieja
    guardarVisto(usuario, masNuevo)
    setVisto(masNuevo)
  }

  return (
    <section className="inicio-seccion" aria-labelledby="inicio-cambios-proveedores">
      <h2 id="inicio-cambios-proveedores" className="inicio-subtitulo">
        Cambios en proveedores · {cambios.length} {cambios.length === 1 ? 'cambio' : 'cambios'} en 7 días
      </h2>
      <p className="inicio-vacio">
        Nombre y alias los puede cambiar el personal de Caja. Revisá que no desvíen facturas o pagos a otro proveedor.
      </p>
      <ul className="inicio-pendientes">
        {cambios.map((c, i) => {
          const quien = (c.por && datos.nombres[c.por]) || ROLE_LABELS[c.rol] || c.rol
          return (
            <li key={`${c.en}-${c.columna}-${i}`}>
              <button type="button" className="inicio-pendiente" onClick={() => onIr(RUTA_CAJA_PROVEEDORES)}>
                <span className="inicio-pendiente-texto">
                  {c.proveedor ?? 'Proveedor'}
                  <span className="inicio-pendiente-detalle">{textoCambio(c)}</span>
                  <span className="inicio-pendiente-detalle">{`${quien} · ${fmtDate(dateCR(c.en))} ${horaCR(c.en)}`}</span>
                </span>
                <span className="pildora pildora-pendiente">{c.columna === 'name' ? 'Nombre' : 'Alias'}</span>
                <span className="inicio-pendiente-ir" aria-hidden="true">›</span>
              </button>
            </li>
          )
        })}
      </ul>
      <button type="button" className="inicio-pendiente" onClick={marcarVisto}>
        <span className="inicio-pendiente-texto">Visto</span>
        <span className="pildora pildora-bueno">Sacar del Inicio</span>
      </button>
    </section>
  )
}
