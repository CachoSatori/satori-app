// 314 · «Ver conteos»: las dudas del conteo y lo que contestó el jefe. Solo lectura y sin colones (resolver, preguntar y la plata, en el PR 2).
import { useEffect, useState } from 'react'
import { Aviso } from '../../../shared/ui/estandar'
import { dudasLeer } from '../../../shared/api/invDudas'
import { nombreUnidad, numeroTexto, type Area } from './conteoLogica'
import { diaCorto, quienContesto, textoComprasPeriodo, textoEstadoDuda, textoRespuesta, tituloDuda, type DudaGerencia } from './dudasLogica'

/** `cerrado`: el jefe ya cerró este conteo. `version`: cambia cuando la pantalla vuelve a leer el conteo (reabrir, reconteo): se leen de nuevo. */
export function DudasGerencia({ local, area, fecha, version, cerrado }: { local: string; area: Area; fecha: string; version: number; cerrado: boolean }) {
  const clave = `${local}:${area}:${fecha}`
  const [leido, setLeido] = useState<{ clave: string; dudas: DudaGerencia[]; error: string | null } | null>(null)
  useEffect(() => {
    let vivo = true
    void dudasLeer(local, area, fecha).then(r => { if (vivo) setLeido({ clave, dudas: r.ok ? r.data.dudas : [], error: r.ok || r.falta ? null : r.error }) })
    return () => { vivo = false }
  }, [local, area, fecha, clave, version])
  if (leido?.clave !== clave) return null
  if (leido.error) return <Aviso tipo="error" titulo={`No se pudieron leer las dudas del conteo: ${leido.error}`} />
  if (leido.dudas.length === 0) return null
  const sin = leido.dudas.filter(d => (d.estado === 'abierta' || d.estado === 'sin_respuesta') && !d.motivo).length
  const contestadas = leido.dudas.filter(d => d.estado === 'contestada').length
  return (
    <details className="cnt-bloque" data-testid="dudas-gerencia" open>
      <summary className="cnt-link">Dudas del conteo · {leido.dudas.length} <span className="cnt-nota">(sin contestar {sin} · contestadas {contestadas})</span></summary>
      <p className="cnt-nota">Lo raro de este conteo contra el del {diaCorto(leido.dudas[0].fechaA, fecha)}. Lo que contesta el jefe es una nota: no cambia ningún número.</p>
      <ul className="dud-lista">
        {leido.dudas.map(d => (
          <li key={d.id} className={`dud-tarjeta${d.estado === 'resuelta' || d.estado === 'anulada' ? ' resuelta' : ''}`} data-testid={`duda-g-${d.id}`}>
            <p className="dud-nombre"><strong>{d.nombre}</strong> · {d.clase === 'lugar_sin_numero'
              ? `sin número en ${tituloDuda(d)} · antes ${numeroTexto(d.habia)} ${nombreUnidad(d.unidad, d.habia)}`
              : `${tituloDuda(d)} · de ${numeroTexto(d.habia)} a ${numeroTexto(d.quedo)} ${nombreUnidad(d.unidad, d.quedo)}`}</p>
            {d.clase !== 'lugar_sin_numero' && <p className="cnt-nota">Conteos: {[...d.serie.map(x => x.cantidad), d.quedo].map(numeroTexto).join(' · ')} · Compras del período: {textoComprasPeriodo(d)}
              {d.compraAntes && ` · Compra de antes: ${numeroTexto(d.compraAntes.cantidad)} el ${diaCorto(d.compraAntes.fecha, fecha)}`}</p>}
            {d.causa && <p>Jefe: «{textoRespuesta({ causa: d.causa, cantidad: d.cantidad, otroProducto: d.otroProducto })}» · {quienContesto(d)}{d.antesDijo > 0 && <span className="cnt-nota"> · cambió la respuesta</span>}</p>}
            {d.previa && <p>Antes de que cambiara, el jefe había contestado: «{textoRespuesta(d.previa)}» · {quienContesto(d.previa)}</p>}
            {textoEstadoDuda(d, cerrado) && <p className="cnt-nota">{textoEstadoDuda(d, cerrado)}</p>}
          </li>
        ))}
      </ul>
    </details>
  )
}
