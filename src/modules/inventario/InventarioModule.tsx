/**
 * InventarioModule — Compras e inventario: facturas electrónicas, cruce, líneas y costos, y «Ver conteos».
 *
 * `?vista=<id>` abre una pestaña. 28-dic (decisión del dueño): salieron las pantallas del sistema anterior al conteo
 * (Revisión, Ingredientes, Recetas, Consumo, Food Cost, Movimientos y «Stock anterior»), en pausa desde el 2-dic, con su
 * interruptor. Los datos siguen en la base. Un link viejo a una de ellas lleva a la pantalla que hoy hace ese trabajo
 * (`VISTAS_VIEJAS`). Tablets, lugares, áreas y jefes: enlace al pie de «Ver conteos» (`conteo/InvConteos.tsx`).
 */
import { useState, useEffect, Suspense, lazy } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import { getLocalesCorreo } from '../../shared/api/locales'
import { localActual } from '../../shared/api/club'
import { localPorDefecto } from '../../shared/utils/ordenLocales'
import { leerVerNovedad, puedeVerNovedades } from '../../shared/novedades'
import { rutaDeVistaVieja, type PestanaInventario } from './vistasViejas'

const InvFacturasFe   = lazy(() => import('./InvFacturasFe'))
const InvCruceFe      = lazy(() => import('./InvCruceFe'))
const InvLineasCostos = lazy(() => import('./InvLineasCostos'))
const InvCoberturaFotos = lazy(() => import('./InvCoberturaFotos'))
const InvConteos      = lazy(() => import('./conteo/InvConteos'))
const RecetasLoQueFalta = lazy(() => import('./RecetasLoQueFalta'))
const RecetarioImportar = lazy(() => import('./RecetarioImportar'))

type Tab = PestanaInventario

const TABS: { id: Tab; label: string; roles: string[] }[] = [
  // Compras F1 (mig 199): control de la ingesta de facturas electrónicas del correo. Solo owner y contador (spec §7.8).
  { id: 'fe',           label: '📨 Facturas electrónicas', roles: ['owner','contador'] },
  // Compras F2 (mig 207): cruce FE ↔ Bandeja ↔ pago. El manager ve solo sus locales (lo filtra la base, spec §5.5).
  { id: 'cruce',        label: '🔗 Cruce de compras', roles: ['owner','contador','manager'] },
  // Compras F3-mín (mig 208): línea de factura → producto o cuenta, y costos. El manager ve su local (spec §12.1).
  { id: 'costos',       label: '🧮 Líneas y costos', roles: ['owner','contador','manager'] },
  // Inventario C3: revisar y aprobar el conteo, stock y consumo. Al pie, el enlace a tablets y lugares.
  { id: 'dashboard',    label: '🗂 Ver conteos', roles: ['owner','manager','contador'] },
]

/** `?vista=` acepta el id de la pestaña; «stock» es un alias legible de `dashboard`. */
const vistaDeURL = (v: string | null): string | null => (v === 'stock' ? 'dashboard' : v)

export default function InventarioModule() {
  const { profile } = useAuth()
  const navigate    = useNavigate()
  const role        = profile?.role ?? ''

  // El local con el que trabaja el owner: los interruptores de «novedades» (Admin → Locales) son por local.
  const [localNov, setLocalNov] = useState<{ id: string; nombre: string } | null>(null)
  useEffect(() => {
    if (!puedeVerNovedades(role)) return
    let vivo = true
    getLocalesCorreo().then(ls => {
      const activos = ls.filter(l => l.is_active)
      const id = localPorDefecto(activos, localActual(), l => ({ id: l.id, nombre: l.name, activo: l.is_active }))
      const l = activos.find(x => x.id === id)
      if (vivo) setLocalNov(l ? { id: l.id, nombre: l.name } : null)
    }).catch(() => { if (vivo) setLocalNov(null) })
    return () => { vivo = false }
  }, [role])
  // Mig 226 (PASE-226 §9, opción b): lo nuevo de pantalla del cruce, solo para el owner que lo prendió en este local.
  const verCruce226 = leerVerNovedad('cruce226', role, profile?.id, localNov?.id)
  // Mig 239: el bloque «📷 Cobertura de fotos» (medidor solo owner, solo lectura) va ARRIBA de «🔗 Cruce de compras»
  // solo si el owner lo prendió en este local. Sin pestaña nueva (decisión del 2-dic: Inventario no suma pestañas).
  const verCobertura = leerVerNovedad('cobertura239', role, profile?.id, localNov?.id)
  // Mig 280: «📝 Recetas · lo que falta» arriba de «Ver conteos», solo para el owner que lo prendió en
  // este local (Admin → Locales). Sin pestaña nueva.
  const verRecetas = leerVerNovedad('recetas280', role, profile?.id, localNov?.id)
  // R3 recetas (RPC de la 248, sin migración nueva): «📥 Importar fichas» arriba de «Ver conteos», solo
  // para el owner que lo prendió en este local (Admin → Locales). Sin pestaña nueva.
  const verImportarFichas = leerVerNovedad('fichas248', role, profile?.id, localNov?.id)

  const visibleTabs = TABS.filter(t => t.roles.includes(role))

  // Ruta directa (`/inventario?vista=…`): una pestaña que el rol no ve se ignora (el parámetro nunca da permisos).
  const [params, setParams] = useSearchParams()
  const vista = params.get('vista')
  const pedida = vistaDeURL(vista)
  const elegida = visibleTabs.find(t => t.id === pedida)?.id
  const [tabEstado, setTabEstado] = useState<Tab | null>(null)
  const tab: Tab | null = elegida ?? (tabEstado && visibleTabs.some(t => t.id === tabEstado) ? tabEstado : visibleTabs[0]?.id ?? null)
  const setTab = (id: Tab) => {
    setTabEstado(id)
    setParams(prev => { const n = new URLSearchParams(prev); n.set('vista', id); return n }, { replace: true })
  }

  // Un link guardado a una pantalla que ya no está: a la que hoy hace ese trabajo.
  const nueva = rutaDeVistaVieja(vista)
  if (nueva) return <Navigate to={nueva} replace />

  return (
    <div className="vt-module">

      {/* Header */}
      <div className="vt-module-header">
        <div style={{ display:'flex', alignItems:'center', gap:'0.75rem' }}>
          <span style={{ fontFamily:'var(--font-serif)', fontSize:'1.5rem', color:'var(--c-oro-texto)' }}>庫</span>
          <div>
            <div style={{ fontFamily:'var(--font-serif)', fontSize:'1.15rem', fontWeight:600, color:'var(--c-oro-texto)' }}>
              Inventario
            </div>
            <div style={{ fontSize:'0.6rem', color:'var(--c-gris-claro)' }}>
              Satori · Compras e inventario
            </div>
          </div>
          {role && <span className="role-badge">{role}</span>}
        </div>
        <button className="cash-back-btn" style={{ borderColor:'var(--c-linea)', color:'var(--c-gris)' }}
          onClick={() => navigate('/')}>← Inicio</button>
      </div>

      {/* Tabs */}
      <div className="vt-nav-tabs">
        {visibleTabs.map(t => (
          <div key={t.id}
            className={`vt-nav-tab ${tab === t.id ? 'active' : ''}`}
            style={tab === t.id ? { borderBottomColor:'var(--c-oro)', color:'var(--c-oro-texto)' } : {}}
            onClick={() => setTab(t.id)}>
            {t.label}
          </div>
        ))}
      </div>

      {!tab ? (
        <div className="vt-content" style={{ padding:'2rem 1.5rem', fontSize:'0.85rem', color:'var(--c-gris)' }}>
          No hay pantallas de Inventario para tu rol.
        </div>
      ) : (
        <Suspense fallback={<div style={{ padding:'3rem', textAlign:'center', opacity:0.4 }}>⏳</div>}>
          <div className="vt-content">
            {tab === 'dashboard'    && verRecetas && localNov && <RecetasLoQueFalta local={localNov.id} nombreLocal={localNov.nombre} />}
            {tab === 'dashboard'    && verImportarFichas && <RecetarioImportar />}
            {tab === 'dashboard'    && <InvConteos rol={role} usuario={profile?.id ?? ''} irACostos={() => setTab('costos')} />}
            {tab === 'fe'           && <InvFacturasFe rol={role} />}
            {tab === 'cruce'        && verCobertura && <InvCoberturaFotos />}
            {tab === 'cruce'        && <InvCruceFe rol={role} verNuevo226={verCruce226} />}
            {tab === 'costos'       && <InvLineasCostos rol={role} />}
          </div>
        </Suspense>
      )}
    </div>
  )
}
