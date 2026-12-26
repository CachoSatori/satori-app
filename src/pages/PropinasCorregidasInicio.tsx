// Mig 318: «Propinas corregidas» en el Inicio del dueño. Una por cada turno corregido con la caja de ese día ya cerrada, hasta
// que ese dueño toca «Visto» (queda en la base: vale en todos sus aparatos). Las que hizo él mismo no le avisan.
// Si no se pudo leer, dice «sin comprobar»: nunca se calla.
import { useEffect, useState } from 'react'
import { nombreTurno, textoEleccion } from '../modules/tips/correccionTurno'
import { correccionesPorVer, marcarCorreccionVista, type CorreccionPorVer } from '../shared/api/propinaCorreccion'
import { dateCR, fi, fmtDate, horaCR } from '../shared/utils'
import { conTope } from './colaInicio'
import type { AvisarTarjeta } from './FilaInicio'

export function PropinasCorregidasInicio({ onEstado }: { onEstado?: AvisarTarjeta }) {
  const [filas, setFilas] = useState<CorreccionPorVer[] | 'fallo' | null>(null)
  const [marcando, setMarcando] = useState<string | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    let vivo = true
    void conTope(correccionesPorVer).catch(() => 'fallo' as const).then(x => { if (vivo) setFilas(x) })
    return () => { vivo = false }
  }, [])
  const cuantas = Array.isArray(filas) ? filas.length : 0
  const estado = filas === null ? 'cargando' : filas === 'fallo' ? 'fallo' : cuantas === 0 ? 'nada' : 'hay'
  useEffect(() => { onEstado?.(estado, String(cuantas)) }, [estado, cuantas, onEstado])
  if (!Array.isArray(filas) || filas.length === 0) return null

  const visto = async (id: string) => {
    setMarcando(id); setError(false)
    try {
      await marcarCorreccionVista(id)
      setFilas(f => (Array.isArray(f) ? f.filter(x => x.id !== id) : f))
    } catch { setError(true) } finally { setMarcando(null) }
  }
  return (
    <section className="inicio-seccion" aria-label="Propinas corregidas después del cierre">
      <p className="inicio-vacio">Se corrigieron después de cerrar la caja de ese día. El cierre no cambió.</p>
      <ul className="inicio-pendientes">
        {filas.map(c => (
          <li key={c.id}>
            <button type="button" className="inicio-pendiente" disabled={marcando !== null} onClick={() => { void visto(c.id) }}>
              <span className="inicio-pendiente-texto">
                {nombreTurno(c.fecha, c.turno)}
                <span className="inicio-pendiente-detalle">
                  {c.pagado_antes !== null && c.diferencia !== 0 && `De ${fi(c.pagado_antes)} a ${fi(c.pagado_antes + c.diferencia)} · `}{textoEleccion(c.eleccion, fi(Math.abs(c.diferencia)))}
                </span>
                <span className="inicio-pendiente-detalle">Motivo: {c.motivo}</span>
                <span className="inicio-pendiente-detalle">{`${c.quien || 'Encargado'} · ${fmtDate(dateCR(c.en))} ${horaCR(c.en)}`}</span>
              </span>
              <span className="pildora pildora-bueno">{marcando === c.id ? 'Guardando…' : 'Visto'}</span>
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="inicio-vacio" role="alert">No se pudo marcar como visto. Probá de nuevo.</p>}
    </section>
  )
}
