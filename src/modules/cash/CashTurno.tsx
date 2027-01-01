import { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { useAuth } from '../../shared/hooks/useAuth'
import AvisoFechaPendiente from './AvisoFechaPendiente'
import { useManagerOverride, type ManagerAuth } from '../../shared/ManagerOverride'
import type { CashSession, CashMovement, CashCierreDia, Supplier, MovementType } from '../../shared/types/database'
import {
  closeCashSession,
  createCashMovement,
  deleteCashMovement,
  terminarReemplazoPago,
  getCashMovementById,
  reemplazarPagoEnBase,
  getPreviousCierre,
  discardCashSession,
  updateMiddayCheck,
} from '../../shared/api/cash'
import { abrirCajaDiaria } from '../../shared/api/cajaApertura'
import { AperturaDesactualizada } from './aperturaCaja'
import { diasApertura } from './diaApertura'
import { fechaCorta, LOCAL_CAJA } from './fechaPendiente'
import { relojCaja, diaConNombre } from '../../shared/utils/jornada'
import PreguntaDiaApertura from './PreguntaDiaApertura'
import AvisoAyerSinCaja, { type EstadoCajaHoy } from './AvisoAyerSinCaja'
import { cajaEstaVacia } from './cajaVacia'
import { fi, fd, formatDate, METODOS_PAGO_PROVEEDOR } from './cashUtils'
import { propinaEgresoFields, propinasPorPagarDe } from './propinaPago'
import { useDeletionNote } from './deletionNote'
import { tipShiftToCaja, shiftLabel, dateCR } from '../../shared/utils'
import { getActiveEmployees, getTipPayoutsSince, type TipPayoutSummary } from '../../shared/api/tips'
import { getCurrentRate } from '../../shared/api/exchangeRate'
import { uploadFacturaPhoto, movementAttachments } from '../../shared/api/facturas'
import { listLinkedDocs } from '../../shared/api/documents'
import FacturaThumbs from '../../shared/FacturaThumbs'
import AgregarAsistente from './AgregarAsistente'
import AltaProveedor from '../../shared/AltaProveedor'
import { Aviso } from '../../shared/ui/estandar'
import AvisoCambioTerminado from './AvisoCambioTerminado'
import { leerMonto, validarMovimiento, valorDelCuadro, MSG_MONTO_NEGATIVO } from './validarMovimiento'
import { pagosIguales, horaCR, confirmarPagoRepetido, mismoMonto } from './pagoRepetido'
import { errorDeCuadros, marcaIlegible } from './cuadrosMonto'
import {
  reemplazarPago, aplicarReemplazos, reemplazosAbiertos, anotarEnAparato, leerReemplazos, guardarReemplazos,
  coincidePago, enCambioAbierto, revisarCambioEnBase, mensajeNoTerminable, MSG_PAGO_EN_CAMBIO, MSG_PAR_INVALIDO, esParInvalido, MSG_ID_DE_OTRO_LOCAL, NOTA_REEMPLAZO, MSG_CIERRE_CON_REEMPLAZO, type ReemplazoPendiente, type DatosPago,
} from './reemplazoPago'
import type { Employee } from '../../shared/types/database'

interface Props {
  openSession:    CashSession | null
  suppliers:      Supplier[]
  sessions:           CashSession[]         // to detect if Mediodía/Noche already exists today
  sessionMovements:   CashMovement[]        // DB movements for current open session
  allMovements:       CashMovement[]        // todos los movimientos (para detección cross-turno)
  onSessionOpen:      (s: CashSession) => void
  onSessionClose:     () => void
  onMovAdded:         (m: CashMovement) => void
  onError:            (msg: string) => void
  onRefresh:          () => void
  /** (31-dic) Cierres del día ya leídos, para saber si ayer quedó cerrado; null/undefined = no se sabe. */
  cierres?:           CashCierreDia[] | null
  /** (28-nov) Día más viejo sin cierre completo del local; null/undefined = ninguno o todavía no se sabe. */
  diaPendiente?:      string | null
  /** (#390 I2) Todavía no se sabe si queda un día sin cerrar: la apertura espera («Cargando…») para no abrir sin aviso. */
  pendienteCargando?: boolean
  /** (28-nov) «Volver al <día>» del aviso de apertura: lleva al Cierre del día de esa fecha. */
  onIrACierre?:       (fecha: string) => void
  /** (28-nov) Llegó desde «Cerrar el turno ahora» del Cierre del día: llevar la vista al cierre del turno. */
  irAlCierre?:        boolean
  onIrAlCierreHecho?: () => void
}

// Unificación Bandeja↔Caja (040-043): el pago a proveedor en Caja Diaria ES mercadería por
// definición. Marcamos su egreso_mercaderia con classification='mercaderia'. Desde la 230 (PR 9) el trigger
// del server (unif_on_cash_movement) ya NO crea la tarea de Revisión de inventario (inventory_review_task).
// No afecta montos ni la forma de pago. Espejo de InboxModule.MERCADERIA_CLASS.
const MERCADERIA_CLASS = { classification: 'mercaderia', suggested_classification: 'mercaderia', suggested_confidence: 1 } as const

// Evita que una request colgada (token vencido / red) deje "Cerrando…" para siempre.
function withTimeout<T>(p: Promise<T>, ms = 15000): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, rej) => setTimeout(() => rej(new Error('Tardó demasiado — recargá la app (sesión vencida) y reintentá.')), ms)),
  ])
}

type ViewState = 'apertura' | 'turno' | 'cierre'

interface PagoRow {
  id:            string
  supplier_id:   string
  supplier_name: string
  supplier_cat:  string
  amount_crc:    number | ''
  amount_usd:    number | ''
  method:        string   // 'Efectivo' | 'Transferencia' para pagos nuevos; históricos pueden traer SINPE/Bitcoin
  reference:     string
  at:            number          // hora de registro (para ordenar más reciente primero)
  attachments:   string[]        // paths de fotos de factura (bucket 'facturas', mig 026)
  // persistedId: movement ID in DB — set once saved, null if unsaved
  persistedId:   string | null
  pending?:      boolean        // en la cola offline, esperando sincronizar
  readonly?:     boolean        // nivel-día (Bandeja): se muestra pero no se edita/borra acá
}

export default function CashTurno({
  openSession, suppliers, sessions, sessionMovements: sessionMovementsBase, allMovements,
  onSessionOpen, onSessionClose, onMovAdded, onError, onRefresh,
  cierres, diaPendiente, pendienteCargando, onIrACierre, irAlCierre, onIrAlCierreHecho,
}: Props) {
  const { profile } = useAuth()
  const requireManager = useManagerOverride()
  const askNote = useDeletionNote()
  const canManage = profile?.role === 'owner' || profile?.role === 'manager' || profile?.role === 'cajero'
  const canClose  = profile?.role === 'owner' || profile?.role === 'manager' || profile?.role === 'cajero'

  // Modelo nuevo: la Caja Diaria de proveedores es ÚNICA por día (no hay turno Mediodía/Noche). Se abre UNA vez por
  // fecha: la de hoy o (incidente del 31-dic) la de ayer si ayer quedó sin caja ni cierre completo. En ese caso se
  // pregunta y `apFecha` queda en null hasta que la persona elija: la app nunca elige sola la de hoy.
  const [reloj, setReloj] = useState(() => relojCaja())
  useEffect(() => {
    // La tablet queda en esta pantalla de un día para otro: el reloj se revisa solo (sin re-render si nada cambió).
    const t = setInterval(() => setReloj(prev => {
      const n = relojCaja()
      return n.hoy === prev.hoy && n.madrugada === prev.madrugada ? prev : n
    }), 30_000)
    return () => clearInterval(t)
  }, [])
  const dias = useMemo(() => diasApertura({ reloj, local: LOCAL_CAJA, sessions, cierres }), [reloj, sessions, cierres])
  const [diaElegido, setDiaElegido] = useState<string | null>(null)
  const apFecha: string | null = pendienteCargando ? null
    : !dias.preguntar ? reloj.hoy
    : diaElegido && dias.abribles.includes(diaElegido) ? diaElegido : null
  const apTurno = 'Día'

  const [view, setView] = useState<ViewState>(openSession ? 'turno' : 'apertura')
  // (28-nov) Apertura con un día anterior sin cerrar (incidente 27/28-nov: a la 01:10 se abrió la caja del 28 con el
  // 27 sin cerrar): aviso antes de abrir. Si el día que falta es ayer y no tiene caja, ofrece abrir la de ayer.
  // Dos avisos distintos, cada uno con su confirmación: 'ayer' (quedó sin caja y se eligió la de hoy) y 'viejo' (un día
  // anterior sin cerrar). Confirmar uno no da por confirmado el otro.
  const [avisoApertura, setAvisoApertura] = useState<'ayer' | 'viejo' | null>(null)
  const confirmados = useRef(new Set<'ayer' | 'viejo'>())
  // «Cerrar el turno ahora» (desde el Cierre del día): llevar la vista a la sección de cierre del turno. Solo navegación.
  useEffect(() => {
    if (!irAlCierre) return
    if (openSession) {
      const el = document.getElementById('cerrar-caja-diaria')
      el?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
      el?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true })
    }
    onIrAlCierreHecho?.()
  }, [irAlCierre, openSession, onIrAlCierreHecho])
  // F4.3a: el "➕ Agregar" único (asistente manual). Convive con los 3 botones viejos (F4.3c los retira).
  const [agregarOpen, setAgregarOpen] = useState(false)
  const aliasAprendidoRef = useRef(false)   // (D12) el asistente guardó un alias → recargar proveedores al cerrar

  // Apertura form
  const [apCajero,  setApCajero]  = useState(profile?.full_name ?? '')
  const [employees, setEmployees] = useState<Employee[]>([])
  useState(() => { getActiveEmployees().then(setEmployees).catch(() => {}) })
  const [apProvCRC,  setApProvCRC]  = useState<number | ''>(0)   // fondo de la Caja Diaria (proveedores)
  const [apUSD,      setApUSD]      = useState<number | ''>(0)
  // R31 (23-nov): marca de cuadro ilegible (validity.badInput) del fondo. Con «120000-» el cuadro entrega '' y la caja
  // abría con ₡0 sin aviso. Se marca en onChange Y onInput (cuadro vacío + «-» no dispara onChange con React 19).
  const [apProvCRCMalo, setApProvCRCMalo] = useState(false)
  const [apUSDMalo,     setApUSDMalo]     = useState(false)
  const [tc,         setTc]         = useState<number>(640)       // tipo de cambio USD→CRC (del módulo Admin)
  // TC por defecto = el configurado en Admin (exchange_rates). Editable.
  useEffect(() => { getCurrentRate().then(r => { if (r > 0) setTc(r) }).catch(() => {}) }, [])
  const [saving,       setSaving]       = useState(false)
  // Facturas enlazadas (documents.linked_movement_id) — espejo del mecanismo de CashMovimientos
  // (listLinkedDocs, una consulta al montar). Solo lectura: alimenta la nota "⚠ sin foto" en los
  // pagos de mercadería persistidos sin factura enlazada NI fotos adjuntas (control del manager).
  const [linkedDocMovs, setLinkedDocMovs] = useState<Set<string>>(new Set())
  const [docsLoaded, setDocsLoaded] = useState(false)
  // (#154, prueba física 13-nov) Antes solo se consultaba al montar: el pago que crea el asistente ➕ Agregar con foto
  // quedaba con «⚠ sin foto» hasta que la pestaña se volvía a montar. Ahora se vuelve a consultar después de cada alta
  // del asistente (onCreated llega con el documento ya enlazado). Si la consulta falla, queda lo último que se vio.
  const recargarDocs = useCallback(() => {
    listLinkedDocs().then(ds => {
      setLinkedDocMovs(new Set(ds.map(d => d.linked_movement_id).filter((x): x is string => !!x)))
    }).catch(() => {}).finally(() => setDocsLoaded(true))
  }, [])
  useEffect(() => { recargarDocs() }, [recargarDocs])
  const [carryFrom,  setCarryFrom]  = useState<string | null>(null) // fecha del cierre que asignó el fondo
  const [carrySugerido, setCarrySugerido] = useState<number | null>(null) // ₡ asignado a Caja Proveedores por ese cierre

  // Carryover: la Caja Proveedores arranca con lo que dejó el cierre del día
  // anterior (sep_diaria del último cierre completo). Se sugiere, se precarga, y se
  // valida al confirmar si el cajero ingresa un monto distinto.
  //
  // (24-nov) La precarga llega tarde (red lenta) y antes PISABA lo que el cajero ya había tecleado. Ahora solo llena
  // los cuadros que el cajero NO tocó. Un cuadro tocado y vuelto a vaciar sigue contando como tocado: vaciarlo es una
  // decisión del cajero (vacío = ₡0 al confirmar) y la precarga no la deshace; si el monto no coincide con lo que
  // asignó el cierre, «Confirmar apertura» igual pide confirmación (carrySugerido se fija siempre). Los tocados se
  // olvidan al abrir la caja, para que la próxima apertura vuelva a precargar.
  const apProvCRCTocado = useRef(false)
  const apUSDTocado     = useRef(false)
  // (31-dic) Para qué fecha ya se leyó el fondo sugerido. Hasta entonces no se confirma: recién elegido el día, el
  // cuadro dice 0 y se abriría con ₡0 sin el aviso de «el cierre asignó otro monto».
  const [fondoLeido, setFondoLeido] = useState<string | null>(null)
  useEffect(() => {
    if (openSession) { apProvCRCTocado.current = false; apUSDTocado.current = false; return }
    if (!apFecha) return
    let cancelled = false
    const tope = setTimeout(() => { if (!cancelled) setFondoLeido(apFecha) }, 10_000)   // red colgada: no traba la apertura
    getPreviousCierre(apFecha, LOCAL_CAJA).then(c => {
      if (cancelled) return
      if (c) {
        const x = c.sep_diaria_crc || 0
        // El cuadro llenado ahora muestra un número: la marca de ilegible de lo que se tecleó antes ya no vale (si
        // quedara, «Confirmar apertura» avisaría «no es un número» con el cuadro mostrando un monto). En un cuadro
        // tocado no se toca ni el valor ni la marca: sigue mostrando lo que tecleó el cajero.
        if (!apProvCRCTocado.current) { setApProvCRC(x); setApProvCRCMalo(false) }
        if (!apUSDTocado.current)     { setApUSD(c.sep_diaria_usd || 0); setApUSDMalo(false) }
        setCarryFrom(c.session_date); setCarrySugerido(x)
      } else { setCarryFrom(null); setCarrySugerido(null) }
    }).catch(() => {}).finally(() => { if (!cancelled) setFondoLeido(apFecha) })
    return () => { cancelled = true; clearTimeout(tope) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apFecha, openSession])

  // Elegir el día (o volver a la pregunta con null) arranca la apertura de cero: el fondo y su aviso son de ESA fecha.
  const elegirDia = useCallback((fecha: string | null) => {
    apProvCRCTocado.current = false; apUSDTocado.current = false
    confirmados.current.clear()
    setApProvCRC(0); setApUSD(0); setApProvCRCMalo(false); setApUSDMalo(false)
    setCarryFrom(null); setCarrySugerido(null); setFondoLeido(null)
    setDiaElegido(fecha)
  }, [])

  // ── Cambios de pago sin terminar (hallazgo 252, reemplazoPago.ts) ──
  // Editar un pago guardado crea el nuevo ANTES de borrar el viejo. Si el borrado no llegó (o el nuevo quedó en la
  // cola), el par queda anotado en el aparato y el viejo no se cuenta mientras el nuevo esté a la vista. TODAS las
  // cuentas de esta pantalla leen `sessionMovements` ya filtrado: así ninguna cuenta doble.
  const sessionId = openSession?.id ?? null
  const [reemplazosDe, setReemplazosDe] = useState<{ sid: string | null; lista: ReemplazoPendiente[] }>(
    () => ({ sid: sessionId, lista: sessionId ? leerReemplazos(sessionId) : [] }))
  // Cambió el turno: se relee la anotación de ESE turno (ajuste de estado en el render, sin efecto).
  if (reemplazosDe.sid !== sessionId) setReemplazosDe({ sid: sessionId, lista: sessionId ? leerReemplazos(sessionId) : [] })
  const reemplazos = reemplazosDe.lista
  // Escribe la anotación soltando de paso las terminadas (el viejo ya no está y el nuevo sí). Parte de lo último
  // guardado en el aparato (anotarEnAparato), no de la lista del último render: dos anotaciones seguidas no se pisan.
  // Se guarda ANTES del setState (no dentro del actualizador): las otras pestañas de Caja la leen en su próximo render
  // (useReemplazosAparato) y el evento no puede dispararse mientras React renderiza.
  const anotarReemplazos = useCallback((fn: (prev: ReemplazoPendiente[]) => ReemplazoPendiente[]) => {
    if (!sessionId) return
    const lista = anotarEnAparato(sessionId, reemplazos, fn, sessionMovementsBase)
    setReemplazosDe({ sid: sessionId, lista })
  }, [sessionId, sessionMovementsBase, reemplazos])
  const sessionMovements = useMemo(
    () => aplicarReemplazos(sessionMovementsBase, reemplazos), [sessionMovementsBase, reemplazos])
  const cambiosAbiertos = useMemo(
    () => reemplazosAbiertos(sessionMovementsBase, reemplazos), [sessionMovementsBase, reemplazos])

  // Turno state: pagos + ingresos adicionales.
  // BUG A FIX: estos arrays guardan SÓLO borradores aún NO persistidos. Las listas
  // que se muestran (displayPagos/displayIngresos) se derivan SIEMPRE de la base
  // (sessionMovements) + estos borradores → al recargar nada se pierde ni se duplica.
  type IngresoRow = { id: string; crc: number | ''; usd: number | ''; nota: string; persistedId: string | null }
  const [pagos,    setPagos]    = useState<PagoRow[]>([])
  const [ingresos, setIngresos] = useState<IngresoRow[]>([])

  // Pagos a proveedor ya persistidos en la base (fuente de verdad).
  // VISIBILIDAD (fix 06-12): desde la corrección de pagos del 06-11 las
  // Transferencias se guardan con caja_origen='Banco' (no tocan la caja física)
  // y el filtro viejo (solo 'Caja Proveedores') las dejaba fuera de esta lista.
  // El manager necesita ver TODOS los pagos del día (efectivo Y transferencia).
  // La matemática NO cambia: provEfDB/pagosEf/restante filtran por method='Efectivo'.
  const dbPagos: PagoRow[] = useMemo(() => sessionMovements
    .filter(m => m.movement_type === 'egreso_mercaderia' && m.status !== 'rechazado'
      && (m.caja_origen === 'Caja Proveedores' || (m.caja_origen === 'Banco' && m.method !== 'Efectivo')))
    .map(m => ({
      id:            m.id,
      supplier_id:   m.supplier_id ?? '',
      supplier_name: m.supplier_name ?? '',
      supplier_cat:  suppliers.find(s => s.id === m.supplier_id)?.category ?? '',
      amount_crc:    m.amount_crc,
      amount_usd:    m.amount_usd,
      method:        m.method || 'Efectivo',
      reference:     m.description ?? '',
      at:            new Date(m.created_at).getTime(),
      attachments:   movementAttachments(m),
      persistedId:   m.id,
      pending:       m._pending === true,
    })), [sessionMovements, suppliers])
  // VISIBILIDAD (fix nivel-día): la Bandeja crea los pagos por transferencia como
  // pendientes a NIVEL-DÍA (session_id=null) → no están en sessionMovements y por eso
  // no aparecían en la Caja Diaria (sí en Proveedores y Pendientes). Acá los derivamos
  // de allMovements, acotados al DÍA DE REGISTRO del turno abierto. Son SOLO-LECTURA: NO
  // entran en ningún cómputo de efectivo (method≠Efectivo) — solo suman al aviso amarillo
  // de transferencias pendientes (pagosTr), igual que las del propio turno.
  // Comparamos por fecha LOCAL CR (dateCR) — no slice UTC — para que un pago registrado de
  // noche (después de 18:00 CR) caiga en la Caja Diaria del día correcto y no en el siguiente.
  const dayPendientesPagos: PagoRow[] = useMemo(() => {
    if (!openSession) return []
    const fechaTurno = openSession.session_date
    return allMovements
      .filter(m => m.movement_type === 'egreso_mercaderia' && m.session_id === null
        && m.status !== 'rechazado' && m.caja_origen === 'Banco' && m.method !== 'Efectivo'
        && dateCR(m.created_at) === fechaTurno)
      .map(m => ({
        id:            m.id,
        supplier_id:   m.supplier_id ?? '',
        supplier_name: m.supplier_name ?? '',
        supplier_cat:  suppliers.find(s => s.id === m.supplier_id)?.category ?? '',
        amount_crc:    m.amount_crc,
        amount_usd:    m.amount_usd,
        method:        m.method || 'Transferencia',
        reference:     m.description ?? '',
        at:            new Date(m.created_at).getTime(),
        attachments:   movementAttachments(m),
        persistedId:   m.id,
        pending:       m._pending === true,
        readonly:      true,
      }))
  }, [openSession, allMovements, suppliers])

  // Lista mostrada = borradores no persistidos + persistidos del turno + pendientes
  // nivel-día (Bandeja), más reciente primero. Ids disjuntos (sesión vs session_id=null)
  // → sin duplicados.
  const displayPagos = useMemo(
    () => [...pagos.filter(p => !p.persistedId), ...dbPagos, ...dayPendientesPagos].sort((a, b) => b.at - a.at),
    [pagos, dbPagos, dayPendientesPagos])

  // Ingresos adicionales ya persistidos en la base
  const dbIngresos: IngresoRow[] = useMemo(() => sessionMovements
    .filter(m => m.movement_type === 'ingreso' && m.status !== 'rechazado')
    .map(m => ({ id: m.id, crc: m.amount_crc || '', usd: m.amount_usd || '', nota: m.description ?? '', persistedId: m.id })),
    [sessionMovements])
  const displayIngresos = useMemo(
    () => [...ingresos.filter(i => !i.persistedId), ...dbIngresos],
    [ingresos, dbIngresos])

  // ── Propinas por pagar (Bug C) ──────────────────────────────
  // Cerrar Propinas ya NO crea el egreso solo. Acá se listan las sesiones de propinas
  // CERRADAS cuyo payout aún no se registró en Caja, desde 30 días atrás de la fecha del
  // turno → una propina impaga de un día anterior NO se pierde, reaparece hasta pagarla.
  const [propinasPagables, setPropinasPagables] = useState<TipPayoutSummary[]>([])
  const [payingProp, setPayingProp] = useState<string | null>(null)   // session_id en curso (anti doble-click)
  useEffect(() => {
    if (!openSession) return   // la sección sólo se muestra con turno abierto
    let cancelled = false
    const since = new Date(openSession.session_date + 'T12:00:00')
    since.setDate(since.getDate() - 30)
    getTipPayoutsSince(since.toISOString().slice(0, 10))
      .then(r => { if (!cancelled) setPropinasPagables(r) })
      .catch(() => { if (!cancelled) setPropinasPagables([]) })
    return () => { cancelled = true }
  }, [openSession])
  // Turnos aún sin registrar — criterio COMPARTIDO con el Cierre del Día (propinaPago:
  // un movimiento con esa description, pagado o pendiente, lo salda). Misma vía, dos puertas.
  const propinasSinPagar = propinasPorPagarDe(propinasPagables, allMovements)
  // (31-dic) Con la caja de ayer abierta al mediodía, una propina de HOY pagada acá contaría en la caja de ayer: se paga
  // en la caja de su día (o de uno posterior).
  const propinasPorPagar = propinasSinPagar.filter(p => !openSession || p.session_date <= openSession.session_date)
  const propinasPosteriores = propinasSinPagar.length - propinasPorPagar.length
  // Sección plegable (default: cerrada). Solo UI — el estado vive en memoria, sin storage.
  const [propinasOpen, setPropinasOpen] = useState(false)
  const propinasPorPagarTotal = propinasPorPagar.reduce((s, p) => s + (p.total_electronico_crc || 0), 0)
  const pagarPropina = async (p: TipPayoutSummary, status: 'aprobado' | 'pendiente') => {
    if (!openSession || !profile || payingProp) return   // anti doble-registro
    const accion = status === 'aprobado' ? 'PAGAR ahora' : 'dejar PENDIENTE'
    if (!window.confirm(`¿${accion} las propinas de ${shiftLabel(p.shift_type)} por ${fi(p.total_electronico_crc)}?\n\n(Solo el electrónico — el efectivo ya está en mano del equipo.)`)) return
    setPayingProp(p.session_id)
    try {
      // Forma del egreso COMPARTIDA (propinaEgresoFields) — idéntica a la histórica de esta puerta.
      const mov = await createCashMovement({
        session_id:    openSession.id,
        created_by:    profile.id,
        exchange_rate: null,
        ...propinaEgresoFields(p),
        status,                                 // 'pendiente' = el efectivo sigue en caja hasta pagarse
      })
      onMovAdded(mov)
    } catch (e) { onError(e instanceof Error ? e.message : 'Error registrando propinas') }
    finally { setPayingProp(null) }
  }

  // Cierre form
  const [cierreCRC,   setCierreCRC]   = useState<number | ''>(0)
  const [cierreUSD,   setCierreUSD]   = useState<number | ''>(0)
  // R31 (23-nov): marca de ilegible del efectivo contado al cierre (con texto ilegible se guardaba «contado ₡0»).
  const [cierreCRCMalo, setCierreCRCMalo] = useState(false)
  const [cierreUSDMalo, setCierreUSDMalo] = useState(false)
  const [cierreNotas, setCierreNotas] = useState('')
  const [showResumen, setShowResumen] = useState(false)

  // ── Calculated totals ────────────────────────────────────
  // Caja Diaria = ÚNICA caja física de efectivo (uso: pagos a proveedores).
  // La registradora la maneja el PoS, no se cuenta acá. El fondo inicial viene
  // del carryover del cierre del día anterior (initial_suppliers_crc).
  const initProvCRC = openSession ? openSession.initial_suppliers_crc : 0
  const initUSD     = openSession ? openSession.initial_cash_usd : 0

  // Pagos a proveedor en efectivo. Fuente de verdad: movimientos persistidos
  // (caja_origen 'Caja Proveedores') + los que aún están en memoria sin guardar.
  const provEfDB = sessionMovements
    .filter(m => m.caja_origen === 'Caja Proveedores' && m.method === 'Efectivo' && m.status !== 'rechazado')
    .reduce((s, m) => s + m.amount_crc, 0)
  const provEfMem = pagos
    .filter(p => p.supplier_id && p.method === 'Efectivo' && !p.persistedId)
    .reduce((s, p) => s + (Number(p.amount_crc) || 0), 0)
  const provGastadoEf = provEfDB + provEfMem

  // Pagos visibles en esta vista (lista en memoria) — para totales del panel
  const pagosEf  = displayPagos.filter(p => p.supplier_id && p.method === 'Efectivo')
                        .reduce((s, p) => s + (Number(p.amount_crc) || 0), 0)
  const pagosTrList = displayPagos.filter(p => p.supplier_id && p.method === 'Transferencia')
  const pagosTr  = pagosTrList.reduce((s, p) => s + (Number(p.amount_crc) || 0), 0)
  // SINPE/Bitcoin: pagados al instante desde el Banco (no tocan la caja física)
  const pagosElec = displayPagos.filter(p => p.supplier_id && p.method !== 'Efectivo' && p.method !== 'Transferencia')
                        .reduce((s, p) => s + (Number(p.amount_crc) || 0), 0)
  const ingresosTotal = displayIngresos.reduce((s, i) => s + (Number(i.crc) || 0), 0)
  const totalAsig = initProvCRC + ingresosTotal

  // Otros egresos en efectivo operativos (no proveedores, no ingreso/traspaso)
  // registrados en esta caja. Salen de la misma Caja Diaria.
  // La LISTA es la fuente y el total su suma (antes el total se calculaba suelto): así el
  // desglose del Resumen del Turno reconstruye línea por línea exactamente lo que se resta —
  // no hay forma de que una fila se muestre y no reste, ni al revés.
  const otrosEgresosEfList = sessionMovements
    .filter(m => m.movement_type !== 'ingreso' && m.movement_type !== 'traspaso'
              && m.caja_origen !== 'Caja Proveedores'
              && m.method === 'Efectivo' && m.status !== 'pendiente' && m.status !== 'rechazado')
  const otrosEgresosEf = otrosEgresosEfList.reduce((s, m) => s + m.amount_crc, 0)

  // Efectivo TOTAL que salió de la Caja Diaria = exactamente lo que resta el "debería".
  // La tarjeta "Gastado efectivo" mostraba solo `provGastadoEf` mientras su rótulo prometía
  // "proveedores + otros egresos": una propina pagada desde la caja no aparecía ahí aunque sí
  // bajaba el Disponible (caso real: la tarjeta decía ₡10.000 con ₡40.000 de propina pagada).
  const gastadoEfTotal = provGastadoEf + otrosEgresosEf

  // Lo que debería quedar físicamente en la Caja Diaria al cierre.
  const cajaDeberia  = totalAsig - provGastadoEf - otrosEgresosEf
  const cierreVal    = Number(cierreCRC) || 0
  const diferencia   = cierreVal ? cierreVal - cajaDeberia : null
  const cuadra       = diferencia !== null && Math.abs(diferencia) < 500
  // R31: el efectivo contado al cierre, ilegible o negativo, frena «Ver resumen» y el cierre (no cambia ninguna cuenta).
  const errorCierreCuadros = () => errorDeCuadros([
    { nombre: 'Efectivo al cierre ₡', valor: cierreCRC, ilegible: cierreCRCMalo },
    { nombre: 'Efectivo al cierre $', valor: cierreUSD, ilegible: cierreUSDMalo },
  ])
  const cierreIlegible = cierreCRCMalo || cierreUSDMalo

  // ── Apertura ─────────────────────────────────────────────
  const handleApertura = useCallback(async () => {
    if (!profile) return
    if (!apCajero) { onError('Seleccioná un cajero'); return }
    // R31: un fondo ilegible o negativo no abre la caja (antes abría con ₡0 / $0 sin aviso). Vacío sigue siendo 0.
    const errFondo = errorDeCuadros([
      { nombre: 'Caja Diaria — Proveedores (₡)', valor: apProvCRC, ilegible: apProvCRCMalo },
      { nombre: '$ Dólares (efectivo)',          valor: apUSD,     ilegible: apUSDMalo },
    ])
    if (errFondo) { onError(errFondo); return }
    if (!apFecha) { onError('Elegí primero de qué día es la caja.'); return }
    // La pantalla quedó abierta de un día para otro: «hoy» ya no es el que se mostraba. Se vuelve a mostrar y elegir.
    const ahora = relojCaja()
    if (ahora.hoy !== reloj.hoy) {
      setReloj(ahora); elegirDia(null)
      onError(`Cambió el día: ahora es ${diaConNombre(ahora.hoy)}. Revisá de qué día es la caja y confirmá de nuevo.`)
      return
    }
    // Solo hoy, o ayer si quedó sin caja. Lo mismo se vuelve a revisar contra la base (abrirCajaDiaria).
    if (!dias.abribles.includes(apFecha)) { onError(`La Caja Diaria del ${fechaCorta(apFecha)} no se puede abrir.`); return }

    // Validación: el monto de Caja Proveedores debe coincidir con lo que asignó el
    // cierre anterior. Si difiere, exigir confirmación explícita (no avanzar en silencio).
    if (carrySugerido != null && carryFrom && Math.abs((Number(apProvCRC) || 0) - carrySugerido) > 0) {
      const ok = window.confirm(
        `El cierre del ${carryFrom} asignó ₡${carrySugerido.toLocaleString('es-CR')} a Caja Proveedores ` +
        `y estás ingresando ₡${(Number(apProvCRC) || 0).toLocaleString('es-CR')}. Revisá. ¿Continuar con ese monto?`)
      if (!ok) return
    }

    setSaving(true)
    try {
      const session = await abrirCajaDiaria(LOCAL_CAJA, {
        session_date:          apFecha,
        shift_type:            apTurno,
        opened_by:             profile.id,
        cajero_name:           apCajero,
        initial_cash_crc:      0,                                 // registradora deshabilitada (la maneja el PoS)
        initial_cash_usd:      Number(apUSD) || 0,
        initial_suppliers_crc: Number(apProvCRC) || 0,
      })
      elegirDia(null)
      onSessionOpen(session)
      setView('turno')
      setPagos([])
      setIngresos([])
    } catch (e) {
      // Otro aparato se adelantó: se relee para mostrar la caja que quedó (antes del aviso, que la relectura borraría).
      if (e instanceof AperturaDesactualizada) onRefresh()
      onError(e instanceof Error ? e.message : 'Error abriendo turno')
    } finally {
      setSaving(false)
    }
  }, [profile, apCajero, apTurno, apFecha, apProvCRC, apUSD, apProvCRCMalo, apUSDMalo, carrySugerido, carryFrom, dias, reloj, elegirDia, onSessionOpen, onError, onRefresh])

  // ── Add pago ──────────────────────────────────────────────
  // ── Crash-safe pago persistence ──────────────────────────
  // Pagos are persisted to DB as soon as supplier + amount are set.
  // This means they survive browser crashes / phone dying.
  const persistPago = useCallback(async (pago: PagoRow): Promise<string | null> => {
    if (!openSession || !profile) return null
    if (!pago.supplier_id || !Number(pago.amount_crc)) return null
    if (pago.persistedId) return null  // already in DB

    try {
      const mov = await createCashMovement({
        session_id:    openSession.id,
        created_by:    profile.id,
        movement_type: 'egreso_mercaderia',
        amount_crc:    Number(pago.amount_crc) || 0,
        amount_usd:    Number(pago.amount_usd) || 0,
        currency:      'CRC',
        exchange_rate: tc,
        description:   pago.reference || pago.supplier_name || 'Proveedor',
        subcategory:   'Proveedor mercadería',
        supplier_id:   pago.supplier_id || null,
        supplier_name: pago.supplier_name,
        method:        pago.method,
        // Efectivo sale de la caja física; lo electrónico (Transferencia/SINPE/
        // Bitcoin) sale del Banco y NO toca la caja (ROADMAP Fase 2D-A).
        caja_origen:   pago.method === 'Efectivo' ? 'Caja Proveedores' : 'Banco',
        shift:         tipShiftToCaja(openSession.shift_type),
        attachments:   pago.attachments,
        // Pago a proveedor = mercadería (desde la 230 ya no crea tarea de Revisión de inventario).
        ...MERCADERIA_CLASS,
      })
      // Ya está en la base → se mostrará vía dbPagos; quitamos el borrador en memoria.
      setPagos(prev => prev.filter(p => p.id !== pago.id))
      onMovAdded(mov)
      return mov.id
    } catch (e) {
      // Queda como borrador (badge "sin guardar") y se reintenta al cierre — pero avisamos.
      onError(`El pago quedó SIN GUARDAR (${e instanceof Error ? e.message : 'sin conexión'}). Queda como borrador y se reintenta al cerrar — no lo borres.`)
      return null
    }
  }, [openSession, profile, tc, onMovAdded, onError])

  // ── Modal de pago a proveedor ──────────────────────────────
  const [pagoModal,   setPagoModal]   = useState(false)
  const [editId,      setEditId]      = useState<string | null>(null)
  const [draftSup,    setDraftSup]    = useState('')
  const [draftCRC,    setDraftCRC]    = useState<number | ''>('')
  const [draftUSD,    setDraftUSD]    = useState<number | ''>('')
  // Los cuadros de monto del modal se leen del DOM al confirmar (valorDelCuadro, hallazgo 251): con texto ilegible
  // («12abc», «-», «--450») el cuadro entrega '' y marca validity.badInput, y React NO dispara onChange si el valor
  // leído no cambia ('' → ''). El estado solo no alcanza: contaría $0 sin avisar.
  const draftCrcRef = useRef<HTMLInputElement>(null)
  const draftUsdRef = useRef<HTMLInputElement>(null)
  const [draftMethod, setDraftMethod] = useState<string>('Efectivo')
  const [draftRef,    setDraftRef]    = useState('')
  const [supSearch,   setSupSearch]   = useState('')   // texto de búsqueda del proveedor
  const [supOpen,     setSupOpen]     = useState(false) // dropdown de proveedores abierto
  const [movSaving,   setMovSaving]   = useState(false) // anti doble-submit (pago/ingreso)
  // Fotos de la factura: las nuevas (File, aún sin subir) + las ya subidas (paths,
  // al editar un pago existente). Se suben al confirmar — Storage requiere red.
  const [draftFotos,     setDraftFotos]     = useState<File[]>([])
  const [draftFotosPrev, setDraftFotosPrev] = useState<string[]>([])
  // Previews locales de las fotos nuevas (objectURL); se revocan al cambiar la lista.
  const fotoPreviews = useMemo(() => draftFotos.map(f => URL.createObjectURL(f)), [draftFotos])
  useEffect(() => () => { fotoPreviews.forEach(u => URL.revokeObjectURL(u)) }, [fotoPreviews])

  // Alta rápida de proveedor desde la caja (cuando llega uno no registrado). (Proveedores PR 3) Abre el alta compartida
  // (cédula o «no emite FE», proveedor_alta de la 245): ya no se crea un proveedor con solo el nombre.
  const [addSupOpen,   setAddSupOpen]   = useState(false)
  const [avisoAltaSup, setAvisoAltaSup] = useState<string | null>(null)

  // El ALTA de pagos nuevos ahora es por el asistente "➕ Agregar" (F4.3c). El modal de pago sobrevive
  // SOLO para EDITAR un pago existente (openEditPago) y para el guardado en el cierre (persistPago).
  const openEditPago = (p: PagoRow) => {
    // (ronda 3) El nuevo o el viejo de un cambio abierto no se editan: reemplazarlo rompería el par y contaría doble.
    if (enCambioAbierto(p.persistedId, cambiosAbiertos)) { onError(MSG_PAGO_EN_CAMBIO); return }
    setEditId(p.id); setDraftSup(p.supplier_id); setDraftCRC(p.amount_crc); setDraftUSD(p.amount_usd)
    setDraftMethod(p.method); setDraftRef(p.reference)
    setSupSearch(suppliers.find(s => s.id === p.supplier_id)?.name ?? ''); setSupOpen(false)
    setDraftFotos([]); setDraftFotosPrev(p.attachments)
    setPagoModal(true)
  }

  const removePago = async (id: string) => {
    const pago = displayPagos.find(p => p.id === id)
    // (ronda 3) Tampoco se borra: el viejo volvería a contar y el aviso desaparecería sin terminar el cambio.
    if (enCambioAbierto(pago?.persistedId, cambiosAbiertos)) { onError(MSG_PAGO_EN_CAMBIO); return }
    if (pago?.persistedId) {
      // Borrado de un pago YA guardado → requiere autorización de gerencia
      const auth = await requireManager()
      if (!auth.ok) return
      // Motivo obligatorio: el borrado arrastra el inventario ligado y queda en la auditoría (mig 039).
      const note = await askNote('pago a proveedor')
      if (!note) return
      // Refrescar desde la fuente de verdad (re-fetch en el padre). Antes se pasaba un
      // PagoRow a onMovAdded, que lo agregaba en memoria → fila fantasma tras el borrado.
      try { await deleteCashMovement(pago.persistedId, note, auth.managerEmail, auth.managerPassword); onRefresh() }
      catch (e) { onError(`No se pudo eliminar el pago: ${e instanceof Error ? e.message : 'reintentá'}`) }
    } else {
      setPagos(prev => prev.filter(p => p.id !== id))
    }
  }

  // ── Guardar el cambio de un pago YA guardado (hallazgo 252) ──
  // Primero el NUEVO (con id fijo: un reintento del mismo cambio reusa el id y la base no duplica) y recién con el
  // alta confirmada se borra el viejo por la cascada (nota automática + credenciales de gerencia, que la RPC
  // re-valida y audita en movement_deletions.authorized_by, mig 044). Si el alta falla, el viejo queda intacto y el
  // modal sigue abierto para reintentar. Si el nuevo quedó en cola o el borrado falló, el viejo no se cuenta (ver
  // `reemplazos`) y el aviso ofrece «Terminar el cambio».
  // Reintento (ronda 2): cada intento manda lo tecleado AHORA, siempre con el mismo id. Si la base dice «ya existe»,
  // se relee esa fila y solo se borra el viejo si tiene estos mismos datos; si un intento anterior entró con otros
  // (o no se pudo releer), no se borra nada, se cuenta una vez y se avisa con el monto que quedó.
  const altaCambioRef = useRef<{ viejo: string; id: string } | null>(null)
  const guardarCambioDePago = async (
    viejoId: string, auth: ManagerAuth,
    d: { amount_crc: number; amount_usd: number; supplier_id: string; supplier_name: string; method: string; reference: string; attachments: string[] },
    okIds?: string[],   // (14-dic) «Sí, es otro pago»: marca con el id del pago nuevo
  ) => {
    if (!openSession || !profile) return
    if (altaCambioRef.current?.viejo !== viejoId) altaCambioRef.current = { viejo: viejoId, id: crypto.randomUUID() }
    const nuevoId = altaCambioRef.current.id
    const datos: DatosPago = {
      amount_crc:  d.amount_crc,
      amount_usd:  d.amount_usd,
      supplier_id: d.supplier_id || null,
      method:      d.method,
      caja_origen: d.method === 'Efectivo' ? 'Caja Proveedores' : 'Banco',
      description: d.reference || d.supplier_name || 'Proveedor',
      attachments: d.attachments,
    }
    const alta = {
      ...datos,
      session_id:    openSession.id,
      created_by:    profile.id,
      movement_type: 'egreso_mercaderia' as const,
      currency:      'CRC' as const,
      exchange_rate: tc,
      subcategory:   'Proveedor mercadería',
      supplier_name: d.supplier_name,
      shift:         tipShiftToCaja(openSession.shift_type),
      ...MERCADERIA_CLASS,
    }
    const r = await reemplazarPago(viejoId, nuevoId, {
      // Mig 200: todo en UNA transacción de la base. Si la función no está o no hay red, sigue por `crear` + `borrarViejo`.
      atomico: id => reemplazarPagoEnBase(viejoId, { ...alta, id }, auth.managerEmail, auth.managerPassword),
      crear: id => createCashMovement(alta, { id }),
      // (mig 241) Pasa la foto del viejo al nuevo y borra el viejo en UNA transacción (antes, la cascada sola: foto huérfana).
      borrarViejo: () => terminarReemplazoPago(viejoId, nuevoId, NOTA_REEMPLAZO, auth.managerEmail, auth.managerPassword),
      releer:      id => getCashMovementById(id),
      coincide:    m => coincidePago(m, datos),
    })
    if (r.estado === 'sin_cambios' && r.sinViejo) {
      // (mig 200) Otro aparato ya cambió o borró ese pago: no se creó nada. Se recarga la lista y se cierra el modal.
      altaCambioRef.current = null
      onError(`No se guardó el cambio: ${r.error}`)
      onRefresh()
      setPagoModal(false)
      return
    }
    if (r.estado === 'sin_cambios' && r.idOcupado) {
      // (mig 202 · Mn2 #373) El id chocó con un pago de OTRO local: con el mismo id fallaría siempre. Nada cambió (el
      // viejo sigue); el próximo intento va con un id nuevo, que no duplica porque ninguno nuestro entró con el viejo.
      altaCambioRef.current = { viejo: viejoId, id: crypto.randomUUID() }
      onError(MSG_ID_DE_OTRO_LOCAL)
      return
    }
    if (r.estado === 'sin_cambios' && r.saldoFavor) {
      // (mig 238 · hallazgo 379) Este pago originó un saldo a favor vivo: la base no lo deja cambiar hasta que el dueño anule
      // ese saldo. Nada cambió (el viejo sigue). Reintentar no sirve: el mensaje de la base va TAL CUAL y se cierra el modal.
      altaCambioRef.current = null
      onError(r.error)
      setPagoModal(false)
      return
    }
    if (r.estado === 'sin_cambios') {
      // Nada cambió: el pago anterior sigue guardado y contando. El modal queda abierto con lo tecleado.
      onError(`No se pudo guardar el cambio (${r.error}). El pago anterior sigue igual. Reintentá con «Guardar cambios».`)
      return
    }
    altaCambioRef.current = null
    if (r.estado === 'distinto') {
      // Un intento anterior SÍ entró, pero con otros datos (o no se pudo confirmar). El viejo no se borra; el par
      // queda anotado (se cuenta una vez) y el encargado ve qué monto quedó guardado.
      anotarReemplazos(prev => [...prev.filter(x => x.viejo !== r.reemplazo.viejo), r.reemplazo])
      onError(r.guardado
        ? `Un intento anterior sí quedó guardado, pero con otro monto (${fi(r.guardado.amount_crc)}${r.guardado.amount_usd ? ` · $${r.guardado.amount_usd}` : ''}), no con lo que escribiste ahora. No se cuenta dos veces: tocá «Terminar el cambio» en el aviso rojo y, cuando el aviso desaparezca, editá ese pago para dejar el monto correcto.`
        : 'Un intento anterior sí quedó guardado y no se pudo confirmar con qué monto. No se cuenta dos veces: revisá el pago en la lista, tocá «Terminar el cambio» en el aviso rojo y, cuando el aviso desaparezca, editalo si hace falta.')
      onRefresh()
      setPagoModal(false)
      return
    }
    if (r.nuevo) onMovAdded(r.nuevo)
    if (r.nuevo && okIds && okIds.length > 0) void confirmarPagoRepetido(r.nuevo.id, okIds, 'Confirmado al cambiar el pago')
    if (r.estado === 'falta_borrar') {
      anotarReemplazos(prev => [...prev.filter(x => x.viejo !== r.reemplazo.viejo), r.reemplazo])
      onError(r.error
        ? `El pago nuevo quedó guardado, pero el anterior no se pudo borrar (${r.error}). No se cuenta dos veces: tocá «Terminar el cambio» en el aviso rojo.`
        : 'El cambio quedó guardado en el aparato (sin señal). Cuando se sincronice, tocá «Terminar el cambio» en el aviso rojo.')
    }
    if (r.estado === 'listo' || !r.nuevo) onRefresh()
    setPagoModal(false)
  }

  // Termina un cambio a medias: borra el pago viejo (el nuevo ya está en la base). Pide la misma autorización.
  const [terminando, setTerminando] = useState(false)
  // (#361) Cambio que ya estaba terminado en la base: la MISMA pieza que el Cierre (AvisoCambioTerminado). Se guarda el
  // turno en que pasó: al cerrar ese turno (cambia openSession) el aviso deja de mostrarse; al salir de la pestaña, se
  // desmonta con ella.
  const [avisoResuelto, setAvisoResuelto] = useState<string | null>(null)
  const terminarCambio = async (r: ReemplazoPendiente) => {
    if (terminando) return
    setAvisoResuelto(null)
    const nuevo = sessionMovementsBase.find(m => m.id === r.nuevo)
    if (nuevo?._pending) { onError('El pago nuevo todavía no se sincronizó. Esperá a que se sincronice (o tocá «⟳ Sincronizar ahora») y volvé a tocar «Terminar el cambio».'); return }
    const auth = await requireManager()
    if (!auth.ok) return
    setTerminando(true)
    try {
      // Ronda 4 (Menor 3): se relee la base ya autorizado y se borra el viejo solo si el nuevo sigue confirmado.
      const e = await revisarCambioEnBase(r, sessionMovementsBase, id => getCashMovementById(id))
      if (e !== 'terminable') {
        if (e === 'resuelto') { anotarReemplazos(prev => prev.filter(x => x.viejo !== r.viejo)); setAvisoResuelto(sessionId) }
        else onError(mensajeNoTerminable(e))
        onRefresh()
        return
      }
      await terminarReemplazoPago(r.viejo, r.nuevo, NOTA_REEMPLAZO, auth.managerEmail, auth.managerPassword)   // (mig 241) con la foto
      anotarReemplazos(prev => prev.filter(x => x.viejo !== r.viejo))
      onRefresh()
    } catch (e) {
      // (mig 241 · ronda 2) La base dice que no es un par legítimo: reintentar no sirve. Se suelta el cambio (salida).
      if (esParInvalido(e)) { anotarReemplazos(prev => prev.filter(x => x.viejo !== r.viejo)); onError(MSG_PAR_INVALIDO); onRefresh() }
      else onError(`No se pudo borrar el pago anterior: ${e instanceof Error ? e.message : 'reintentá'}. Sigue sin contarse dos veces.`)
    }
    finally { setTerminando(false) }
  }

  // (14-dic) Posible pago repetido: mismo proveedor, monto y día CR que uno ya cargado. Avisa, no bloquea.
  // Al cerrar el modal se olvida el aviso (ajuste de estado en el render, sin efecto).
  const [avisoRepetido, setAvisoRepetido] = useState<CashMovement[] | null>(null)
  const [modalAntes, setModalAntes] = useState(pagoModal)
  if (modalAntes !== pagoModal) { setModalAntes(pagoModal); if (!pagoModal) setAvisoRepetido(null) }
  // okIds: «Sí, es otro pago» → ids de los pagos iguales que el cajero confirmó como distintos.
  const confirmPago = async (okIds?: string[]) => {
    // Montos PRIMERO (hallazgo 251): antes de pedir autorización y antes de borrar el movimiento viejo. Un $ ilegible
    // («12abc», «-») llegaba como '' y se guardaba $0 sin aviso; al editar, además, el pago viejo ya estaba borrado.
    // Se leen los cuadros con valorDelCuadro (badInput → NaN) y se valida el pago completo como quedaría. Si no vale:
    // se avisa y no se toca nada (el modal queda abierto). Vacío sigue siendo 0.
    const crcCuadro = draftCrcRef.current ? valorDelCuadro(draftCrcRef.current) : draftCRC
    const usdCuadro = draftUsdRef.current ? valorDelCuadro(draftUsdRef.current) : draftUSD
    // Ítem 2: un pago es siempre un egreso → nunca negativo (mismo texto de siempre).
    if (leerMonto(crcCuadro) < 0 || leerMonto(usdCuadro) < 0) { onError(MSG_MONTO_NEGATIVO); return }
    const vMonto = validarMovimiento({ tipo: 'egreso_mercaderia', crc: crcCuadro, usd: usdCuadro }, editId ? 'edicion' : 'alta')
    if (!vMonto.ok) { onError(vMonto.error); return }
    if (!draftSup || !vMonto.crc || movSaving) return  // proveedor + ₡ requeridos · anti doble-submit
    // Editar un pago YA guardado = reemplazo (borra el movimiento viejo + re-crea) → requiere la
    // MISMA autorización de gerencia que el borrado. Antes este camino llamaba la cascada SIN
    // credenciales y la RPC (mig 044) rechazaba al cajero con "No autorizado" sin pedirle nada.
    const old = editId ? displayPagos.find(p => p.id === editId) : null
    if (enCambioAbierto(old?.persistedId, cambiosAbiertos)) { onError(MSG_PAGO_EN_CAMBIO); return }   // (ronda 3) segunda barrera
    // (hallazgo 252) Cambiar un pago guardado necesita la base: sin red, o con el pago todavía en la cola, el borrado
    // del viejo no se puede hacer. Se frena ANTES de crear nada (mismos textos que el borrado).
    if (old?.persistedId && typeof navigator !== 'undefined' && navigator.onLine === false) {
      onError('Cambiar un pago guardado requiere conexión. Reintentá con internet.'); return
    }
    if (old?.persistedId && old.pending) {
      onError('Este pago todavía no se sincronizó. Esperá a que se sincronice (o tocá «⟳ Sincronizar ahora») y después cambialo.'); return
    }
    // (14-dic) ¿Ya hay un pago igual hoy (mismo proveedor, monto y día)? En un borrador siempre; al editar un pago
    // guardado, solo si cambia el proveedor o el monto. Se pregunta ANTES de la autorización; «Sí, es otro pago» sigue.
    if (openSession && !okIds) {
      const cambia = !old?.persistedId || old.supplier_id !== draftSup || !mismoMonto(old.amount_crc, old.amount_usd, vMonto.crc, vMonto.usd)
      const propios = new Set([old?.id, old?.persistedId].filter((x): x is string => !!x))
      const iguales = cambia ? pagosIguales({ supplier_id: draftSup, crc: vMonto.crc, usd: vMonto.usd, dia: openSession.session_date },
        [...sessionMovements, ...allMovements], sessions, propios) : []
      if (iguales.length > 0) { setAvisoRepetido(iguales); return }
    }
    let auth: ManagerAuth = { ok: true }
    if (old?.persistedId) {
      auth = await requireManager()
      if (!auth.ok) return   // canceló o contraseña inválida → no se toca nada (el modal de edición queda abierto)
    }
    setMovSaving(true)
    const prov = suppliers.find(s => s.id === draftSup)
    // Subir las fotos nuevas ANTES de tocar el movimiento. Si una falla (sin red),
    // el pago entra igual sin esa foto y se avisa — la plata no espera a Storage.
    const fotoPaths: string[] = [...draftFotosPrev]
    let fotosFallidas = 0
    for (const f of draftFotos) {
      try { fotoPaths.push(await uploadFacturaPhoto(f)) }
      catch { fotosFallidas++ }
    }
    if (fotosFallidas > 0) {
      onError(`${fotosFallidas} foto(s) de la factura no se pudieron subir (¿sin conexión?). El pago se registra igual — volvé a editarlo con red para reintentar la foto.`)
    }
    // Las subidas ya hechas pasan a «previas»: si hay que reintentar el guardado, no se suben de nuevo.
    setDraftFotos([]); setDraftFotosPrev(fotoPaths)
    if (old?.persistedId) {
      await guardarCambioDePago(old.persistedId, auth, {
        amount_crc: vMonto.crc, amount_usd: vMonto.usd, supplier_id: draftSup, supplier_name: prov?.name ?? '',
        method: draftMethod, reference: draftRef, attachments: fotoPaths,
      }, okIds)
      setMovSaving(false)
      return
    }
    const pago: PagoRow = {
      id:            old && !old.persistedId ? old.id : crypto.randomUUID(),
      supplier_id:   draftSup,
      supplier_name: prov?.name ?? '',
      supplier_cat:  prov?.category ?? '',
      amount_crc:    vMonto.crc,
      amount_usd:    vMonto.usd,
      method:        draftMethod,
      reference:     draftRef,
      at:            old?.at ?? Date.now(),
      attachments:   fotoPaths,
      persistedId:   null,
    }
    // más reciente arriba
    setPagos(prev => [pago, ...prev.filter(p => p.id !== pago.id)])
    setPagoModal(false)
    const nuevoId = await persistPago(pago)
    setAvisoRepetido(null)
    // Marca persistente (mig 266): sin la 266 o sin red no se guarda; el par sigue en Pendientes hasta confirmarlo ahí.
    if (nuevoId && okIds && okIds.length > 0) void confirmarPagoRepetido(nuevoId, okIds, 'Confirmado al cargar el pago')
    setMovSaving(false)
  }
  const esOtroPago = () => {
    const ids = (avisoRepetido ?? []).map(m => m.id)
    setAvisoRepetido(null)
    void confirmPago(ids)
  }

  // Cerrar modal con Escape
  useEffect(() => {
    if (!pagoModal) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPagoModal(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pagoModal])

  // ── Ingresos adicionales ───────────────────────────────────
  // El ALTA de ingresos nuevos ahora es por el asistente "➕ Agregar" (F4.3c). Se conserva el estado
  // `ingresos` (drafts en memoria) porque el cierre (handleCierre) y la lista lo siguen usando, y el ×
  // para quitar un ingreso ya registrado.
  const removeIngreso = async (id: string) => {
    const row = displayIngresos.find(i => i.id === id)
    if (row?.persistedId) {
      const auth = await requireManager()
      if (!auth.ok) return
      const note = await askNote('ingreso')
      if (!note) return
      try { await deleteCashMovement(row.persistedId, note, auth.managerEmail, auth.managerPassword); onRefresh() }
      catch (e) { onError(`No se pudo eliminar el ingreso: ${e instanceof Error ? e.message : 'reintentá'}`) }
    } else {
      setIngresos(prev => prev.filter(i => i.id !== id))
    }
  }

  // ── Otros egresos del turno (delivery, operativo, salario) ──
  // El ALTA de egresos operativos nuevos ahora es por el asistente "➕ Agregar" (F4.3c). Se conservan la
  // lista (otrosEgresosList) y el × para quitar uno ya registrado.
  // Egresos del turno que NO son mercadería (los pagos a proveedor van aparte)
  const otrosEgresosList = sessionMovements.filter(m =>
    m.movement_type !== 'ingreso' && m.movement_type !== 'traspaso'
    && m.movement_type !== 'egreso_mercaderia' && m.status !== 'rechazado')
  const removeEgreso = async (id: string) => {
    const auth = await requireManager()
    if (!auth.ok) return
    const note = await askNote('egreso')
    if (!note) return
    try { await deleteCashMovement(id, note, auth.managerEmail, auth.managerPassword); onRefresh() }
    catch (e) { onError(`No se pudo eliminar el egreso: ${e instanceof Error ? e.message : 'reintentá'}`) }
  }

  // Descartar el turno (apertura por error / fecha equivocada) → empezar de 0
  const descartarTurno = async () => {
    if (!openSession) return
    if (!window.confirm(`¿Descartar el turno ${openSession.shift_type} del ${openSession.session_date}?\nSe borra el turno y todos sus movimientos. No se puede deshacer.`)) return
    const auth = await requireManager()
    if (!auth.ok) return
    try { await discardCashSession(openSession.id, auth.managerEmail, auth.managerPassword); onSessionClose() }
    catch (e) { onError(e instanceof Error ? e.message : 'Error al descartar') }
  }

  // ── La caja de hoy abierta y ayer sin caja (ronda 2 del #730) ──
  // «Vacía» = nada en la base, nada sin enviar en este aparato y ningún borrador en pantalla. Se vuelve a mirar justo
  // antes de descartar (la base se lee de nuevo: otro aparato pudo cargar algo).
  const ayerSinCaja = !!openSession && openSession.session_date === reloj.hoy && !pendienteCargando && dias.preguntar
  const conMovimientos = sessionMovementsBase.length > 0 || pagos.length > 0 || ingresos.length > 0
  const [revision, setRevision] = useState<{ sid: string; vuelta: number; estado: EstadoCajaHoy } | null>(null)
  const [vueltaRevision, setVueltaRevision] = useState(0)
  const [descartandoHoy, setDescartandoHoy] = useState(false)
  useEffect(() => {
    if (!ayerSinCaja || !sessionId || conMovimientos) return
    let vivo = true
    const poner = (estado: EstadoCajaHoy) => { if (vivo) setRevision({ sid: sessionId, vuelta: vueltaRevision, estado }) }
    cajaEstaVacia(sessionId).then(v => poner(v ? 'vacia' : 'con_movimientos'), () => poner('sin_saber'))
    return () => { vivo = false }
  }, [ayerSinCaja, sessionId, conMovimientos, vueltaRevision])
  const estadoCajaHoy: EstadoCajaHoy = conMovimientos ? 'con_movimientos'
    : revision && revision.sid === sessionId && revision.vuelta === vueltaRevision ? revision.estado : 'revisando'
  const descartarHoyVacia = async () => {
    if (!openSession || descartandoHoy) return
    if (!window.confirm(`¿Descartar la Caja Diaria de hoy, ${fechaCorta(openSession.session_date)}, que está vacía?\nDespués elegí «La del ${diaConNombre(reloj.ayer)}». Si otra persona cargó algo en otro aparato sin señal, no sigas.`)) return
    const auth = await requireManager()
    if (!auth.ok) return
    setDescartandoHoy(true)
    try {
      if (!(await cajaEstaVacia(openSession.id))) {
        setVueltaRevision(v => v + 1)
        onError('La caja de hoy ya tiene movimientos: no se descartó. Avisale a la gerencia.')
        return
      }
      await discardCashSession(openSession.id, auth.managerEmail, auth.managerPassword)
      onSessionClose()
    } catch (e) { onError(e instanceof Error ? e.message : 'Error al descartar') }
    finally { setDescartandoHoy(false) }
  }

  // ── Check de proveedores (mediodía) — registra el visto, NO cierra la caja ──
  const [checking, setChecking] = useState(false)
  const handleMiddayCheck = async () => {
    if (!openSession || !profile || checking) return
    if (!(await requireManager()).ok) return
    setChecking(true)
    try {
      await updateMiddayCheck(openSession.id, profile.id)
      onRefresh()
    } catch (e) {
      onError((e instanceof Error ? e.message : 'Error') + ' — ¿corriste la migración 018 (midday_check)?')
    } finally { setChecking(false) }
  }

  // ── Confirmar cierre ──────────────────────────────────────
  const handleCierre = useCallback(async () => {
    if (!openSession || !profile) return
    // (hallazgo 252) Con un cambio de pago a medias la base tiene los dos pagos: no se cierra hasta terminarlo.
    if (cambiosAbiertos.length > 0) { setShowResumen(false); onError(MSG_CIERRE_CON_REEMPLAZO); return }
    if (!navigator.onLine) {
      onError('El cierre de la Caja Diaria requiere conexión — los pagos quedan guardados en cola; cerrá cuando vuelva la señal.')
      return
    }
    // R31: antes de persistir nada (pagos, ingresos o el cierre).
    {
      const errCont = errorDeCuadros([
        { nombre: 'Efectivo al cierre ₡', valor: cierreCRC, ilegible: cierreCRCMalo },
        { nombre: 'Efectivo al cierre $', valor: cierreUSD, ilegible: cierreUSDMalo },
      ])
      if (errCont) { setShowResumen(false); onError(errCont); return }
    }
    setSaving(true)
    try {
      // Persistir cualquier pago a proveedor que aún no esté en DB.
      // persistPago tiene guarda (if persistedId return) y crea el movimiento
      // egreso_mercaderia en Caja Proveedores. No re-crear aparte: hacerlo
      // duplicaba el movimiento al cerrar.
      await withTimeout(Promise.all(pagos
        .filter(p => p.supplier_id && Number(p.amount_crc) > 0 && !p.persistedId)
        .map(p => persistPago(p))
      ))

      // Persistir SÓLO ingresos que quedaron como borrador (p.ej. falló la
      // persistencia instantánea por red). Los ya persistidos NO se recrean → no duplica.
      await withTimeout(Promise.all(ingresos.filter(i => !i.persistedId && (Number(i.crc) > 0 || Number(i.usd) > 0)).map(i =>
        createCashMovement({
          session_id:    openSession.id,
          created_by:    profile.id,
          movement_type: 'ingreso' as MovementType,
          amount_crc:    Number(i.crc) || 0,
          amount_usd:    Number(i.usd) || 0,
          currency:      'CRC',
          exchange_rate: tc,
          description:   i.nota || 'Ingreso adicional',
          subcategory:   'Ingreso adicional',
          method:        'Efectivo',
          caja_origen:   'Registradora',
          shift:         tipShiftToCaja(openSession.shift_type),
        }).then(m => onMovAdded(m))
      )))
      // Close session
      await withTimeout(closeCashSession(
        openSession.id,
        {
          final_cash_crc: Number(cierreCRC) || 0,
          final_cash_usd: Number(cierreUSD) || 0,
          final_safe_crc: 0,
          final_bank_crc: 0,
          notes:          cierreNotas || undefined,
        },
        profile.id,
      ))
      guardarReemplazos(openSession.id, [])   // turno cerrado: lo anotado de cambios ya no sirve
      onSessionClose()
      setPagos([])
      setIngresos([])
      setShowResumen(false)
      setCierreCRC(0)
      setCierreUSD(0)
      setView('apertura')
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Error cerrando turno')
    } finally {
      setSaving(false)
    }
  }, [openSession, profile, pagos, ingresos, cierreCRC, cierreUSD, cierreCRCMalo, cierreUSDMalo, cierreNotas,
      cambiosAbiertos, onSessionClose, onMovAdded, onError])

  // ────────────────────────────────────────────────────────
  // ── APERTURA VIEW ─────────────────────────────────────
  // ────────────────────────────────────────────────────────
  if (!openSession) {
    // Falta la caja de ayer: mandar al Cierre del día no sirve (la exige cerrada); el aviso ofrece abrir la de ayer.
    const confirmarApertura = () => {
      const hoySinAyer = dias.preguntar && apFecha === reloj.hoy
      if (hoySinAyer && !confirmados.current.has('ayer')) { setAvisoApertura('ayer'); return }
      const viejo = !!diaPendiente && !!apFecha && diaPendiente < apFecha && !(hoySinAyer && diaPendiente === reloj.ayer)
      if (viejo && !confirmados.current.has('viejo')) { setAvisoApertura('viejo'); return }
      setAvisoApertura(null)
      void handleApertura()
    }
    return (
      <div className="cd-wrap">
        <div className="cd-apertura-header">
          <div className="cd-apertura-title">Apertura de Caja Diaria</div>
          <div className="cd-apertura-sub">Una caja por día · confirmá el saldo inicial antes de empezar</div>
        </div>
        <div className="cd-apertura-body">

          {pendienteCargando ? (
            <button className="cd-btn-green" disabled>Cargando…</button>
          ) : dias.preguntar && !apFecha ? (
            <PreguntaDiaApertura reloj={reloj} dias={dias} cierresSinLeer={!cierres} onElegir={elegirDia} />
          ) : !apFecha || dias.cajaDeHoy?.session_date === apFecha ? (
            <div className="cd-warn" style={{ marginTop: '1rem' }}>
              ⚠ La Caja Diaria de hoy, {diaConNombre(reloj.hoy)}, ya existe ({dias.cajaDeHoy?.status === 'open' ? 'abierta' : 'cerrada'}). Hay una sola por día: para rehacerla, usá «Borrar TODO el día» en el Cierre del día.
            </div>
          ) : (
            <>
          {/* Cajero · Fecha (la Caja Diaria es única por día — sin turno) */}
          {/* Caja PR 3/4: sin el «1fr 1fr» en línea, que pisaba la regla de .cd-grid2 (una columna hasta 600 px): a
              390 px el cuadro de fecha se salía de la tarjeta. En escritorio siguen las dos columnas de la clase. */}
          <div className="cd-grid2">
            <div className="tips-field">
              <div className="tips-field-label">Cajero / encargado</div>
              <select className="tips-input-dark" value={apCajero}
                onChange={e => setApCajero(e.target.value)}>
                <option value="">-- Seleccioná --</option>
                {employees.map(e => <option key={e.id} value={e.full_name}>{e.full_name}</option>)}
              </select>
            </div>
            <div className="tips-field">
              <div className="tips-field-label">Fecha</div>
              <div data-testid="fecha-apertura" style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--c-tinta)', lineHeight: 1.3 }}>
                {diaConNombre(apFecha)} {apFecha === reloj.hoy ? '(hoy)' : '(ayer)'}
              </div>
              {dias.preguntar && dias.abribles.length > 1
                ? <button type="button" className="cash-back-btn" style={{ marginTop: 6 }} disabled={saving} onClick={() => elegirDia(null)}>Cambiar el día</button>
                : <div style={{ fontSize: '0.66rem', color: 'var(--c-gris)', marginTop: 3 }}>La caja se abre con la fecha de hoy, o la de ayer si ayer quedó sin caja.</div>}
            </div>
          </div>

              {carrySugerido != null && carryFrom && (
                <div style={{ padding: '0.625rem 0.875rem', background: 'var(--c-teal-fondo)', border: '1px solid var(--c-teal)', borderRadius: 4, marginBottom: '0.75rem', fontSize: '0.82rem' }}>
                  El cierre del <strong>{carryFrom}</strong> asignó a Caja Proveedores: <strong style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums' }}>₡{carrySugerido.toLocaleString('es-CR')}</strong>. Confirmá que es el efectivo con el que arrancás (si es otro monto, te va a pedir confirmar).
                </div>
              )}

              {carrySugerido == null && fondoLeido === apFecha && (
                <div style={{ fontSize: '0.82rem', marginBottom: '0.75rem' }}>No hay un monto sugerido del último cierre (o no se pudo leer): contá el efectivo y escribí el saldo.</div>
              )}

              <div className="cd-ap-saldo-label">Saldo inicial de la Caja Diaria</div>
              <div className="cd-grid2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))' }}>
                <div className="tips-field">
                  <div className="tips-field-label">Caja Diaria — Proveedores (₡)</div>
                  <div className="cd-monto-wrap">
                    <span className="cd-prefix">₡</span>
                    <input type="number" className="cd-monto-input" aria-label="Caja Diaria — Proveedores (₡)" value={apProvCRC} min={0} step={1000}
                      placeholder="0" onInput={e => { apProvCRCTocado.current = true; setApProvCRCMalo(marcaIlegible(e.currentTarget)) }}
                      onChange={e => { apProvCRCTocado.current = true; setApProvCRCMalo(marcaIlegible(e.currentTarget)); setApProvCRC(e.target.value === '' ? '' : Number(e.target.value)) }} />
                  </div>
                  {carryFrom && (
                    <div style={{ fontSize: '0.66rem', color: 'var(--c-teal)', marginTop: 2 }}>
                      ↻ asignado en el cierre del {carryFrom}{carrySugerido != null ? `: ₡${carrySugerido.toLocaleString('es-CR')}` : ''}
                    </div>
                  )}
                </div>
                <div className="tips-field">
                  <div className="tips-field-label">$ Dólares (efectivo)</div>
                  <div className="cd-monto-wrap usd">
                    <span className="cd-prefix">$</span>
                    <input type="number" className="cd-monto-input" aria-label="$ Dólares (efectivo)" value={apUSD} min={0} step={1}
                      placeholder="0" onInput={e => { apUSDTocado.current = true; setApUSDMalo(marcaIlegible(e.currentTarget)) }}
                      onChange={e => { apUSDTocado.current = true; setApUSDMalo(marcaIlegible(e.currentTarget)); setApUSD(e.target.value === '' ? '' : Number(e.target.value)) }} />
                  </div>
                  {Number(apUSD) > 0 && (
                    <div style={{ fontSize:'0.68rem', color:'var(--c-gris)', marginTop:2 }}>
                      ≈ ₡{(Number(apUSD) * tc).toLocaleString('es-CR')} al TC {tc}
                    </div>
                  )}
                </div>
              </div>

              <button
                className="cd-btn-green"
                onClick={confirmarApertura}
                disabled={saving || !apCajero || fondoLeido !== apFecha}
              >
                {saving ? 'Abriendo…' : fondoLeido !== apFecha ? 'Cargando…' : `✓ CONFIRMAR APERTURA DEL ${fechaCorta(apFecha).toUpperCase()}`}
              </button>
            </>
          )}
        </div>
        {avisoApertura === 'ayer' && apFecha === reloj.hoy && (
          <AvisoFechaPendiente accion="abrir" fecha={apFecha} pendiente={reloj.ayer} sinCaja
            onCerrar={() => setAvisoApertura(null)}
            onVolver={() => { setAvisoApertura(null); elegirDia(reloj.ayer) }}
            onSeguir={() => { confirmados.current.add('ayer'); confirmarApertura() }} />
        )}
        {avisoApertura === 'viejo' && diaPendiente && apFecha && (
          <AvisoFechaPendiente accion="abrir" fecha={apFecha} pendiente={diaPendiente}
            onVolver={() => { setAvisoApertura(null); onIrACierre?.(diaPendiente) }}
            onSeguir={() => { confirmados.current.add('viejo'); confirmarApertura() }} />
        )}
      </div>
    )
  }

  // ────────────────────────────────────────────────────────
  // ── TURNO VIEW ────────────────────────────────────────
  // ────────────────────────────────────────────────────────
  return (
    <div className="cd-wrap">

      {/* Status bar */}
      <div className="cd-status-bar">
        <div className="cd-status-left">
          <div className="cd-status-title">Caja Diaria</div>
          <div className="cd-status-sub">
            {openSession.cajero_name} · {openSession.shift_type} · {openSession.session_date}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
          {canManage && (
            <button onClick={descartarTurno} title="Descartar turno (error de fecha) y empezar de 0"
              style={{ background: 'none', border: '1px solid var(--c-laca-borde)', color: 'var(--c-laca)', borderRadius: 4, padding: '4px 10px', fontSize: '0.74rem', cursor: 'pointer' }}>
              ↩ Descartar turno
            </button>
          )}
          <span className="cd-badge-open">Turno activo</span>
        </div>
      </div>

      {ayerSinCaja && (
        <AvisoAyerSinCaja ayer={reloj.ayer} estado={estadoCajaHoy} ocupado={descartandoHoy}
          onDescartar={() => { void descartarHoyVacia() }} onRevisar={() => setVueltaRevision(v => v + 1)} />
      )}

      {openSession.session_date !== reloj.hoy && (
        <div className="cd-warn" data-testid="caja-de-otro-dia" style={{ margin: '0.75rem 0' }}>
          ⚠ Estás en la Caja Diaria del <strong>{diaConNombre(openSession.session_date)}</strong>, no en la de hoy. Todo lo que cargues acá (pagos, ingresos y propinas) cuenta para ese día. Los pagos de hoy van en la caja de hoy: primero cerrá esta.
        </div>
      )}

      {/* Top cards */}
      <div className="cd-top-cards">
        <div className="cd-top-card green">
          <div className="cd-tc-label">Caja Diaria — fondo</div>
          <div className="cd-tc-val">{fi(initProvCRC)}</div>
          {initUSD > 0 && <div className="cd-tc-usd">{fd(initUSD)}</div>}
          <div className="cd-tc-sub">para pago de proveedores</div>
        </div>
        <div className="cd-top-card gold">
          <div className="cd-tc-label">Gastado efectivo</div>
          <div className="cd-tc-val" style={{ color: gastadoEfTotal > 0 ? 'var(--c-oro-texto)' : 'var(--c-gris-claro)' }}>{fi(gastadoEfTotal)}</div>
          <div className="cd-tc-sub">proveedores + otros egresos</div>
        </div>
        <div className="cd-top-card red">
          <div className="cd-tc-label">Disponible</div>
          <div className="cd-tc-val" style={{ color: cajaDeberia < 0 ? 'var(--c-laca)' : cajaDeberia < 10000 ? 'var(--c-oro-texto)' : 'var(--c-gris)' }}>
            {fi(cajaDeberia)}
          </div>
          <div className="cd-tc-sub">{cajaDeberia < 0 ? '⚠ déficit en caja' : 'restante en caja'}</div>
        </div>
      </div>
      {/* (24-nov) Pozo único: pasar plata de la Caja Fuerte a la Caja Diaria NO se registra (no es un movimiento).
          Solo texto; el cálculo de `cajaDeberia` no cambia. Aviso del estándar (#349), tono atención. */}
      {cajaDeberia < 0 && (
        <Aviso tipo="atencion" titulo="Déficit en caja.">
          Si lo completaste con plata de Caja Fuerte, no registres nada: cerrá con lo que hay en la caja.
        </Aviso>
      )}
      {/* (hallazgo 252) Cambio de pago a medias: el nuevo está guardado y el anterior todavía no se borró. */}
      {cambiosAbiertos.length > 0 && (
        <Aviso tipo="error" titulo="Cambio de pago sin terminar.">
          El pago nuevo ya está guardado y el anterior todavía no se borró. En esta pantalla se cuenta una sola vez;
          terminalo antes de cerrar la caja.{' '}
          {cambiosAbiertos.map(r => (
            <button key={r.viejo} type="button" className="tips-btn-ghost" disabled={terminando}
              onClick={() => terminarCambio(r)}>
              {terminando ? 'Terminando…' : 'Terminar el cambio'}
            </button>
          ))}
        </Aviso>
      )}
      {avisoResuelto != null && avisoResuelto === sessionId && <AvisoCambioTerminado />}

      {/* F4.3a — "➕ Agregar" único: asistente manual (captura + clasificación advisory + matriz RN-3).
          Additivo: los botones por sección (pago/ingreso/egreso) siguen abajo hasta F4.3c. */}
      {canManage && (
        <button className="cd-btn-green" style={{ width: '100%', marginBottom: '0.75rem', padding: '0.7rem' }}
          onClick={() => setAgregarOpen(true)}>
          ➕ Agregar factura / movimiento
        </button>
      )}

      {/* Check de proveedores (mediodía) — visto, NO cierra la caja */}
      <div className="cd-section" style={{ marginBottom: '0.75rem' }}>
        <div className="cd-section-head" style={{ padding: '0.5rem 0.75rem' }}>
          <div className="cd-section-icon">✅</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="cd-section-title" style={{ fontSize: '0.85rem' }}>Check de proveedores (mediodía)</div>
            <div className="cd-section-sub" style={{ fontSize: '0.66rem' }}>
              {openSession.midday_check_at
                ? `✓ Revisado ${new Date(openSession.midday_check_at).toLocaleString('es-CR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}${openSession.midday_check_by === profile?.id ? ` · ${profile?.full_name}` : ''}`
                : 'Sin revisar — el gerente AM da el visto (no cierra la caja)'}
            </div>
          </div>
          {canManage && (
            <button className="cd-section-add" onClick={handleMiddayCheck} disabled={checking}>
              {checking ? '…' : openSession.midday_check_at ? 'Re-revisar' : 'Dar visto'}
            </button>
          )}
        </div>
      </div>

      {/* Ingresos adicionales (compacto, arriba) */}
      <div className="cd-section" style={{ maxWidth: 460 }}>
        <div className="cd-section-head" style={{ padding: '0.5rem 0.75rem' }}>
          <div className="cd-section-icon">💵</div>
          <div>
            <div className="cd-section-title" style={{ fontSize: '0.85rem' }}>Ingresos adicionales</div>
            <div className="cd-section-sub" style={{ fontSize: '0.66rem' }}>Aceite, otros ingresos en efectivo</div>
          </div>
        </div>
        {displayIngresos.length > 0 && (
          <div className="cd-section-body">
            {displayIngresos.map(i => (
              <div key={i.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', padding: '0.4rem 0.5rem', borderBottom: '1px solid var(--c-linea)' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: '0.82rem' }}>
                    {Number(i.crc) > 0 && fi(Number(i.crc))}
                    {Number(i.usd) > 0 && <span style={{ color: 'var(--c-azul)' }}>{Number(i.crc) > 0 ? ' · ' : ''}${Number(i.usd)}</span>}
                  </div>
                  <div style={{ fontSize: '0.66rem', color: 'var(--c-tinta)' }}>{i.nota || 'Ingreso adicional'}</div>
                </div>
                {canManage && (
                  <button onClick={() => removeIngreso(i.id)} title="Quitar"
                    style={{ background: 'none', border: '1px solid var(--c-laca-borde)', color: 'var(--c-laca)', borderRadius: 3, padding: '2px 8px', fontSize: '0.8rem', cursor: 'pointer', lineHeight: 1 }}>×</button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Pagos a proveedores */}
      <div className="cd-section">
        <div className="cd-section-head">
          <div className="cd-section-icon">🏪</div>
          <div>
            <div className="cd-section-title">Pagos a proveedores</div>
            <div className="cd-section-sub">
              {displayPagos.filter(p => p.supplier_id).length === 0
                ? 'Sin pagos registrados'
                : `${displayPagos.filter(p => p.supplier_id).length} registrado${displayPagos.filter(p => p.supplier_id).length !== 1 ? 's' : ''} · efectivo: ${fi(pagosEf)}`
              }
            </div>
          </div>
        </div>
        <div className="cd-section-body">
          {displayPagos.length === 0 && <div className="cd-empty-row">ℹ Sin pagos registrados</div>}
          {displayPagos.map(p => (
            <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', padding: '0.55rem 0.5rem', borderBottom: '1px solid var(--c-linea)' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: '0.85rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.supplier_name || 'Proveedor'}</div>
                <div style={{ fontSize: '0.68rem', color: 'var(--c-tinta)' }}>
                  {p.method === 'Efectivo' ? '💵 Efectivo' : p.method === 'Transferencia' ? '🏦 Transferencia' : p.method === 'SINPE' ? '📲 SINPE' : `₿ ${p.method}`}
                  {p.reference ? ` · ${p.reference}` : ''}
                  {` · ${new Date(p.at).toLocaleTimeString('es-CR', { hour: '2-digit', minute: '2-digit' })}`}
                  {p.method === 'Transferencia' && <span style={{ color: 'var(--c-oro-texto)' }}> · pendiente · no descuenta efectivo</span>}
                  {p.method !== 'Efectivo' && p.method !== 'Transferencia' && <span style={{ color: 'var(--c-teal)' }}> · banco</span>}
                  {p.readonly && <span style={{ color: 'var(--c-oro-texto)' }}> · desde Bandeja (se gestiona en Pendientes)</span>}
                  {!p.persistedId && <span style={{ color: 'var(--c-laca)' }}> · sin guardar</span>}
                  {p.pending && <span style={{ color: 'var(--c-oro-texto)', fontWeight: 700 }}> · ⏳ por sincronizar</span>}
                  {/* T3-B: pago de mercadería guardado SIN factura enlazada (documents) NI fotos adjuntas
                      → nota para control del manager. Mismo color que "falta factura" (FacturaVerify). */}
                  {docsLoaded && p.persistedId && p.attachments.length === 0 && !linkedDocMovs.has(p.persistedId) && (
                    <span style={{ color: 'var(--c-oro-texto)', fontWeight: 700 }}> · ⚠ sin foto</span>
                  )}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', whiteSpace: 'nowrap' }}>
                {p.attachments.length > 0 && <FacturaThumbs paths={p.attachments} />}
                <span style={{ fontWeight: 700, fontFamily: 'var(--font-serif)' }}>{fi(Number(p.amount_crc) || 0)}</span>
                {canManage && !p.readonly && (
                  <>
                    <button onClick={() => openEditPago(p)} title="Editar"
                      style={{ background: 'none', border: '1px solid var(--c-linea)', color: 'var(--c-tinta)', borderRadius: 3, padding: '2px 7px', fontSize: '0.72rem', cursor: 'pointer' }}>✏</button>
                    <button onClick={() => removePago(p.id)} title="Eliminar"
                      style={{ background: 'none', border: '1px solid var(--c-laca-borde)', color: 'var(--c-laca)', borderRadius: 3, padding: '2px 8px', fontSize: '0.8rem', cursor: 'pointer', lineHeight: 1 }}>×</button>
                  </>
                )}
              </div>
            </div>
          ))}
          {displayPagos.filter(p => p.supplier_id).length > 0 && (
            <div className="cd-pagos-total">
              <span className="cd-tc-label">Pagado en efectivo</span>
              <span className="cd-total-val">{fi(pagosEf)}</span>
            </div>
          )}
          {pagosTr > 0 && (
            <div className="cd-pend-bar">
              <span>🕐</span>
              <div>Pagos por transferencia (pendientes): <strong>{pagosTrList.length}</strong> por <strong>{fi(pagosTr)}</strong> — no descuentan efectivo (se confirman en Pendientes)</div>
            </div>
          )}
          {pagosElec > 0 && (
            <div className="cd-pend-bar">
              <span>📲</span>
              <div><strong>{fi(pagosElec)}</strong> electrónico (SINPE/Bitcoin) — pagado desde el Banco, no toca la caja</div>
            </div>
          )}
        </div>
      </div>

      {/* Pagos operativos del turno (delivery, operativo, salario) */}
      <div className="cd-section">
        <div className="cd-section-head">
          <div className="cd-section-icon">🛵</div>
          <div>
            <div className="cd-section-title">Pagos operativos</div>
            <div className="cd-section-sub">Delivery, operativo, salario en efectivo — salen de la Caja Diaria</div>
          </div>
        </div>
        <div className="cd-section-body">
          {otrosEgresosList.length === 0 && <div className="cd-empty-row">ℹ Sin otros egresos registrados</div>}
          {otrosEgresosList.map(m => (
            <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', padding: '0.55rem 0.5rem', borderBottom: '1px solid var(--c-linea)' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: '0.85rem' }}>{m.subcategory || m.description}</div>
                <div style={{ fontSize: '0.68rem', color: 'var(--c-tinta)' }}>
                  {m.method === 'Efectivo' ? '💵 Efectivo' : '🏦 Transferencia'}
                  {m.description && m.description !== m.subcategory ? ` · ${m.description}` : ''}
                  {m.status === 'pendiente' && <span style={{ color: 'var(--c-oro-texto)' }}> · pendiente</span>}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', whiteSpace: 'nowrap' }}>
                <span style={{ fontWeight: 700, color: 'var(--c-laca)' }}>{fi(m.amount_crc)}</span>
                {canManage && (
                  <button onClick={() => removeEgreso(m.id)} title="Eliminar"
                    style={{ background: 'none', border: '1px solid var(--c-laca-borde)', color: 'var(--c-laca)', borderRadius: 3, padding: '2px 8px', fontSize: '0.8rem', cursor: 'pointer', lineHeight: 1 }}>×</button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Propinas por pagar (Bug C) — plegada por defecto: el encabezado ya dice cuántas y cuánto,
          y el turno no necesita verlas abiertas todo el día. Estado en memoria (sin storage). */}
      {propinasPorPagar.length > 0 && (
        <div className="cd-section">
          <button type="button" className="cd-section-head" aria-expanded={propinasOpen}
            onClick={() => setPropinasOpen(o => !o)}
            style={{ width: '100%', font: 'inherit', textAlign: 'left', cursor: 'pointer', border: 'none', borderBottom: propinasOpen ? '1px solid var(--c-linea)' : 'none' }}>
            <div className="cd-section-icon">🎁</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="cd-section-title">
                Propinas por pagar · {propinasPorPagar.length} · {fi(propinasPorPagarTotal)}
              </div>
              <div className="cd-section-sub">Cerradas en Propinas — pagá ahora o dejá pendiente (como un proveedor)</div>
            </div>
            <span style={{ color: 'var(--c-gris)', fontSize: '0.8rem' }}>{propinasOpen ? '▼' : '▶'}</span>
          </button>
          {propinasOpen && (
          <div className="cd-section-body">
            {propinasPorPagar.map(p => (
              <div key={p.session_id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', padding: '0.55rem 0.5rem', borderBottom: '1px solid var(--c-linea)' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: '0.85rem' }}>Propinas {shiftLabel(p.shift_type)} · {formatDate(p.session_date)}</div>
                  <div style={{ fontSize: '0.68rem', color: 'var(--c-tinta)' }}>{fi(p.total_electronico_crc)} electrónico a entregar</div>
                </div>
                {canManage && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', whiteSpace: 'nowrap' }}>
                    <span style={{ fontWeight: 700, color: 'var(--c-laca)', marginRight: '0.25rem' }}>{fi(p.total_electronico_crc)}</span>
                    <button onClick={() => pagarPropina(p, 'aprobado')} disabled={payingProp === p.session_id} title="Registrar el pago ahora"
                      style={{ background: 'var(--c-tinta)', border: 'none', color: 'var(--c-fondo)', borderRadius: 3, padding: '4px 10px', fontSize: '0.72rem', cursor: payingProp === p.session_id ? 'wait' : 'pointer', opacity: payingProp === p.session_id ? 0.5 : 1 }}>
                      {payingProp === p.session_id ? 'Guardando…' : 'Pagar ahora'}</button>
                    <button onClick={() => pagarPropina(p, 'pendiente')} disabled={payingProp === p.session_id} title="Dejar pendiente (se paga después, como un proveedor)"
                      style={{ background: 'none', border: '1px solid var(--c-oro-texto)', color: 'var(--c-oro-texto)', borderRadius: 3, padding: '4px 8px', fontSize: '0.72rem', cursor: payingProp === p.session_id ? 'wait' : 'pointer', opacity: payingProp === p.session_id ? 0.5 : 1 }}>Dejar pendiente</button>
                  </div>
                )}
              </div>
            ))}
          </div>
          )}
        </div>
      )}

      {propinasPosteriores > 0 && (
        <div data-testid="propinas-posteriores" style={{ fontSize: '0.8rem', color: 'var(--c-gris)', margin: '0.5rem 0' }}>
          Hay {propinasPosteriores === 1 ? 'un turno' : `${propinasPosteriores} turnos`} de propinas de un día posterior al de esta caja: se {propinasPosteriores === 1 ? 'paga' : 'pagan'} en la caja de su día.
        </div>
      )}

      {/* Cierre de la Caja Diaria de proveedores (paso propio, EOD) */}
      {canClose && view !== 'cierre' && (
        <div id="cerrar-caja-diaria" className="cd-section" style={{ borderColor: 'var(--c-azul)', borderWidth: 2 }}>
          <div className="cd-section-head" style={{ background: 'var(--c-panel)', borderBottomColor: 'var(--c-linea)' }}>
            <div className="cd-section-icon" style={{ background: 'var(--c-linea)' }}>🔒</div>
            <div>
              <div className="cd-section-title" style={{ color: 'var(--c-azul)' }}>Cerrar Caja Diaria de proveedores</div>
              <div className="cd-section-sub" style={{ color: 'var(--c-azul)' }}>Una vez al final del día (obligatorio aunque esté en cero) · solo el encargado</div>
            </div>
            <span className="cd-badge-manager">Manager</span>
          </div>
          <div className="cd-section-body">
            <div className="cd-grid2">
              <div className="tips-field">
                <div className="tips-field-label">Efectivo al cierre ₡</div>
                <div className="cd-monto-wrap">
                  <span className="cd-prefix">₡</span>
                  <input type="number" className="cd-monto-input" aria-label="Efectivo al cierre ₡" value={cierreCRC} min={0}
                    placeholder="0" onInput={e => setCierreCRCMalo(marcaIlegible(e.currentTarget))}
                    onChange={e => { setCierreCRCMalo(marcaIlegible(e.currentTarget)); setCierreCRC(e.target.value === '' ? '' : Number(e.target.value)) }} />
                </div>
              </div>
              <div className="tips-field">
                <div className="tips-field-label">Efectivo al cierre $</div>
                <div className="cd-monto-wrap usd">
                  <span className="cd-prefix">$</span>
                  <input type="number" className="cd-monto-input" aria-label="Efectivo al cierre $" value={cierreUSD} min={0}
                    placeholder="0" onInput={e => setCierreUSDMalo(marcaIlegible(e.currentTarget))}
                    onChange={e => { setCierreUSDMalo(marcaIlegible(e.currentTarget)); setCierreUSD(e.target.value === '' ? '' : Number(e.target.value)) }} />
                </div>
              </div>
            </div>

            {/* Verificación — Caja Diaria */}
            <div className="cd-verificacion">
              <div className="cd-verif-header">Verificación — Caja Diaria</div>
              <div className="cd-verif-row">
                <span>Fondo inicial{ingresosTotal > 0 ? ' + ingresos' : ''}</span>
                <strong>{fi(totalAsig)}</strong>
              </div>
              {provGastadoEf > 0 && (
                <div className="cd-verif-row">
                  <span>− Pagos a proveedores (efectivo)</span>
                  <strong style={{ color: 'var(--c-laca)' }}>− {fi(provGastadoEf)}</strong>
                </div>
              )}
              {otrosEgresosEf > 0 && (
                <div className="cd-verif-row">
                  <span>− Otros egresos efectivo</span>
                  <strong style={{ color: 'var(--c-laca)' }}>− {fi(otrosEgresosEf)}</strong>
                </div>
              )}
              <div className="cd-verif-row">
                <span>Debería quedar en la Caja Diaria</span>
                <strong>{fi(cajaDeberia)}</strong>
              </div>
              <div style={{ fontSize: '0.68rem', color: 'var(--c-gris)', marginTop: 4 }}>
                ℹ La registradora la maneja el PoS — acá solo se cuenta la caja de proveedores.
              </div>
            </div>

            {cierreIlegible && (
              <div className="cd-cierre-resultado fail" role="alert">
                <span>⚠</span>
                <span>El efectivo contado no es un número: corregilo (o borralo) antes de cerrar.</span>
              </div>
            )}
            {cierreVal > 0 && (
              <div className={`cd-cierre-resultado ${cuadra ? 'ok' : 'fail'}`}>
                <span>{cuadra ? '✓' : '⚠'}</span>
                <span>{cuadra
                  ? 'Cuadra correctamente'
                  : `Diferencia: ${fi(Math.abs(diferencia!))}${diferencia! > 0 ? ' de más' : ' faltante'}`
                }</span>
              </div>
            )}

            <div className="tips-field" style={{ marginTop: '1rem' }}>
              <div className="tips-field-label">Notas del turno</div>
              <input type="text" className="tips-input-dark" value={cierreNotas}
                placeholder="Observaciones, incidentes..."
                onChange={e => setCierreNotas(e.target.value)} />
            </div>

            <button className="cd-btn-primary" style={{ marginTop: '1rem', width: '100%', justifyContent: 'center' }}
              onClick={() => { const errCont = errorCierreCuadros(); if (errCont) { onError(errCont); return } setShowResumen(true) }}>
              👁 VER RESUMEN Y CONFIRMAR CIERRE
            </button>
          </div>
        </div>
      )}

      {!canClose && (
        <div className="cd-locked">
          <span>🔒</span>
          <span>El cierre lo realiza el encargado al finalizar el turno</span>
        </div>
      )}

      {/* Resumen modal before confirm */}
      {showResumen && openSession && (
        <div className="cd-modal-overlay" onClick={() => setShowResumen(false)}>
          <div className="cd-modal" onClick={e => e.stopPropagation()}>
            <div className="cd-modal-title">Resumen del Turno</div>
            <div className="cd-modal-meta">
              {openSession.cajero_name} · {openSession.shift_type} · {openSession.session_date}
            </div>

            <div className="cd-resumen-block">
              <div className="cd-resumen-row">
                <span>Caja Diaria inicial</span>
                <strong>{fi(initProvCRC)}{initUSD ? ' / ' + fd(initUSD) : ''}</strong>
              </div>
              {ingresosTotal > 0 && (
                <div className="cd-resumen-row">
                  <span>Ingresos adicionales</span>
                  <strong style={{ color: 'var(--c-oro-texto)' }}>+ {fi(ingresosTotal)}</strong>
                </div>
              )}
              <div className="cd-resumen-row total">
                <span>Total asignado</span>
                <strong>{fi(totalAsig)}</strong>
              </div>
            </div>

            <div className="cd-resumen-block">
              {displayPagos.filter(p => p.supplier_id).map(p => (
                <div key={p.id} className="cd-resumen-pago">
                  <div>
                    <span>{p.supplier_name || '—'}</span>
                    <span className={`cd-method-badge ${p.method === 'Efectivo' ? 'ef' : 'tr'}`}>{p.method}</span>
                  </div>
                  <span>{fi(Number(p.amount_crc) || 0)}</span>
                </div>
              ))}
              {/* Subtotal de proveedores: de las filas de arriba solo las de Efectivo bajan la
                  caja (las de Transferencia/SINPE salen del Banco). Se muestra la MISMA cifra que
                  resta `cajaDeberia` para que el desglose cierre contra el "debería". */}
              {provGastadoEf > 0 && (
                <div className="cd-resumen-row">
                  <span>− Pagos a proveedores (efectivo)</span>
                  <strong style={{ color: 'var(--c-laca)' }}>− {fi(provGastadoEf)}</strong>
                </div>
              )}
              {/* Otros egresos en EFECTIVO de la Caja Diaria — propinas pagadas desde la caja,
                  delivery, operativo, salario. Sin estas filas el "debería" no se podía
                  reconstruir: el modal listaba solo proveedores y el resto desaparecía. */}
              {otrosEgresosEfList.map(m => (
                <div key={m.id} className="cd-resumen-pago">
                  <div>
                    <span>{m.subcategory || m.description || 'Egreso'}</span>
                    <span className="cd-method-badge ef">Efectivo</span>
                  </div>
                  <span>{fi(m.amount_crc)}</span>
                </div>
              ))}
              {otrosEgresosEf > 0 && (
                <div className="cd-resumen-row">
                  <span>− Otros egresos (efectivo)</span>
                  <strong style={{ color: 'var(--c-laca)' }}>− {fi(otrosEgresosEf)}</strong>
                </div>
              )}
              <div className="cd-resumen-row">
                <span>Efectivo que debería quedar (Caja Diaria)</span>
                <strong style={{ color: 'var(--c-musgo)' }}>{fi(cajaDeberia)}</strong>
              </div>
            </div>

            {cierreVal > 0 && (
              <div className={`cd-cierre-resultado ${cuadra ? 'ok' : 'fail'}`} style={{ marginBottom: '1rem' }}>
                <span>Efectivo real al cierre: <strong>{fi(cierreVal)}</strong></span>
                <span>{cuadra ? '✓ Cuadra' : `⚠ Dif: ${fi(Math.abs(diferencia!))}`}</span>
              </div>
            )}

            <div className="cd-modal-note">
              Los pagos en efectivo quedan como Pagados. Las transferencias quedan como Pendientes hasta confirmar.
            </div>
            <div className="cd-modal-actions">
              <button className="tips-btn-ghost" onClick={() => setShowResumen(false)}>Volver a editar</button>
              <button className="cd-btn-green" onClick={handleCierre} disabled={saving}>
                {saving ? 'Cerrando…' : '✓ Confirmar y cerrar turno'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: agregar / editar pago a proveedor */}
      {agregarOpen && openSession && profile && (
        <AgregarAsistente
          openSession={openSession}
          suppliers={suppliers}
          movimientos={[...sessionMovements, ...allMovements]}
          sessions={sessions}
          role={profile.role}
          createdBy={profile.id}
          tc={tc}
          // (13-nov, caso B) onCreated NO cierra: el asistente llama onClose solo; con un aviso post-pago queda abierto
          // en «listo» hasta que la cajera toque «Cerrar». Los avisos se ven dentro del modal (no van a onError).
          onCreated={mov => { onMovAdded(mov); recargarDocs() }}
          // (D12) Si el asistente aprendió un alias de proveedor, la lista se recarga al cerrar (no antes: recargar
          // pinta la pantalla de carga y desmontaría el asistente a mitad de una foto con varias facturas).
          onProveedoresCambiaron={() => { aliasAprendidoRef.current = true }}
          onClose={() => {
            setAgregarOpen(false)
            if (aliasAprendidoRef.current) { aliasAprendidoRef.current = false; onRefresh() }
          }}
        />
      )}

      {pagoModal && (
        <div className="cd-modal-overlay" onClick={() => setPagoModal(false)}>
          <div className="cd-modal" onClick={e => e.stopPropagation()}>
            <div className="cd-modal-title">{editId ? 'Editar pago' : 'Agregar pago a proveedor'}</div>

            <div className="tips-field" style={{ marginTop: '0.5rem', position: 'relative' }}>
              <div className="tips-field-label">Proveedor</div>
              <input type="text" className="tips-input-dark" style={{ width: '100%' }}
                placeholder="Escribí para buscar proveedor…"
                value={supSearch}
                onChange={e => { setSupSearch(e.target.value); setDraftSup(''); setSupOpen(true) }}
                onFocus={() => setSupOpen(true)}
                onBlur={() => setTimeout(() => setSupOpen(false), 150)} />
              {supOpen && (() => {
                const matches = suppliers.filter(s => s.is_active && s.name.toLowerCase().includes(supSearch.toLowerCase()))
                return (
                  <div className="cd-sup-dropdown" style={{ maxHeight: 260, overflowY: 'auto' }}>
                    {matches.length === 0 && <div className="cd-sup-empty">Sin coincidencias</div>}
                    {matches.map(s => (
                      <div key={s.id} className="cd-sup-option"
                        onMouseDown={() => {
                          setDraftSup(s.id); setSupSearch(s.name); setSupOpen(false)
                          // Prefill con la preferencia del proveedor; SINPE/Bitcoin ya no son
                          // opciones de pago a proveedor → defaultean a Transferencia.
                          if (!editId && s.metodo_pago) setDraftMethod(s.metodo_pago === 'Efectivo' ? 'Efectivo' : 'Transferencia')
                        }}>
                        {s.name}{s.category && <span className="cd-sup-cat"> · {s.category}</span>}
                        {s.metodo_pago && s.metodo_pago !== 'Efectivo' && <span className="cd-sup-cat"> · {s.metodo_pago}{s.moneda === 'USD' ? ' · USD' : ''}</span>}
                      </div>
                    ))}
                  </div>
                )
              })()}
            </div>

            {/* Alta rápida de proveedor (sin salir de la caja): el alta compartida de Proveedores PR 3 */}
            <div style={{ marginTop: '0.5rem' }}>
              {!addSupOpen ? (
                <button type="button" onClick={() => { setAvisoAltaSup(null); setAddSupOpen(true) }}
                  style={{ background: 'none', border: '1px dashed var(--c-linea)', color: 'var(--c-tinta)', borderRadius: 3, padding: '5px 10px', fontSize: '0.74rem', cursor: 'pointer' }}>
                  + Proveedor nuevo
                </button>
              ) : (
                <AltaProveedor rol={profile?.role} textoInicial={supSearch.trim()} nombreSugerido={supSearch.trim()}
                  valoresIniciales={{ categoria: 'Otros', metodoPago: 'Transferencia', moneda: 'CRC' }}
                  onCancelar={() => setAddSupOpen(false)}
                  onListo={p => {
                    setDraftSup(p.supplierId); setSupSearch(p.nombre); setSupOpen(false)
                    setAddSupOpen(false); setAvisoAltaSup(p.aviso)
                    onRefresh()  // recargar la lista de proveedores en el padre
                  }} />
              )}
              {avisoAltaSup && <div role="status" style={{ fontSize: '0.7rem', color: 'var(--c-musgo)', marginTop: 4 }}>✓ {avisoAltaSup}</div>}
            </div>

            <div className="cd-grid2" style={{ marginTop: '0.75rem' }}>
              <div className="tips-field">
                <div className="tips-field-label">Monto ₡ colones</div>
                <div className="cd-monto-wrap">
                  <span className="cd-prefix">₡</span>
                  <input type="number" className="cd-monto-input" aria-label="Monto ₡ del pago" ref={draftCrcRef} value={draftCRC} placeholder="0" min={0} step="any" autoFocus
                    onChange={e => setDraftCRC(e.target.value === '' ? '' : Number(e.target.value))} />
                </div>
              </div>
              <div className="tips-field">
                <div className="tips-field-label">Monto $ dólares</div>
                <div className="cd-monto-wrap usd">
                  <span className="cd-prefix">$</span>
                  <input type="number" className="cd-monto-input" aria-label="Monto $ del pago" ref={draftUsdRef} value={draftUSD} placeholder="0" min={0} step="any"
                    onChange={e => setDraftUSD(e.target.value === '' ? '' : Number(e.target.value))} />
                </div>
              </div>
            </div>

            <div className="tips-field" style={{ marginTop: '0.75rem' }}>
              <div className="tips-field-label">Método de pago</div>
              <div className="cd-metodo-tabs">
                {METODOS_PAGO_PROVEEDOR.map(m => (
                  <div key={m} className={`cd-metodo-tab ${m === 'Efectivo' ? 'ef' : 'tr'} ${draftMethod === m ? 'active' : ''}`}
                    onClick={() => setDraftMethod(m)}>{m === 'Efectivo' ? '💵' : '🏦'} {m}</div>
                ))}
              </div>
              {draftMethod === 'Transferencia' && <div className="cd-method-info pend">→ Transferencia — queda como pendiente hasta confirmar · sale del Banco</div>}
              <div style={{ fontSize: '0.68rem', color: 'var(--c-tinta)', marginTop: 4 }}>
                Caja origen: <strong>{draftMethod === 'Efectivo' ? 'Caja Proveedores' : 'Banco'}</strong>
              </div>
            </div>

            <div className="tips-field" style={{ marginTop: '0.75rem' }}>
              <div className="tips-field-label">Nota / Nº Factura</div>
              <input type="text" className="tips-input-dark" value={draftRef} placeholder="Nº factura, descripción del pago..."
                onChange={e => setDraftRef(e.target.value)} />
            </div>

            {/* Fotos de la factura — en móvil abre la cámara directo (capture).
                Quedan guardadas en el bucket 'facturas' y vinculadas al pago (mig 026). */}
            <div className="tips-field" style={{ marginTop: '0.75rem' }}>
              <div className="tips-field-label">Fotos de la factura</div>
              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                border: '2px dashed var(--c-linea)', borderRadius: 6, padding: '0.8rem',
                cursor: 'pointer', fontSize: '0.9rem', fontWeight: 700, color: 'var(--c-tinta)' }}>
                📷 Sacar foto / agregar imagen
                <input type="file" accept="image/*" capture="environment" multiple
                  style={{ display: 'none' }}
                  onChange={e => {
                    const files = Array.from(e.target.files ?? [])
                    if (files.length) setDraftFotos(prev => [...prev, ...files])
                    e.target.value = ''   // permite re-sacar la misma foto
                  }} />
              </label>
              {(draftFotosPrev.length > 0 || draftFotos.length > 0) && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8, alignItems: 'center' }}>
                  {draftFotosPrev.length > 0 && <FacturaThumbs paths={draftFotosPrev} size={52} />}
                  {draftFotosPrev.length > 0 && (
                    <button type="button" onClick={() => setDraftFotosPrev([])} title="Quitar las fotos ya guardadas de este pago"
                      style={{ background: 'none', border: '1px solid var(--c-laca-borde)', color: 'var(--c-laca)', borderRadius: 3, padding: '2px 7px', fontSize: '0.68rem', cursor: 'pointer' }}>
                      quitar guardadas
                    </button>
                  )}
                  {draftFotos.map((f, i) => (
                    <span key={i} style={{ position: 'relative', display: 'inline-block' }}>
                      <img src={fotoPreviews[i]} alt={f.name}
                        style={{ width: 52, height: 52, objectFit: 'cover', borderRadius: 4, border: '1px solid var(--c-linea)' }} />
                      <button type="button" onClick={() => setDraftFotos(prev => prev.filter((_, j) => j !== i))}
                        style={{ position: 'absolute', top: -6, right: -6, width: 18, height: 18, borderRadius: '50%',
                          background: 'var(--c-laca)', color: 'var(--c-fondo)', border: 'none', fontSize: '0.62rem', lineHeight: 1, cursor: 'pointer' }}>✕</button>
                    </span>
                  ))}
                </div>
              )}
              <div style={{ fontSize: '0.66rem', color: 'var(--c-gris)', marginTop: 4 }}>
                Se suben al confirmar el pago (necesitan conexión). Después se ven como miniatura en la lista — tap para verla completa.
              </div>
            </div>

            {avisoRepetido && avisoRepetido.length > 0 && (
              <div role="alertdialog" aria-label="¿Es repetido?" className="pago-repetido-aviso"
                style={{ marginTop: '1rem', padding: '0.75rem', borderRadius: 8, border: '1px solid var(--c-laca)', background: 'rgba(200, 60, 40, 0.08)' }}>
                <div style={{ fontWeight: 700, marginBottom: 4 }}>⚠ ¿Es repetido?</div>
                <div style={{ fontSize: '0.8rem', marginBottom: 6 }}>
                  {avisoRepetido.length === 1 ? 'Ya hay un pago igual hoy' : `Ya hay ${avisoRepetido.length} pagos iguales hoy`} (mismo proveedor y monto):
                </div>
                <ul style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '0.8rem' }}>
                  {avisoRepetido.map(m => (
                    <li key={m.id} data-testid="pago-igual">
                      {horaCR(m.created_at)} · ref. «{m.description || 'sin referencia'}» · {m.created_by === profile?.id ? 'cargado por vos' : 'cargado por otra persona'}
                      {m.status === 'pendiente' ? ' · pendiente' : ''}
                    </li>
                  ))}
                </ul>
                <div className="cd-modal-actions" style={{ marginTop: '0.6rem' }}>
                  <button className="tips-btn-ghost" onClick={() => setAvisoRepetido(null)}>Cancelar</button>
                  <button className="cd-btn-green" onClick={esOtroPago} disabled={movSaving}>Sí, es otro pago</button>
                </div>
              </div>
            )}

            <div className="cd-modal-actions" style={{ marginTop: '1rem' }} hidden={!!avisoRepetido}>
              <button className="tips-btn-ghost" onClick={() => setPagoModal(false)}>Cancelar</button>
              <button className="cd-btn-green" onClick={() => void confirmPago()} disabled={!draftSup || !Number(draftCRC) || movSaving}>
                {movSaving ? 'Guardando…' : editId ? '✓ Guardar cambios' : '✓ Confirmar pago'}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  )
}

// ── (PagoCard eliminado: el alta/edición de pagos ahora se hace por modal) ──

