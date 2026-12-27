// Historial → «🗑 Eliminar»: un turno pagado, con ajustes o de un día con la caja cerrada no se elimina, se corrige. Los demás, con motivo.
// Lo decide la base (mig 325): esta pantalla pregunta y muestra lo que contesta.
import { useEffect, useRef, useState } from 'react'
import { eliminarTurno, ErrorCorreccion, leerFrenoEliminar } from '../../shared/api/propinaCorreccion'

const RED = 'var(--c-laca)', BORDER = 'var(--c-linea)', MUTED = 'var(--c-gris)'
const boton = (color: string, lleno: boolean, activo: boolean) => ({ padding: '7px 14px', minHeight: 40, borderRadius: 4, border: `1px solid ${color}`,
  background: lleno ? color : 'transparent', color: lleno ? 'var(--c-fondo)' : color, fontWeight: 700, fontSize: '0.82rem', cursor: activo ? 'pointer' : 'default', opacity: activo ? 1 : 0.5 }) as const

export default function EliminarTurno({ sesion, turno, onListo, onSalir, onOcupado }: {
  sesion: string
  turno: string                       // «2026-11-20 · Noche»
  onListo: () => void
  /** `enDuda`: un pedido quedó sin respuesta; al salir hay que volver a leer los turnos. */
  onSalir: (enDuda: boolean) => void
  onOcupado: (si: boolean) => void
}) {
  const [freno, setFreno] = useState<string | null | undefined>(undefined)   // undefined = todavía no se sabe
  const [motivo, setMotivo] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [borrando, setBorrando] = useState(false)
  const [vuelta, setVuelta] = useState(0)
  const [pedido] = useState(() => crypto.randomUUID())   // uno por intento de eliminar: reintentar no duplica
  const enDuda = useRef(false)

  useEffect(() => {
    let vivo = true
    leerFrenoEliminar(sesion).then(
      f => { if (vivo) { setFreno(f); setError(null) } },
      e => { if (vivo) setError(e instanceof Error ? e.message : 'No se pudo leer: volvé a intentar.') })
    return () => { vivo = false }
  }, [sesion, vuelta])

  const eliminar = async () => {
    if (borrando || !motivo.trim()) return
    setBorrando(true); onOcupado(true); setError(null)
    try {
      await eliminarTurno(pedido, sesion, motivo.trim())
      onOcupado(false); onListo()
    } catch (e) {
      const c = e instanceof ErrorCorreccion ? e : null
      if (c?.incierto || c?.cambio) enDuda.current = true
      if (c?.frenado) setFreno(c.message)   // lo pagaron, o cerraron la caja, mientras se escribía el motivo
      else setError(e instanceof Error ? e.message : 'No se eliminó el turno.')
      setBorrando(false); onOcupado(false)
    }
  }

  return (
    <section aria-label="Eliminar el turno" data-testid="eliminar-turno" style={{ flexBasis: '100%', fontSize: '0.84rem', lineHeight: 1.45 }}>
      {freno === undefined && !error && <p style={{ margin: 0, color: MUTED }}>Revisando si se puede eliminar…</p>}
      {freno && <p role="alert" data-testid="eliminar-freno" style={{ margin: 0, padding: '0.5rem 0.75rem', borderLeft: `3px solid ${RED}`, background: 'var(--c-fondo)' }}>{freno}</p>}
      {freno === null && (
        <>
          <p style={{ margin: 0 }}><strong>¿Eliminar el turno {turno}?</strong> Se borran sus horas y sus propinas, y no se puede deshacer. Queda registrado quién lo eliminó, cuándo, por qué y cómo estaba.</p>
          <label style={{ display: 'block', marginTop: '0.5rem' }}>
            <span style={{ fontWeight: 700 }}>Motivo</span>
            <textarea value={motivo} maxLength={500} rows={2} disabled={borrando} onChange={e => setMotivo(e.target.value)} placeholder="Por ejemplo: se cargó dos veces"
              style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 4, padding: '0.5rem', font: 'inherit', color: 'inherit', background: 'var(--c-fondo)', border: `1px solid ${BORDER}`, borderRadius: 3 }} />
          </label>
        </>
      )}
      {error && <p role="alert" data-testid="eliminar-error" style={{ margin: '0.5rem 0 0', color: RED }}>{error}</p>}
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', justifyContent: 'flex-end', marginTop: '0.6rem' }}>
        {freno === undefined && error && <button onClick={() => { setError(null); setVuelta(v => v + 1) }} style={boton(MUTED, false, true)}>Reintentar</button>}
        {freno === null && <button onClick={() => { void eliminar() }} disabled={borrando || !motivo.trim()} style={boton(RED, true, !borrando && !!motivo.trim())}>{borrando ? 'Eliminando…' : 'Eliminar turno'}</button>}
        <button onClick={() => onSalir(enDuda.current)} disabled={borrando} style={boton(MUTED, false, !borrando)}>{freno ? 'Volver' : 'No eliminar'}</button>
      </div>
    </section>
  )
}
