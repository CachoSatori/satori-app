import { lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './shared/hooks/useAuth'
import { CambioClaveProvider } from './shared/hooks/CambioClaveProvider'
import { useCambioClave } from './shared/hooks/useCambioClave'
import { ManagerOverrideProvider } from './shared/ManagerOverride'
import { DeletionNoteProvider } from './modules/cash/deletionNote'
import ErrorBoundary from './shared/ErrorBoundary'
import OfflineBanner from './shared/offline/OfflineBanner'
import AvisoVersionNueva from './shared/pwa/AvisoVersionNueva'
import type { UserRole } from './shared/types/database'
import LoginPage from './pages/auth/LoginPage'
import CambiarPasswordInicial from './pages/auth/CambiarPasswordInicial'
import { debeCambiarPassword } from './shared/api/altaEmpleado'
import HomePage from './pages/HomePage'
import AppShell from './shared/layout/AppShell'
import { SIN_BOTON_INICIO, useMenuVisible } from './shared/layout/useMenuVisible'
import EnvioHorarios from './modules/horarios/EnvioHorarios'
import { ROLES_PULSO } from './modules/pulso/rolesPulso'

// ── Lazy-loaded modules — each chunk only loads when navigated ─
// This reduces initial bundle from 1.26MB → ~250KB
const TipsModule    = lazy(() => import('./modules/tips/TipsModule'))
const AdminModule   = lazy(() => import('./modules/admin/AdminModule'))
const CashModule    = lazy(() => import('./modules/cash/CashModule'))
const VentasModule  = lazy(() => import('./modules/ventas/VentasModule'))
const PulsoModule   = lazy(() => import('./modules/pulso/PulsoModule'))
const ResumenDiario  = lazy(() => import('./modules/resumen/ResumenDiario'))
const ResumenSemanal = lazy(() => import('./modules/resumen/ResumenSemanal'))
const ReporteMensual = lazy(() => import('./modules/resumen/ReporteMensual'))
const SOPsModule       = lazy(() => import('./modules/sops/SOPsModule'))
const InventarioModule  = lazy(() => import('./modules/inventario/InventarioModule'))
const FacturasSueltas   = lazy(() => import('./modules/inventario/FacturasSueltas'))
const ProveedoresModule = lazy(() => import('./modules/proveedores/ProveedoresModule'))
const RecetarioModule   = lazy(() => import('./modules/recetario/RecetarioModule'))
const PersonalModule  = lazy(() => import('./modules/personal/PersonalModule'))
const HorariosModule  = lazy(() => import('./modules/horarios/HorariosModule'))
const ConteoSesion      = lazy(() => import('./modules/inventario/conteo/ConteoSesionPagina'))
const ConteoAparato     = lazy(() => import('./modules/inventario/conteo/ConteoAparato'))
const MiRendimientoWrap = lazy(() => import('./modules/ventas/MiRendimientoWrap'))
const ClientesModule    = lazy(() => import('./modules/crm/ClientesModule'))
const ClubModule        = lazy(() => import('./modules/club/ClubModule'))
const FinanzasModule    = lazy(() => import('./modules/finanzas/FinanzasModule'))
const InboxModule       = lazy(() => import('./modules/inbox/InboxModule'))
const PruebaModule      = lazy(() => import('./modules/prueba/PruebaModule'))
const RegistroCliente   = lazy(() => import('./pages/RegistroCliente'))
const MiCuenta          = lazy(() => import('./pages/cuenta/MiCuenta'))

// ── Loading fallback — same spinner used for auth ──────────────
function ModuleLoading({ kanji = '祭' }: { kanji?: string }) {
  return <div className="loading-screen"><span className="loading-mark">{kanji}</span></div>
}

// ── Pantalla: cuenta deshabilitada (sin acceso) ────────────────
function PendingApproval() {
  const { profile, signOut } = useAuth()
  return (
    <div className="login-container">
      <div className="pending-card">
        <div className="pending-mark">承</div>
        <h1>Cuenta deshabilitada</h1>
        <p>
          Hola{profile?.full_name ? `, ${profile.full_name.split(' ')[0]}` : ''}. Tu cuenta no tiene
          acceso en este momento.<br />
          Hablá con la gerencia. Cuando te avisen que ya está, tocá "Reintentar".
        </p>
        <div style={{ display: 'flex', gap: '0.625rem' }}>
          <button className="login-btn" style={{ maxWidth: 160 }} onClick={() => window.location.reload()}>
            Reintentar
          </button>
          <button className="login-btn secundario" style={{ maxWidth: 160 }} onClick={() => signOut()}>
            Cerrar sesión
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Route guards ───────────────────────────────────────────────
// Cambio de contraseña obligatorio (mig 185): si el owner lo pidió y hay conexión, solo se puede estar en /mi-cuenta.
// Devuelve el elemento a mostrar en lugar de la ruta, o null si puede seguir.
const RUTA_CAMBIO_CLAVE = '/mi-cuenta'
function useCorteCambioClave(): React.ReactNode | null {
  const { debe, consultando } = useCambioClave()
  const { pathname } = useLocation()
  if (consultando) return <ModuleLoading />
  if (debe && pathname !== RUTA_CAMBIO_CLAVE) return <Navigate to={RUTA_CAMBIO_CLAVE} replace />
  return null
}

// `roles` opcional: si se pasa, el rol del perfil debe estar incluido,
// si no → redirige al inicio (defensa por URL, además de ocultar tiles).
function PrivateRoute({ children, roles }: { children: React.ReactNode; roles?: UserRole[] }) {
  const { user, profile, loading } = useAuth()
  const corte = useCorteCambioClave()
  if (loading) return <ModuleLoading />
  if (!user) return <Navigate to="/login" replace />
  // Sesión presente pero perfil NO cargado (p. ej. loadProfile venció tras suspensión): NO renderizar
  // el módulo a ciegas → /login; el relogueo recarga el perfil. Espejo de OwnerRoute (Fix A addendum).
  if (!profile) return <Navigate to="/login" replace />
  // Cuenta deshabilitada por la gerencia → sin acceso
  if (profile && !profile.is_active) return <PendingApproval />
  // Primer ingreso con contraseña temporal → elegir una nueva antes de usar la app
  if (debeCambiarPassword(user)) return <CambiarPasswordInicial />
  // Cambio de contraseña pedido por el owner (mig 185) → solo /mi-cuenta
  if (corte) return corte
  if (roles && profile && !roles.includes(profile.role)) return <Navigate to="/" replace />
  return <>{children}</>
}

function PublicRoute({ children }: { children: React.ReactNode }) {
  const { user, profile, loading } = useAuth()
  if (loading) return <ModuleLoading />
  // "Autenticado" = sesión Y perfil. Si hay user pero el perfil no cargó (loadProfile venció tras
  // suspensión), NO rebotar a "/": mostrar el login para que el relogueo recargue el perfil. Sin
  // esto, PrivateRoute manda a /login y PublicRoute rebota a / → loop de redirección.
  return user && profile ? <Navigate to="/" replace /> : <>{children}</>
}

function OwnerRoute({ children }: { children: React.ReactNode }) {
  const { user, profile, loading } = useAuth()
  const corte = useCorteCambioClave()
  if (loading) return <ModuleLoading />
  if (!profile) return <Navigate to="/login" replace />
  if (debeCambiarPassword(user)) return <CambiarPasswordInicial />
  if (corte) return corte
  return profile.role === 'owner' ? <>{children}</> : <Navigate to="/" replace />
}

// ── Floating home button — always visible on sub-routes ────────
function FloatingHomeBtn() {
  const location = useLocation()
  const navigate  = useNavigate()
  const { user }  = useAuth()
  // Con el menú global (rediseño B3) «Inicio» ya está en el menú: el botón flotante sobra.
  const conMenu   = useMenuVisible()
  // Don't show on home, login, or when not logged in
  if (conMenu || !user || location.pathname === '/' || location.pathname === '/login' || SIN_BOTON_INICIO.includes(location.pathname)) return null
  return (
    <button
      onClick={() => navigate('/')}
      aria-label="Volver al inicio"
      style={{
        position:     'fixed',
        bottom:       '1.25rem',
        right:        '1rem',
        zIndex:       9999,
        background:   '#1a1a1a',
        border:       '1px solid #333',
        borderRadius: '50%',
        width:        44,
        height:       44,
        display:      'flex',
        alignItems:   'center',
        justifyContent:'center',
        cursor:       'pointer',
        fontSize:     '1.1rem',
        boxShadow:    '0 2px 12px rgba(0,0,0,0.6)',
        color:        '#c8a96e',
        transition:   'opacity .2s, transform .2s',
        opacity:      0.85,
      }}
      onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.opacity = '1'; (e.currentTarget as HTMLButtonElement).style.transform = 'scale(1.08)' }}
      onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.opacity = '0.85'; (e.currentTarget as HTMLButtonElement).style.transform = 'scale(1)' }}
    >
      🏠
    </button>
  )
}

// Con la barra inferior del menú (celular), el aviso de sin conexión se apoya encima de ella en vez
// de taparla (B6, auditoría 204). Solo cambia la posición: el aviso es el mismo.
function OfflineBannerSobreMenu() {
  const conMenu = useMenuVisible()
  return (
    <div className={conMenu ? 'offline-sobre-barra' : undefined} style={{ display: 'contents' }}>
      <OfflineBanner />
    </div>
  )
}

// ── App ────────────────────────────────────────────────────────
function AppRoutes() {
  return (
    <Suspense fallback={<ModuleLoading />}>
      <Routes>
        <Route path="/login"    element={<PublicRoute><LoginPage /></PublicRoute>} />
        <Route path="/registro" element={<RegistroCliente />} />
        {/* Inventario C2: conteo en el aparato del local, SIN sesión (credencial del aparato; la base valida todo). */}
        <Route path="/aparato/conteo" element={<ConteoAparato />} />
        <Route path="/"         element={<PrivateRoute><HomePage /></PrivateRoute>} />
        <Route path="/resumen"  element={<PrivateRoute roles={['owner','manager','contador']}><ResumenDiario /></PrivateRoute>} />
        <Route path="/semana"   element={<PrivateRoute roles={['owner','manager','contador']}><ResumenSemanal /></PrivateRoute>} />
        <Route path="/reporte-mensual" element={<PrivateRoute roles={['owner','manager','contador']}><ReporteMensual /></PrivateRoute>} />
        <Route path="/propinas" element={<PrivateRoute roles={['owner','manager','cajero','contador']}><TipsModule /></PrivateRoute>} />
        <Route path="/caja"     element={<PrivateRoute roles={['owner','manager','cajero','contador']}><CashModule /></PrivateRoute>} />
        <Route path="/ventas"   element={<PrivateRoute roles={['owner','manager','contador']}><VentasModule /></PrivateRoute>} />
        {/* Pulso · fase 1 (SPEC-feed-pulso §8): solo gerencia, los mismos roles que ven «Resumen» de Ventas v2. */}
        <Route path="/pulso"    element={<PrivateRoute roles={[...ROLES_PULSO]}><PulsoModule /></PrivateRoute>} />
        <Route path="/sops"          element={<PrivateRoute><SOPsModule /></PrivateRoute>} />
        {/* «Cambiar mi contraseña»: cualquier usuario logueado, todos los roles. */}
        <Route path="/mi-cuenta"     element={<PrivateRoute><MiCuenta /></PrivateRoute>} />
        {/* Mis Propinas se integró como pestaña de Mi Rendimiento (la "casa del empleado").
            La ruta vieja redirige a esa pestaña para no romper enlaces/cards del Home. */}
        <Route path="/mis-propinas"  element={<Navigate to="/mi-rendimiento?tab=propinas" replace />} />
        <Route path="/inventario"    element={<PrivateRoute roles={['owner','manager','contador']}><InventarioModule /></PrivateRoute>} />
        {/* Mig 274: facturas electrónicas sueltas (la base valida rol y local) */}
        <Route path="/recetario"     element={<PrivateRoute roles={['owner','manager','contador']}><RecetarioModule /></PrivateRoute>} />
        <Route path="/facturas-sueltas" element={<PrivateRoute roles={['owner','manager','contador']}><FacturasSueltas /></PrivateRoute>} />
        {/* Proveedores PR 5: el cajero entra por Caja → «Proveedores» (D-7 a); ve por pagar y comprobantes, sin facturas, cruce ni cuenta corriente */}
        <Route path="/proveedores"   element={<PrivateRoute roles={['owner','manager','contador','cajero']}><ProveedoresModule /></PrivateRoute>} />
        {/* Inventario C2: contar con sesión y «Lugares» (jefes de área y personal). En pausa: ConteoSesionPagina. */}
        <Route path="/conteo"        element={<PrivateRoute roles={['owner','manager','contador','cajero','salonero','barman','barback','runner','cocina']}><ConteoSesion /></PrivateRoute>} />
        {/* Horarios PR 1 (mig 324): arman owner y manager; el contador mira; el personal ve la semana publicada de su local. Lo decide la base. */}
        <Route path="/horarios"      element={<PrivateRoute roles={['owner','manager','contador','cajero','salonero','barman','barback','runner','cocina']}><HorariosModule /></PrivateRoute>} />
        <Route path="/clientes"      element={<PrivateRoute roles={['owner','manager','cajero']}><ClientesModule /></PrivateRoute>} />
        <Route path="/club"          element={<PrivateRoute roles={['owner','manager','cajero','contador']}><ClubModule /></PrivateRoute>} />
        <Route path="/finanzas"      element={<PrivateRoute roles={['owner','manager','contador']}><FinanzasModule /></PrivateRoute>} />
        <Route path="/inbox"         element={<PrivateRoute roles={['owner','manager','contador','cajero']}><InboxModule /></PrivateRoute>} />
        <Route path="/inbox/share"   element={<Navigate to="/inbox" replace />} />
        <Route path="/mi-rendimiento" element={<PrivateRoute roles={['salonero','barman','barback','runner','cocina','manager','owner']}><MiRendimientoWrap /></PrivateRoute>} />
        {/* Personal PR 1 (mig 327): la ficha. Dueño y contador, todo; el encargado, su local sin banco ni documentos. Lo decide la base. */}
        <Route path="/empleados"     element={<PrivateRoute roles={['owner','manager','contador']}><PersonalModule /></PrivateRoute>} />
        <Route path="/admin"    element={<OwnerRoute><AdminModule /></OwnerRoute>} />
        <Route path="/prueba"   element={<OwnerRoute><PruebaModule /></OwnerRoute>} />
        {/* Operación por roles (06-12): métricas propias del salonero. La bandeja de
            proveedores se fusionó en /inbox (feat/bandeja-fusion) — ruta /proveedor retirada. */}
        <Route path="*"         element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  )
}

// Banner persistente de STAGING (solo si VITE_APP_ENV='staging'). Fijo, no-cerrable,
// pointer-events:none para no bloquear clicks. En producción no se renderiza nunca.
const IS_STAGING = import.meta.env.VITE_APP_ENV === 'staging'
function StagingBanner() {
  if (!IS_STAGING) return null
  return (
    <div style={{
      position: 'fixed', top: 0, left: 0, right: 0, zIndex: 99999,
      background: '#c23b22', color: '#fff', textAlign: 'center',
      fontSize: '12px', fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase',
      padding: '4px 8px', boxShadow: '0 2px 8px rgba(0,0,0,.4)', pointerEvents: 'none',
    }}>
      ⚠ STAGING — DATOS DE PRUEBA · NO ES PRODUCCIÓN
    </div>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <CambioClaveProvider>
      <ManagerOverrideProvider>
        <DeletionNoteProvider>
          <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '')}>
            <StagingBanner />
            <ErrorBoundary>
              <AppShell>
                <AppRoutes />
              </AppShell>
            </ErrorBoundary>
            <FloatingHomeBtn />
            <OfflineBannerSobreMenu />
            <AvisoVersionNueva />
            <EnvioHorarios />
          </BrowserRouter>
        </DeletionNoteProvider>
      </ManagerOverrideProvider>
      </CambioClaveProvider>
    </AuthProvider>
  )
}
