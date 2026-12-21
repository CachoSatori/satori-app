/**
 * Módulo «Recetario» (D1 del 30-nov; SPEC-recetario-consumo-por-producto §2.0): un módulo más de la grilla del Inicio,
 * para gerencia (owner, manager, contador). Vistas: «Fichas» (PR 1, solo lectura), «Enviadas por los jefes» (PR 4: qué
 * mandaron y de dónde vino) y, si quien entra es jefe vigente de un área, «Por revisar» (PR 4, la misma pantalla de la
 * tablet). «Para publicar», «Salud» y «Costos» se suman con sus PRs (5, 7 y 9).
 */
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import FichasVista from './fichas/FichasVista'
import { EnviadasGerencia, PorRevisarSesion } from './jefe/RevisarSesion'
import { buscarPuestosJefe, type PuestoJefe } from './jefe/puestosJefe'

type Vista = 'fichas' | 'enviadas' | 'revisar'

export default function RecetarioModule() {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const role = profile?.role ?? ''
  const [vista, setVista] = useState<Vista>('fichas')
  const [puestos, setPuestos] = useState<PuestoJefe[]>([])
  useEffect(() => { let vivo = true; if (profile?.id) void buscarPuestosJefe(profile.id).then(p => { if (vivo) setPuestos(p) }); return () => { vivo = false } }, [profile?.id])
  const tab = (id: Vista, txt: string) => (
    <button type="button" key={id} className={`vt-nav-tab${vista === id ? ' active' : ''}`} aria-pressed={vista === id}
      style={vista === id ? { borderBottomColor: 'var(--c-oro)', color: 'var(--c-oro-texto)' } : undefined} onClick={() => setVista(id)}>{txt}</button>
  )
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
        {tab('fichas', '📋 Fichas')}
        {tab('enviadas', '📨 Enviadas por los jefes')}
        {puestos.length > 0 && tab('revisar', '✍️ Por revisar')}
      </div>
      {role && vista === 'fichas' && <FichasVista rol={role} />}
      {vista === 'enviadas' && <EnviadasGerencia perfil={profile?.id ?? null} />}
      {vista === 'revisar' && puestos.length > 0 && profile && <PorRevisarSesion puestos={puestos} usuario={profile.id} />}
    </div>
  )
}
