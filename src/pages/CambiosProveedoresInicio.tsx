// Hallazgo 297: «Cambios en proveedores» en el Inicio del owner y del contador.
// Cambios de nombre y alias hechos por otro rol (cajero, encargado) en los últimos 7 días: quién, cuándo, de → a.
// «Visto» la saca hasta que haya un cambio más nuevo. Con más de 50 (Grok 325) se muestran los más viejos sin ver y «Visto»
// trae los siguientes: ninguno queda escondido. La marca vale en todos los aparatos del usuario (mig 220,
// decisión del dueño del 3-dic) y queda también una copia en este navegador: si la base no responde, se usa esa.
// Sin cambios, no se muestra nada. Si la lectura de la bitácora falla, lo dice («sin comprobar»): nunca se calla.
// HomePage la monta con `key={usuario}`: si cambia el usuario en la misma pestaña, se relee todo de cero.
import { useEffect, useState } from 'react'
import { leerCambiosProveedores, leerVistoRemoto, marcarVistoRemoto, type CambiosProveedores } from '../shared/api/cambiosProveedores'
import { cambiosParaAvisar, guardarVisto, leerVisto, MAX_CAMBIOS_AVISO, textoCambio, veCambiosProveedores, vistoHastaAlMarcar,
  vistoMasNuevo } from '../shared/utils/cambiosProveedores'
import { conTope } from './colaInicio'
import type { AvisarTarjeta } from './FilaInicio'
import { ROLE_LABELS } from '../shared/constants'
import { fmtDate, dateCR, horaCR } from '../shared/utils'

/** Caja → pestaña «Proveedores» (owner y contador la ven). */
export const RUTA_CAJA_PROVEEDORES = '/caja?vista=proveedores'

export function CambiosProveedoresInicio({ rol, usuario, onIr, onEstado }: {
  rol:     string
  usuario: string
  onIr:    (path: string) => void
  onEstado?: AvisarTarjeta
}) {
  const ve = veCambiosProveedores(rol) && !!usuario
  const [datos, setDatos] = useState<CambiosProveedores | 'fallo' | null>(null)
  const [visto, setVisto] = useState<string | null>(null)

  useEffect(() => {
    if (!ve) return
    let vivo = true
    conTope(async () => {
      // El «visto» de la base manda junto con el local (el más nuevo de los dos). Si la base no responde, queda el local.
      const remoto = await leerVistoRemoto(usuario).catch(() => null)
      const v = vistoMasNuevo(leerVisto(usuario), remoto)
      return { v, d: await leerCambiosProveedores(v) }
    }).then(({ v, d }) => { if (vivo) { setVisto(v); setDatos(d) } })   // solo desde acá: lo que llega después del tope se ignora
      .catch(() => { if (vivo) setDatos('fallo') })
    return () => { vivo = false }
  }, [ve, usuario])
  const sinVer = datos === null || datos === 'fallo' ? 0 : cambiosParaAvisar(datos.filas, visto, new Date()).length
  const estado = datos === null ? 'cargando' : datos === 'fallo' ? 'fallo' : sinVer === 0 ? 'nada' : 'hay'
  const texto = datos !== null && datos !== 'fallo' && datos.hayMas ? `${MAX_CAMBIOS_AVISO}+` : String(sinVer)
  useEffect(() => { onEstado?.(estado, texto) }, [estado, texto, onEstado])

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
  const cuantos = datos.hayMas ? `${MAX_CAMBIOS_AVISO}+ cambios` : `${cambios.length} ${cambios.length === 1 ? 'cambio' : 'cambios'}`

  const marcarVisto = () => {
    // Grok 325: con más de 50 se muestran los más viejos sin ver y «Visto» marca solo hasta ahí; después se releen los
    // siguientes (sin esconder ninguno). Sin más, marca hasta el más nuevo y la tarjeta se va.
    const hasta = vistoHastaAlMarcar(cambios, datos.hayMas, datos.siguienteEn)
    if (!hasta) return
    guardarVisto(usuario, hasta)
    setVisto(hasta)
    // En la base, para los otros aparatos. Si falla, este aparato ya la sacó (copia local); en otro puede volver a salir.
    marcarVistoRemoto(hasta).catch(() => {})
    if (datos.hayMas) {
      setDatos(null)   // mientras trae los siguientes dice «revisando…»: todavía no se sabe que no haya más
      conTope(() => leerCambiosProveedores(hasta)).then(setDatos).catch(() => setDatos('fallo'))
    }
  }

  return (
    <section className="inicio-seccion" aria-labelledby="inicio-cambios-proveedores">
      <h2 id="inicio-cambios-proveedores" className="inicio-subtitulo">
        Cambios en proveedores · {cuantos} en 7 días
      </h2>
      <p className="inicio-vacio">
        Nombre y alias los puede cambiar el personal de Caja. Revisá que no desvíen facturas o pagos a otro proveedor.
      </p>
      <ul className="inicio-pendientes">
        {cambios.map(c => {
          const quien = (c.por && datos.nombres[c.por]) || ROLE_LABELS[c.rol] || c.rol
          return (
            <li key={c.id}>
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
      {datos.hayMas && (
        <button type="button" className="inicio-pendiente" onClick={() => onIr(RUTA_CAJA_PROVEEDORES)}>
          <span className="inicio-pendiente-texto">
            Se muestran los {MAX_CAMBIOS_AVISO} más viejos sin ver · «Visto» trae los siguientes · ver todos en Caja → Proveedores
          </span>
          <span className="inicio-pendiente-ir" aria-hidden="true">›</span>
        </button>
      )}
      <button type="button" className="inicio-pendiente" onClick={marcarVisto}>
        <span className="inicio-pendiente-texto">Visto</span>
        <span className="pildora pildora-bueno">Sacar del Inicio</span>
      </button>
    </section>
  )
}
