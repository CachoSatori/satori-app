/**
 * Módulo «Recetario» (D1 del 30-nov; SPEC-recetario-consumo-por-producto §2.0; plan de insumos del 27-dic, pieza F): para
 * gerencia (owner, manager, contador). TRES pestañas; una pestaña es una lista de trabajo, un catálogo o un reporte:
 *  · «Pendientes» (la de entrada): qué hay que hacer, primero lo que más venta destraba, y la barra de avance. Cada renglón
 *    abre su pantalla acá adentro: qué receta es cada cosa que se vende (`?vista=venta`), con qué producto se hace cada
 *    ingrediente (`ingredientes`), publicar (`publicar`; publican dueño y contador, el encargado mira) y, solo si quien entra
 *    es jefe vigente de un área, lo que tiene por revisar (`revisar`).
 *  · «Recetas» (`recetas`): el catálogo, con «Con el jefe» como filtro, los alérgenos dentro de cada receta e «Importar
 *    fichas» (`importar`), solo del dueño.
 *  · «Costos» (`costos`, mig 309): los tres roles; el encargado, de su local.
 * Los permisos los decide la base en cada función; acá solo se ordena. Las direcciones de antes siguen abriendo (`VISTA_DE`).
 */
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import CostosVista from './costos/CostosVista'
import FichasVista from './fichas/FichasVista'
import IngredientesVista from './ingredientes/IngredientesVista'
import { buscarPuestosJefe, puestosGuardados, type PuestoJefe } from './jefe/puestosJefe'
import RenglonesJefe from './jefe/RenglonesJefe'
import { PorRevisarSesion } from './jefe/RevisarSesion'
import ParaPublicarVista from './publicar/ParaPublicarVista'
import SaludRecetario from './salud/SaludRecetario'

const RecetarioImportar = lazy(() => import('../inventario/RecetarioImportar'))

type Vista = 'pendientes' | 'venta' | 'ingredientes' | 'publicar' | 'revisar' | 'recetas' | 'importar' | 'costos'
/** `?vista=` → pantalla. Las de antes (salud, fichas, enviadas, alergenos) llevan a su lugar nuevo. */
const VISTA_DE: Readonly<Record<string, Vista>> = {
  pendientes: 'pendientes', salud: 'pendientes', venta: 'venta', ingredientes: 'ingredientes', publicar: 'publicar', revisar: 'revisar',
  recetas: 'recetas', fichas: 'recetas', enviadas: 'recetas', alergenos: 'recetas', importar: 'importar', costos: 'costos',
}
/** Las que un renglón de «Pendientes» puede abrir. */
const DESDE_PENDIENTES: readonly Vista[] = ['venta', 'publicar', 'ingredientes']
const NINGUNO: PuestoJefe[] = []
const ESPERA_PUESTOS_MS = 3_000
type Pestana = 'pendientes' | 'recetas' | 'costos'
const pestanaDe = (v: Vista): Pestana => (v === 'costos' ? 'costos' : v === 'recetas' || v === 'importar' ? 'recetas' : 'pendientes')

export default function RecetarioModule() {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const role = profile?.role ?? ''
  const [params, setParams] = useSearchParams()
  const [buscados, setPuestos] = useState<PuestoJefe[] | null>(null)
  const [demoro, setDemoro] = useState(false)   // buscar los puestos no puede tapar la lista para siempre
  useEffect(() => { const t = setTimeout(() => setDemoro(true), ESPERA_PUESTOS_MS); return () => clearTimeout(t) }, [])
  const usuario = profile?.id
  const sabidos = useMemo(() => buscados ?? (usuario ? puestosGuardados(usuario) : null), [buscados, usuario])
  const puestos = sabidos ?? NINGUNO
  useEffect(() => { let vivo = true; if (profile?.id) void buscarPuestosJefe(profile.id).then(p => { if (vivo) setPuestos(p) }); return () => { vivo = false } }, [profile?.id])
  const pedida = params.get('vista') ?? '', ficha = params.get('ficha')
  const conElJefe = pedida === 'enviadas'
  // Sin `vista`, una dirección con `?ficha=` abre esa receta (así las arma «Publicar las recetas» desde antes).
  const cruda: Vista = Object.hasOwn(VISTA_DE, pedida) ? VISTA_DE[pedida] : ficha ? 'recetas' : 'pendientes'
  // La dirección nunca da permiso: sin ser jefe no hay «por revisar», y sin ser el dueño no hay «importar».
  const vista: Vista = cruda === 'revisar' && puestos.length === 0 ? 'pendientes' : cruda === 'importar' && role !== 'owner' ? 'recetas' : cruda
  const ir = (v: string, mas: Record<string, string> = {}) => setParams(v === 'pendientes' || v === 'salud' ? mas : { vista: v, ...mas }, { replace: true })
  const enDireccion = params.get('local')
  /** El local que se está viendo queda en la dirección: así manda a la ida y a la vuelta. */
  const anotarLocal = (local: string) => { if (local !== enDireccion) setParams(p => { const n = new URLSearchParams(p); n.set('local', local); return n }, { replace: true }) }
  const conLocal = (local?: string | null): Record<string, string> => (local ? { local } : {})
  const enTab = pestanaDe(vista)
  const tab = (v: Pestana, txt: string) => (
    <button type="button" className={`vt-nav-tab${enTab === v ? ' active' : ''}`} aria-pressed={enTab === v} onClick={() => ir(v, conLocal(enDireccion))}
      style={{ background: 'none', border: 0, borderBottom: '2px solid transparent', fontFamily: 'inherit',
               ...(enTab === v ? { borderBottomColor: 'var(--c-oro)', color: 'var(--c-oro-texto)' } : {}) }}>{txt}</button>
  )
  const volver = (a: 'pendientes' | 'recetas', txt: string) => (
    <div className="sal" style={{ paddingBottom: 0 }}><button type="button" className="sal-btn" onClick={() => ir(a, conLocal(enDireccion))}>← {txt}</button></div>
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
        {tab('pendientes', 'Pendientes')}
        {tab('recetas', 'Recetas')}
        {tab('costos', 'Costos')}
      </div>
      {role && profile && (vista === 'pendientes' || vista === 'venta') && (
        <SaludRecetario vista={vista === 'venta' ? 'venta' : 'salud'} rol={role} usuario={profile.id} localInicial={enDireccion} esperar={sabidos === null && !demoro} vistas={DESDE_PENDIENTES}
          onIr={(v, local) => ir(v, conLocal(local))}
          arriba={<RenglonesJefe puestos={puestos} usuario={profile.id} onAbrir={(p, preguntas) => ir('revisar', { local: p.local, area: p.area, ...(preguntas ? { que: 'preguntas' } : {}) })} />} />
      )}
      {role && profile && vista === 'ingredientes' && <IngredientesVista rol={role} usuario={profile.id} localInicial={enDireccion} onVolver={local => ir('pendientes', conLocal(local))} />}
      {role && vista === 'publicar' && <>{volver('pendientes', 'Pendientes')}<ParaPublicarVista localInicial={enDireccion} onLocal={anotarLocal} onVerFicha={id => ir('recetas', { ficha: id, ...conLocal(enDireccion) })} /></>}
      {vista === 'revisar' && profile && (
        <>{volver('pendientes', 'Pendientes')}
          <PorRevisarSesion puestos={puestos} usuario={profile.id} empezar={{ local: params.get('local'), area: params.get('area'), preguntas: params.get('que') === 'preguntas' }} /></>
      )}
      {role && vista === 'recetas' && <FichasVista key={conElJefe ? 'jefe' : ficha ?? ''} rol={role} perfil={profile?.id ?? null} abrir={ficha} conElJefe={conElJefe} onImportar={() => ir('importar', conLocal(enDireccion))} />}
      {vista === 'importar' && <>{volver('recetas', 'Recetas')}<Suspense fallback={<div className="module-loading"><span className="loading-mark">譜</span></div>}><div className="sal">
        <p className="sal-gris">Ojo: importar un lote viejo puede pisar lo que se cargó después.</p>
        <RecetarioImportar />
      </div></Suspense></>}
      {role && vista === 'costos' && <CostosVista localInicial={enDireccion} onLocal={anotarLocal} />}
    </div>
  )
}
