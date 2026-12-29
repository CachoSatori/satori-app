import { useState, useEffect, useMemo, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../shared/hooks/useAuth'
import type { UserRole } from '../shared/types/database'
import { supabase } from '../shared/api/supabase'
import { todayCR, fi, horaCR } from '../shared/utils'
import { monthRangeBounds } from '../shared/utils/dateRange'
import type { DiasMap } from '../shared/types/ventas'
import { restarDias, ventasDelRango } from '../modules/ventas/ventasFuente'
import { totalesDelDia, totalesDelRango } from '../modules/ventas/totalesVentas'
import { ROLE_LABELS } from '../shared/constants'
import { modulosPara } from '../shared/layout/modulos'
import AvisoProvisorio from '../shared/AvisoProvisorio'
import { STOCK_EN_PAUSA } from '../shared/pantallasPausa'
import { calcularPendientes, partesFrase, rutaClubExcepciones, SOLO_LO_SUYO, tituloEnOrden, TODAS_LAS_SENALES, type FilasInicio, type PedidosPendientes, type Pendiente, type Senal } from '../shared/layout/pendientes'
import type { AlertaCierres } from '../modules/cash/diasSinCierre'
import { alertaGuardada, leerAlertaInicio } from './alertaInicio'
import { leerPozos } from '../shared/api/pozoPropinas'
import { leerDelDia, ORDEN, pedirTurno } from './colaInicio'
import {
  COLUMNAS_TURNO, deQueDia, diaCaja, diaPropinas, hayCaja, hayPropinas, leerPasado, personasConPropina, textoCaja, textoPropinas,
  type Cifra, type DiaCaja, type DiaPropinas, type MovCaja, type Pasado, type TurnoCaja, type TurnoPropinas,
} from './cifrasInicio'
import { guardarRenglones, leerRenglones } from './renglonesInicio'
import { guardarCuentaClub, leerCuentaClub } from './clubInicio'
import { FilaInicio, type AvisarTarjeta, type ResumenTarjeta } from './FilaInicio'
import { LugarInicio } from './LugarInicio'
import { veCambiosProveedores } from '../shared/utils/cambiosProveedores'
import { veCompras } from '../shared/fe/comprasInicio'
import { detalleTarjeta } from '../shared/fe/sueltas'
import { pedidosDeHoy, pedidosDeHoyGuardados, type PedidosDeHoy } from '../shared/api/invQuePedir'
import { leerCopiado, vePedidos } from '../modules/inventario/conteo/quePedirLogica'
import { ConfirmarMandado } from '../modules/inventario/conteo/ConfirmarMandado'
import { useDiaCR } from '../shared/hooks/useDiaCR'
import { cierresPendientes, type CierrePendiente } from '../shared/api/invCierre'
import { NOMBRE_AREA, fechaLarga } from '../modules/inventario/conteo/conteoLogica'
import type { AlertaInicio } from '../shared/api/club'
import { avisoClub, canjesEnBloque } from '../modules/club/alertasInicio'
import { CumplesInicio } from '../modules/club/CumplesInicio'
import { CambiosProveedoresInicio } from './CambiosProveedoresInicio'
import { ComprasInicio, RUTA_DE_OTROS } from './ComprasInicio'
import { useComprasInicio } from './useComprasInicio'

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
  // Actual numbers for today
  ventaNeta:        number
  ventaPax:         number
  ventaPromPax:     number
  propinas:         DiaPropinas
  tipWorkers:       number
  caja:             DiaCaja
  /** El mes del PoS que se leyó para la meta: de ahí sale la última venta, sin otra lectura. */
  mes:              DiasMap | null
  invTotal:         number
  invLowStock:      number
  invOutStock:      number
  /** Mig 307: conteos sin cerrar por el jefe, o con el correo sin salir. */
  conteos:          CierrePendiente[]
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
         tipDetailRes, cashSessionsRes, cashMovsRes, ingredientsRes, conteosRes] = await Promise.allSettled([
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
    // Los turnos de propinas de hoy (abiertos o cerrados): el pozo del día es el de todos
    supabase.from('tip_sessions')
      .select(COLUMNAS_TURNO)
      .eq('session_date', today)
      .order('created_at', { ascending: true }),
    // Today's cash sessions
    supabase.from('cash_sessions')
      .select('id,status,session_date').eq('session_date', today)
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
    // Conteos sin cerrar (307): la base contesta solo a gerencia de sus locales; una lectura chica
    cierresPendientes(),
  ])

  const fallas = new Set<Lectura>()
  if (fallo(tipRes))         fallas.add('propinas')
  if (fallo(cashRes))        fallas.add('caja')
  if (fallo(pendRes))        fallas.add('movimientos')
  if (fallo(sopsRes))        fallas.add('procedimientos')
  if (fallo(ingredientsRes)) fallas.add('inventario')
  if (fallo(conteosRes))     fallas.add('conteo')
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
  let mes: DiasMap | null = null
  if (metaData?.value?.restaurante) {
    const meta = metaData.value.restaurante[curMonth]
    if (meta > 0) {
      // Get current month ventas total. Límite superior EXCLUSIVO = 1° del mes siguiente
      // (no `${curMonth}-31`, que es fecha inválida y daba 400 en meses de 30 días/feb).
      const { start, endExclusive } = monthRangeBounds(curMonth)
      try {
        const { dias } = await ventasDelRango(start, restarDias(endExclusive, 1))
        mes = dias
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

  // ── Propinas y Caja: todos los turnos de hoy (`cifrasInicio.ts`) ──
  const turnosHoy = tipDetailRes.status === 'fulfilled' ? (tipDetailRes.value.data as unknown as TurnoPropinas[] | null) ?? [] : []
  let pozos = new Map<string, number>()
  let tipWorkers = 0
  if (turnosHoy.length > 0) {
    try { [pozos, tipWorkers] = await Promise.all([leerPozos(turnosHoy), personasConPropina(turnosHoy)]) } catch { fallas.add('propinasDia') }
  }
  const propinas = diaPropinas(turnosHoy, pozos)
  const caja = diaCaja(
    cashSessionsRes.status === 'fulfilled' ? (cashSessionsRes.value.data as TurnoCaja[] | null) ?? [] : [],
    cashMovsRes.status === 'fulfilled' ? (cashMovsRes.value.data as MovCaja[] | null) ?? [] : [])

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
    ventaNeta,
    ventaPax,
    ventaPromPax,
    propinas,
    tipWorkers,
    caja,
    mes,
    invTotal,
    invLowStock,
    invOutStock,
    conteos:          conteosRes.status === 'fulfilled' ? conteosRes.value : [],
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
type Tarjeta = 'compras' | 'proveedores' | 'club' | 'cumples'
/** Los números de hoy que todavía no tienen datos (y se leyeron bien): esos muestran el último día que los tiene. */
function sinDatosHoy(s: HomeStatus): Cifra[] {
  const vacia: Record<Cifra, boolean> = { venta: !(s.ventaNeta > 0 || s.ventaPax > 0), propinasDia: !hayPropinas(s.propinas), cajaDia: !hayCaja(s.caja) }
  return (Object.keys(vacia) as Cifra[]).filter(c => vacia[c] && !s.fallas.includes(c))
}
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
  // El último día con datos de los números que hoy están vacíos. null = todavía no se sabe.
  const [pasado, setPasado] = useState<Pasado | null>(null)
  // Excepciones del puente abiertas (owner, manager). null = sin leer; 'fallo' = no se pudo (208)
  const [vueltaClub, setVueltaClub] = useState(0)   // «Reintentar» del Club
  const [cuentaClub, setCuentaClub] = useState<CuentaInicio | 'fallo' | null>(null)
  // 164 (B6): «Club → Para revisar hoy» — alertas con umbral (owner y manager). null = cargando.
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
      .then(s => { if (vivo) { setStatus(s); if (sinDatosHoy(s).length === 0) setPasado({}) } })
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

  useEffect(() => {
    if (!isManager || !status) return
    const faltan = sinDatosHoy(status)
    if (faltan.length === 0) return
    let vivo = true
    leerDelDia(() => leerPasado(todayCR(), faltan, status.mes))   // chica: no hace fila detrás de las pesadas
      .then(p => { if (vivo) setPasado(p) })
      .catch(() => { if (vivo) setPasado({ venta: 'fallo', propinasDia: 'fallo', cajaDia: 'fallo' }) })
    return () => { vivo = false }
  }, [isManager, status])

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
  // «Qué pedir» (310): a quién toca pedirle hoy, en cada local de la persona. Una lectura chica por local, de a una; guardada
  // 5 minutos en memoria. Si falla, se dice: nunca se calla.
  const vePedir = vePedidos(role)
  // Con el Inicio abierto de un día para el otro, lo de ayer no vale; al volver a la app se relee si pasaron 5 minutos.
  const { dia, regreso } = useDiaCR()
  const [leidos, setLeidos] = useState<{ dia: string; datos: PedidosDeHoy[] | 'fallo' } | null>(() => {
    const g = vePedir ? pedidosDeHoyGuardados(usuario) : null
    return g && { dia, datos: g }
  })
  const pedidos = leidos?.dia === dia ? leidos.datos : null
  const [marcasPedido, setMarcasPedido] = useState(0)   // «lo mandé» o «volver a pedir» desde acá
  useEffect(() => {
    if (mustLand || !vePedir || pedidosDeHoyGuardados(usuario)) return
    let vivo = true
    const turno = pedirTurno(ORDEN.pedidos, () => pedidosDeHoy(usuario))
    turno.lectura.then(datos => { if (vivo) setLeidos({ dia, datos }) })
      .catch(() => { if (vivo) setLeidos(x => (x?.dia === dia && x.datos !== 'fallo' ? x : { dia, datos: 'fallo' })) })   // lo ya leído hoy sigue valiendo
    return () => { vivo = false; turno.soltar() }
  }, [mustLand, vePedir, usuario, dia, regreso])
  const pedir = useMemo<PedidosPendientes[] | 'fallo' | null>(() => (pedidos === null || pedidos === 'fallo' ? pedidos : pedidos.map(l => {
    void marcasPedido
    const con = l.proveedores.map(p => ({ ...p, marca: leerCopiado(usuario, l.local, p.id, l.hoy) }))
    return { local: l.local, nombreLocal: pedidos.length > 1 ? l.nombreLocal : null, faltan: con.filter(p => !p.marca).map(p => p.nombre),
      copiados: con.flatMap(p => (p.marca && p.marca.mandado === null ? [{ id: p.id, nombre: p.nombre, hora: horaCR(p.marca.en) }] : [])),
      mandados: con.filter(p => p.marca && p.marca.mandado !== null).length }
  })), [pedidos, usuario, marcasPedido])
  const confirmar = (p: Pendiente) => {
    const c = p.confirmar, l = c && Array.isArray(pedidos) ? pedidos.find(x => x.local === c.local) : undefined
    const marca = c && l ? leerCopiado(usuario, c.local, c.proveedor, l.hoy) : null
    if (!c || !l || !marca) return null
    return <ConfirmarMandado usuario={usuario} local={c.local} proveedor={c.proveedor} nombre={l.proveedores.find(x => x.id === c.proveedor)?.nombre ?? ''} hoy={l.hoy} marca={marca} onCambio={() => setMarcasPedido(n => n + 1)} />
  }
  // Mientras se lee la alerta, los otros pendientes ya se muestran (sin «Todo en orden» todavía).
  const alertaCargando = veAlerta && !alerta

  // La cuenta del Club espera a los avisos del bloque (qué canjes ya se ven ahí): así el renglón no sale para irse enseguida.
  // Si esos avisos fallan, se cuentan todas: mejor repetir un canje que callarlo.
  const excepciones = !gestionaClub || clubAlertas === null || !cuentaClub || cuentaClub === 'fallo' ? null
    : Math.max(0, cuentaClub.abiertas - (clubAlertas === 'fallo' ? 0 : cuentaClub.canjes ?? canjesEnBloque(clubAlertas, cuentaClub.local)))

  // Lo que dice cada tarjeta. La que todavía no avisó cuenta como «cargando»: nunca se la da por buena.
  const [avisaron, setAvisaron] = useState<Partial<Record<Tarjeta, ResumenTarjeta>>>({})
  const avisar = useMemo(() => {
    const de = (t: Tarjeta): AvisarTarjeta => (estado, texto) => setAvisaron(a => ({ ...a, [t]: { estado, texto } }))
    return { proveedores: de('proveedores'), cumples: de('cumples') }
  }, [])
  const horaClub = cuentaClub && cuentaClub !== 'fallo' && cuentaClub.en !== null ? horaCR(cuentaClub.en) : null
  // Una sola fila «Club»: los avisos de hoy más las excepciones abiertas (sin contar dos veces los canjes).
  const resumenClub = (): ResumenTarjeta => {
    if (clubAlertas === null || cuentaClub === null) return { estado: 'cargando' }
    const incompleta = clubAlertas === 'fallo' || cuentaClub === 'fallo'
    const total = (clubAlertas === 'fallo' ? 0 : clubAlertas.length) + (excepciones ?? 0)
    if (total > 0) return { estado: 'hay', texto: String(total), incompleta }
    return incompleta ? { estado: 'fallo' } : { estado: 'nada', nota: horaClub ? `cuenta de las ${horaClub}` : undefined }
  }
  // Compras, stock y recetas (28-dic): una sola fila. Se lee al final, de a una, y lo demás no la espera.
  const { compras, reintentar: releerCompras } = useComprasInicio(role, usuario, !mustLand, regreso)
  const resumenCompras: ResumenTarjeta = { estado: compras.estado, texto: compras.texto, sub: compras.sub, subMal: compras.subMal, abrible: true, incompleta: compras.incompleta }
  const resumenDe = (t: Tarjeta): ResumenTarjeta => (t === 'compras' ? resumenCompras : t === 'club' ? resumenClub() : avisaron[t] ?? { estado: 'cargando' })
  // «Reintentar»: la tarjeta se monta de nuevo y vuelve a leer (con su turno).
  const [vueltas, setVueltas] = useState<Partial<Record<Tarjeta, number>>>({})
  const reintentar = (t: Tarjeta) => () => {
    if (t === 'compras') { releerCompras(); return }
    if (t === 'club') { setClubAlertas(null); setCuentaClub(null); setVueltaClub(v => v + 1); return }
    setAvisaron(a => ({ ...a, [t]: { estado: 'cargando' } }))
    setVueltas(v => ({ ...v, [t]: (v[t] ?? 0) + 1 }))
  }
  const tarjetas: Tarjeta[] = [
    ...(veCompras(role) ? ['compras' as const] : []), ...(veCambiosProveedores(role) ? ['proveedores' as const] : []), ...(gestionaClub ? ['club' as const, 'cumples' as const] : []),
  ]
  const faltaLoDemas = (!status && !statusFallo) || (isManager && !!status && !pasado) || alertaCargando || (vePedir && pedidos === null) || compras.faltanVencidas || tarjetas.some(t => t !== 'compras' && resumenDe(t).estado === 'cargando')
  const falta = faltaLoDemas || (veCompras(role) && compras.estado === 'cargando')
  // El Inicio terminó de leerse por primera vez: ahí se ajusta todo junto, una sola vez.
  const [listo, setListo] = useState(false)
  if (!faltaLoDemas && !listo) setListo(true)
  // La frase cuenta cosas, no filas: cada una dice cuántas tiene.
  const enFrase = (t: Tarjeta): string[] => {
    const r = resumenDe(t)
    if (r.estado !== 'hay') return []
    const con = (uno: string, varios: string) => [`${r.texto} ${r.texto === '1' ? uno : varios}`]
    return t === 'compras' ? compras.frase : t === 'proveedores' ? con('cambio en proveedores', 'cambios en proveedores')
      : t === 'club' ? con('aviso del Club', 'avisos del Club') : ['cumpleaños de socios']
  }
  const deAbajo = tarjetas.map(resumenDe)
  const filas: FilasInicio = { abajo: falta ? [] : tarjetas.flatMap(enFrase), fallo: deAbajo.some(r => r.estado === 'fallo' || (r.estado === 'hay' && r.incompleta)),
                               faltaCompras: !faltaLoDemas && falta, soloLoQueLlego: compras.ingesta === 'no-la-ve' && veCompras(role), soloLoSuyo: veCompras(role), vencidas: compras.vencida }

  const pendientes = useMemo<Pendiente[] | null>(() => {
    if (!isManager) return null
    const visibles = new Set(modulosPara(role).map(m => m.id))
    // Falló todo `fetchHomeStatus`: no hay señales; solo el aviso «sin comprobar».
    const esLunes = new Date(todayCR() + 'T12:00:00').getDay() === 1
    // Lo que nadie resolvió: al dueño le sale en rojo acá, sin abrir nada.
    const x = compras.sueltas
    const sueltasViejas = x && x.viejas > 0 ? { viejas: x.viejas, sinPago: x.viejas_sin_pago, total: String(x.total), detalle: [detalleTarjeta(x), compras.sueltasDe && `leído ${compras.sueltasDe}, no se pudo releer`].filter(Boolean).join(' · ') } : null
    if (statusFallo) return calcularPendientes({ ...SIN_DATOS, esLunes, sueltasViejas, pedidos: pedir }, visibles)
    if (!status) return null
    const alertaOk = alerta && alerta !== 'fallo' ? alerta : null
    const sinComprobar = [...status.fallas]
    if (alerta === 'fallo') sinComprobar.push('cierres')
    for (const c of ['venta', 'propinasDia', 'cajaDia'] as const) if (pasado?.[c] === 'fallo') sinComprobar.push(c)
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
      conteos:       status.conteos.map(c => ({ clave: `${c.local}-${c.area}-${c.fecha}`, area: NOMBRE_AREA[c.area] ?? c.area, local: c.localNombre, fecha: fechaLarga(c.fecha), que: c.que, reabierto: c.reabierto })),
      sueltasViejas,
      pedidos:       pedir,
    }, visibles)
  }, [status, statusFallo, alerta, isManager, role, pasado, compras.sueltas, compras.sueltasDe, pedir])

  // «Para hacer hoy» reserva los renglones de la última vez en este aparato.
  const [reserva] = useState(() => leerRenglones(usuario))
  const cuantos = pendientes?.length ?? 0
  useEffect(() => { if (listo && isManager) guardarRenglones(usuario, cuantos) }, [listo, isManager, usuario, cuantos])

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
          <span className="user-name" title={profile.full_name}>{profile.full_name}</span>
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
              falta={faltaLoDemas}
              filas={filas}
              pasado={pasado}
              reserva={reserva}
              listo={listo}
              pendientes={pendientes}
              confirmar={confirmar}
              onIr={path => navigate(path)}
            />
          )}

          {/* E5: una fila pareja por tarjeta, desde el arranque (FilaInicio): al llegar el dato no se corre nada. */}
          {tarjetas.length > 0 && <div className="inicio-filas">
            {/* 28-dic: facturas, precios y recetas por resolver, en una sola fila que lleva a «Pendientes» (owner, contador y manager) */}
            {veCompras(role) && (
              <FilaInicio id="compras" titulo="Compras, stock y recetas" resumen={resumenCompras} onReintentar={releerCompras}>
                <ComprasInicio compras={compras} onIr={path => navigate(path)} onReintentar={releerCompras} />
              </FilaInicio>
            )}
            {veCompras(role) && (
              <div className="inicio-fila" data-otros>
                <button type="button" className="inicio-fila-linea" onClick={() => navigate(RUTA_DE_OTROS)}>
                  <span className="inicio-fila-titulo">A cargo de otros</span>
                  <span className="inicio-fila-vacia">ver en «Pendientes»</span>
                  <span className="inicio-pendiente-ir" aria-hidden="true">›</span>
                </button>
              </div>
            )}
            {/* Hallazgo 297: cambios de nombre y alias de proveedores hechos por otro rol (owner y contador) */}
            {veCambiosProveedores(role) && (
              <FilaInicio id="proveedores" titulo="Cambios en proveedores" resumen={resumenDe('proveedores')} onReintentar={reintentar('proveedores')}>
                <CambiosProveedoresInicio key={vueltas.proveedores} rol={role} usuario={usuario} onIr={path => navigate(path)} onEstado={avisar.proveedores} />
              </FilaInicio>
            )}
            {/* 164: avisos del Club con umbral y excepciones abiertas, juntos y separados adentro (owner y manager) */}
            {gestionaClub && (
              <FilaInicio id="club" titulo="Club" resumen={resumenDe('club')} onReintentar={reintentar('club')}>
                <ClubParaRevisar alertas={clubAlertas} onIr={path => navigate(path)} />
                <ClubExcepciones cuantas={cuentaClub === 'fallo' ? 'fallo' : excepciones} hora={horaClub}
                  onIr={() => navigate(rutaClubExcepciones(cuentaClub && cuentaClub !== 'fallo' ? cuentaClub.local : null))} />
                {resumenDe('club').incompleta && <button type="button" className="btn-secondary" onClick={reintentar('club')}>Reintentar</button>}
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
function ResumenDelDia({ status, statusFallo, alertaCargando, falta: faltaLeer, filas, pasado, reserva, listo, pendientes, confirmar, onIr }: {
  status:         HomeStatus | null
  statusFallo:    boolean
  /** La alerta de días sin cierre todavía no llegó: no se puede decir «Todo en orden». */
  alertaCargando: boolean
  /** Falta leer algo del Inicio (también una tarjeta de abajo; la de compras, en `filas.faltaCompras`): tampoco. */
  falta:          boolean
  /** Las filas de abajo: con contenido o «sin comprobar», tampoco. */
  filas:          FilasInicio
  /** El último día con datos de lo que hoy está vacío. null = todavía no se leyó. */
  pasado:         Pasado | null
  /** Renglones de la última vez, y si el Inicio ya terminó de leerse. */
  reserva:        number
  listo:          boolean
  pendientes:     Pendiente[] | null
  /** Los botones de un pedido copiado sin confirmar. */
  confirmar:      (p: Pendiente) => ReactNode
  onIr:        (path: string) => void
}) {
  const cargando = !pendientes
  const falta = (l: Lectura) => statusFallo || !!status?.fallas.includes(l) || (l !== 'meta' && pasado?.[l as Cifra] === 'fallo')
  const frase = statusFallo ? { hoy: 'No se pudo cargar el día.', abajo: '' }
    : cargando || (faltaLeer && pendientes.length === 0) ? { hoy: 'Revisando el día…', abajo: '' } : partesFrase(pendientes, filas)
  // Los tres números. Orden: «sin comprobar» si algo de eso no se leyó (nunca el dato viejo como si fuera de hoy); hoy, si hoy
  // ya tiene datos; el último día con datos, rotulado; y si no hay ninguno, «—».
  const hoy = todayCR()
  const vacias = status ? sinDatosHoy(status) : []
  const cifra = (c: Cifra, nombre: string, deHoy: string, x: { hoy: () => [string, string]; pasado: () => [string, string, string] | null; nada: string }) => {
    const pas = vacias.includes(c) && !falta(c) ? x.pasado() : null
    const [valor, sub, titulo] = falta(c) ? ['—', <span key="p" className="pildora pildora-pendiente">sin comprobar</span>, deHoy]
      : !status || (vacias.includes(c) && !pasado) ? ['…', '', deHoy]
      : !vacias.includes(c) ? [...x.hoy(), deHoy]
      : pas ? [pas[1], pas[2], `${nombre} ${deQueDia(pas[0], hoy)}`] : ['—', x.nada, deHoy]
    return (
      <div className="inicio-cifra" data-cifra={c}>
        <dt>{titulo}</dt>
        <dd className="inicio-cifra-valor">{valor}</dd>
        <dd className="inicio-cifra-sub">{sub}</dd>
      </div>
    )
  }
  const meta = !status ? '' : status.metaPct !== null ? `meta del mes ${status.metaPct.toFixed(0)} %`
    : status.fallas.includes('meta') ? 'meta sin comprobar' : ''
  const unir = (...x: string[]) => x.filter(Boolean).join(' · ')
  const monto = (n: number) => (n > 0 ? fi(n) : '—')
  const saldo = (d: DiaCaja) => (d.ingresos > 0 || d.saldo !== 0 ? `${d.saldo > 0 ? '+' : ''}${fi(d.saldo)}` : '—')
  const v = pasado?.venta, pr = pasado?.propinasDia, cj = pasado?.cajaDia

  return (
    <>
      <p className="inicio-frase" aria-live="polite">
        {frase.hoy}
        {/* Su renglón está desde el arranque: al llegar el dato no se corre nada. */}
        <span className="inicio-frase-abajo">{frase.abajo && ` ${frase.abajo}`}</span>
      </p>

      <dl className="inicio-cifras">
        {cifra('venta', 'Venta', 'Venta de hoy', {
          hoy: () => [monto(status!.ventaNeta), unir(status!.ventaPax > 0 ? `${status!.ventaPax} PAX` : '', meta)],
          pasado: () => (v && v !== 'fallo' ? [v.fecha, monto(v.neta), unir(`${v.pax} PAX`, meta)] : null),
          nada: unir('Sin datos hoy', meta),
        })}
        {cifra('propinasDia', 'Propinas', 'Propinas del día', {
          hoy: () => [monto(status!.propinas.pozo), textoPropinas(status!.propinas, status!.tipWorkers)],
          pasado: () => (pr && pr !== 'fallo' ? [pr.fecha, monto(pr.dia.pozo), unir(textoPropinas(pr.dia, pr.personas), status!.propinas.abierto !== null ? 'hoy abierto' : '')] : null),
          nada: status?.tipOpen ? `Abierto · ${status.tipShift}` : 'Sin turno hoy',
        })}
        {cifra('cajaDia', 'Caja', 'Caja de hoy', {
          hoy: () => [saldo(status!.caja), textoCaja(status!.caja)],
          pasado: () => (cj && cj !== 'fallo' ? [cj.fecha, saldo(cj.dia), unir(textoCaja(cj.dia), status!.caja.abierto ? 'hoy abierto' : '')] : null),
          nada: status?.caja.abierto ? 'Turno abierto' : 'Sin turno hoy',
        })}
      </dl>

      <LugarInicio titulo="Para hacer hoy" cuantos={pendientes?.length ?? 0} reserva={reserva} listo={listo}>
      <section className="inicio-seccion" aria-labelledby="inicio-hoy">
        <h2 id="inicio-hoy" className="inicio-subtitulo">Para hacer hoy</h2>
        {cargando || (faltaLeer && pendientes.length === 0 && !statusFallo) ? (
          <p className="inicio-vacio">Cargando…</p>
        ) : pendientes.length === 0 && filas.fallo ? (
          <p className="inicio-vacio"><span className="pildora pildora-pendiente">sin comprobar</span> Falta comprobar un aviso de abajo.</p>
        ) : pendientes.length === 0 && (filas.abajo.length > 0 || filas.faltaCompras) && !statusFallo ? (
          <div className="inicio-en-orden">
            <p className="inicio-vacio">Nada en esta lista. Mirá las filas de abajo.</p>
          </div>
        ) : pendientes.length === 0 && !statusFallo ? (
          <div className="inicio-en-orden">
            <img src={`${import.meta.env.BASE_URL}marca/daruma.png`} alt="" width={44} height={48} />
            <div>
              <p className="inicio-en-orden-titulo">{tituloEnOrden(filas)}</p>
              <p className="inicio-vacio">{filas.soloLoSuyo ? SOLO_LO_SUYO : 'No hay nada pendiente en tus módulos.'}</p>
            </div>
          </div>
        ) : (
          <ul className="inicio-pendientes">
            {pendientes.map(p => (
              <li key={p.id}>
                <button type="button" className="inicio-pendiente" onClick={() => onIr(p.path)}>
                  <span className="inicio-pendiente-texto">
                    {p.texto}
                    {p.detalle && <span className="inicio-pendiente-detalle">{p.detalle}</span>}
                  </span>
                  <span className={`pildora pildora-${p.tono}`}>{p.estado}</span>
                  <span className="inicio-pendiente-ir" aria-hidden="true">›</span>
                </button>
                {p.confirmar && confirmar(p)}
              </li>
            ))}
          </ul>
        )}
        {/* Fase 0 (P4, 27-nov): los pendientes de stock salen de un stock sin base real; se etiquetan, no se ocultan. */}
        {!cargando && pendientes.some(p => p.id === 'sin-stock' || p.id === 'stock-bajo') && <AvisoProvisorio compacto />}
        {!cargando && alertaCargando && pendientes.length > 0 && (
          <p className="inicio-vacio">Revisando los días sin cierre…</p>
        )}
      </section>
      </LugarInicio>
    </>
  )
}

/** Las excepciones abiertas del Club (30 días), en el local con que se contaron. `null` = todavía no se sabe. */
function ClubExcepciones({ cuantas, hora, onIr }: { cuantas: number | 'fallo' | null; hora: string | null; onIr: () => void }) {
  const cuenta = hora && `Cuenta de las ${hora}.`
  return (
    <section className="inicio-seccion" aria-labelledby="inicio-club-excepciones">
      <h2 id="inicio-club-excepciones" className="inicio-subtitulo">Excepciones abiertas</h2>
      {cuantas === null ? <p className="inicio-vacio">Cargando…</p>
        : cuantas === 'fallo' ? <p className="inicio-vacio"><span className="pildora pildora-pendiente">sin comprobar</span> No se pudieron contar las excepciones del Club.</p>
        : cuantas === 0 ? <p className="inicio-vacio">Sin otras excepciones abiertas. {cuenta}</p>
        : (
          <ul className="inicio-pendientes"><li>
            <button type="button" className="inicio-pendiente" onClick={onIr}>
              <span className="inicio-pendiente-texto">
                Revisar las excepciones del Club
                {cuenta && <span className="inicio-pendiente-detalle">{cuenta}</span>}
              </span>
              <span className="pildora pildora-pendiente">{cuantas} {cuantas === 1 ? 'excepción' : 'excepciones'}</span>
              <span className="inicio-pendiente-ir" aria-hidden="true">›</span>
            </button>
          </li></ul>
        )}
    </section>
  )
}

// ── 164 (SPEC-club-v2 ítem 10, B6): «Club» → «Para revisar hoy» (owner y manager) ──
// Alertas con umbral por local (club_config, solo el owner las cambia). Cada aviso dice qué pasó, con qué umbral y dónde
// se revisa, y lleva a esa pantalla. Con cero datos: «Nada para revisar». Si la lectura falla: «sin comprobar».
export function ClubParaRevisar({ alertas, onIr }: {
  alertas: AlertaInicio[] | 'fallo' | null
  onIr:    (path: string) => void
}) {
  return (
    <section className="inicio-seccion" aria-labelledby="inicio-club-revisar">
      <h2 id="inicio-club-revisar" className="inicio-subtitulo">Para revisar hoy</h2>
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
