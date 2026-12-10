import { useSyncExternalStore } from 'react'
import { detectorVersion, type EstadoVersion } from './versionNueva'

const SIN_AVISO: EstadoVersion = { hayNueva: false, actualizando: false }
const nada = () => () => {}

export const TEXTO_AVISO = 'Hay una versión nueva de la app.'
export const TEXTO_AYUDA = 'Terminá lo que estás cargando y tocá «Actualizar».'
export const TEXTO_BOTON = 'Actualizar'

/**
 * Franja de arriba «Hay una versión nueva de la app» + «Actualizar» (R47). No recarga sola: un formulario a medio
 * llenar no se pierde hasta que la persona toca el botón. La detección vive en versionNueva.ts.
 */
export default function AvisoVersionNueva() {
  const det = detectorVersion()
  const estado = useSyncExternalStore(det ? det.subscribe : nada, det ? det.getSnapshot : () => SIN_AVISO)
  if (!det || !estado.hayNueva) return null
  return (
    <div role="status" aria-live="polite" style={{
      position: 'fixed', top: 0, left: 0, right: 0, zIndex: 99997,
      background: '#1f4f7a', color: '#fff', fontSize: '13px', fontWeight: 700,
      padding: '6px 10px', paddingTop: 'max(6px, env(safe-area-inset-top))',
      display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap',
      boxShadow: '0 2px 8px rgba(0,0,0,.35)',
    }}>
      <span>⟳ {TEXTO_AVISO} <span style={{ fontWeight: 400 }}>{TEXTO_AYUDA}</span></span>
      <button
        onClick={() => void det.actualizar()}
        disabled={estado.actualizando}
        style={{ background: '#fff', color: '#1f4f7a', border: 'none', borderRadius: 3, padding: '3px 12px', fontSize: '12px', fontWeight: 800, cursor: 'pointer' }}
      >
        {estado.actualizando ? 'Actualizando…' : TEXTO_BOTON}
      </button>
    </div>
  )
}
