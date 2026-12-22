import { useState, useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../shared/hooks/useAuth'
import type { UserRole } from '../shared/types/database'
import { supabase } from '../shared/api/supabase'
import { todayCR, fi, horaCR } from '../shared/utils'
import { monthRangeBounds } from '../shared/utils/dateRange'
import { restarDias, ventasDelRango } from '../modules/ventas/ventasFuente'
import { totalesDelDia, totalesDelRango } from '../modules/ventas/totalesVentas'
import { ROLE_LABELS } from '../shared/constants'
import { modulosPara } from '../shared/layout/modulos'
import AvisoProvisorio from '../shared/AvisoProvisorio'
import { STOCK_EN_PAUSA } from '../shared/pantallasPausa'
import { calcularPendientes, fraseInicio, TODAS_LAS_SENALES, type FilasInicio, type Pendiente, type Senal } from '../shared/layout/pendientes'
import type { AlertaCierres } from '../modules/cash/diasSinCierre'
import { alertaGuardada, leerAlertaInicio } from './alertaInicio'
import { leerDelDia, ORDEN, pedirTurno } from './colaInicio'
import { guardarCuentaClub, leerCuentaClub } from './clubInicio'
import { FilaInicio, type AvisarTarjeta, type ResumenTarjeta } from './FilaInicio'
import { LugarInicio } from './LugarInicio'
import { veCambiosProveedores } from '../shared/utils/cambiosProveedores'
import { veSueltas } from '../shared/fe/sueltas'
import { vePublicar } from './recetasParaPublicar'
import type { AlertaInicio } from '../shared/api/club'
import { avisoClub, canjesEnBloque } from '../modules/club/alertasInicio'
import { CumplesInicio } from '../modules/club/CumplesInicio'
import { CambiosProveedoresInicio } from './CambiosProveedoresInicio'
import { FacturasSueltasInicio } from './FacturasSueltasInicio'
import { RecetasParaPublicarInicio } from './RecetasParaPublicarInicio'

// La lista de módulos vive en `shared/layout/modulos.ts`: es la misma fuente del menú global (B3).

// ── Live status per module ─────────────────────────────────────
interface HomeStatus {
  tipOpen:          boolean
  tipShift:         string
  tipOpenHours:     number
  cashOpen:         boolean
  cashCajero:       string
  cashOpenHours:    number
  pendingCount:     number
  overdueSuppliers: number
  metaPct:          number | null
  sopsCount:        number
  ventasHoy:        boolean
  // Actual numbers for today
  ventaNeta:        number
  ventaPax:         number
  ventaPromPax:     number
  tipPool:          number
  tipWorkers:       number
  tipStatus:        string  // 'open'|'closed'|''
  cajaIngresos:     number
  cajaEgresos:      number
  cajaSaldo:        number
  cajaStatus:       string  // 'open'|'closed'|''
  invTotal:         number
  invLowStock:      number
  invOutStock:      number
  /**
   * B5: lecturas que fallaron (rechazadas o con `error`). Sus valores quedan en 0, pero NO valen:
   * las señales van como «sin comprobar» y los números como «—» con la píldora.
   */
  fallas:           Lectura[]
}

/** Las lecturas del Inicio que se pueden marcar «sin comprobar» (las de `pendientes.ts`). */
type Lectura = Senal

/** Una lectura falló si se rechazó o si la base devolvió `error` (supabase-js casi nunca rechaza). */
function fallo(r: PromiseSettledResult<unknown>): boolean {
  return r.status === 'rejected' || !!(r.value as { error?: unknown } | null)?.error
}

async function fetchHomeStatus(): Promise<HomeStatus> {
  const today = todayCR()
  const curMonth = today.slice(0, 7)

  const [tipRes, cashRes, pendRes, metaRes, sopsRes, ventasRes, suppliersRes,
         tipDetailRes, cashSessionsRes, cashMovsRes, ingredientsRes] = await Promise.allSettled([
    // Open tip session
    supabase.from('tip_sessions').select('shift_type,created_at').eq('status', 'open').limit(1).maybeSingle(),
    // Open cash session
    supabase.from('cash_sessions').select('cajero_name,created_at').eq('status', 'open').limit(1).maybeSingle(),
    // Pending cash movements
    supabase.from('cash_movements').select('id', { count: 'exact', head: true }).eq('status', 'pendiente'),
    // Meta mensual
    supabase.from('ventas_metas').select('value').eq('key', 'all').maybeSingle(),
    // SOPs count
    supabase.from('sops').select('id', { count: 'exact', head: true }).eq('is_active', true),
    // Ventas de hoy: del PoS, en vivo (16-nov: nunca más el xls)
    ventasDelRango(today, today),
    // Suppliers
    supabase.from('suppliers').select('id,ciclo_pago').eq('is_active', true),
    // Today's tip session (open OR closed) for pool total
    supabase.from('tip_sessions')
      .select('id,status,pool_efectivo_crc,pool_efectivo_usd,pool_barra_crc,pool_barra_electronico_crc,exchange_rate')
      .eq('session_date', today)
      .order('status', { ascending: true })  // 'closed' < 'open' alphabetically
      .limit(1).maybeSingle(),
    // Today's cash sessions
    supabase.from('cash_sessions')
      .select('id,status,cajero_name').eq('session_date', today)
      .order('created_at', { ascending: false }),
    // Today's cash movements (need session IDs — will filter below)
    supabase.from('cash_movements')
      .select('session_id,movement_type,amount_crc')
      .gte('created_at', today + 'T00:00:00')
      .neq('status', 'rechazado'),
    // Ingredients (stock levels for low-stock alert). Compras P1 (2-dic): con «📊 Stock» en pausa no se lee: no hay aviso
    // de stock que mostrar y una falla de esta lectura no debe dar «no se pudo comprobar todo».
    STOCK_EN_PAUSA
      ? Promise.resolve({ data: [] as Array<{ current_stock: number; min_stock: number }>, error: null })
      : supabase.from('ingredients').select('current_stock,min_stock'),
  ])

  const fallas = new Set<Lectura>()
  if (fallo(tipRes))         fallas.add('propinas')
  if (fallo(cashRes))        fallas.add('caja')
  if (fallo(pendRes))        fallas.add('movimientos')
  if (fallo(sopsRes))        fallas.add('procedimientos')
  if (fallo(ingredientsRes)) fallas.add('inventario')
  if (fallo(metaRes))        fallas.add('meta')
  if (fallo(ventasRes))      fallas.add('venta')
  if (fallo(tipDetailRes))   fallas.add('propinasDia')
  if (fallo(cashSessionsRes) || fallo(cashMovsRes)) fallas.add('cajaDia')

  const tipSession  = tipRes.status  === 'fulfilled' ? (tipRes.value.data  as { shift_type: string; created_at: string } | null)   : null
  const cashSession = cashRes.status === 'fulfilled' ? (cashRes.value.data as { cajero_name: string; created_at: string } | null) : null
  const pendCount   = pendRes.status === 'fulfilled' ? (pendRes.value.count ?? 0) : 0

  // Hours since session opened (for stale session alerts)
  const hoursOpen = (iso: string | undefined) => iso
    ? Math.round((Date.now() - new Date(iso).getTime()) / 3600000) : 0
  const tipOpenHours  = hoursOpen(tipSession?.created_at)
  const cashOpenHours = hoursOpen(cashSession?.created_at)

  // Count suppliers with overdue payments (simplified: has ciclo_pago set)
  const suppliersData = suppliersRes.status === 'fulfilled'
    ? (suppliersRes.value.data as Array<{id: string; ciclo_pago: string}> | null) ?? []
    : []
  // For now count suppliers with Diario/Semanal cycle as potentially overdue if it's evening
  const overdueSuppliers = suppliersData.filter(s => ['Diario','Semanal'].includes(s.ciclo_pago ?? '')).length > 3
    ? 1 : 0  // simplified — full logic is in CashProveedores
  const metaData    = metaRes.status === 'fulfilled' ? (metaRes.value.data as { value: { restaurante: Record<string,number>; margen?: Record<string,number> } } | null) : null
  const sopsCount   = sopsRes.status === 'fulfilled' ? (sopsRes.value.count ?? 0) : 0

  // Calculate meta progress
  let metaPct: number | null = null
  if (metaData?.value?.restaurante) {
    const meta = metaData.value.restaurante[curMonth]
    if (meta > 0) {
      // Get current month ventas total. Límite superior EXCLUSIVO = 1° del mes siguiente
      // (no `${curMonth}-31`, que es fecha inválida y daba 400 en meses de 30 días/feb).
      const { start, endExclusive } = monthRangeBounds(curMonth)
      try {
        const { dias } = await ventasDelRango(start, restarDias(endExclusive, 1))
        metaPct = Math.min(100, (totalesDelRango(dias).ventaNeta / meta) * 100)
      } catch {
        fallas.add('meta')
      }
    }
  }

  // ── Ventas numbers ──────────────────────────────────────────
  // Hoy, del PoS, con la misma suma que el módulo Ventas (`totalesDelDia`).
  const hoyVentas = totalesDelDia(ventasRes.status === 'fulfilled' ? ventasRes.value.dias[today] : null)
  const ventaNeta = hoyVentas.ventaNeta
  const ventaPax  = hoyVentas.pax
  const ventaPromPax = hoyVentas.promPax

  // ── Tip numbers ─────────────────────────────────────────────
  const tipDetail = tipDetailRes.status === 'fulfilled'
    ? (tipDetailRes.value.data as { id:string; status:string; pool_efectivo_crc:number; pool_efectivo_usd:number; pool_barra_crc:number; pool_barra_electronico_crc:number; exchange_rate:number } | null)
    : null
  let tipPool = 0, tipWorkers = 0
  const tipStatus = tipDetail?.status ?? ''
  if (tipDetail) {
    const rate = tipDetail.exchange_rate ?? 640
    tipPool = (tipDetail.pool_efectivo_crc ?? 0) + (tipDetail.pool_efectivo_usd ?? 0) * rate + (tipDetail.pool_barra_crc ?? 0) + (tipDetail.pool_barra_electronico_crc ?? 0)
    // Load tip entries to count workers
    if (tipDetail.status === 'closed') {
      const { data: entries, error: entriesError } = await supabase.from('tip_entries').select('payout_crc').eq('session_id', tipDetail.id)
      if (entriesError) fallas.add('propinasDia')
      tipWorkers = ((entries ?? []) as { payout_crc: number | null }[]).filter(e => (e.payout_crc ?? 0) > 0).length
    }
  }

  // ── Caja numbers ─────────────────────────────────────────────
  const todaySessions = cashSessionsRes.status === 'fulfilled'
    ? (cashSessionsRes.value.data as Array<{ id:string; status:string; cajero_name:string }> ?? [])
    : []
  const todaySessionIds = new Set(todaySessions.map(s => s.id))
  const cajaStatus = todaySessions.find(s => s.status === 'open') ? 'open'
    : todaySessions.length > 0 ? 'closed' : ''
  const todayMovs = cashMovsRes.status === 'fulfilled'
    ? (cashMovsRes.value.data as Array<{ session_id:string; movement_type:string; amount_crc:number }> ?? []).filter(m => todaySessionIds.has(m.session_id))
    : []
  const cajaIngresos = todayMovs.filter(m => m.movement_type === 'ingreso').reduce((s,m) => s + m.amount_crc, 0)
  const cajaEgresos  = todayMovs.filter(m => m.movement_type !== 'ingreso' && m.movement_type !== 'traspaso').reduce((s,m) => s + m.amount_crc, 0)
  const cajaSaldo    = cajaIngresos - cajaEgresos

  // ── Inventario: stock bajo / sin stock ──────────────────────
  const ingData = ingredientsRes.status === 'fulfilled'
    ? (ingredientsRes.value.data as Array<{ current_stock: number; min_stock: number }> ?? [])
    : []
  const invTotal    = ingData.length
  const invOutStock = ingData.filter(i => i.current_stock <= 0).length
  const invLowStock = ingData.filter(i => i.min_stock > 0 && i.current_stock > 0 && i.current_stock <= i.min_stock).length

  return {
    tipOpen:          !!tipSession,
    tipShift:         tipSession?.shift_type ?? '',
    tipOpenHours,
    cashOpen:         !!cashSession,
    cashCajero:       cashSession?.cajero_name ?? '',
    cashOpenHours,
    pendingCount:     pendCount,
    overdueSuppliers,
    metaPct,
    sopsCount,
    ventasHoy:        ventaNeta > 0,
    ventaNeta,
    ventaPax,
    ventaPromPax,
    tipPool,
    tipWorkers,
    tipStatus,
    cajaIngresos,
    cajaEgresos,
    cajaSaldo,
    cajaStatus,
    invTotal,
    invLowStock,
    invOutStock,
    fallas:           [...fallas],
  }
}

/** Si `fetchHomeStatus` falla entero: ninguna señal vale, todas «sin comprobar». */
const SIN_DATOS = {
  cashOpen: false, cashOpenHours: 0, tipOpen: false, tipOpenHours: 0, pendingCount: 0,
  invOutStock: 0, invLowStock: 0, sopsCount: 0, esLunes: false,
  diasSinCierre: null, turnosViejos: null, sinComprobar: TODAS_LAS_SENALES,
}

// ── Aterrizaje por rol (operación por roles, 06-12) ───────────
// Al ABRIR la app, cada puesto cae directo en SU pantalla: la compu del cajero en
// Caja, la tablet del salonero en el Comandero. Sucede UNA vez por sesión de pestaña
// (clave = profile.id, así un cambio de usuario en la misma pestaña re-aterriza) — el
// botón Home sigue navegando normal después.
const ROLE_LANDING: Partial<Record<UserRole, string>> = {
  cajero:    '/caja',
}

// ── Main component ─────────────────────────────────────────────
/** Las tarjetas de abajo de «Para hacer hoy», con quién ve cada una. */
type Tarjeta = 'proveedores' | 'sueltas' | 'recetas' | 'alertasClub' | 'cumples'
/** La cuenta de excepciones del Club. `canjes` null = todavía no se sabe cuáles ya muestra el bloque. `en` = de qué hora, si vino guardada. */
type CuentaInicio = { abiertas: number; local: string | null; canjes: number | null; en: number | null }

/** E5: otro usuario (o rol) en la misma pestaña arranca de cero: no hereda ningún dato del anterior. */
export default function HomePage() {
  const { profile } = useAuth()
  return <Inicio key={`${profile?.id ?? ''}|${profile?.role ?? ''}`} />
}

function Inicio() {
  const { profile, signOut } = useAuth()
  const navigate = useNavigate()
  const [status, setStatus] = useState<HomeStatus | null>(null)
  // Excepciones del puente abiertas (owner, manager). null = sin leer; 'fallo' = no se pudo (208)
  const [vueltaClub, setVueltaClub] = useState(0)   // «Reintentar» del Club
  const [cuentaClub, setCuentaClub] = useState<CuentaInicio | 'fallo' | null>(null)
  // 164 (B6): «Club · Para revisar hoy» — alertas con umbral (owner y manager). null = cargando.
  const [clubAlertas, setClubAlertas] = useState<AlertaInicio[] | 'fallo' | null>(null)
  // B5: si `fetchHomeStatus` falla entero, se dice — no «Revisando el día…» para siempre.
  const [statusFallo, setStatusFallo] = useState(false)

  const landing = profile ? ROLE_LANDING[profile.role] : undefined
  const landKey = profile ? `satori-landed-${profile.id}` : ''
  const mustLand = !!profile && !!landing && sessionStorage.getItem(landKey) !== '1'

  useEffect(() => {
    if (!mustLand || !landing) return
    sessionStorage.setItem(landKey, '1')
    navigate(landing, { replace: true })
  }, [mustLand, landing, landKey, navigate])

  useEffect(() => {
    if (mustLand) return   // nos vamos ya — no dispares las consultas del Home
    let vivo = true
    leerDelDia(fetchHomeStatus)
      .then(s => { if (vivo) setStatus(s) })
      .catch(() => { if (vivo) setStatusFallo(true) })
    return () => { vivo = false }
  }, [mustLand])

  const gestionaClub = profile?.role === 'owner' || profile?.role === 'manager'
  const rolClub = profile?.role
  const role = profile?.role ?? ''
  const usuario = profile?.id ?? ''
  useEffect(() => {
    if (mustLand || !gestionaClub) return
    // Auditoría 208: si la lectura del Club falla, el Inicio dice «sin comprobar» (nunca «Todo en orden»).
    // E5: primero la cuenta y después los avisos, cada una en su turno. La cuenta se guarda 5 minutos (clubInicio.ts).
    let vivo = true
    const cuenta = pedirTurno(ORDEN.club, async (): Promise<CuentaInicio & { leida: number }> => {
      const m = await import('../shared/api/club')
      // 170: el manager lee solo un local suyo (el recordado en el navegador puede ser de otro). Antes de mirar lo guardado.
      await m.asegurarLocalParaRol(rolClub)
      const g = leerCuentaClub(usuario, role, m.localActual(), Date.now())
      if (g) return { abiertas: g.abiertas, canjes: g.canjes, local: m.localActual(), en: g.en, leida: g.en }
      const leida = Date.now()
      const abiertas = await m.getExcepcionesAbiertas(30)
      if (typeof abiertas !== 'number') throw new Error('cuenta del Club sin número')   // sin respuesta clara no es cero
      return { abiertas, local: m.localActual(), canjes: null, en: null, leida }
    })
    cuenta.lectura.then(c => { if (vivo) setCuentaClub(c) }).catch(() => { if (vivo) setCuentaClub('fallo') })
    // 164: si falla, el bloque dice «sin comprobar» (nunca «nada para revisar»).
    // Todos los locales encendidos que ve (cada aviso con su local).
    const avisos = pedirTurno(ORDEN.alertasClub, () => import('../shared/api/club').then(m => m.getAlertasInicio(null)))
    avisos.lectura.then(a => { if (vivo) setClubAlertas(Array.isArray(a) ? a : 'fallo') }).catch(() => { if (vivo) setClubAlertas('fallo') })
    // Solo con las dos lecturas buenas y recién hechas, y si sigue el mismo usuario.
    Promise.all([cuenta.lectura, avisos.lectura]).then(([c, a]) => {
      if (vivo && c.en === null && Array.isArray(a)) guardarCuentaClub(usuario, role, c.local, { abiertas: c.abiertas, canjes: canjesEnBloque(a, c.local), en: c.leida })
    }).catch(() => { /* ya quedó «sin comprobar» arriba */ })
    return () => { vivo = false; cuenta.soltar(); avisos.soltar() }
  }, [mustLand, gestionaClub, rolClub, usuario, role, vueltaClub])

  const isManager = ['owner', 'manager', 'contador'].includes(role)

  // Días sin cierre (B4): la MISMA alerta que ve Caja, con las mismas lecturas y el mismo filtro de rol
  // (owner y manager). Solo lectura. B5: se lee una vez por sesión (`alertaInicio.ts`, auditoría 197) y
  // si alguna de sus lecturas falla queda «sin comprobar» (antes quedaba en cero y el Inicio podía decir
  // «Todo en orden»).
  const veAlerta = role === 'owner' || role === 'manager'
  const [alerta, setAlerta] = useState<AlertaCierres | 'fallo' | null>(
    () => (veAlerta ? alertaGuardada(usuario, todayCR()) : null))
  useEffect(() => {
    if (mustLand || !veAlerta) return
    const hoy = todayCR()
    if (alertaGuardada(usuario, hoy)) return   // ya leída en esta sesión: el estado inicial la trae
    let vivo = true
    const turno = pedirTurno(ORDEN.cierres, async () =>
      alertaGuardada(usuario, hoy) ?? leerAlertaInicio(usuario, hoy))   // pudo terminarla una visita anterior mientras ésta esperaba
    turno.lectura
      .then(a => { if (vivo) setAlerta(a) })
      .catch(() => { if (vivo) setAlerta('fallo') })
    return () => { vivo = false; turno.soltar() }
  }, [mustLand, veAlerta, usuario])
  // Mientras se lee la alerta, los otros pendientes ya se muestran (sin «Todo en orden» todavía).
  const alertaCargando = veAlerta && !alerta

  // La cuenta del Club espera a los avisos del bloque (qué canjes ya se ven ahí): así el renglón no sale para irse enseguida.
  // Si esos avisos fallan, se cuentan todas: mejor repetir un canje que callarlo.
  const clubCargando = gestionaClub && cuentaClub !== 'fallo' && (!cuentaClub || clubAlertas === null)
  const excepciones = !gestionaClub || clubCargando || !cuentaClub || cuentaClub === 'fallo' ? null
    : Math.max(0, cuentaClub.abiertas - (clubAlertas === 'fallo' ? 0 : cuentaClub.canjes ?? canjesEnBloque(clubAlertas, cuentaClub.local)))

  // Lo que dice cada tarjeta. La que todavía no avisó cuenta como «cargando»: nunca se la da por buena.
  const [avisaron, setAvisaron] = useState<Partial<Record<Tarjeta, ResumenTarjeta>>>({})
  const avisar = useMemo(() => {
    const de = (t: Tarjeta): AvisarTarjeta => (estado, texto, rojo) => setAvisaron(a => ({ ...a, [t]: { estado, texto, rojo } }))
    return { proveedores: de('proveedores'), sueltas: de('sueltas'), recetas: de('recetas'), cumples: de('cumples') }
  }, [])
  const resumenDe = (t: Tarjeta): ResumenTarjeta => t !== 'alertasClub' ? avisaron[t] ?? { estado: 'cargando' }
    : !Array.isArray(clubAlertas) ? { estado: clubAlertas === 'fallo' ? 'fallo' : 'cargando' }
      : clubAlertas.length === 0 ? { estado: 'nada' } : { estado: 'hay', texto: String(clubAlertas.length) }
  // «Reintentar»: la tarjeta se monta de nuevo y vuelve a leer (con su turno).
  const [vueltas, setVueltas] = useState<Partial<Record<Tarjeta, number>>>({})
  const reintentar = (t: Tarjeta) => () => {
    if (t === 'alertasClub') { setClubAlertas(null); setCuentaClub(null); setVueltaClub(v => v + 1); return }
    setAvisaron(a => ({ ...a, [t]: { estado: 'cargando' } }))
    setVueltas(v => ({ ...v, [t]: (v[t] ?? 0) + 1 }))
  }
  const tarjetas: Tarjeta[] = [
    ...(veCambiosProveedores(role) ? ['proveedores' as const] : []), ...(veSueltas(role) ? ['sueltas' as const] : []),
    ...(vePublicar(role) ? ['recetas' as const] : []), ...(gestionaClub ? ['alertasClub' as const, 'cumples' as const] : []),
  ]
  const falta = alertaCargando || clubCargando || tarjetas.some(t => resumenDe(t).estado === 'cargando')
  const conContenido = tarjetas.map(resumenDe).filter(r => r.estado === 'hay')
  const filas: FilasInicio = { temas: conContenido.length, rojas: conContenido.filter(r => r.rojo).length,
                               fallo: tarjetas.some(t => resumenDe(t).estado === 'fallo') }

  const pendientes = useMemo<Pendiente[] | null>(() => {
    if (!isManager) return null
    const visibles = new Set(modulosPara(role).map(m => m.id))
    // Falló todo `fetchHomeStatus`: no hay señales; solo el aviso «sin comprobar».
    const esLunes = new Date(todayCR() + 'T12:00:00').getDay() === 1
    if (statusFallo) return calcularPendientes({ ...SIN_DATOS, esLunes }, visibles)
    if (!status) return null
    const alertaOk = alerta && alerta !== 'fallo' ? alerta : null
    const sinComprobar = [...status.fallas]
    if (alerta === 'fallo') sinComprobar.push('cierres')
    if (gestionaClub && cuentaClub === 'fallo') sinComprobar.push('club')
    return calcularPendientes({
      cashOpen:      status.cashOpen,
      cashOpenHours: status.cashOpenHours,
      tipOpen:       status.tipOpen,
      tipOpenHours:  status.tipOpenHours,
      pendingCount:  status.pendingCount,
      invOutStock:   status.invOutStock,
      invLowStock:   status.invLowStock,
      sopsCount:     status.sopsCount,
      esLunes,
      diasSinCierre: alertaOk ? alertaOk.dias.length : null,
      turnosViejos:  alertaOk ? alertaOk.turnos.length : null,
      sinComprobar,
      // 164: un canje sin código no sale dos veces. Si el bloque «Club · Para revisar hoy» ya lo muestra, se descuenta
      // de las excepciones abiertas (mismas filas, mismos 30 días) del local que leyó ese conteo.
      clubExcepciones: excepciones,
      // 15-nov: el aviso abre Excepciones en el mismo local con que se contó.
      clubLocal: cuentaClub && cuentaClub !== 'fallo' ? cuentaClub.local : null,
    }, visibles)
  }, [status, statusFallo, alerta, isManager, role, gestionaClub, cuentaClub, excepciones])

  if (!profile) return null
  if (mustLand) return null   // redirigiendo al aterrizaje del rol

  const available = modulosPara(profile.role)

  return (
    <div className="home-container">
      <header className="app-header">
        <div className="header-brand">
          <img src={`${import.meta.env.BASE_URL}marca/daruma.png`} alt="" className="header-daruma" width={22} height={24} />
          <span className="header-mark">祭</span>
          <span className="header-title">Satori · Santa Teresa, Costa Rica</span>
        </div>
        <div className="header-user">
          <span className="user-name">{profile.full_name}</span>
          <span className="user-role">{ROLE_LABELS[profile.role] ?? profile.role}</span>
          <button type="button" className="btn-signout btn-cuenta" onClick={() => navigate('/mi-cuenta')}
            title="Cambiar mi contraseña" aria-label="Cambiar mi contraseña">
            <svg className="btn-cuenta-llave" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
              <circle cx="5" cy="8" r="3" /><path d="M8 8h7M12.5 8v2.5M14.5 8v2" />
            </svg>
            Contraseña
          </button>
          <button className="btn-signout" onClick={signOut} title="Cerrar sesión">✕</button>
        </div>
      </header>

      <main className="home-main">
        <div className="inicio">
          {isManager && (
            <ResumenDelDia
              status={status}
              statusFallo={statusFallo}
              alertaCargando={alertaCargando}
              clubCargando={clubCargando}
              falta={falta}
              filas={filas}
              horaClub={cuentaClub && cuentaClub !== 'fallo' && cuentaClub.en !== null ? horaCR(cuentaClub.en) : null}
              pendientes={pendientes}
              onIr={path => navigate(path)}
            />
          )}

          {/* E5: una fila pareja por tarjeta, desde el arranque (FilaInicio): al llegar el dato no se corre nada. */}
          {tarjetas.length > 0 && <div className="inicio-filas">
            {/* Hallazgo 297: cambios de nombre y alias de proveedores hechos por otro rol (owner y contador) */}
            {veCambiosProveedores(role) && (
              <FilaInicio id="proveedores" titulo="Cambios en proveedores" resumen={resumenDe('proveedores')} onReintentar={reintentar('proveedores')}>
                <CambiosProveedoresInicio key={vueltas.proveedores} rol={role} usuario={usuario} onIr={path => navigate(path)} onEstado={avisar.proveedores} />
              </FilaInicio>
            )}
            {/* Mig 274: facturas electrónicas sueltas (owner, contador y manager de su local) */}
            {veSueltas(role) && (
              <FilaInicio id="sueltas" titulo="Facturas sueltas" resumen={resumenDe('sueltas')} onReintentar={reintentar('sueltas')}>
                <FacturasSueltasInicio key={vueltas.sueltas} rol={role} usuario={usuario} onIr={path => navigate(path)} onEstado={avisar.sueltas} />
              </FilaInicio>
            )}
            {/* Recetario PR 5 (mig 292): recetas que mandaron los jefes, para publicar (owner y contador) */}
            {vePublicar(role) && (
              <FilaInicio id="recetas" titulo="Recetas para publicar" resumen={resumenDe('recetas')} onReintentar={reintentar('recetas')}>
                <RecetasParaPublicarInicio key={vueltas.recetas} rol={role} usuario={usuario} onIr={path => navigate(path)} onEstado={avisar.recetas} />
              </FilaInicio>
            )}
            {/* 164: avisos del Club con umbral (owner y manager) */}
            {gestionaClub && (
              <FilaInicio id="alertasClub" titulo="Club · Para revisar hoy" resumen={resumenDe('alertasClub')} onReintentar={reintentar('alertasClub')}>
                <ClubParaRevisar alertas={clubAlertas} onIr={path => navigate(path)} />
              </FilaInicio>
            )}
            {/* mig 173: cumpleaños de socios en los próximos días, con WhatsApp (owner y manager) */}
            {gestionaClub && (
              <FilaInicio id="cumples" titulo="Cumpleaños de socios" resumen={resumenDe('cumples')} onReintentar={reintentar('cumples')}>
                <CumplesInicio key={vueltas.cumples} rol={rolClub} onEstado={avisar.cumples} />
              </FilaInicio>
            )}
          </div>}

          <section className="inicio-seccion" aria-labelledby="inicio-modulos">
            <h2 id="inicio-modulos" className="inicio-subtitulo">{isManager ? 'Módulos' : 'Tus módulos'}</h2>
            <div className="modules-grid">
              {available.map(mod => (
                <button
                  key={mod.id}
                  type="button"
                  className={`module-card ${mod.ready ? 'ready' : ''}`}
                  disabled={!mod.ready}
                  onClick={() => mod.ready && navigate(mod.path)}
                >
                  <span className="module-kanji">{mod.kanji}</span>
                  <span className="module-label">{mod.label}</span>
                  <span className="module-desc">{mod.description}</span>
                  {!mod.ready && <span className="module-badge">Próximamente</span>}
                </button>
              ))}
            </div>
          </section>
        </div>
      </main>

      <footer className="app-footer">
        <span>Satori App v2.0 · Propinas · Caja · Ventas</span>
      </footer>
    </div>
  )
}

// ── Frase, 3 números del día y «Para hacer hoy» (owner, manager y contador) ──
function ResumenDelDia({ status, statusFallo, alertaCargando, clubCargando, falta: faltaLeer, filas, horaClub, pendientes, onIr }: {
  status:         HomeStatus | null
  statusFallo:    boolean
  /** La alerta de días sin cierre todavía no llegó: no se puede decir «Todo en orden». */
  alertaCargando: boolean
  clubCargando:   boolean
  /** Falta leer algo del Inicio (también una tarjeta de abajo): tampoco. */
  falta:          boolean
  /** Las filas de abajo: con contenido o «sin comprobar», tampoco. */
  filas:          FilasInicio
  /** Hora de la cuenta de excepciones del Club si salió de lo guardado en el equipo. */
  horaClub:       string | null
  pendientes:     Pendiente[] | null
  onIr:        (path: string) => void
}) {
  const cargando = !pendientes
  const falta = (l: Lectura) => statusFallo || !!status?.fallas.includes(l)
  // Valor de una cifra: «…» cargando, «—» si no hay dato o si no se pudo comprobar.
  const cifra = (l: Lectura, valor: (s: HomeStatus) => string) =>
    falta(l) ? '—' : status ? valor(status) : '…'
  const sub = (l: Lectura, texto: string) =>
    falta(l) ? <span className="pildora pildora-pendiente">sin comprobar</span> : texto
  const frase = statusFallo ? `No se pudo cargar el día.${filas.rojas > 0 ? ' Mirá lo rojo de abajo.' : ''}`
    : cargando || (faltaLeer && pendientes.length === 0) ? 'Revisando el día…' : fraseInicio(pendientes, filas)
  const tipSub = !status ? '' : status.tipStatus === 'closed'
    ? `Cerrado · ${status.tipWorkers} ${status.tipWorkers === 1 ? 'persona' : 'personas'}`
    : status.tipOpen ? `Abierto · ${status.tipShift}` : 'Sin turno hoy'
  const cajaSub = !status ? '' : status.cajaStatus === 'open' ? 'Turno abierto'
    : status.cajaStatus === 'closed' ? 'Turno cerrado' : 'Sin turno hoy'
  const ventaSub = !status ? '' : [
    status.ventaPax > 0 ? `${status.ventaPax} PAX` : (status.ventasHoy ? '' : 'Sin datos hoy'),
    status.metaPct !== null ? `meta del mes ${status.metaPct.toFixed(0)} %`
      : status.fallas.includes('meta') ? 'meta sin comprobar' : '',
  ].filter(Boolean).join(' · ')

  return (
    <>
      <p className="inicio-frase" aria-live="polite">
        {frase}
      </p>

      <dl className="inicio-cifras">
        <div className="inicio-cifra">
          <dt>Venta de hoy</dt>
          <dd className="inicio-cifra-valor">{cifra('venta', s => s.ventaNeta > 0 ? fi(s.ventaNeta) : '—')}</dd>
          <dd className="inicio-cifra-sub">{sub('venta', ventaSub)}</dd>
        </div>
        <div className="inicio-cifra">
          <dt>Propinas del día</dt>
          <dd className="inicio-cifra-valor">{cifra('propinasDia', s => s.tipPool > 0 ? fi(s.tipPool) : '—')}</dd>
          <dd className="inicio-cifra-sub">{sub('propinasDia', tipSub)}</dd>
        </div>
        <div className="inicio-cifra">
          <dt>Caja de hoy</dt>
          <dd className="inicio-cifra-valor">
            {cifra('cajaDia', s => s.cajaIngresos > 0 || s.cajaSaldo !== 0
              ? `${s.cajaSaldo > 0 ? '+' : ''}${fi(s.cajaSaldo)}` : '—')}
          </dd>
          <dd className="inicio-cifra-sub">{sub('cajaDia', cajaSub)}</dd>
        </div>
      </dl>

      <LugarInicio titulo="Para hacer hoy" cuantos={pendientes?.length ?? 0}>
      <section className="inicio-seccion" aria-labelledby="inicio-hoy">
        <h2 id="inicio-hoy" className="inicio-subtitulo">Para hacer hoy</h2>
        {cargando || (faltaLeer && pendientes.length === 0 && !statusFallo) ? (
          <p className="inicio-vacio">Cargando…</p>
        ) : pendientes.length === 0 && filas.fallo ? (
          <p className="inicio-vacio"><span className="pildora pildora-pendiente">sin comprobar</span> Falta comprobar un aviso de abajo.</p>
        ) : pendientes.length === 0 && filas.temas > 0 && !statusFallo ? (
          <div className="inicio-en-orden">
            <p className="inicio-vacio">Nada en esta lista. Mirá las filas de abajo.</p>
          </div>
        ) : pendientes.length === 0 && !statusFallo ? (
          <div className="inicio-en-orden">
            <img src={`${import.meta.env.BASE_URL}marca/daruma.png`} alt="" width={44} height={48} />
            <div>
              <p className="inicio-en-orden-titulo">Todo en orden</p>
              <p className="inicio-vacio">No hay nada pendiente en tus módulos.</p>
            </div>
          </div>
        ) : (
          <ul className="inicio-pendientes">
            {pendientes.map(p => (
              <li key={p.id}>
                <button type="button" className="inicio-pendiente" onClick={() => onIr(p.path)}>
                  <span className="inicio-pendiente-texto">
                    {p.texto}
                    {p.id === 'club-excepciones' && horaClub && <span className="inicio-pendiente-detalle">Cuenta de las {horaClub}.</span>}
                  </span>
                  <span className={`pildora pildora-${p.tono}`}>{p.estado}</span>
                  <span className="inicio-pendiente-ir" aria-hidden="true">›</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {/* Fase 0 (P4, 27-nov): los pendientes de stock salen de un stock sin base real; se etiquetan, no se ocultan. */}
        {!cargando && pendientes.some(p => p.id === 'sin-stock' || p.id === 'stock-bajo') && <AvisoProvisorio compacto />}
        {!cargando && alertaCargando && pendientes.length > 0 && (
          <p className="inicio-vacio">Revisando los días sin cierre…</p>
        )}
        {!cargando && !alertaCargando && clubCargando && pendientes.length > 0 && (
          <p className="inicio-vacio">Revisando el Club…</p>
        )}
        {!cargando && !clubCargando && horaClub && !pendientes.some(p => p.id === 'club-excepciones') && <p className="inicio-vacio">Excepciones del Club: cuenta de las {horaClub}.</p>}
      </section>
      </LugarInicio>
    </>
  )
}

// ── 164 (SPEC-club-v2 ítem 10, B6): «Club · Para revisar hoy» (owner y manager) ──
// Alertas con umbral por local (club_config, solo el owner las cambia). Cada aviso dice qué pasó, con qué umbral y dónde
// se revisa, y lleva a esa pantalla. Con cero datos: «Nada para revisar». Si la lectura falla: «sin comprobar».
export function ClubParaRevisar({ alertas, onIr }: {
  alertas: AlertaInicio[] | 'fallo' | null
  onIr:    (path: string) => void
}) {
  return (
    <section className="inicio-seccion" aria-labelledby="inicio-club-revisar">
      <h2 id="inicio-club-revisar" className="inicio-subtitulo">Club · Para revisar hoy</h2>
      {alertas === null ? (
        <p className="inicio-vacio">Cargando…</p>
      ) : alertas === 'fallo' ? (
        <p className="inicio-vacio">
          <span className="pildora pildora-pendiente">sin comprobar</span> No se pudieron leer las alertas del Club.
        </p>
      ) : alertas.length === 0 ? (
        <p className="inicio-vacio">Nada para revisar en el Club (ayer y hoy).</p>
      ) : (
        <ul className="inicio-pendientes">
          {alertas.map(a => {
            const v = avisoClub(a)
            return (
              <li key={v.id}>
                <button type="button" className="inicio-pendiente" onClick={() => onIr(v.path)}>
                  <span className="inicio-pendiente-texto">
                    {v.titulo}
                    <span className="inicio-pendiente-detalle">{v.texto}</span>
                  </span>
                  <span className="pildora pildora-pendiente">{v.estado}</span>
                  <span className="inicio-pendiente-ir" aria-hidden="true">›</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
