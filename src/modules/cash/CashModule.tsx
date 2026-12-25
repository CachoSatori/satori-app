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
import { alertaDelLocal, claveConfirmacion, diaPendienteDeCierre, fechaDeTrabajo, fechaGuardadaVale, LOCAL_CAJA, marcaVigente, renovarMarca, type EstadoPendiente, type MarcaTrabajo } from './fechaPendiente'
import AlertaDiasSinCierre from './AlertaDiasSinCierre'
import { todayStr } from './cashUtils'
import { useMovimientosSinReemplazados } from './useReemplazosAparato'
import { SIN_PAGO } from './resultadoPago'
import type { AvisoEstado } from './estadoPago'
import type { AvisoDePago } from './AvisoPago'

const CashTurno       = lazy(() => import('./CashTurno'))
const AvisoPago = lazy(() => import('./AvisoPago'))
const CashMovimientos = lazy(() => import('./CashMovimientos'))
const CashProveedores = lazy(() => import('./CashProveedores'))
const CashPendientes  = lazy(() => import('./CashPendientes'))
const CashResumen     = lazy(() => import('./CashResumen'))
const CashCierre      = lazy(() => import('./CashCierre'))
// Mig 284: aviso de descuentos del PoS sin registrar y reporte (aparte del cierre: no lo lee ni lo cambia).
const CashDescuentos  = lazy(() => import('./CashDescuentos'))

// 7-dic (decisión del dueño): la lista del Club del cajero ya no va en Caja: va en Club → Miembros (modo caja, 237).
// Un ?vista=miembros viejo cae a la primera pestaña del rol (vistaInicial).
type Tab = 'turno' | 'cierre' | 'movimientos' | 'proveedores' | 'pendientes' | 'resumen' | 'descuentos'

import { ROLE_LABELS } from '../../shared/constants'
import PuertaProveedores from './PuertaProveedores'
import AvisoDescuentosSeguro from './AvisoDescuentosSeguro'

function getTabs(role: string): { id: Tab; label: string }[] {
  if (role === 'contador') return [
    { id: 'movimientos', label: 'Movimientos' },
    { id: 'proveedores', label: 'Proveedores' },
    { id: 'pendientes',  label: 'Pendientes' },
    { id: 'resumen',     label: 'Resumen' },
  ]
  // owner / manager (y cajero)
  const base: { id: Tab; label: string }[] = [
    { id: 'turno',       label: 'Caja Diaria' },
    { id: 'cierre',      label: '🔒 Cierre del día' },
    { id: 'movimientos', label: 'Movimientos' },
    { id: 'proveedores', label: 'Proveedores' },
    { id: 'pendientes',  label: 'Pendientes' },
    { id: 'resumen',     label: 'Resumen' },
  ]
  // Mig 284: reporte de descuentos (sin registrar por tipo y descuento de empleado por persona), solo owner y manager.
  return role === 'owner' || role === 'manager' ? [...base, { id: 'descuentos', label: 'Descuentos' }] : base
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
  const [params, setParams] = useSearchParams()
  const [tab, setTabEstado]     = useState<Tab>(() => vistaInicial(tabs, params.get('vista')))
  // Ronda 2 (mig 284): con el perfil todavía cargando, el rol es «cajero» y una pestaña solo de gerencia (?vista=descuentos)
  // no existe aún: cuando llega el rol, se abre la pedida (una sola vez; después manda el usuario).
  const vistaPendiente = useRef(params.get('vista'))
  useEffect(() => {
    const pedida = vistaPendiente.current
    if (!profile?.role || !pedida) return
    vistaPendiente.current = null
    if (tabs.some(t => t.id === pedida) && pedida !== tab) setTabEstado(pedida as Tab)
  }, [profile?.role, tabs, tab])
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
  // lista vacía todos los días con plata parecerían sin cerrar. 'cargando' → el Cierre muestra «Cargando…» y no deja
  // sellar; 'error' (offline o la consulta falló) → pendiente DESCONOCIDO: el Cierre lo dice y no sella con una fecha
  // supuesta; nunca se calcula con una lista vacía (#390 I1–I3).
  const [estadoCierres, setEstadoCierres] = useState<EstadoPendiente>(leeCierres ? 'cargando' : 'listo')
  const [jornadasListas, setJornadasListas] = useState(!veAlerta)
  // «Cerrar el turno ahora» del Cierre del día: abre la Caja Diaria en el cierre de ese turno (solo navegación).
  const [irAlCierreTurno, setIrAlCierreTurno] = useState(false)
  // Si se llegó a la Caja Diaria por «Cerrar el turno ahora», al cerrar el turno se vuelve al Cierre, en su fecha.
  const volverAlCierre = useRef(false)

  // (28-nov, pedido del dueño) Fecha de TRABAJO del Cierre del día, por local, en la URL (?fecha=…&local=…): sellar,
  // cerrar el turno, refrescar (el spinner desmonta la pestaña) o volver de la Caja Diaria no la cambian por la del
  // día que corre. La pestaña también queda en la URL (?vista=), así un F5 vuelve al mismo lugar.
  const fechaTrabajo = fechaDeTrabajo(params, LOCAL_CAJA, todayStr())
  const actualizarURL = useCallback((cambios: { vista?: Tab; fecha?: string }) => {
    setParams(prev => {
      const n = new URLSearchParams(prev)
      if (cambios.vista) n.set('vista', cambios.vista)
      if (cambios.fecha) { n.set('fecha', cambios.fecha); n.set('local', LOCAL_CAJA) }
      return n.toString() === prev.toString() ? prev : n
    }, { replace: true })
  }, [setParams])
  // (#390 ronda 4) Cada vez que se ENTRA a la pestaña del Cierre es una entrada nueva (los remontados por refresco no).
  // `ahora` se toma al entrar y al recargar: con eso se vence la marca de trabajo aunque Caja quede abierta días.
  const [entradaCierre, setEntradaCierre] = useState(0)
  const [ahora, setAhora] = useState(() => Date.now())
  const setTab = useCallback((t: Tab) => {
    if (t === 'cierre' && tab !== 'cierre') setEntradaCierre(n => n + 1)
    setTabEstado(t)
    setAhora(Date.now())
    actualizarURL({ vista: t })
  }, [actualizarURL, tab, setEntradaCierre, setAhora])
  // Fechas trabajadas en ESTA visita a Caja (se pierden al salir o con F5): esas mandan aunque ya estén cerradas.
  // La marca nace la primera vez que se trabaja esa fecha en esta entrada (un remontado no la renueva) y se renueva
  // con cada trabajo (ronda 5).
  const [marca, setMarca] = useState<MarcaTrabajo | null>(null)
  const anotarMarca = useCallback((f: string, entrada: number) =>
    setMarca(prev => (prev && prev.fecha === f && prev.entrada === entrada ? prev : { fecha: f, entrada, desde: Date.now() })), [setMarca])
  const renovarTrabajo = useCallback(() => setMarca(prev => renovarMarca(prev, { entrada: entradaCierre, ahora: Date.now() })), [entradaCierre, setMarca])
  const guardarFechaTrabajo = useCallback((f: string) => { anotarMarca(f, entradaCierre); actualizarURL({ fecha: f }) }, [actualizarURL, anotarMarca, entradaCierre])
  // Al tocar un día de la alerta se REMONTA el Cierre en esa fecha (la clave cambia); al trabajar, no.
  const [saltoCierre, setSaltoCierre] = useState(0)
  // «Sí, es el <fecha>» ya dado (por par pendiente/fecha): sobrevive al remontado del Cierre en esta sesión.
  const [confirmadas, setConfirmadas] = useState<string[]>([])

  // (19-nov) Refrescos silenciosos en curso (contador: pueden solaparse con el de tiempo real). Pendientes deshabilita
  // pagar mientras haya uno, para no pagar dos veces lo que la lista vieja todavía muestra.
  const pagoEnPantalla = useState(SIN_PAGO)   // (E11 r2) acá y no en Pendientes: cambiar de pestaña no pierde la espera ni el resultado
  // (mig 317) Por qué no se cambió un pago y qué hacer. Aparte de `error`: loadAll lo borra, y el spinner desmonta la pestaña.
  const [avisoPago, setAvisoPago] = useState<AvisoDePago | null>(null)
  const mostrarAvisoPago = useCallback((texto: string, sobra?: string) => setAvisoPago({ texto, sobra }), [])
  const avisoEstado = useState<AvisoEstado | null>(null)   // lo mismo para el selector de estado de Movimientos
  const silenciosos = useRef(0)
  const [refrescando, setRefrescando] = useState(false)
  // (#390 I1) Cada carga tiene su número: la respuesta de una carga vieja que llega tarde se descarta.
  const cargaId = useRef(0)
  const loadAll = useCallback(async (opts?: { silent?: boolean }) => {
    const id = ++cargaId.current
    const vigente = () => id === cargaId.current
    // Un refresco silencioso que falla no borra lo que ya se sabía; uno normal (o sin dato previo) queda en error.
    const fallaCierres = () => setEstadoCierres(prev => (opts?.silent && prev === 'listo' ? prev : 'error'))
    if (!opts?.silent) { setLoading(true); setAhora(Date.now()); if (leeCierres) setEstadoCierres('cargando') }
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
      if (!vigente()) return
      setOpenSession(open)
      setSessions(all)
      setSuppliers(supps)
      setAllMovements(allMovs)
      setCredits(creds)
      setCreditApps(apps)
      // Si los cierres no cargan: la alerta no se muestra y el pendiente queda DESCONOCIDO (error), nunca «lista
      // vacía» (con [] todo día con plata desde el corte parecería sin cerrar; #390 I3).
      if (leeCierres) getCierresDia()
        .then(c => { if (vigente()) { setCierres(c); setEstadoCierres('listo') } })
        .catch(() => { if (vigente()) fallaCierres() })
    } catch (e) {
      if (!vigente()) return
      setError(e instanceof Error ? e.message : 'Error cargando datos')
      // Offline o error general: sin cierres tampoco se sabe el pendiente (antes quedaba «cargando» para siempre).
      if (leeCierres) fallaCierres()
    } finally {
      if (vigente()) setLoading(false)
      if (opts?.silent && --silenciosos.current === 0) setRefrescando(false)
    }
  }, [leeCierres, setAhora])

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
  // Sin los cierres leídos, la alerta no se muestra (con la lista vacía mostraría días que sí están cerrados).
  const alerta = veAlerta && estadoCierres === 'listo' ? alertaLocal : { dias: [], turnos: [] }
  const estadoPendiente: EstadoPendiente = !leeCierres ? 'listo'
    : estadoCierres === 'listo' && !jornadasListas ? 'cargando' : estadoCierres
  // null = ninguno O desconocido (error): la Caja Diaria no avisa; el Cierre, con 'error', no deja sellar.
  const diaPendiente: string | null | undefined = estadoPendiente === 'cargando' ? undefined
    : estadoPendiente === 'error' ? null : diaPendienteDeCierre(alertaLocal)
  // (#390 ronda 2) La fecha guardada manda solo si ese día no está completo o se trabajó en esta visita.
  const fechaInicialCierre = useMemo(
    () => {
      const trabajada = marcaVigente(marca, { entrada: entradaCierre, ahora })
      return fechaGuardadaVale({ fecha: fechaTrabajo, local: LOCAL_CAJA, cierres, deEstaVisita: new Set(trabajada ? [trabajada] : []) })
    },
    [fechaTrabajo, cierres, marca, entradaCierre, ahora])
  const irACierre = (f: string) => {
    volverAlCierre.current = false
    const nueva = entradaCierre + 1
    setEntradaCierre(nueva); setAhora(Date.now()); anotarMarca(f, nueva)
    setTabEstado('cierre'); actualizarURL({ vista: 'cierre', fecha: f }); setSaltoCierre(n => n + 1)
  }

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
    // Llegó por «Cerrar el turno ahora»: vuelve al Cierre del día en la MISMA fecha de trabajo (la URL la guarda).
    // La marca pasa a la entrada nueva con la hora de ahora: volver de la Caja Diaria es seguir trabajando esa fecha.
    if (volverAlCierre.current) {
      volverAlCierre.current = false; setIrAlCierreTurno(false)
      const nueva = entradaCierre + 1
      setMarca(prev => (prev ? { ...prev, entrada: nueva, desde: Date.now() } : prev))
      setEntradaCierre(nueva); setTabEstado('cierre'); setAhora(Date.now()); actualizarURL({ vista: 'cierre' })
    }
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
            onClick={() => { setIrAlCierreTurno(false); volverAlCierre.current = false; setTab(t.id) }}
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

      {tab === 'turno' && (profile?.role === 'owner' || profile?.role === 'manager' || profile?.role === 'cajero') && (
        <AvisoDescuentosSeguro local={LOCAL_CAJA} />
      )}

      {error && (
        <div className="tips-error" style={{ margin: '0.75rem 1.5rem' }}>
          <span>{error}</span>
          <button onClick={() => setError(null)}>✕</button>
        </div>
      )}

      {avisoPago && <Suspense fallback={null}><AvisoPago key={avisoPago.texto} aviso={avisoPago} onCerrar={() => setAvisoPago(null)} onRefresh={refrescarSilencioso} /></Suspense>}

      {/* Tab content */}
      <Suspense fallback={<div style={{ padding:'3rem', textAlign:'center', opacity:0.4 }}>⏳</div>}>
      <div className={`cd-content ${['movimientos', 'proveedores', 'resumen', 'pendientes', 'descuentos'].includes(tab) ? 'cd-content-wide' : ''}`}>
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
            onAvisoFijo={mostrarAvisoPago}
            onRefresh={loadAll}
            diaPendiente={diaPendiente}
            pendienteCargando={estadoPendiente === 'cargando'}
            onIrACierre={irACierre}
            irAlCierre={irAlCierreTurno}
            onIrAlCierreHecho={() => setIrAlCierreTurno(false)}
          />
        )}
        {tab === 'cierre' && (
          <CashCierre key={saltoCierre} fechaInicial={fechaInicialCierre ?? undefined} onRefresh={loadAll} openSession={openSession} onAvisoFijo={mostrarAvisoPago}
            diaPendiente={diaPendiente} estadoPendiente={estadoPendiente}
            onFechaCambia={guardarFechaTrabajo}
            onTrabajo={renovarTrabajo}
            confirmadas={confirmadas}
            onConfirmarFecha={(pend, f) => setConfirmadas(c => [...c, claveConfirmacion(pend, f)])}
            onIrACerrarTurno={() => { volverAlCierre.current = true; setIrAlCierreTurno(true); setTab('turno') }} />
        )}
        {tab === 'movimientos' && (
          <CashMovimientos
            movements={movsCuenta}
            sessions={sessions}
            onRefresh={loadAll}
            avisoEstado={avisoEstado}
          />
        )}
        {tab === 'proveedores' && (
          <PuertaProveedores rol={profile?.role} irAlModulo={() => navigate('/proveedores')}>
            <CashProveedores
              suppliers={suppliers}
              movements={movsCuenta}
              credits={credits}
              applications={creditApps}
              sessions={sessions}
              onRefresh={refrescarSilencioso}
            />
          </PuertaProveedores>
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
            rol={profile?.role}
            pago={pagoEnPantalla}
          />
        )}
        {tab === 'resumen' && (
          <CashResumen
            movements={movsCuenta}
            sessions={sessions}
          />
        )}
        {tab === 'descuentos' && <CashDescuentos local={LOCAL_CAJA} />}
      </div>
      </Suspense>
    </div>
  )
}
