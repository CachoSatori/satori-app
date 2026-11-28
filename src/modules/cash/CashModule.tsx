import { useState, useEffect, useCallback, useMemo, useRef, Suspense, lazy } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import { useRealtimeRefetch } from '../../shared/hooks/useRealtimeRefetch'
import {
  getOpenCashSession,
  getCashSessions,
  getAllCashMovements,
  getSuppliers,
  getSupplierCredits,
  getCreditApplications,
  getCierresDia,
} from '../../shared/api/cash'
import type { CashSession, CashMovement, Supplier, SupplierCredit, CreditApplication, CashCierreDia } from '../../shared/types/database'
import { getJornadasConVentas } from '../../shared/api/jornadasConVentas'
import { desdeVentanaVentas } from './diasSinCierre'
import { alertaDelLocal, diaPendienteDeCierre, LOCAL_CAJA } from './fechaPendiente'
import AlertaDiasSinCierre from './AlertaDiasSinCierre'
import { todayStr } from './cashUtils'
import { useMovimientosSinReemplazados } from './useReemplazosAparato'

const CashTurno       = lazy(() => import('./CashTurno'))
const CashMovimientos = lazy(() => import('./CashMovimientos'))
const CashProveedores = lazy(() => import('./CashProveedores'))
const CashPendientes  = lazy(() => import('./CashPendientes'))
const CashResumen     = lazy(() => import('./CashResumen'))
const CashCierre      = lazy(() => import('./CashCierre'))

type Tab = 'turno' | 'cierre' | 'movimientos' | 'proveedores' | 'pendientes' | 'resumen'

import { ROLE_LABELS } from '../../shared/constants'

function getTabs(role: string): { id: Tab; label: string }[] {
  if (role === 'contador') return [
    { id: 'movimientos', label: 'Movimientos' },
    { id: 'proveedores', label: 'Proveedores' },
    { id: 'pendientes',  label: 'Pendientes' },
    { id: 'resumen',     label: 'Resumen' },
  ]
  // owner / manager
  return [
    { id: 'turno',       label: 'Caja Diaria' },
    { id: 'cierre',      label: '🔒 Cierre del día' },
    { id: 'movimientos', label: 'Movimientos' },
    { id: 'proveedores', label: 'Proveedores' },
    { id: 'pendientes',  label: 'Pendientes' },
    { id: 'resumen',     label: 'Resumen' },
  ]
}

/** La pestaña con que abre Caja: la pedida por `?vista=` si el rol la ve; si no, la primera de su lista. */
function vistaInicial(tabs: { id: Tab }[], pedida: string | null): Tab {
  return tabs.find(t => t.id === pedida)?.id ?? tabs[0].id
}

export default function CashModule() {
  const { profile } = useAuth()
  const navigate    = useNavigate()

  const tabs    = getTabs(profile?.role ?? 'cajero')
  // 15-nov: los avisos del Inicio llegan con ?vista=… (p. ej. «pendientes»). Solo abre una pestaña que el rol ya ve;
  // si no, la de siempre. El parámetro nunca da permisos.
  const [params] = useSearchParams()
  const [tab, setTab]           = useState<Tab>(() => vistaInicial(tabs, params.get('vista')))
  const [loading, setLoading]   = useState(true)
  const [error, setError]       = useState<string | null>(null)

  // Data
  const [openSession, setOpenSession]     = useState<CashSession | null>(null)
  const [sessions, setSessions]           = useState<CashSession[]>([])
  const [allMovements, setAllMovements]   = useState<CashMovement[]>([])
  const [suppliers, setSuppliers]         = useState<Supplier[]>([])
  const [credits, setCredits]             = useState<SupplierCredit[]>([])
  const [creditApps, setCreditApps]       = useState<CreditApplication[]>([])

  // (hallazgo 252, ronda 2) Un cambio de pago sin terminar deja el viejo y el nuevo en la base un rato. TODAS las
  // pestañas cuentan con `movsCuenta` (el viejo fuera, misma regla que la Caja Diaria: aplicarReemplazos). Solo la
  // Caja Diaria recibe además los del turno SIN filtrar, para ofrecer «Terminar el cambio».
  const { cuenta: movsCuenta } = useMovimientosSinReemplazados(allMovements, { alResolver: () => { void loadAll() } })

  const pendCount = movsCuenta.filter(m => m.status === 'pendiente').length

  // ── Alerta de días sin cierre (06/11, solo owner/manager, solo lectura) ──
  const veAlerta = profile?.role === 'owner' || profile?.role === 'manager'
  // (28-nov) El cajero también necesita los cierres: la apertura avisa si queda un día sin cerrar. No ve la alerta.
  const leeCierres = veAlerta || profile?.role === 'cajero'
  const [cierres, setCierres] = useState<CashCierreDia[]>([])
  const [jornadasVentas, setJornadasVentas] = useState<string[]>([])
  // (28-nov) El día pendiente se da recién con los cierres (y, para gerencia, las ventas del PoS) cargados: con la
  // lista vacía todos los días con plata parecerían sin cerrar. Mientras tanto, `undefined` (= todavía no se sabe).
  const [cierresListos, setCierresListos] = useState(false)
  const [jornadasListas, setJornadasListas] = useState(!veAlerta)
  // «Cerrar el turno ahora» del Cierre del día: abre la Caja Diaria en el cierre de ese turno (solo navegación).
  const [irAlCierreTurno, setIrAlCierreTurno] = useState(false)
  // Fecha con la que se abre «Cierre del día» al tocar un día de la alerta (remonta CashCierre).
  const [fechaCierre, setFechaCierre] = useState<string | null>(null)

  // (19-nov) Refrescos silenciosos en curso (contador: pueden solaparse con el de tiempo real). Pendientes deshabilita
  // pagar mientras haya uno, para no pagar dos veces lo que la lista vieja todavía muestra.
  const silenciosos = useRef(0)
  const [refrescando, setRefrescando] = useState(false)
  const loadAll = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) { setLoading(true); setCierresListos(false) }
    else { silenciosos.current++; setRefrescando(true) }
    setError(null)
    try {
      const [open, all, supps, allMovs, creds, apps] = await Promise.all([
        getOpenCashSession(),
        getCashSessions(),
        getSuppliers(),
        getAllCashMovements(),
        getSupplierCredits(),
        getCreditApplications(),
      ])
      setOpenSession(open)
      setSessions(all)
      setSuppliers(supps)
      setAllMovements(allMovs)
      setCredits(creds)
      setCreditApps(apps)
      // La alerta no traba la pantalla: si los cierres no cargan, simplemente no se muestra.
      // Si fallan, no hay día pendiente conocido (null): todo sigue como antes, con la fecha de hoy.
      if (leeCierres) getCierresDia().then(c => { setCierres(c); setCierresListos(true) }).catch(() => { setCierres([]); setCierresListos(true) })
      else setCierresListos(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error cargando datos')
    } finally {
      setLoading(false)
      if (opts?.silent && --silenciosos.current === 0) setRefrescando(false)
    }
  }, [leeCierres])

  useEffect(() => { loadAll() }, [loadAll])
  // (19-nov) Refresco SIN spinner para Pendientes y Proveedores: el spinner de `loading` desmonta la pestaña y se
  // perdía el comprobante recién armado (post-pago y liquidación de crédito). Mismos datos, solo no tapa la pantalla.
  const refrescarSilencioso = useCallback(() => { void loadAll({ silent: true }) }, [loadAll])

  // Ventas del PoS por jornada (ventana de 60 días o desde el corte): carga aparte, sin bloquear.
  useEffect(() => {
    if (!veAlerta) return
    const hoy = todayStr()
    const [y, m, d] = hoy.split('-').map(Number)
    const ayer = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10)
    getJornadasConVentas(desdeVentanaVentas(hoy), ayer, LOCAL_CAJA)
      .then(setJornadasVentas).catch(() => {}).finally(() => setJornadasListas(true))
  }, [veAlerta])

  // (28-nov) Por local: un local no ve los pendientes de otro. Hoy la Caja es solo de LOCAL_CAJA.
  const alertaLocal = useMemo(() => leeCierres
    ? alertaDelLocal({ hoy: todayStr(), local: LOCAL_CAJA, cierres, movements: movsCuenta, sessions, jornadasConVentas: jornadasVentas })
    : { dias: [], turnos: [] },
  [leeCierres, cierres, movsCuenta, sessions, jornadasVentas])
  const alerta = veAlerta ? alertaLocal : { dias: [], turnos: [] }
  const diaPendiente: string | null | undefined = !leeCierres ? null
    : (cierresListos && jornadasListas) ? diaPendienteDeCierre(alertaLocal) : undefined
  const irACierre = (f: string) => { setFechaCierre(f); setTab('cierre') }

  // Tiempo real: otro dispositivo registra un pago / abre o cierra la caja →
  // este recarga solo, en silencio (sin spinner). Los borradores locales de
  // CashTurno no se pisan: sus listas se derivan de sessionMovements + drafts.
  useRealtimeRefetch('rt-caja', ['cash_movements', 'cash_sessions', 'cash_cierres_dia'],
    () => { loadAll({ silent: true }) })

  const handleSessionOpen = (s: CashSession) => {
    setOpenSession(s)
    setSessions(prev => [s, ...prev])
  }
  const handleSessionClose = () => {
    setOpenSession(null)
    loadAll()
  }
  const handleMovAdded = (m: CashMovement) => {
    setAllMovements(prev => [m, ...prev])
  }
  if (loading) {
    return (
      <div className="module-loading">
        <span className="loading-mark">金</span>
      </div>
    )
  }

  return (
    // `.est` (src/styles/estandar.css): fondo crema y tokens del estándar de los SOP, solo en Caja por ahora.
    <div className="tips-module est">
      {/* Header */}
      <div className="cd-module-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <span className="tips-kanji" style={{ fontSize: '1.6rem' }}>金</span>
          <div>
            <div style={{ fontFamily: 'var(--font-serif)', fontSize: '1.1rem', fontWeight: 700, color: 'var(--c-tinta)' }}>Caja</div>
            <div style={{ fontSize: '0.72rem', letterSpacing: '0.15em', color: 'var(--c-gris)' }}>
              Satori · Santa Teresa
            </div>
          </div>
          {profile?.role && <span className="role-badge">{ROLE_LABELS[profile.role] ?? profile.role}</span>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <button className="cash-back-btn" onClick={() => navigate('/')}>← Inicio</button>
        </div>
      </div>

      {/* Nav tabs */}
      <div className="cd-nav-tabs">
        {tabs.map(t => (
          <div
            key={t.id}
            className={`cd-nav-tab ${tab === t.id ? 'active' : ''}`}
            onClick={() => { setIrAlCierreTurno(false); setTab(t.id) }}
          >
            {t.label}
            {t.id === 'pendientes' && pendCount > 0 && (
              <span className="cd-pend-badge">{pendCount}</span>
            )}
          </div>
        ))}
      </div>

      <AlertaDiasSinCierre alerta={alerta}
        onIrADia={irACierre}
        onIrATurno={() => setTab('turno')} />

      {error && (
        <div className="tips-error" style={{ margin: '0.75rem 1.5rem' }}>
          <span>{error}</span>
          <button onClick={() => setError(null)}>✕</button>
        </div>
      )}

      {/* Tab content */}
      <Suspense fallback={<div style={{ padding:'3rem', textAlign:'center', opacity:0.4 }}>⏳</div>}>
      <div className={`cd-content ${['movimientos', 'proveedores', 'resumen', 'pendientes'].includes(tab) ? 'cd-content-wide' : ''}`}>
        {tab === 'turno' && (
          <CashTurno
            openSession={openSession}
            suppliers={suppliers}
            sessions={sessions}
            sessionMovements={openSession
              ? allMovements.filter(m => m.session_id === openSession.id)
              : []}
            allMovements={movsCuenta}
            onSessionOpen={handleSessionOpen}
            onSessionClose={handleSessionClose}
            onMovAdded={handleMovAdded}
            onError={setError}
            onRefresh={loadAll}
            diaPendiente={diaPendiente}
            onIrACierre={irACierre}
            irAlCierre={irAlCierreTurno}
            onIrAlCierreHecho={() => setIrAlCierreTurno(false)}
          />
        )}
        {tab === 'cierre' && (
          <CashCierre key={fechaCierre ?? 'hoy'} fechaInicial={fechaCierre ?? undefined} onRefresh={loadAll} openSession={openSession}
            diaPendiente={diaPendiente}
            onIrACerrarTurno={() => { setIrAlCierreTurno(true); setTab('turno') }} />
        )}
        {tab === 'movimientos' && (
          <CashMovimientos
            movements={movsCuenta}
            sessions={sessions}
            onRefresh={loadAll}
          />
        )}
        {tab === 'proveedores' && (
          <CashProveedores
            suppliers={suppliers}
            movements={movsCuenta}
            credits={credits}
            applications={creditApps}
            sessions={sessions}
            onRefresh={refrescarSilencioso}
          />
        )}
        {tab === 'pendientes' && (
          <CashPendientes
            movements={movsCuenta}
            sessions={sessions}
            suppliers={suppliers}
            credits={credits}
            applications={creditApps}
            onRefresh={refrescarSilencioso}
            refrescando={refrescando}
          />
        )}
        {tab === 'resumen' && (
          <CashResumen
            movements={movsCuenta}
            sessions={sessions}
          />
        )}
      </div>
      </Suspense>
    </div>
  )
}
