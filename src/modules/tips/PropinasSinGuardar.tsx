// Franja «Hay propinas sin guardar en este aparato», en cualquier pantalla menos Propinas (que ya lo muestra), y el envío
// solo mientras tanto (pendientesPropinas.ts). Solo con quien puede cargar propinas: a otro rol la base le esconde las filas sin dar
// error y un borrado pasaría por hecho. Con otra sesión, lo anotado espera. Sin nada anotado no hace nada.
import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import { TIEMPOS } from '../../shared/api/tipsTurno'
import { EVENTO_PENDIENTES, hayPendientes, mandarPendientes } from './pendientesPropinas'

export default function PropinasSinGuardar() {
  const enPropinas = useLocation().pathname.startsWith('/propinas')
  const { profile } = useAuth()
  const quien = profile && ['owner', 'manager', 'cajero'].includes(profile.role) ? profile.id : null
  const [hay, setHay] = useState(hayPendientes)
  useEffect(() => {
    const mirar = () => setHay(hayPendientes())
    window.addEventListener(EVENTO_PENDIENTES, mirar)
    window.addEventListener('storage', mirar)
    return () => { window.removeEventListener(EVENTO_PENDIENTES, mirar); window.removeEventListener('storage', mirar) }
  }, [])
  useEffect(() => {
    if (!hay || enPropinas || !quien) return
    let reloj: number | undefined, espera = TIEMPOS.esperaMin, vivo = true
    const probar = async () => {
      window.clearTimeout(reloj)
      if (!(await mandarPendientes(() => vivo)) || !vivo) return
      reloj = window.setTimeout(() => { void probar() }, espera)
      espera = Math.min(espera * 2, TIEMPOS.esperaMax)
    }
    const alVolver = () => { espera = TIEMPOS.esperaMin; void probar() }
    void probar()
    window.addEventListener('online', alVolver)
    return () => { vivo = false; window.clearTimeout(reloj); window.removeEventListener('online', alVolver) }
  }, [hay, enPropinas, quien])
  if (!hay || enPropinas || !quien) return null
  return (
    <div role="status" style={{ position: 'sticky', top: 0, zIndex: 99996, background: 'var(--c-laca)', color: '#fff', fontSize: 13, fontWeight: 700, padding: '8px 12px', textAlign: 'center' }}>
      Hay propinas del turno sin guardar en este aparato: las resuelve el cajero o el encargado en{' '}
      <Link to="/propinas" style={{ color: '#fff', textDecoration: 'underline' }}>Propinas</Link>.
    </div>
  )
}
