/**
 * Módulo «Recetario» (D1 del 30-nov; SPEC-recetario-consumo-por-producto §2.0): un módulo más de la grilla del Inicio,
 * para gerencia (owner, manager, contador). Hoy tiene una vista, «Fichas» (PR 1, solo lectura); «Salud» y «Costos»
 * se suman con sus PRs (7 y 9).
 */
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import FichasVista from './fichas/FichasVista'

export default function RecetarioModule() {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const role = profile?.role ?? ''
  return (
    <div className="vt-module">
      <div className="vt-module-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <span style={{ fontFamily: 'var(--font-serif)', fontSize: '1.5rem', color: 'var(--c-oro-texto)' }}>譜</span>
          <div>
            <div style={{ fontFamily: 'var(--font-serif)', fontSize: '1.15rem', fontWeight: 600, color: 'var(--c-oro-texto)' }}>Recetario</div>
            <div style={{ fontSize: '0.6rem', color: 'var(--c-gris-claro)' }}>Satori · Fichas de Cocina, Sushi y Barra</div>
          </div>
          {role && <span className="role-badge">{role}</span>}
        </div>
        <button className="cash-back-btn" style={{ borderColor: 'var(--c-linea)', color: 'var(--c-gris)' }} onClick={() => navigate('/')}>← Inicio</button>
      </div>
      <div className="vt-nav-tabs">
        <div className="vt-nav-tab active" style={{ borderBottomColor: 'var(--c-oro)', color: 'var(--c-oro-texto)' }}>📋 Fichas</div>
      </div>
      {role && <FichasVista rol={role} />}
    </div>
  )
}
