/**
 * Módulo «Recetario» (D1 del 30-nov; SPEC-recetario-consumo-por-producto §2.0): un módulo más de la grilla del Inicio,
 * para gerencia (owner, manager, contador). Vistas: «Fichas» (PR 1, solo lectura) y «Para publicar» (PR 5: lo que
 * mandaron los jefes; publican dueño y contador, el manager mira). «Salud» y «Costos» se suman con sus PRs (7 y 9).
 * `?vista=publicar` abre «Para publicar» (lo usa el renglón del Inicio).
 */
import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import FichasVista from './fichas/FichasVista'
import ParaPublicarVista from './publicar/ParaPublicarVista'

type Vista = 'fichas' | 'publicar'

export default function RecetarioModule() {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const role = profile?.role ?? ''
  const [params, setParams] = useSearchParams()
  const vista: Vista = params.get('vista') === 'publicar' ? 'publicar' : 'fichas'
  const [cuantas, setCuantas] = useState<number | null>(null)
  const ir = (v: Vista) => setParams(v === 'publicar' ? { vista: 'publicar' } : {}, { replace: true })
  const tab = (v: Vista, txt: string) => (
    <button type="button" className={`vt-nav-tab${vista === v ? ' active' : ''}`} aria-pressed={vista === v} onClick={() => ir(v)}
      style={{ background: 'none', border: 0, borderBottom: '2px solid transparent', fontFamily: 'inherit',
               ...(vista === v ? { borderBottomColor: 'var(--c-oro)', color: 'var(--c-oro-texto)' } : {}) }}>{txt}</button>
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
        {tab('publicar', `✅ Para publicar${cuantas ? ` · ${cuantas}` : ''}`)}
      </div>
      {role && vista === 'fichas' && <FichasVista rol={role} />}
      {role && vista === 'publicar' && <ParaPublicarVista onCantidad={setCuantas} />}
    </div>
  )
}
