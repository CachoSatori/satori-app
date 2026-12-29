/**
 * InventarioModule — Gestión de stock de ingredientes + recetas
 *
 * Compras P1 (2-dic, SPEC-bandeja-compras-ia §2.2): Stock, Revisión, Ingredientes, Recetas, Consumo, Food Cost y
 * Movimientos están EN PAUSA (`shared/pantallasPausa.ts`): fuera de la barra para todos; el owner las ve con el
 * interruptor de Admin → Locales. `?vista=<id>` abre una pestaña; si está en pausa, un aviso con link a Inventario.
 * «Ver conteos» (decisión del dueño, 14-dic) sale de la pausa SOLA: con «📊 Stock y conteos» en pausa, owner, manager y
 * contador ven esa misma pestaña (sin pestaña nueva, decisión del 2-dic) como «🗂 Ver conteos», al final de la barra, con
 * solo la revisión (y «Descargar para el contador»). Contar, Lugares, Aparatos, Áreas y Stock anterior siguen en pausa.
 *
 * Tabs (históricas):
 *   Dashboard   — stock cards, low-stock alerts, theoretical cost today
 *   Ingredientes — CRUD of ingredients with stock levels
 *   Recetas      — Link product_map items to ingredient recipes
 *   Movimientos  — Log purchases / waste / count adjustments + history
 */
import { useState, useEffect, useCallback, Suspense, lazy } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { olvidarComprasInicio } from '../../shared/fe/comprasInicio'
import { rutaPedir } from '../../shared/layout/pendientes'
import { useAuth } from '../../shared/hooks/useAuth'
import { getIngredients, getMovements } from '../../shared/api/inventario'
import { getLocalesCorreo } from '../../shared/api/locales'
import { localActual } from '../../shared/api/club'
import { localPorDefecto } from '../../shared/utils/ordenLocales'
import type { Ingredient, InventoryMovement } from '../../shared/types/inventario'
import { Aviso, Boton } from '../../shared/ui/estandar'
import ConFicha from './ConFicha'
import './pendientes.css'
import {
  AVISO_PAUSA_TEXTO, AVISO_PAUSA_TITULO, estadoPestana, estaEnPausa, leerVerNovedad, leerVerPausa, puedeVerPausa,
  type PestanaInventario,
} from '../../shared/pantallasPausa'

const InvDashboard    = lazy(() => import('./InvDashboard'))
const InvIngredientes = lazy(() => import('./InvIngredientes'))
const InvRecetas      = lazy(() => import('./InvRecetas'))
const InvMovimientos  = lazy(() => import('./InvMovimientos'))
const InvConsumo      = lazy(() => import('./InvConsumo'))
const InvFoodCost     = lazy(() => import('./InvFoodCost'))
const InvRevision     = lazy(() => import('./InvRevision'))
const Pendientes      = lazy(() => import('./Pendientes'))
const Productos       = lazy(() => import('./Productos'))
const Facturas        = lazy(() => import('./Facturas'))
const InvCruceFe      = lazy(() => import('./InvCruceFe'))
const InvLineasCostos = lazy(() => import('./InvLineasCostos'))
const InvCoberturaFotos = lazy(() => import('./InvCoberturaFotos'))
const InvConteos      = lazy(() => import('./conteo/InvConteos'))
const FichaSuelta     = lazy(() => import('./FichaSuelta'))
const RecetasLoQueFalta = lazy(() => import('./RecetasLoQueFalta'))
const RecetarioImportar = lazy(() => import('./RecetarioImportar'))

type Tab = PestanaInventario

const TABS: { id: Tab; label: string; roles: string[] }[] = [
  // Inventario C2 (mig 244): «Stock» pasa a «Stock y conteos» (sin pestaña nueva, decisión del 2-dic): contar, lugares,
  // aparatos y áreas; el stock viejo queda como «Stock anterior». Sigue en pausa hasta la validación física.
  { id: 'dashboard',    label: '📊 Stock y conteos', roles: ['owner','manager','contador'] },
  { id: 'revision',     label: '🧾 Revisión',     roles: ['owner','manager','contador'] },
  { id: 'ingredientes', label: '🧂 Ingredientes', roles: ['owner','manager'] },
  { id: 'recetas',      label: '📋 Recetas',      roles: ['owner','manager'] },
  { id: 'consumo',      label: '🍽 Consumo',      roles: ['owner','manager'] },
  { id: 'foodcost',     label: '💰 Food Cost',    roles: ['owner','manager','contador'] },
  { id: 'movimientos',  label: '📦 Movimientos',  roles: ['owner','manager','contador'] },
  // 28-dic (dueño): una sola lista de trabajo por persona, el catálogo y las facturas. «Pendientes» es la pestaña de entrada.
  { id: 'pendientes',   label: 'Pendientes',      roles: ['owner','contador','manager'] },
  { id: 'productos',    label: 'Productos',       roles: ['owner','contador','manager'] },
  // La ingesta y las cifras son solo de owner y contador (spec §7.8, mig 199); el manager entra a los controles que ya tenía en el cruce.
  { id: 'fe',           label: 'Facturas',        roles: ['owner','contador','manager'] },
  // Compras F2 (mig 207) y F3-mín (mig 208). Fuera del menú desde el 28-dic: su dirección abre un mes más, con un aviso arriba.
  { id: 'cruce',        label: '🔗 Cruce de compras', roles: ['owner','contador','manager'] },
  { id: 'costos',       label: '🧮 Líneas y costos', roles: ['owner','contador','manager'] },
]

/** Lo reemplazó «Pendientes»: no van en la barra, pero la dirección las abre. */
const FUERA_DEL_MENU: readonly Tab[] = ['cruce', 'costos']

/** 14-dic: nombre de «📊 Stock y conteos» cuando está en pausa y solo muestra «Ver conteos» (fuera de pausa). */
const LABEL_SOLO_CONTEOS = '🗂 Ver conteos'

/** `?vista=` acepta el id de la pestaña; «stock» es un alias legible de `dashboard`. */
const vistaDeURL = (v: string | null): string | null => (v === 'stock' ? 'dashboard' : v)

export default function InventarioModule() {
  const { profile } = useAuth()
  const navigate    = useNavigate()
  const role        = profile?.role ?? ''
  useEffect(() => olvidarComprasInicio, [])   // al salir (acá se resuelven), la fila de compras del Inicio vuelve a contar

  // Compras P1 (SPEC-bandeja-compras-ia §2.2, D1): las pestañas en pausa salen de la barra para todos. El owner las ve
  // si prendió «Ver pantallas en pausa» para el local con el que trabaja (Admin → Locales). Hasta saber el local, y si
  // no se puede leer, quedan en pausa (lo seguro).
  const [localPausa, setLocalPausa] = useState<{ id: string; nombre: string } | null>(null)
  useEffect(() => {
    if (!puedeVerPausa(role)) return
    let vivo = true
    getLocalesCorreo().then(ls => {
      const activos = ls.filter(l => l.is_active)
      const id = localPorDefecto(activos, localActual(), l => ({ id: l.id, nombre: l.name, activo: l.is_active }))
      const l = activos.find(x => x.id === id)
      if (vivo) setLocalPausa(l ? { id: l.id, nombre: l.name } : null)
    }).catch(() => { if (vivo) setLocalPausa(null) })
    return () => { vivo = false }
  }, [role])
  const verPausa = leerVerPausa(role, profile?.id, localPausa?.id)
  // Mig 226 (PASE-226 §9, opción b): lo nuevo de pantalla del cruce, solo para el owner que lo prendió en este local.
  const verCruce226 = leerVerNovedad('cruce226', role, profile?.id, localPausa?.id)
  // Mig 239: el bloque «📷 Cobertura de fotos» (medidor solo owner, solo lectura) va ARRIBA de «🔗 Cruce de compras»
  // solo si el owner lo prendió en este local. Sin pestaña nueva (decisión del 2-dic: Inventario sigue con sus 10).
  const verCobertura = leerVerNovedad('cobertura239', role, profile?.id, localPausa?.id)
  // Mig 280: «📝 Recetas · lo que falta» arriba de «Stock y conteos / Ver conteos», solo para el owner que lo prendió en
  // este local (Admin → Locales). Sin pestaña nueva.
  const verRecetas = leerVerNovedad('recetas280', role, profile?.id, localPausa?.id)
  // R3 recetas (RPC de la 248, sin migración nueva): «📥 Importar fichas» arriba de «Stock y conteos / Ver conteos», solo
  // para el owner que lo prendió en este local (Admin → Locales). Sin pestaña nueva.
  const verImportarFichas = leerVerNovedad('fichas248', role, profile?.id, localPausa?.id)

  const enPausaOcultas = TABS.filter(t => estadoPestana(t.id, t.roles, role, verPausa) === 'en_pausa')
  // 14-dic: «📊 Stock y conteos» en pausa para este rol → se ve igual, solo «Ver conteos» (los roles de la pestaña son
  // los mismos que los de la subpestaña: owner, manager y contador). Va al final para no cambiar la pestaña de entrada.
  const soloConteos = enPausaOcultas.some(t => t.id === 'dashboard')
  const visibleTabs = [
    ...TABS.filter(t => !FUERA_DEL_MENU.includes(t.id) && estadoPestana(t.id, t.roles, role, verPausa) === 'visible'),
    ...(soloConteos ? TABS.filter(t => t.id === 'dashboard').map(t => ({ ...t, label: LABEL_SOLO_CONTEOS })) : []),
  ]
  const enPausaDeVerdad = (id: string) => estaEnPausa(id) && !(id === 'dashboard' && soloConteos)

  // Ruta directa (`/inventario?vista=…`): una pestaña visible abre; una en pausa muestra el aviso (nunca la pantalla
  // rota); una que el rol no ve se ignora (el parámetro nunca da permisos).
  const [params, setParams] = useSearchParams()
  const pedida = vistaDeURL(params.get('vista'))
  const pedidaDef = TABS.find(t => t.id === pedida)
  const estadoCrudo = pedidaDef ? estadoPestana(pedidaDef.id, pedidaDef.roles, role, verPausa) : 'sin_permiso'
  const estadoPedida = estadoCrudo === 'en_pausa' && pedidaDef?.id === 'dashboard' && soloConteos ? 'visible' : estadoCrudo
  const elegida: Tab | undefined = estadoPedida === 'visible' ? pedidaDef?.id : undefined
  const [tabEstado, setTabEstado] = useState<Tab | null>(null)
  const tab: Tab | null = elegida ?? (tabEstado && visibleTabs.some(t => t.id === tabEstado) ? tabEstado : visibleTabs[0]?.id ?? null)
  const mostrarAvisoPausa = estadoPedida === 'en_pausa'
  const setTab = (id: Tab) => {
    setTabEstado(id)
    setParams(prev => { const n = new URLSearchParams(prev); n.set('vista', id); return n }, { replace: true })
  }

  // Ingredientes y movimientos viejos solo los usan las pestañas en pausa: sin ninguna a la vista no se leen.
  const usaStock = visibleTabs.some(t => enPausaDeVerdad(t.id))

  const [ingredients, setIngredients] = useState<Ingredient[]>([])
  const [movements,   setMovements]   = useState<InventoryMovement[]>([])
  const [cargando, setCargando] = useState(true)
  const [error,   setError]   = useState<string | null>(null)
  const [vuelta,  setVuelta]  = useState(0)

  // Lee ingredientes y movimientos solo si hay una pestaña en pausa a la vista; `reload` (las pantallas hijas) vuelve a leer.
  useEffect(() => {
    if (!usaStock) return
    let vivo = true
    Promise.all([getIngredients(), getMovements(200)])
      .then(([ings, movs]) => { if (vivo) { setIngredients(ings); setMovements(movs); setError(null) } })
      .catch(e => { if (vivo) setError(e instanceof Error ? e.message : 'Error cargando datos') })
      .finally(() => { if (vivo) setCargando(false) })
    return () => { vivo = false }
  }, [usaStock, vuelta])
  const reload = useCallback(() => { setCargando(true); setVuelta(n => n + 1) }, [])
  const loading = usaStock && cargando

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
            className={`vt-nav-tab ${tab === t.id && !mostrarAvisoPausa ? 'active' : ''}`}
            style={tab === t.id && !mostrarAvisoPausa ? { borderBottomColor:'var(--c-oro)', color:'var(--c-oro-texto)' } : {}}
            title={enPausaDeVerdad(t.id) ? 'En pausa: solo la ves porque prendiste «Ver pantallas en pausa»' : undefined}
            onClick={() => setTab(t.id)}>
            {t.label}{enPausaDeVerdad(t.id) ? ' ⏸' : ''}
          </div>
        ))}
      </div>

      {puedeVerPausa(role) && (verPausa || enPausaOcultas.length > 0) && (
        <p data-testid="nota-pausa" style={{ fontSize:'0.7rem', color:'var(--c-gris)', margin:'0.5rem 1.5rem 0' }}>
          {verPausa
            ? `Estás viendo las pantallas en pausa (⏸) de ${localPausa?.nombre ?? 'este local'}. Se apagan en Admin → Locales.`
            : `${enPausaOcultas.length} pantallas en pausa. Para verlas: Admin → Locales → «Ver pantallas en pausa».`}
        </p>
      )}

      {error && (
        <div className="tips-error" style={{ margin:'0.75rem 1.5rem' }}>
          <span>{error}</span><button onClick={() => setError(null)}>✕</button>
        </div>
      )}

      {mostrarAvisoPausa ? (
        <div className="vt-content" role="status" data-testid="aviso-pausa" style={{ padding:'2rem 1.5rem', maxWidth:560 }}>
          <div style={{ fontFamily:'var(--font-serif)', fontSize:'1.05rem', color:'var(--c-oro-texto)', marginBottom:'0.5rem' }}>
            ⏸ {AVISO_PAUSA_TITULO}
          </div>
          <p style={{ fontSize:'0.85rem', lineHeight:1.5, marginBottom:'1rem' }}>{AVISO_PAUSA_TEXTO}</p>
          <Link to="/inventario" style={{ color:'var(--c-oro-texto)', fontWeight:600 }}>Ir a Inventario →</Link>
        </div>
      ) : !tab ? (
        <div className="vt-content" style={{ padding:'2rem 1.5rem', fontSize:'0.85rem', color:'var(--c-gris)' }}>
          No hay pantallas de Inventario para tu rol.
        </div>
      ) : loading ? (
        <div className="module-loading"><span className="loading-mark">庫</span></div>
      ) : (
        <Suspense fallback={<div style={{ padding:'3rem', textAlign:'center', opacity:0.4 }}>⏳</div>}>
          <div className="vt-content">
            {tab === 'dashboard'    && verRecetas && localPausa && <RecetasLoQueFalta local={localPausa.id} nombreLocal={localPausa.nombre} />}
            {tab === 'dashboard'    && verImportarFichas && <RecetarioImportar />}
            {/* tocar un producto en Stock o en Consumo abre su ficha; «Ver conteos» queda atrás como estaba */}
            {tab === 'dashboard'    && <ConFicha ficha={(id, volver) => <FichaSuelta key={id} id={id} rol={role} onVolver={volver} />}>{soloConteos
              ? <InvConteos rol={role} usuario={profile?.id ?? ''} irACostos={() => setTab('productos')} irAPedir={l => navigate(rutaPedir(l))} soloRevision />
              : <InvConteos rol={role} usuario={profile?.id ?? ''} irACostos={() => setTab('productos')} irAPedir={l => navigate(rutaPedir(l))}
                  stockAnterior={() => <InvDashboard ingredients={ingredients} movements={movements} onRefresh={reload} />} />}</ConFicha>}
            {tab === 'revision'     && <InvRevision     ingredients={ingredients} onRefresh={reload} />}
            {tab === 'ingredientes' && <InvIngredientes ingredients={ingredients} onRefresh={reload} profile={profile} />}
            {tab === 'recetas'      && <InvRecetas      ingredients={ingredients} onRefresh={reload} />}
            {tab === 'consumo'      && <InvConsumo      ingredients={ingredients} onRefresh={reload} profile={profile} />}
            {tab === 'foodcost'     && <InvFoodCost     ingredients={ingredients} />}
            {tab === 'movimientos'  && <InvMovimientos  ingredients={ingredients} movements={movements} onRefresh={reload} profile={profile} />}
            {tab === 'pendientes'   && <Pendientes key={role} rol={role} usuario={profile?.id ?? ''} verNuevo226={verCruce226} />}
            {tab === 'productos'    && <Productos rol={role} />}
            {tab === 'fe'           && <Facturas rol={role} verNuevo226={verCruce226} verCobertura={verCobertura} />}
            {FUERA_DEL_MENU.includes(tab) && (
              <div className="est pc-viejo pc-borde" data-testid="aviso-pantalla-vieja">
                <Aviso tipo="atencion" titulo="Esta pantalla se reemplazó.">Lo que hay para hacer está en «Pendientes»; el catálogo, en «Productos», y lo demás, en «Facturas».
                  Esta dirección abre un mes más.</Aviso>
                <Boton onClick={() => setTab('pendientes')}>Ir a «Pendientes»</Boton>
              </div>
            )}
            {tab === 'cruce'        && verCobertura && <InvCoberturaFotos />}
            {tab === 'cruce'        && <InvCruceFe rol={role} verNuevo226={verCruce226} />}
            {tab === 'costos'       && <InvLineasCostos rol={role} />}
          </div>
        </Suspense>
      )}
    </div>
  )
}
