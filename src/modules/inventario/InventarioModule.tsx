/**
 * InventarioModule — Gestión de stock de ingredientes + recetas
 *
 * Tabs:
 *   Dashboard   — stock cards, low-stock alerts, theoretical cost today
 *   Ingredientes — CRUD of ingredients with stock levels
 *   Recetas      — Link product_map items to ingredient recipes
 *   Movimientos  — Log purchases / waste / count adjustments + history
 */
import { useState, useEffect, useCallback, Suspense, lazy } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import { getIngredients, getMovements } from '../../shared/api/inventario'
import type { Ingredient, InventoryMovement } from '../../shared/types/inventario'

const InvDashboard    = lazy(() => import('./InvDashboard'))
const InvIngredientes = lazy(() => import('./InvIngredientes'))
const InvRecetas      = lazy(() => import('./InvRecetas'))
const InvMovimientos  = lazy(() => import('./InvMovimientos'))
const InvConsumo      = lazy(() => import('./InvConsumo'))
const InvFoodCost     = lazy(() => import('./InvFoodCost'))
const InvRevision     = lazy(() => import('./InvRevision'))
const InvFacturasFe   = lazy(() => import('./InvFacturasFe'))
const InvCruceFe      = lazy(() => import('./InvCruceFe'))
const InvLineasCostos = lazy(() => import('./InvLineasCostos'))

type Tab = 'dashboard' | 'revision' | 'ingredientes' | 'recetas' | 'consumo' | 'foodcost' | 'movimientos' | 'fe' | 'cruce' | 'costos'

const TABS: { id: Tab; label: string; roles: string[] }[] = [
  { id: 'dashboard',    label: '📊 Stock',       roles: ['owner','manager','contador'] },
  { id: 'revision',     label: '🧾 Revisión',     roles: ['owner','manager','contador'] },
  { id: 'ingredientes', label: '🧂 Ingredientes', roles: ['owner','manager'] },
  { id: 'recetas',      label: '📋 Recetas',      roles: ['owner','manager'] },
  { id: 'consumo',      label: '🍽 Consumo',      roles: ['owner','manager'] },
  { id: 'foodcost',     label: '💰 Food Cost',    roles: ['owner','manager','contador'] },
  { id: 'movimientos',  label: '📦 Movimientos',  roles: ['owner','manager','contador'] },
  // Compras F1 (mig 199): control de la ingesta de facturas electrónicas del correo. Solo owner y contador (spec §7.8).
  { id: 'fe',           label: '📨 Facturas electrónicas', roles: ['owner','contador'] },
  // Compras F2 (mig 207): cruce FE ↔ Bandeja ↔ pago. El manager ve solo sus locales (lo filtra la base, spec §5.5).
  { id: 'cruce',        label: '🔗 Cruce de compras', roles: ['owner','contador','manager'] },
  // Compras F3-mín (mig 208): línea de factura → producto o cuenta, y costos. El manager ve su local (spec §12.1).
  { id: 'costos',       label: '🧮 Líneas y costos', roles: ['owner','contador','manager'] },
]

export default function InventarioModule() {
  const { profile } = useAuth()
  const navigate    = useNavigate()
  const role        = profile?.role ?? ''

  const visibleTabs = TABS.filter(t => t.roles.includes(role))
  const [tab, setTab] = useState<Tab>(visibleTabs[0]?.id ?? 'dashboard')

  const [ingredients, setIngredients] = useState<Ingredient[]>([])
  const [movements,   setMovements]   = useState<InventoryMovement[]>([])
  const [loading, setLoading] = useState(true)
  const [error,   setError]   = useState<string | null>(null)

  const reload = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const [ings, movs] = await Promise.all([getIngredients(), getMovements(200)])
      setIngredients(ings)
      setMovements(movs)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error cargando datos')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { reload() }, [reload])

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
              Satori · Ingredientes &amp; Recetas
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

      {error && (
        <div className="tips-error" style={{ margin:'0.75rem 1.5rem' }}>
          <span>{error}</span><button onClick={() => setError(null)}>✕</button>
        </div>
      )}

      {loading ? (
        <div className="module-loading"><span className="loading-mark">庫</span></div>
      ) : (
        <Suspense fallback={<div style={{ padding:'3rem', textAlign:'center', opacity:0.4 }}>⏳</div>}>
          <div className="vt-content">
            {tab === 'dashboard'    && <InvDashboard    ingredients={ingredients} movements={movements} onRefresh={reload} />}
            {tab === 'revision'     && <InvRevision     ingredients={ingredients} onRefresh={reload} />}
            {tab === 'ingredientes' && <InvIngredientes ingredients={ingredients} onRefresh={reload} profile={profile} />}
            {tab === 'recetas'      && <InvRecetas      ingredients={ingredients} onRefresh={reload} />}
            {tab === 'consumo'      && <InvConsumo      ingredients={ingredients} onRefresh={reload} profile={profile} />}
            {tab === 'foodcost'     && <InvFoodCost     ingredients={ingredients} />}
            {tab === 'movimientos'  && <InvMovimientos  ingredients={ingredients} movements={movements} onRefresh={reload} profile={profile} />}
            {tab === 'fe'           && <InvFacturasFe rol={role} />}
            {tab === 'cruce'        && <InvCruceFe rol={role} />}
            {tab === 'costos'       && <InvLineasCostos rol={role} />}
          </div>
        </Suspense>
      )}
    </div>
  )
}
