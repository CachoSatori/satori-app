// Inventario C2 · /conteo (sin la barra final: /conteo/ es «Satori Conteo», la app de la tablet). Contar con la sesión del
// owner. Los demás roles nunca la tuvieron (estaba en pausa): un link guardado los lleva a «Ver conteos» si es de gerencia, y
// al Inicio si no. No es un permiso: la base decide cada acción.
import { Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '../../../shared/hooks/useAuth'
import { RUTA_VER_CONTEOS } from '../../../shared/layout/pendientes'
import InvConteos from './InvConteos'
import { subsDeRol } from './conteoLogica'

export default function ConteoSesionPagina() {
  const { profile } = useAuth()
  const navigate = useNavigate()
  if (!profile) return <div className="module-loading"><span className="loading-mark">庫</span></div>
  if (profile.role !== 'owner') return <Navigate to={subsDeRol(profile.role).includes('revision') ? RUTA_VER_CONTEOS : '/'} replace />
  return (
    <div className="vt-module">
      <div className="vt-module-header">
        <div style={{ fontFamily: 'var(--font-serif)', fontSize: '1.15rem', fontWeight: 600, color: 'var(--c-oro-texto)' }}>庫 Conteo</div>
        <button className="cash-back-btn" style={{ borderColor: 'var(--c-linea)', color: 'var(--c-gris)' }} onClick={() => navigate('/')}>← Inicio</button>
      </div>
      <InvConteos rol={profile.role} usuario={profile.id} conContar />
    </div>
  )
}
