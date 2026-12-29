/**
 * Módulo «Recetario» (D1 del 30-nov; SPEC-recetario-consumo-por-producto §2.0): un módulo más de la grilla del Inicio,
 * para gerencia (owner, manager, contador). Vistas, en el orden del trabajo:
 *  · «Fichas» (PR 1, solo lectura) y «Enviadas por los jefes» (PR 4: qué mandaron y de dónde vino): los tres roles.
 *  · «Para publicar» (PR 5): los tres roles la ven; publican dueño y contador, el manager mira (lo decide la base).
 *  · «Costos» (PR 9, mig 309): los tres roles; el manager, de su local (lo decide la base).
 *  · «Por revisar» (PR 4, la misma pantalla de la tablet): solo si quien entra es jefe vigente de un área, tenga el rol
 *    que tenga. No quita ninguna de las otras.
 *  · «Salud» (PR 7): qué falta para saber cuánto cuesta lo que se vende; adentro, «Ligar lo que se vende» (`?vista=venta`) y
 *    «Confirmar con qué producto se hace cada ingrediente» (PR 8, `?vista=ingredientes`): los tres roles; «se aprovecha» lo
 *    cambian dueño y contador (lo decide la base).
 *  · «Alérgenos» (mig 311): lo conocido de cada ingrediente y ficha; los tres roles la ven, suma el dueño.
 * `?vista=` abre cada una (`publicar` lo usa el renglón del Inicio).
 */
import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import CostosVista from './costos/CostosVista'
import AlergenosVista from './alergenos/AlergenosVista'
import FichasVista from './fichas/FichasVista'
import { EnviadasGerencia, PorRevisarSesion } from './jefe/RevisarSesion'
import { buscarPuestosJefe, type PuestoJefe } from './jefe/puestosJefe'
import IngredientesVista from './ingredientes/IngredientesVista'
import ParaPublicarVista from './publicar/ParaPublicarVista'
import SaludRecetario from './salud/SaludRecetario'

type Vista = 'fichas' | 'enviadas' | 'publicar' | 'ingredientes' | 'revisar' | 'salud' | 'venta' | 'costos' | 'alergenos'
/** Las que «Salud» puede abrir. */
const DESDE_SALUD: readonly Vista[] = ['salud', 'venta', 'publicar', 'ingredientes']

export default function RecetarioModule() {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const role = profile?.role ?? ''
  const [params, setParams] = useSearchParams()
  const [cuantas, setCuantas] = useState<number | null>(null)
  const [puestos, setPuestos] = useState<PuestoJefe[]>([])
  useEffect(() => { let vivo = true; if (profile?.id) void buscarPuestosJefe(profile.id).then(p => { if (vivo) setPuestos(p) }); return () => { vivo = false } }, [profile?.id])
  const esJefe = puestos.length > 0
  const pedida = params.get('vista')
  const vista: Vista = pedida === 'publicar' || pedida === 'enviadas' || pedida === 'salud' || pedida === 'venta' || pedida === 'ingredientes' || pedida === 'costos' || pedida === 'alergenos' || (pedida === 'revisar' && esJefe) ? pedida : 'fichas'
  const ir = (v: Vista, local?: string) => setParams(v === 'fichas' ? {} : { vista: v, ...(local && (v === 'ingredientes' || v === 'salud') ? { local } : {}) }, { replace: true })
  const enTab: Vista = vista === 'venta' || vista === 'ingredientes' ? 'salud' : vista
  const tab = (v: Vista, txt: string) => (
    <button type="button" className={`vt-nav-tab${enTab === v ? ' active' : ''}`} aria-pressed={enTab === v} onClick={() => ir(v)}
      style={{ background: 'none', border: 0, borderBottom: '2px solid transparent', fontFamily: 'inherit',
               ...(enTab === v ? { borderBottomColor: 'var(--c-oro)', color: 'var(--c-oro-texto)' } : {}) }}>{txt}</button>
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
        {tab('publicar', `✅ Para publicar${cuantas ? ` · ${cuantas}` : ''}`)}
        {tab('salud', '🩺 Salud')}
        {tab('costos', '💰 Costos')}
        {tab('alergenos', '🥜 Alérgenos')}
        {esJefe && tab('revisar', '✍️ Por revisar')}
      </div>
      {role && vista === 'fichas' && <FichasVista rol={role} abrir={params.get('ficha')} />}
      {role && vista === 'enviadas' && <EnviadasGerencia perfil={profile?.id ?? null} rol={role} />}
      {role && vista === 'publicar' && <ParaPublicarVista onCantidad={setCuantas} onVerFicha={id => setParams({ ficha: id }, { replace: true })} />}
      {role && profile && vista === 'ingredientes' && <IngredientesVista rol={role} usuario={profile.id} localInicial={params.get('local')} onVolver={local => ir('salud', local)} />}
      {role && profile && (vista === 'salud' || vista === 'venta') && <SaludRecetario vista={vista} rol={role} usuario={profile.id} localInicial={params.get('local')} vistas={DESDE_SALUD} onIr={(v, local) => ir(v as Vista, local)} />}
      {role && vista === 'costos' && <CostosVista />}
      {role && vista === 'alergenos' && <AlergenosVista />}
      {vista === 'revisar' && profile && <PorRevisarSesion puestos={puestos} usuario={profile.id} />}
    </div>
  )
}
