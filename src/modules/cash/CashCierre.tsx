/**
 * CashCierre — Cierre del día en 2 fases
 * Port of renderCierreTurno from SATORI CAJA standalone
 *
 * Fase 1 — Mediodía: Ventas PoS ₡/$, propinas, otros egresos → se sella
 * Fase 2 — Noche   : ídem + conteo físico (separaciones) + verificación
 *
 * Separaciones:
 *   - Caja Diaria mañana (para el próximo turno)
 *   - Caja Registradora (vuelto)
 *   - Remanente CF (queda en Caja Fuerte)
 *
 * Verificación: compara "debería quedar" vs total contado.
 * Si diferencia > ₡500 → campo obligatorio tipo + motivo.
 */
import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { useAuth } from '../../shared/hooks/useAuth'
import { useManagerOverride } from '../../shared/ManagerOverride'
import type { CashCierreDia, CashSession, CashMovement } from '../../shared/types/database'
import { getCierresDia, getAllCashMovements, getCashSessions, getCashMovementById, terminarReemplazoPago, saveCierreParcial, cerrarDiaCompleto, deshacerCierreDia, discardDiaCompleto, previewDiaCompleto, createDayMovement, sendCierreEmail } from '../../shared/api/cash'
import { getCurrentRate } from '../../shared/api/exchangeRate'
import type { TipPayoutSummary } from '../../shared/api/tips'
import { fi, fd, todayStr, formatDate, saldoCajaFuerte } from './cashUtils'
import { ajusteTipoPorSigno } from './ajusteTipo'
import { estadoFases, ETIQUETA_MEDIODIA, ETIQUETA_NOCHE, textoDiferencia, resumenDiferencia, COLOR_TONO, CLASE_TONO, lineasAjuste, montoConSigno, tituloAjuste } from './textoDiferencia'
import { errorDeCuadros, marcaIlegible } from './cuadrosMonto'
import { textoConfirmacionBorrado, type PlanBorradoDia } from './borrarDia'
import { propinaEgresoFields, propinasPorPagarDe, propinasPagadasEnFecha } from './propinaPago'
import {
  basePozoParaCierre, deberiaPozo, diasPendientesDeCierre, esPostCorte,
  hayMontosNegativos, mensajeDiasPendientes, ventaSospechosaDeSerNeta,
} from './cierrePozo'
import { shiftLabel } from '../../shared/utils'
import { IconArrowBackUp, PROPS_ICONO } from '../../shared/ui/iconos'
import { avisoTipoCambio, errorTipoCambio, parseTipoCambio } from './tipoCambio'
import {
  TEMAS_RESUMEN, SIN_NOVEDADES, AVISO_RESUMEN_VACIO, resumenVacio, agregarTema, type TemaResumen,
  ETIQUETA_MOTIVO, PLACEHOLDER_MOTIVO, MOTIVO_MAX, PLACEHOLDER_RESUMEN, AVISO_RESUMEN_IGUAL_MOTIVO, resumenIgualMotivo,
} from './resumenDia'
import { useMovimientosSinReemplazados } from './useReemplazosAparato'
import { MSG_FASE2_CON_REEMPLAZO, MSG_PAR_INVALIDO, esParInvalido, NOTA_REEMPLAZO, mensajeNoTerminable, reemplazosDelDia, revisarCambioEnBase, soltarReemplazo, type ReemplazoPendiente } from './reemplazoPago'
import { Aviso } from '../../shared/ui/estandar'
import AvisoCambioTerminado from './AvisoCambioTerminado'
import AvisoFechaPendiente from './AvisoFechaPendiente'
import PropinaCorregidaCierre from './PropinaCorregidaCierre'
import { notaAjustado } from './ajustePropina'
import { REGISTRANDO, registrarPropina } from './registrarPropina'
import { CONFIRMAR_SIN_LEER, detalleSinLeer, NO_SE_LEYO, NO_SE_PAGO, usePropinasPorPagar } from './usePropinasPorPagar'
import { ErrorLectura } from '../../shared/ui/estandar'
import { claveConfirmacion, fechaCorta, fechaInicialCierre, pideConfirmarFecha, type EstadoPendiente } from './fechaPendiente'

const fi2 = (n: number | undefined) => fi(n ?? 0)

interface Props {
  onRefresh: () => void
  openSession?: CashSession | null
  fechaInicial?: string
  /** (28-nov) Día más viejo sin cierre completo del local; null = ninguno; undefined = todavía no se sabe. */
  diaPendiente?: string | null
  /** (28-nov) «Cerrar el turno ahora»: lleva a la Caja Diaria, al cierre del turno abierto (solo navegación). */
  onIrACerrarTurno?: () => void
  /**
   * (#390 I1/I2) Lectura de los cierres del local. 'cargando': «Cargando…», sin fecha y sin sellar. 'error': no se
   * sabe qué día falta cerrar → mensaje y «Reintentar», sin sellar con una fecha supuesta. Sin la prop: 'listo'.
   */
  estadoPendiente?: EstadoPendiente
  /** (28-nov, pedido del dueño) Avisa cada fecha de trabajo para que el módulo la guarde (URL) y sobreviva al remontado. */
  onFechaCambia?: (fecha: string) => void
  /** «Sí, es el <fecha>» ya dados en la sesión (claveConfirmacion) y cómo anotar uno nuevo: no se vuelve a preguntar. */
  confirmadas?: readonly string[]
  onConfirmarFecha?: (pendiente: string, fecha: string) => void
  /** (#390 ronda 5) Se trabajó en esta fecha (tocar un campo o un botón, sellar): renueva las 12 h de la marca. */
  onTrabajo?: () => void
}

function N(v: number | ''): number { return Number(v) || 0 }

// R31: nombres de los cuadros de monto como los ve el encargado (van en el aviso de cuadro ilegible).
const C_VM_CRC = 'Ventas mediodía ₡'
const C_VM_USD = 'Ventas mediodía $'
const C_VN_CRC = 'Ventas noche ₡'
const C_VN_USD = 'Ventas noche $'
const C_RETIRO = 'Retiro dueños → banco ₡'
// Filas del conteo físico (tabla de separaciones). FUENTE ÚNICA: la tabla se dibuja recorriendo esta lista y el nombre
// de cada cuadro (rótulo + moneda) sale de nombreConteo(), igual que en CUADROS_FASE2. Renombrar una fila cambia los
// dos a la vez: su cuadro ilegible sigue frenando el cierre (CashCierre.montoIlegible.test.tsx recorre los 9 cuadros).
// El orden importa: los valores de cada fila se toman por posición (valoresConteo, dentro del componente).
const FILAS_CONTEO = [
  { label: 'Caja Diaria mañana', sub: 'separación día siguiente', color: 'var(--c-musgo)' },
  { label: 'Caja Registradora',  sub: 'para vuelto mañana',       color: 'var(--c-gris)' },
  { label: 'Remanente CF',       sub: 'queda en Caja Fuerte',     color: '#8a5aa8' },
] as const
const nombreConteo = (label: string, moneda: '₡' | '$') => `${label} ${moneda}`
const CUADROS_FASE1 = [C_VM_CRC, C_VM_USD]
const CUADROS_FASE2 = [C_VN_CRC, C_VN_USD, C_RETIRO, ...FILAS_CONTEO.flatMap(f => [nombreConteo(f.label, '₡'), nombreConteo(f.label, '$')])]

// Cuadre USD del cierre — espeja la fórmula CRC (saldo base + mediodía + noche).
// En Caja Fuerte los dólares solo salen por retiro de socios o depósito a banco,
// así que el "debería" SIEMPRE incluye el saldo USD del ledger. Exportada para test.
export function calcDeberiaUSD(saldoBaseUsd: number, vmUsd: number, vnUsd: number): number {
  return saldoBaseUsd + vmUsd + vnUsd
}

// Gate del ajuste — Opción B FIRMADA por el dueño: el motivo es obligatorio si la diferencia
// en ₡ supera su tolerancia (₡500) O la de US$ supera la suya ($1, con datos USD presentes:
// difUsd viene null cuando no hay ni contado ni "debería" en dólares). Antes el gate era solo ₡.
// Mismas tolerancias que cuadra/cuadraUSD del componente — mantener en sync. Exportada para test.
export function cierreNecesitaAjuste(difCrc: number | null, difUsd: number | null): boolean {
  return (difCrc !== null && Math.abs(difCrc) >= 500) || (difUsd !== null && Math.abs(difUsd) >= 1)
}

// Gate de ventas en 0 (CAMBIO A). N() no distingue '' (vacío) de 0 (cero explícito), así que se
// mira el estado CRUDO de los campos ₡/$:
//   'vacio' → ambos campos sin cargar → BLOQUEA (hay que ingresar las ventas).
//   'cero'  → total del turno = 0 con algún 0 explícito → venta real de ₡0 → permite SOLO con confirmación.
//   'ok'    → algún monto > 0 → cierra normal.
// Exportada para test.
export function ventasGateEstado(crc: number | '', usd: number | ''): 'vacio' | 'cero' | 'ok' {
  if (crc === '' && usd === '') return 'vacio'
  if ((Number(crc) || 0) === 0 && (Number(usd) || 0) === 0) return 'cero'
  return 'ok'
}

// ¿Se puede cerrar la fase con estas ventas? Vacío nunca; cero solo si se confirmó; >0 siempre.
export function puedeCerrarVentas(crc: number | '', usd: number | '', confirmadoCero: boolean): boolean {
  const estado = ventasGateEstado(crc, usd)
  return estado === 'ok' || (estado === 'cero' && confirmadoCero)
}

/**
 * (#390 I1/I2) El Cierre del día recién se arma cuando se sabe el día pendiente del local: así no abre en «hoy» para
 * saltar después, ni se puede sellar con una fecha supuesta mientras carga o si los cierres no se pudieron leer.
 */
export default function CashCierre(props: Props) {
  const estado = props.estadoPendiente ?? 'listo'
  if (estado === 'error') return (
    <div className="cd-warn" role="alert" style={{ margin: '1rem 0' }}>
      <strong>No se pudieron leer los cierres del local</strong> (sin conexión o error). Sin eso no se sabe qué día falta
      cerrar, así que el Cierre del día no se abre con una fecha supuesta.
      <div style={{ marginTop: '0.5rem' }}>
        <button type="button" className="cd-btn-green" style={{ width: 'auto', padding: '0.45rem 0.9rem' }} onClick={props.onRefresh}>Reintentar</button>
      </div>
    </div>
  )
  if (estado === 'cargando') return <div style={{ padding:'2rem', textAlign:'center', color:'var(--c-gris)' }}>Cargando…</div>
  return <CierreDelDia {...props} />
}

function CierreDelDia({ onRefresh, openSession, fechaInicial, diaPendiente, onIrACerrarTurno, onFechaCambia, confirmadas, onConfirmarFecha, onTrabajo }: Props) {
  const { profile } = useAuth()
  const requireManager = useManagerOverride()
  const today       = todayStr()
  const turnoAbierto = !!openSession  // bloquea SOLO la Fase 2 (noche); la Fase 1 se sella igual

  const [cierres,  setCierres]  = useState<CashCierreDia[]>([])
  // TODOS los cierres (no solo los de `fecha`) — los necesita el guard de cadena post-corte.
  const [cierresTodos, setCierresTodos] = useState<CashCierreDia[]>([])
  const [loading,  setLoading]  = useState(true)
  const [saving,   setSaving]   = useState(false)
  const [error,    setError]    = useState<string | null>(null)
  const [msg,      setMsg]      = useState<string | null>(null)
  // Fecha inicial: la de trabajo (la que se venía usando, guardada por el módulo) o el día que se eligió en la alerta;
  // si no, el día más viejo sin cierre completo (incidente 27/28-nov: pasada la medianoche el calendario ya dice
  // «mañana»); si no hay ninguno, hoy (CR). Se monta recién con el pendiente sabido (ver CashCierre arriba).
  const [fecha,    setFecha]    = useState(() => fechaInicialCierre({ hoy: today, pedida: fechaInicial, pendiente: diaPendiente }))
  // (pedido del dueño) Cada fecha de trabajo se avisa al módulo: sellar, refrescar o volver no la cambian por «hoy».
  const onFechaCambiaRef = useRef(onFechaCambia)
  useEffect(() => { onFechaCambiaRef.current = onFechaCambia })
  useEffect(() => { onFechaCambiaRef.current?.(fecha) }, [fecha])
  // Aviso de fecha: elegir o sellar una fecha MÁS NUEVA que el día pendiente pide confirmar. «Sí» vale para ese par
  // (pendiente, fecha) durante la sesión, también después de un remontado (lo guarda el módulo).
  const fechaConfirmada = useRef<string | null>(null)
  const yaConfirmada = (f: string) => fechaConfirmada.current === f
    || (!!diaPendiente && !!confirmadas?.includes(claveConfirmacion(diaPendiente, f)))
  const [avisoFecha, setAvisoFecha] = useState<{ seguir: (() => void) | null } | null>(null)
  const elegirFecha = (f: string) => {
    setFecha(f)
    if (pideConfirmarFecha(f, diaPendiente) && !yaConfirmada(f)) setAvisoFecha({ seguir: null })
  }
  /** Corre `accion` (sellar) solo si la fecha está bien o ya se confirmó; si no, primero el aviso. */
  const conFechaConfirmada = (accion: () => void) => {
    if (pideConfirmarFecha(fecha, diaPendiente) && !yaConfirmada(fecha)) { setAvisoFecha({ seguir: accion }); return }
    accion()
  }
  // Id del intento de cierre (Fase 2) en curso: se reusa en los reintentos del MISMO cierre y se
  // descarta al confirmar bien o al cambiar de fecha (mig 071, idempotencia en la base).
  const cierreOpId = useRef<string | null>(null)
  useEffect(() => { cierreOpId.current = null }, [fecha])
  const [movsBase, setMovs]     = useState<CashMovement[]>([])   // ledger para saldoCajaFuerte
  // (hallazgo 252, ronda 2) Un cambio de pago sin terminar deja el viejo y el nuevo en la base: TODAS las cuentas de
  // esta pantalla (pozo, Caja Fuerte, propinas, guard de cadena) leen `movs` con el viejo fuera, misma regla que la
  // Caja Diaria (aplicarReemplazos). La Fase 1 sella ventas y propinas, que un pago a proveedor no toca: sigue
  // libre. La Noche (Fase 2) se frena mientras haya un cambio abierto (deja el ledger del día como base de mañana).
  // Ronda 3 (I1): cada cambio abierto se revisa contra la base (`estadosCambio`); si el viejo ya no existe, se suelta
  // solo y se recarga. El aviso de abajo trae «Terminar el cambio» / «Descartar el cambio» (antes solo estaba en la
  // Caja Diaria del turno abierto, y si otro aparato cerraba ese turno la Noche quedaba trabada sin salida).
  const { cuenta: movs, abiertos: cambiosAbiertos, estados: estadosCambio } =
    useMovimientosSinReemplazados(movsBase, { alResolver: () => { void loadCierres() } })
  const [sessions, setSessions] = useState<CashSession[]>([])    // para gatear: caja de proveedores cerrada
  // Frenan la Noche los cambios de este día o de uno ANTERIOR (el pozo es acumulado; ronda 4, Menor 1). Solo uno de
  // un día posterior no la frena.
  const cambiosDelDia = reemplazosDelDia(cambiosAbiertos, movsBase, sessions, fecha)

  // (#390 I1) Cada lectura tiene su número: si se cambió de fecha (o se volvió a leer) mientras otra estaba en vuelo,
  // la respuesta vieja se descarta. Antes la del 28 podía llegar última y dejar en el 27 las filas del 28.
  // Además lee SIEMPRE la fecha actual (no la de la vuelta en que se armó la función: un `alResolver` o un handler
  // viejo leería otro día), así la lectura más nueva es siempre la del día en pantalla.
  const cargaCierres = useRef(0)
  const fechaActual = useRef(fecha)
  useLayoutEffect(() => { fechaActual.current = fecha }, [fecha])
  const loadCierres = async () => {
    const id = ++cargaCierres.current
    const f = fechaActual.current
    setLoading(true)
    try {
      const [cs, todos, ms, ss] = await Promise.all([
        getCierresDia(f), getCierresDia(), getAllCashMovements(), getCashSessions(),
      ])
      if (id !== cargaCierres.current) return
      setCierres(cs)
      setCierresTodos(todos)
      setMovs(ms)
      setSessions(ss)
    } catch (e) {
      if (id !== cargaCierres.current) return
      setError(e instanceof Error ? e.message : 'Error')
    } finally {
      if (id === cargaCierres.current) setLoading(false)
    }
  }
  useEffect(() => { loadCierres() }, [fecha])

  // Find partial (mediodía) and full (completo) for selected date
  const parcial  = cierres.find(c => c.tipo === 'parcial_mediodia')
  const completo = cierres.find(c => c.tipo === 'completo')
  const fases    = estadoFases(!!parcial, !!completo)
  // El cierre de bóveda (Fase 2) requiere que la Caja Diaria de proveedores del día
  // ya esté CERRADA (paso propio en Caja Diaria), aunque haya estado en cero.
  const cajaProvCerrada = sessions.some(s => s.session_date === fecha && s.status === 'closed')

  const manager = profile?.full_name ?? ''

  // Tipo de cambio configurado (último de exchange_rates). Editable por el
  // manager en el cierre. Default 640 hasta que cargue.
  // El campo es de TEXTO (tcTxt, acepta punto o coma); `tc` es el último valor válido y es el que usan
  // las cuentas. Al confirmar la Fase 1 se valida el TEXTO: vacío o fuera de rango frena (no se usa el
  // último valor en silencio). `tcRef` = TC de Admin, solo para avisar si el cargado se aleja.
  const [tc, setTc] = useState<number>(640)
  const [tcTxt, setTcTxt] = useState<string>('640')
  const [tcRef, setTcRef] = useState<number | null>(null)
  const ponerTc = (n: number) => { setTc(n); setTcTxt(String(n)) }
  useEffect(() => {
    const saved = parcial?.tipo_cambio
    getCurrentRate().then(r => { if (r > 0) { setTcRef(r); if (!(saved && saved > 0)) ponerTc(r) } }).catch(() => {})
    if (saved && saved > 0) ponerTc(saved)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parcial?.tipo_cambio])
  const tcErrorCampo = parcial ? null : errorTipoCambio(parseTipoCambio(tcTxt))
  const tcAviso      = parcial || tcErrorCampo ? null : avisoTipoCambio(tc, tcRef)

  // ── Propinas del día — VÍA REAL (FIRMADO: una sola fuente de verdad) ─────────
  // Los turnos de propinas pendientes se PAGAN desde acá (misma vía que Caja Diaria:
  // propinaEgresoFields → egreso real que salda el pendiente). La matemática del cierre
  // resta SOLO lo efectivamente pagado (movimientos del libro), nunca un número tipeado.
  const propinas = usePropinasPorPagar(fecha)
  const [payingProp,       setPayingProp]       = useState<string | null>(null)   // anti doble-click
  const registrando = useRef(false)   // lo mismo, al instante: el estado recién se ve en el próximo dibujo
  const propinasPorPagar = propinasPorPagarDe(propinas.lista ?? [], movs)
  // Sin haber leído las propinas el cierre no se bloquea (la cuenta usa lo ya pagado), pero se dice y se confirma.
  const sigueSinLeerPropinas = () => propinas.estado === 'leido' || window.confirm(CONFIRMAR_SIN_LEER)
  // Sección plegable (default: cerrada) — solo UI, estado en memoria y sin storage.
  const [propinasOpen, setPropinasOpen] = useState(false)
  const propinasPorPagarTotal = propinasPorPagar.reduce((s, p) => s + (p.total_electronico_crc || 0), 0)

  // ── FASE 1 state ──────────────────────────────────────────────
  const [vmCRC,       setVmCRC]       = useState<number | ''>('')
  const [vmUSD,       setVmUSD]       = useState<number | ''>('')

  // Efectivo real en COLONES del mediodía = ventas PoS ₡ − dólares al TC.
  // (El PoS registra toda venta en colones; los dólares físicos se cuentan
  // aparte, así que se restan de la parte en colones.)
  const efRealM = Math.round(N(vmCRC) - N(vmUSD) * tc)

  // ── FASE 2 state ──────────────────────────────────────────────
  const [vnCRC,       setVnCRC]       = useState<number | ''>('')
  const [vnUSD,       setVnUSD]       = useState<number | ''>('')
  const [retiroN,     setRetiroN]     = useState<number | ''>('')   // retiro de dueños a banco (egreso administrativo)

  const efRealN = Math.round(N(vnCRC) - N(vnUSD) * tc)

  // R31 (23-nov): cuadros de monto con texto ilegible («1500000-», «-», «12abc»). El cuadro entrega '' y N() lo volvía 0
  // sin aviso (un retiro «1500000-» no se registraba). Cada MontoInput marca validity.badInput en onChange Y onInput
  // (cuadro vacío + «-» no dispara onChange con React 19) y la marca se borra si el cuadro se desmonta. Antes de sellar
  // o cerrar se avisa con el nombre del cuadro. Solo LECTURA: N() y las cuentas del cierre no cambian; los negativos
  // siguen con su regla de siempre (post-corte, hayMontosNegativos).
  const [ilegibles, setIlegibles] = useState<Record<string, boolean>>({})
  const marcar = (nombre: string) => (malo: boolean) =>
    setIlegibles(m => (!!m[nombre] === malo ? m : { ...m, [nombre]: malo }))
  const cuadrosIlegibles = (nombres: string[]) =>
    errorDeCuadros(nombres.map(nombre => ({ nombre, valor: '', ilegible: !!ilegibles[nombre] })))

  // Separaciones
  const [sepDiariaCRC,  setSepDiariaCRC]  = useState<number | ''>('')
  const [sepDiariaUSD,  setSepDiariaUSD]  = useState<number | ''>('')
  const [sepRegCRC,     setSepRegCRC]     = useState<number | ''>('')
  const [sepRegUSD,     setSepRegUSD]     = useState<number | ''>('')
  const [remCRC,        setRemCRC]        = useState<number | ''>('')
  const [remUSD,        setRemUSD]        = useState<number | ''>('')

  // Valores de cada fila de FILAS_CONTEO, en el MISMO orden (Caja Diaria mañana · Caja Registradora · Remanente CF).
  const valoresConteo = [
    { crc: sepDiariaCRC, setCRC: setSepDiariaCRC, usd: sepDiariaUSD, setUSD: setSepDiariaUSD },
    { crc: sepRegCRC,    setCRC: setSepRegCRC,    usd: sepRegUSD,    setUSD: setSepRegUSD },
    { crc: remCRC,       setCRC: setRemCRC,       usd: remUSD,       setUSD: setRemUSD },
  ]
  const totalContadoCRC = N(sepDiariaCRC) + N(sepRegCRC) + N(remCRC)
  const totalContadoUSD = N(sepDiariaUSD) + N(sepRegUSD) + N(remUSD)

  // Verification calculation — las propinas que restan son las PAGADAS (vía real, FIRMADO):
  // movimientos 'Propinas por turno' con status aprobado cuya plata salió HOY (fecha del turno
  // pagador, o fecha del movimiento a nivel día si se pagó desde este cierre). Las PENDIENTES
  // no restan nada — la plata sigue en la caja hasta pagarse (flujo proveedor).
  const propinasPagadasDia = propinasPagadasEnFecha(movs, sessions, fecha)
  const efRealMFromParcial = parcial ? parcial.ef_real_m_crc : efRealM
  // Pierna M = lo sellado en Fase 1 (propinas_m_crc ahora guarda la SUMA PAGADA al sellar —
  // mismo campo, compat con cierres históricos y KPIs). Antes del sellado, el total pagado vivo.
  const propMFromParcial   = parcial ? parcial.propinas_m_crc : propinasPagadasDia
  // Pierna N = lo pagado después del sellado (clamp ≥0 por robustez ante ediciones raras).
  const propNLeg           = Math.max(0, propinasPagadasDia - propMFromParcial)
  const vmUSDFromParcial   = parcial ? parcial.vm_usd : N(vmUSD)

  // Saldo de Caja Fuerte según el ledger, EXCLUYENDO las ventas-de-cierre de esta fecha
  // (esas se re-suman desde el formulario → evitar doble conteo). Idempotente al re-cerrar.
  // El AJUSTE de cierre de esta MISMA fecha recibe el mismo tratamiento (Opción B): el deshacer
  // lo borra, pero si quedara colgado (deshacer parcial), contarlo acá corrompería el "debería"
  // del re-cierre. Los ajustes de fechas ANTERIORES sí cuentan — son los que dejan el saldo
  // arrancando del físico contado de su día.
  const saldoBase = saldoCajaFuerte(
    movs.filter(m => !(
      (m.subcategory === 'Ventas cierre' || m.subcategory === 'Ajuste de cierre')
      && (m.description || '').includes(fecha))))
  const netoM    = efRealMFromParcial - propMFromParcial
  const netoN    = efRealN - propNLeg - N(retiroN)

  // ── CORTE DEL POZO ─────────────────────────────────────────────────────────
  // Antes del corte: TODO exactamente como siempre (histórico intacto, mismos números,
  // mismo render). Desde el corte: un solo canal — el pozo. Ver cierrePozo.ts.
  const postCorte = esPostCorte(fecha)
  const dPozo = postCorte
    ? deberiaPozo({
        base:      basePozoParaCierre(movs, sessions, fecha),
        efRealM:   efRealMFromParcial,   // BRUTAS: las propinas ya restan como movimientos
        efRealN,
        vmUsd:     vmUSDFromParcial,
        vnUsd:     N(vnUSD),
        retiroCrc: N(retiroN),           // su movimiento se crea después de este cálculo
      })
    : null

  // Debería quedar en Caja Fuerte = saldo del ledger + ventas efectivo − propinas − retiro.
  const deberia  = dPozo ? dPozo.crc : saldoBase.crc + netoM + netoN
  const diferencia = totalContadoCRC > 0 ? totalContadoCRC - deberia : null
  const cuadra     = diferencia !== null && Math.abs(diferencia) < 500

  // Dólares: lo que debería haber físicamente = saldo USD de Caja Fuerte (ledger,
  // ya filtrado anti-doble-conteo) + dólares de ventas (mediodía + noche).
  const deberiaUSD   = dPozo ? dPozo.usd : calcDeberiaUSD(saldoBase.usd, vmUSDFromParcial, N(vnUSD))
  const difUSD       = totalContadoUSD > 0 || deberiaUSD > 0 ? totalContadoUSD - deberiaUSD : null
  const cuadraUSD    = difUSD === null || Math.abs(difUSD) < 1

  // Ajuste — Ítem 3: la etiqueta (Faltante/Sobrante) se DERIVA del signo de la diferencia, no de un
  // select manual que podría contradecir a la plata. La plata ya se deriva del mismo signo en recordCierreAjuste.
  const ajusteTipoDerivado = ajusteTipoPorSigno(diferencia, difUSD)
  const [ajusteMotivo, setAjusteMotivo] = useState('')
  // ── «Recontar» UNA vez (decisión del dueño, 05/11 · columnas de la mig 074) ──
  // El esperado y la verificación se ven EN VIVO como siempre. Al pedir el cierre FUERA de
  // tolerancia (₡500 / US$1) se ofrece recontar una vez: el primer conteo se guarda en
  // cash_cierres_dia.primer_conteo_crc/usd y el conteo queda en blanco. Si después sigue fuera (o
  // se elige no recontar), el motivo es obligatorio como siempre. Dentro de tolerancia: sin pasos
  // extra. La tolerancia, requiresAjuste y cuadra/cuadraUSD NO cambian.
  const [primerConteo, setPrimerConteo] = useState<{ crc: number; usd: number } | null>(null)
  const [sinRecontar,  setSinRecontar]  = useState(false)
  const [ofertaRecuento, setOfertaRecuento] = useState(false)
  // Al cambiar de fecha se resetea (estado derivado de la fecha, sin efecto).
  const [recuentoFecha, setRecuentoFecha] = useState(fecha)
  if (recuentoFecha !== fecha) { setRecuentoFecha(fecha); setPrimerConteo(null); setSinRecontar(false); setOfertaRecuento(false) }
  // «Resumen del día» (20-nov): lo escribe el encargado al cerrar; va en la columna de notas de
  // siempre (sin esquema nuevo). Obligatorio: vacío no cierra (o «Sin novedades»).
  const [notas,        setNotas]        = useState('')
  const resumenRef = useRef<HTMLTextAreaElement>(null)
  const [focoResumen, setFocoResumen] = useState(0)
  useEffect(() => {
    if (!focoResumen || !resumenRef.current) return
    const el = resumenRef.current
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [focoResumen])
  const tocarTema = (tema: TemaResumen) => { setNotas(t => agregarTema(t, tema)); setFocoResumen(n => n + 1) }
  const faltaResumen = resumenVacio(notas)

  // CAMBIO A — cerrar con ventas en ₡0: confirmación explícita por fase (checkbox).
  const [confirmVentasCeroM, setConfirmVentasCeroM] = useState(false)
  const [confirmVentasCeroN, setConfirmVentasCeroN] = useState(false)
  // Post-corte: confirmación explícita cuando la venta cargada es menor que las propinas del día.
  const [confirmVentaBrutaM, setConfirmVentaBrutaM] = useState(false)
  const [confirmVentaBrutaN, setConfirmVentaBrutaN] = useState(false)
  // CAMBIO B — resumen del cierre ANTES de confirmar (modal de solo lectura).
  const [showResumen, setShowResumen] = useState(false)

  // Ventas en 0 (CAMBIO A) — estado crudo por fase (ver ventasGateEstado).
  const ventasMVacias   = ventasGateEstado(vmCRC, vmUSD) === 'vacio'
  const ventasMCeroReal = ventasGateEstado(vmCRC, vmUSD) === 'cero'
  const ventasNVacias   = ventasGateEstado(vnCRC, vnUSD) === 'vacio'
  const ventasNCeroReal = ventasGateEstado(vnCRC, vnUSD) === 'cero'

  // Opción B (firmada): el gate cubre AMBAS monedas — antes un faltante solo-USD cerraba sin motivo.
  const requiresAjuste = cierreNecesitaAjuste(diferencia, difUSD)
  // Fuera de tolerancia el motivo se pide recién cuando ya se ofreció el reconteo (recontó o eligió no).
  const recuentoResuelto = primerConteo !== null || sinRecontar
  // 21-nov: si el cierre pide motivo, el resumen del día no puede ser el mismo texto que el motivo.
  const resumenRepiteMotivo = requiresAjuste && resumenIgualMotivo(notas, ajusteMotivo)
  const pedirCierre = () => {
    if (cambiosDelDia.length > 0) { setError(MSG_FASE2_CON_REEMPLAZO); return }
    { const errCuadro = cuadrosIlegibles(CUADROS_FASE2); if (errCuadro) { setError(errCuadro); return } }
    if (faltaResumen) { setError(AVISO_RESUMEN_VACIO); return }
    if (resumenRepiteMotivo) { setError(AVISO_RESUMEN_IGUAL_MOTIVO); return }
    if (requiresAjuste && !recuentoResuelto) { setOfertaRecuento(true); return }
    setShowResumen(true)
  }
  const recontar = () => {
    // Guarda el primer conteo (mig 074) y deja el conteo físico en blanco. Ventas, retiro y
    // notas quedan como estaban; el esperado y la verificación siguen en vivo.
    setPrimerConteo({ crc: totalContadoCRC, usd: totalContadoUSD })
    setSepDiariaCRC(''); setSepDiariaUSD(''); setSepRegCRC(''); setSepRegUSD(''); setRemCRC(''); setRemUSD('')
    setAjusteMotivo(''); setOfertaRecuento(false); setError(null)
  }
  const resetRecuento = () => { setPrimerConteo(null); setSinRecontar(false); setOfertaRecuento(false) }

  // ── Confirmar cierre parcial (Fase 1) ─────────────────────────
  // El turno abierto NO bloquea el sellado del Mediodía: al mediodía la caja sigue operando
  // y la Fase 1 solo sella las ventas de ese tramo (no toca conteo físico ni Caja Fuerte).
  // El bloqueo por turno abierto vive donde importa: la Fase 2 (ver handleConfirmCompleto).
  const handleConfirmParcial = async () => {
    if (registrando.current) { setError(REGISTRANDO); return }
    if (!navigator.onLine) { setError('El cierre requiere conexión — esperá a que vuelva la señal y reintentá.'); return }
    { const errCuadro = cuadrosIlegibles(CUADROS_FASE1); if (errCuadro) { setError(errCuadro); return } }
    if (ventasMVacias) { setError('Ingresá las ventas de mediodía'); return }
    // El TC se sella con la Fase 1 (la Fase 2 usa el sellado): acá se valida una sola vez, sin redondear.
    { const errTc = errorTipoCambio(parseTipoCambio(tcTxt)); if (errTc) { setError(errTc); return } }
    // Post-corte únicamente: pre-corte el cierre queda EXACTAMENTE como estaba.
    if (postCorte && hayMontosNegativos([vmCRC, vmUSD])) {
      setError('Las ventas no pueden ser negativas — corregí el monto'); return
    }
    if (ventasMCeroReal && !confirmVentasCeroM) {
      setError('Marcá la casilla para confirmar que las ventas de mediodía fueron ₡0, o corregí el monto'); return
    }
    // Post-corte la venta va BRUTA: si es menor que las propinas pagadas hoy, lo más probable
    // es que se haya tecleado ya neta (la causa raíz del sobrante del 2026-07-18 en prod).
    if (postCorte && ventaSospechosaDeSerNeta(N(vmCRC), propinasPagadasDia) && !confirmVentaBrutaM) {
      setError(
        `⚠ Las ventas de mediodía (${fi2(N(vmCRC))}) son menores que las propinas pagadas hoy ` +
        `(${fi2(propinasPagadasDia)}). Acá va la venta BRUTA, sin restarle las propinas — ellas ya ` +
        'restan solas. Corregí el monto, o marcá la casilla si de verdad fue así.'); return
    }
    if (!sigueSinLeerPropinas()) return
    setSaving(true); setError(null); setAvisoResuelto(null)
    try {
      await saveCierreParcial({
        session_date:    fecha,
        manager,
        tipo:            'parcial_mediodia',
        vm_crc:          N(vmCRC),
        vm_usd:          N(vmUSD),
        // Suma PAGADA (vía real) al momento del sellado — mismo campo que siempre (compat).
        propinas_m_crc:  propinasPagadasDia,
        otros_m_crc:     0,
        ef_real_m_crc:   efRealM,
        // Fase 2 vacía
        vn_crc:0, vn_usd:0, propinas_n_crc:0, otros_n_crc:0, ef_real_n_crc:0,
        sep_diaria_crc:0, sep_diaria_usd:0, sep_registradora_crc:0, sep_registradora_usd:0,
        remanente_crc:0, remanente_usd:0, diferencia_crc:0, ajuste_tipo:'', ajuste_motivo:'',
        notas:'', tipo_cambio: tc,
      })
      setMsg('✓ Fase 1 confirmada — Mediodía sellado')
      await loadCierres()
      onRefresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error guardando')
    } finally {
      setSaving(false)
    }
  }

  // ── Confirmar cierre completo (Fase 2) ───────────────────────
  const handleConfirmCompleto = async () => {
    if (registrando.current) { setError(REGISTRANDO); return }
    if (!navigator.onLine) { setError('El cierre requiere conexión — esperá a que vuelva la señal y reintentá.'); return }
    { const errCuadro = cuadrosIlegibles(CUADROS_FASE2); if (errCuadro) { setError(errCuadro); return } }
    if (turnoAbierto) { setError('Cerrá el turno abierto en Caja Diaria antes del cierre del día'); return }
    if (cambiosDelDia.length > 0) { setError(MSG_FASE2_CON_REEMPLAZO); return }
    if (!cajaProvCerrada) { setError('Cerrá primero la Caja Diaria de proveedores del día.'); return }
    if (ventasNVacias) { setError('Ingresá las ventas de noche'); return }
    if (postCorte && hayMontosNegativos([vnCRC, vnUSD, retiroN, sepDiariaCRC, sepDiariaUSD, sepRegCRC, sepRegUSD, remCRC, remUSD])) {
      setError('Ningún monto del cierre puede ser negativo — revisá ventas, retiro y separaciones'); return
    }
    if (ventasNCeroReal && !confirmVentasCeroN) {
      setError('Marcá la casilla para confirmar que las ventas de noche fueron ₡0, o corregí el monto'); return
    }
    if (postCorte && ventaSospechosaDeSerNeta(N(vnCRC), propinasPagadasDia) && !confirmVentaBrutaN) {
      setError(
        `⚠ Las ventas de noche (${fi2(N(vnCRC))}) son menores que las propinas pagadas hoy ` +
        `(${fi2(propinasPagadasDia)}). Acá va la venta BRUTA, sin restarle las propinas — ellas ya ` +
        'restan solas. Corregí el monto, o marcá la casilla si de verdad fue así.'); return
    }
    // GUARD DE CADENA — post-corte el ancla del día solo vale si los días anteriores con
    // plata movida ya están cerrados. Un día sin operación no traba.
    if (postCorte) {
      const pendientes = diasPendientesDeCierre({ fecha, cierres: cierresTodos, movements: movs, sessions })
      if (pendientes.length) { setError(mensajeDiasPendientes(pendientes, fi2)); return }
    }
    if (totalContadoCRC === 0) { setError('Completá el conteo físico (separaciones)'); return }
    if (requiresAjuste && !recuentoResuelto) {
      setError('⚠ Hay diferencia — elegí si recontás antes de cerrar'); return
    }
    if (requiresAjuste && !ajusteMotivo.trim()) {
      setError('⚠ Hay diferencia — el motivo es obligatorio antes de cerrar'); return
    }
    if (faltaResumen) { setError(AVISO_RESUMEN_VACIO); return }
    if (resumenRepiteMotivo) { setError(AVISO_RESUMEN_IGUAL_MOTIVO); return }
    // Orden de fases: la noche NO se puede cerrar sin el Mediodía confirmado (Fase 1).
    // Sin `parcial`, las ventas de mediodía se perderían y el cierre quedaría a medias.
    if (!parcial) { setError('Cerrá primero el Mediodía (Fase 1) antes de cerrar la noche.'); return }
    if (!sigueSinLeerPropinas()) return
    setSaving(true); setError(null); setAvisoResuelto(null)
    try {
      // ATÓMICO (mig 071): fila del cierre + ventas + retiro + ajuste en UNA transacción de la base
      // (RPC cerrar_dia_completo), o nada. Los MONTOS son exactamente los de siempre — calculados
      // acá arriba (deberia/diferencia/tolerancias/identidad bruta-neta) — y la RPC escribe las
      // MISMAS filas que antes escribían updateCierreCompleto/recordCierreSales/Retiro/Ajuste.
      // `cierreOpId` se mantiene entre reintentos del mismo cierre: si la respuesta se pierde
      // (timeout) y se reintenta, la base reconoce el intento y no duplica nada.
      if (!cierreOpId.current) cierreOpId.current = crypto.randomUUID()
      await cerrarDiaCompleto({
        fecha,
        client_op_id:  cierreOpId.current,
        exchange_rate: tc,
        cierre: {
          vn_crc:               N(vnCRC),
          vn_usd:               N(vnUSD),
          // Pierna N pagada (vía real) — mismo campo que siempre (compat con KPIs e históricos).
          propinas_n_crc:       propNLeg,
          otros_n_crc:          N(retiroN),
          ef_real_n_crc:        efRealN,
          sep_diaria_crc:       N(sepDiariaCRC),
          sep_diaria_usd:       N(sepDiariaUSD),
          sep_registradora_crc: N(sepRegCRC),
          sep_registradora_usd: N(sepRegUSD),
          remanente_crc:        N(remCRC),
          remanente_usd:        N(remUSD),
          diferencia_crc:       diferencia ?? 0,
          ajuste_tipo:          requiresAjuste ? ajusteTipoDerivado : '',
          ajuste_motivo:        requiresAjuste ? ajusteMotivo : '',
          notas:                notas.trim(),
          tipo_cambio:          tc,
          // Mig 074: el primer conteo si hubo reconteo; null si no hubo.
          primer_conteo_crc:    primerConteo ? primerConteo.crc : null,
          primer_conteo_usd:    primerConteo ? primerConteo.usd : null,
        },
        // IDENTIDAD (FIRMADA): post-corte entra la venta BRUTA (las propinas ya restan como
        // movimientos); pre-corte el NETO de siempre. Igual que antes en recordCierreSales.
        ventas: {
          mediodia: { crc: postCorte ? efRealMFromParcial : efRealMFromParcial - propMFromParcial, usd: vmUSDFromParcial },
          noche:    { crc: postCorte ? efRealN            : efRealN - propNLeg,                    usd: N(vnUSD) },
        },
        retiro_crc: N(retiroN),
        // Opción B (FIRMADA): solo la diferencia que supera su tolerancia (₡500 / US$1, calculada acá).
        ajuste: {
          crc:    diferencia !== null && !cuadra    ? diferencia : 0,
          usd:    difUSD     !== null && !cuadraUSD ? difUSD     : 0,
          motivo: ajusteMotivo.trim(),
        },
      })
      cierreOpId.current = null
      resetRecuento()
      setMsg('✓ Día cerrado completamente')
      // C3 — email de cortesía al owner con el resumen (fire-and-forget). La plata ya
      // quedó sellada arriba; si el email falla no rompe ni bloquea el cierre.
      void sendCierreEmail(parcial.id)
      await loadCierres()
      onRefresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error guardando')
    } finally {
      setSaving(false)
    }
  }

  // ── Cambio de pago a medias (hallazgo 252, ronda 3 · I1) ──
  // «Terminar el cambio»: borra el pago viejo (el nuevo ya está confirmado en la base) con la MISMA autorización y
  // nota que la Caja Diaria. «Descartar el cambio»: el nuevo no existe en la base ni en la cola, así que el viejo es
  // el pago que de verdad quedó; se suelta la anotación y vuelve a contar. Ninguno de los dos crea movimientos.
  const [cambioEnCurso, setCambioEnCurso] = useState(false)
  // (#361) «Ya estaba terminado»: la MISMA pieza que la Caja Diaria (AvisoCambioTerminado), atada a la fecha en que
  // pasó: al cambiar de día o al cerrar/deshacer/borrar (ver `setSaving(true)` de cada acción) deja de mostrarse.
  const [avisoResuelto, setAvisoResuelto] = useState<string | null>(null)
  const terminarCambio = async (r: ReemplazoPendiente) => {
    if (cambioEnCurso) return
    const auth = await requireManager()
    if (!auth.ok) return
    setCambioEnCurso(true); setError(null); setAvisoResuelto(null)
    try {
      // Ronda 4 (Menor 3): el estado del aviso es del montaje; se relee la base ya autorizado y se borra el viejo
      // solo si el nuevo sigue confirmado. Si no, se avisa y no se borra nada.
      const e = await revisarCambioEnBase(r, movsBase, id => getCashMovementById(id))
      if (e !== 'terminable') {
        if (e === 'resuelto') { soltarReemplazo(r.viejo); setAvisoResuelto(fecha) } else setError(mensajeNoTerminable(e))
        await loadCierres(); onRefresh()
        return
      }
      await terminarReemplazoPago(r.viejo, r.nuevo, NOTA_REEMPLAZO, auth.managerEmail, auth.managerPassword)   // (mig 241) con la foto
      soltarReemplazo(r.viejo)
      setMsg('✓ Cambio de pago terminado: quedó solo el pago nuevo.')
      await loadCierres(); onRefresh()
    } catch (e) {
      // (mig 241 · ronda 2) La base dice que no es un par legítimo: reintentar no sirve. Se suelta el cambio (salida).
      if (esParInvalido(e)) { soltarReemplazo(r.viejo); setError(MSG_PAR_INVALIDO); await loadCierres(); onRefresh() }
      else setError(`No se pudo borrar el pago anterior: ${e instanceof Error ? e.message : 'reintentá'}. Sigue sin contarse dos veces.`)
    } finally { setCambioEnCurso(false) }
  }
  const descartarCambio = (r: ReemplazoPendiente) => {
    if (!window.confirm('El pago nuevo no está guardado en la base. ¿Descartar el cambio?\n\nQueda el pago anterior, como está en la base. Si hace falta, editalo de nuevo en Caja Diaria.')) return
    soltarReemplazo(r.viejo)
    setAvisoResuelto(null)
    setMsg('✓ Cambio descartado: cuenta el pago anterior.')
    void loadCierres()
  }

  // Deshacer SOLO el cierre del día (no toca los movimientos del día).
  const handleDeshacer = async () => {
    if (!parcial && !completo) return
    if (!window.confirm(
      `¿Deshacer el cierre del ${fecha}?\n\n` +
      `Se borran SOLO los datos del cierre y lo que generó (ventas del cierre + retiro + ajuste de diferencia).\n\n` +
      `⚠ NO se borran los pagos a proveedores, gastos ni ingresos manuales del día — esos quedan. ` +
      `Si querés recargar el día desde cero (sin duplicar), usá el botón "Borrar TODO el día".`)) return
    const auth = await requireManager()
    if (!auth.ok) return
    setSaving(true); setError(null); setAvisoResuelto(null)
    try {
      // ATÓMICO (mig 071): ventas + retiro + ajuste + fila del cierre en una transacción. La
      // contraseña de gerencia (cajero) se verifica EN EL SERVIDOR (verify_manager).
      await deshacerCierreDia(fecha, auth.managerEmail, auth.managerPassword)
      resetRecuento()
      setMsg('✓ Cierre deshecho — los movimientos del día se mantienen.')
      await loadCierres(); onRefresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al deshacer')
    } finally { setSaving(false) }
  }

  // Acción EXPLÍCITA y aparte: deshacer el cierre Y borrar TODOS los movimientos del día
  // (para recargar el día de cero sin duplicar pagos). Destructivo — confirmación doble.
  const handleBorrarDia = async () => {
    // Vista previa ANTES de confirmar (fix 05/11): qué se borra por día operativo, montos ₡/US$,
    // manuales con su hora de carga, y las filas cargadas este día pero de OTRO día operativo
    // (esas NO se borran). Ver modules/cash/borrarDia.ts.
    setError(null)
    let plan: PlanBorradoDia
    try { plan = await previewDiaCompleto(fecha) }
    catch (e) { setError(`No se pudo armar la vista previa del borrado: ${e instanceof Error ? e.message : String(e)}`); return }
    if (!window.confirm(textoConfirmacionBorrado(plan, fi2))) return
    const auth = await requireManager()
    if (!auth.ok) return
    setSaving(true); setError(null); setAvisoResuelto(null)
    try {
      await discardDiaCompleto(fecha, auth.managerEmail, auth.managerPassword, plan.borrar.map(f => f.id))
      setMsg(`✓ Día borrado completo (${plan.borrar.length} movimiento(s))${plan.ajenas.length ? ` · ${plan.ajenas.length} de otro día operativo quedaron intactos` : ''} — podés recargar desde cero.`)
      await loadCierres(); onRefresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al borrar el día')
    } finally { setSaving(false) }
  }

  // Pagar un turno de propinas DESDE el cierre — misma vía que Caja Diaria (propinaEgresoFields),
  // a nivel día y con la FECHA DEL CIERRE: la plata sale HOY del físico aunque el turno de
  // propinas sea de un día anterior (así la resta cae en el día correcto). El movimiento salda
  // el pendiente (description = propKey) y la matemática se recalcula sola al refrescar.
  // Relee propinas Y movimientos: solo las propinas dejaría a la vista, como impaga, una que ya se pagó.
  const releerPropinas = () => { propinas.reintentar(); return loadCierres() }
  const pagarPropinaCierre = async (p: TipPayoutSummary) => {
    if (!profile || payingProp || registrando.current || saving || !propinas.puedePagar()) return
    if (!window.confirm(`¿PAGAR ahora las propinas de ${shiftLabel(p.shift_type)} del ${formatDate(p.session_date)} por ${fi(p.total_electronico_crc)}?\n\n(Solo el electrónico — el efectivo ya está en mano del equipo.) Se registra el egreso real y se descuenta del cierre.`)) return
    if (!propinas.puedePagar()) { setError(NO_SE_PAGO); return }   // cambió con la pregunta abierta
    registrando.current = true
    setPayingProp(p.session_id)
    setError(null)
    try {
      const no = await registrarPropina(p, () => createDayMovement({ created_by: profile.id, ...propinaEgresoFields(p), status: 'aprobado', fecha }))
      if (no) {
        if (no.releer) await releerPropinas()
        setError(no.aviso)
        return
      }
      await loadCierres()   // refresca el libro → lista y matemática se actualizan
      onRefresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo registrar el pago de propinas')
    } finally { registrando.current = false; setPayingProp(null) }
  }

  // Diferencia US$ del día YA cerrado — derivada del movimiento de Ajuste de cierre (no hay
  // columna diferencia_usd en cash_cierres_dia y NO hace falta migración: el ajuste ES el
  // registro durable; una dif sub-tolerancia (<$1) no genera ajuste y se considera que cuadra).
  const ajusteUsdCerrado = (() => {
    const m = movs.find(m => m.subcategory === 'Ajuste de cierre'
      && (m.description || '').startsWith(`Ajuste de cierre ${fecha}`)
      && (m.amount_usd || 0) !== 0)
    return m ? (m.movement_type === 'ingreso' ? 1 : -1) * (m.amount_usd || 0) : 0
  })()

  if (loading) return <div style={{ padding:'2rem', textAlign:'center', color:'var(--c-gris)' }}>Cargando…</div>

  // ── Propinas del día — la VÍA REAL (una sola fuente de verdad, FIRMADO) ──
  // Plegada por defecto y ubicada DEBAJO de los campos de venta de la fase en curso (Fase 1
  // si el mediodía no está sellado, Fase 2 si ya lo está): las ventas primero, las propinas
  // después. Se renderiza en un solo lugar por vez — las dos ramas son excluyentes.
  const propinasDelDia = (<>
    {propinas.estado === 'fallo' && (
      <ErrorLectura titulo={NO_SE_LEYO} onReintentar={() => { void releerPropinas() }}>
        {detalleSinLeer(propinas.lista, propinasPorPagar.length)}
      </ErrorLectura>
    )}
    <CollapsibleSection
      title={propinas.lista ? `Propinas del día · ${propinasPorPagar.length} · ${fi2(propinasPorPagarTotal)}` : `Propinas del día · ${propinas.estado === 'fallo' ? 'sin leer' : 'leyendo…'}`}
      icon="💁" color="#8a5aa8" open={propinasOpen} onToggle={() => setPropinasOpen(o => !o)}>
      <div style={{ fontSize:'0.74rem', color:'var(--c-gris)', marginBottom:'0.6rem' }}>
        Pagadas hoy (movimientos reales): <strong style={{ color:'#8a5aa8' }}>{fi2(propinasPagadasDia)}</strong>.
        Lo que pagués acá crea el egreso real y se descuenta del cierre; lo pendiente <strong>no resta</strong> (la plata sigue en la caja).
      </div>
      {propinasPorPagar.length === 0 ? (
        <div style={{ fontSize:'0.76rem', color:'var(--c-gris)' }}>
          {propinas.estado === 'leido' ? '✓ Sin propinas por pagar.' : propinas.estado === 'cargando' ? 'Leyendo…'
            : propinas.lista ? 'La última vez que se leyeron no había.' : 'No se sabe si hay propinas por pagar.'}
        </div>
      ) : propinasPorPagar.map(p => (
        <div key={p.session_id} style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:'0.5rem', padding:'0.45rem 0.25rem', borderBottom:'1px solid var(--c-linea)' }}>
          <div>
            <div style={{ fontSize:'0.8rem', fontWeight:600 }}>Propinas {shiftLabel(p.shift_type)} · {formatDate(p.session_date)}</div>
            <div style={{ fontSize:'0.68rem', color:'var(--c-gris)' }}>pendiente de pago{p.ajustado_crc ? ` · ${notaAjustado(p)}` : ''}</div>
          </div>
          <div style={{ display:'flex', alignItems:'center', gap:'0.6rem' }}>
            <span style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontWeight:700 }}>{fi2(p.total_electronico_crc)}</span>
            <button onClick={() => pagarPropinaCierre(p)} disabled={payingProp !== null || saving || propinas.estado !== 'leido'}
              className="cierre-btn gold" style={{ padding:'5px 12px', fontSize:'0.74rem', width:'auto', minWidth:'8rem' }}>
              {payingProp === p.session_id ? 'Pagando…' : propinas.estado === 'cargando' ? 'Leyendo…' : '💵 Pagar ahora'}
            </button>
          </div>
        </div>
      ))}
    </CollapsibleSection>
  </>)

  return (
    // (#390 ronda 5) Cualquier campo o botón tocado acá cuenta como trabajo en esta fecha (solo avisa; no cambia nada).
    <div className="cierre-tab" style={{ maxWidth:680, margin:'0 auto' }} onInputCapture={onTrabajo} onClickCapture={onTrabajo}>

      {/* Date selector */}
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:'1.25rem', flexWrap:'wrap', gap:'0.5rem' }}>
        <div>
          <div style={{ fontSize:'0.95rem', fontWeight:700, letterSpacing:'0.03em' }}>Cierre del día</div>
          <div style={{ fontSize:'0.72rem', color:'var(--c-gris)', marginTop:4, display:'flex', alignItems:'center', gap:'0.4rem' }}>
            <span>TC ₡/$</span>
            {/* TC con decimales (decisión del dueño, 14-nov): texto con punto o coma, 300–900, hasta 2 decimales. */}
            <input type="text" inputMode="decimal" autoComplete="off" value={tcTxt}
              disabled={!!parcial}
              aria-invalid={!!tcErrorCampo}
              onChange={e => {
                const txt = e.target.value
                setTcTxt(txt)
                const n = parseTipoCambio(txt)
                if (!errorTipoCambio(n)) setTc(n)
              }}
              title={parcial ? 'Sellado en Fase 1' : 'Tipo de cambio del día'}
              className="cierre-input"
              style={{ width:80, color:'var(--c-oro-texto)', padding:'2px 6px', fontSize:'0.74rem', fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', opacity: parcial ? 0.6 : 1, borderColor: tcErrorCampo ? 'var(--c-laca)' : undefined }} />
          </div>
          {tcErrorCampo && <div role="alert" style={{ fontSize:'0.7rem', color:'var(--c-laca)', marginTop:4 }}>{tcErrorCampo}</div>}
          {tcAviso && <div style={{ fontSize:'0.7rem', color:'var(--c-oro-texto)', marginTop:4 }}>{tcAviso}</div>}
        </div>
        <div style={{ display:'flex', alignItems:'center', gap:'0.5rem' }}>
          {(parcial || completo) && (
            <button onClick={handleDeshacer} disabled={saving} title="Deshacer SOLO el cierre (no borra los movimientos del día)"
              style={{ background:'transparent', border:'1px solid var(--c-laca)', color:'var(--c-laca)', borderRadius:2, padding:'5px 10px', fontSize:'0.76rem', cursor:'pointer', display:'inline-flex', alignItems:'center', gap:6 }}>
              <IconArrowBackUp {...PROPS_ICONO} size={16} />Deshacer cierre
            </button>
          )}
          <input type="date" value={fecha} max={today} aria-label="Fecha del cierre"
            onChange={e => elegirFecha(e.target.value)}
            className="cierre-input"
            style={{ color:'var(--c-oro-texto)', padding:'5px 10px', fontSize:'0.82rem' }} />
        </div>
      </div>

      {turnoAbierto && (
        <div className="cd-warn" style={{ marginBottom:'1rem' }}>
          ℹ Hay un turno de caja abierto{openSession?.session_date ? ` del ${fechaCorta(openSession.session_date)}` : ''}{openSession?.cajero_name ? ` (${openSession.cajero_name})` : ''}. Podés sellar el <strong>Mediodía (Fase 1)</strong> igual.
          Para cerrar la <strong>Noche (Fase 2)</strong> sí hay que cerrar antes el turno en <strong>Caja Diaria</strong>.
          {openSession?.session_date && openSession.session_date !== fecha && (
            <> Ojo: ese turno es del <strong>{fechaCorta(openSession.session_date)}</strong> y estás en el cierre del <strong>{fechaCorta(fecha)}</strong>.</>
          )}
          {onIrACerrarTurno && (
            <div style={{ marginTop: '0.5rem' }}>
              <button type="button" className="cd-btn-green" style={{ width: 'auto', padding: '0.45rem 0.9rem' }} onClick={onIrACerrarTurno}>
                Cerrar el turno ahora →
              </button>
            </div>
          )}
        </div>
      )}

      {/* (hallazgo 252) Cambio de pago a medias: acá se cuenta una vez, se puede terminar (ronda 3) y la Noche espera
          solo si el cambio es de este día. */}
      {cambiosAbiertos.length > 0 && (
        <Aviso tipo="error" titulo="Cambio de pago sin terminar.">
          Un pago a proveedor quedó guardado dos veces un rato (el nuevo y el anterior). En esta pantalla se cuenta una
          sola vez.{cambiosDelDia.length > 0 ? ' Para cerrar la Noche (Fase 2), primero terminá el cambio.' : ' Es de un día posterior: no frena este cierre.'}
          {cambiosAbiertos.map(r => {
            const e = estadosCambio[r.viejo]
            const p = movsBase.find(m => m.id === r.nuevo)
            return (
              <div key={r.viejo} data-testid="cambio-abierto" style={{ marginTop: '0.4rem' }}>
                {p && <span>{p.supplier_name || p.description || 'Pago'} · {fi(p.amount_crc)} </span>}
                {e === 'en_cola' && <span>· el pago nuevo todavía no se sincronizó; esperá la señal.</span>}
                {e === 'desconocido' && <span>· sin conexión para revisarlo; reintentá con internet.</span>}
                {e === 'terminable' && (
                  <button type="button" className="tips-btn-ghost" disabled={cambioEnCurso} onClick={() => terminarCambio(r)}>
                    {cambioEnCurso ? 'Terminando…' : 'Terminar el cambio'}
                  </button>
                )}
                {e === 'sin_nuevo' && (
                  <button type="button" className="tips-btn-ghost" disabled={cambioEnCurso} onClick={() => descartarCambio(r)}>
                    Descartar el cambio
                  </button>
                )}
              </div>
            )
          })}
        </Aviso>
      )}

      {/* Messages */}
      {error && (
        <div className="cierre-hint red" style={{ fontSize:'0.82rem', display:'flex', justifyContent:'space-between' }}>
          <span>{error}</span>
          <button onClick={() => setError(null)} style={{ background:'none', border:'none', color:'var(--c-laca)', cursor:'pointer' }}>✕</button>
        </div>
      )}
      {msg && (
        <div className="cierre-hint green" style={{ fontSize:'0.82rem' }}>{msg}</div>
      )}
      {avisoResuelto != null && avisoResuelto === fecha && <AvisoCambioTerminado />}

      {/* Barra de fases */}
      {/* Estado derivado de parcial Y completo (SPEC-caja-estandar §3.2): con el día cerrado las dos
          fases van cerradas aunque no exista la fila `parcial_mediodia`. Solo presentación. */}
      <div style={{ display:'flex', alignItems:'center', gap:'0.75rem', marginBottom:'1.25rem' }} data-bloque="fases">
        <div className={`cierre-fase ${fases.mediodia === 'sellado' ? 'ok' : 'pend'}`} data-fase="mediodia">
          <span style={{ fontSize:'0.9rem' }}>{fases.mediodia === 'sellado' ? '✅' : '☀️'}</span>
          <span>Fase 1 — Mediodía ({ETIQUETA_MEDIODIA[fases.mediodia]})</span>
        </div>
        <span style={{ color:'var(--c-gris-claro)', fontSize:'1rem', flexShrink:0 }}>→</span>
        <div className={`cierre-fase ${fases.noche === 'cerrado' ? 'ok' : fases.noche === 'en-curso' ? 'pend' : 'wait'}`} data-fase="noche">
          <span style={{ fontSize:'0.9rem' }}>{fases.noche === 'cerrado' ? '✅' : '🌙'}</span>
          <span>Fase 2 — Noche ({ETIQUETA_NOCHE[fases.noche]})</span>
        </div>
      </div>

      {/* ── CIERRE YA COMPLETO ── */}
      {completo && (
        <div style={{ background:'var(--c-musgo-fondo)', border:'2px solid var(--c-musgo)', borderRadius:2, padding:'1.25rem' }}>
          <div style={{ fontSize:'0.88rem', fontWeight:700, color:'var(--c-musgo)', marginBottom:'1rem', display:'flex', alignItems:'center', gap:'0.5rem' }}>
            ✅ Día cerrado — {fecha}
          </div>
          <div style={{ display:'grid', gridTemplateColumns:'repeat(2,1fr)', gap:'0.75rem', marginBottom:'1rem' }}>
            {[
              { label:'Remanente CF',    val: completo.remanente_crc,    color:'var(--c-oro-texto)' },
              { label:'Caja Diaria mañana', val: completo.sep_diaria_crc, color:'var(--c-musgo)' },
            ].map(k => (
              <div key={k.label} style={{ background:'var(--c-fondo)', border:'1px solid var(--c-linea)', padding:'0.75rem', borderRadius:2, textAlign:'center' }}>
                <div style={{ fontSize:'0.6rem', color:'var(--c-gris)', letterSpacing:'0.1em', marginBottom:4 }}>{k.label}</div>
                <div style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontSize:'1.1rem', fontWeight:800, color:k.color }}>
                  {fi2(k.val)}
                </div>
              </div>
            ))}
            {/* Diferencia (SPEC-caja-estandar §4): «Cuadra» / «Faltaron ₡X» / «Sobraron ₡X» con la
                tolerancia dicha en palabras; colores del dueño (cuadra musgo · faltó laca · sobró oro).
                ₡ del cierre guardado; US$ derivada del movimiento de ajuste (Opción B: bajo US$1 no hay
                ajuste → cuadra). Solo presentación — la lógica no cambia. */}
            {(() => {
              // Titular = el PEOR estado de las dos monedas (un faltante solo en US$ no se lee «Cuadra»).
              const r = resumenDiferencia(completo.diferencia_crc ?? 0, ajusteUsdCerrado !== 0 ? ajusteUsdCerrado : null, true)
              return (
                <div data-bloque="diferencia" style={{ gridColumn:'1 / -1', background:'var(--c-fondo)', border:'1px solid var(--c-linea)', padding:'0.75rem', borderRadius:2, textAlign:'center' }}>
                  <div style={{ fontSize:'0.6rem', color:'var(--c-gris)', letterSpacing:'0.1em', marginBottom:4 }}>Diferencia</div>
                  <div data-tono={r.tono} data-titular style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontSize:'1.1rem', fontWeight:700, color: COLOR_TONO[r.tono] }}>
                    {r.titular}
                  </div>
                  {r.detalle.map(l => (
                    <div key={l.texto} data-linea style={{ fontSize:'0.7rem', fontWeight: r.detalle.length > 1 ? 600 : 400, color: r.detalle.length > 1 ? COLOR_TONO[l.tono] : 'var(--c-gris)', marginTop:2 }}>{l.texto}</div>
                  ))}
                  {r.pie && <div style={{ fontSize:'0.68rem', color:'var(--c-gris)', marginTop:4 }}>{r.pie}</div>}
                </div>
              )
            })()}
          </div>
          {completo.notas && (
            <div style={{ fontSize:'0.78rem', color:'var(--c-gris)', padding:'0.5rem 0.75rem', background:'var(--c-panel)', borderRadius:2, whiteSpace:'pre-wrap' }}>
              📝 {completo.notas}
            </div>
          )}
          <PropinaCorregidaCierre fecha={fecha} local={(completo as { location_id?: string }).location_id} />
        </div>
      )}

      {/* ── FASE 1: Mediodía ── */}
      {!completo && (
        <>
          {!parcial ? (
            /* Formulario Fase 1 */
            <Section title="Ventas mediodía" icon="☀️" color="var(--c-oro-texto)">
              <Row2>
                <Field label={postCorte ? 'Ventas en efectivo BRUTAS ₡ (sin restar propinas)' : 'Ventas PoS ₡'}>
                  <MontoInput prefix="₡" value={vmCRC} onChange={setVmCRC} nombre={C_VM_CRC} ilegible={!!ilegibles[C_VM_CRC]} onIlegible={marcar(C_VM_CRC)} />
                </Field>
                <Field label={`Dólares físicos $ → ₡${N(vmUSD) > 0 ? (N(vmUSD)*tc).toLocaleString('es-CR') : '—'}`}>
                  <MontoInput prefix="$" value={vmUSD} onChange={setVmUSD} nombre={C_VM_USD} ilegible={!!ilegibles[C_VM_USD]} onIlegible={marcar(C_VM_USD)} />
                </Field>
              </Row2>
              {(N(vmCRC) > 0 || N(vmUSD) > 0) && (
                <div className="cierre-hint gold">
                  Efectivo real ₡ (ventas − dólares): <strong>{fi2(efRealM)}</strong>
                  {N(vmUSD) > 0 && <span style={{ color:'var(--c-gris)' }}> · dólares físicos: <strong>{fd(N(vmUSD))}</strong></span>}
                </div>
              )}
              {/* Propinas: ya NO se tipean — se pagan por la vía real (sección "Propinas del día")
                  y acá se muestra lo efectivamente pagado, que es lo que resta del neto. */}
              <Row2>
                <Field label="Propinas pagadas ₡ (vía real — se sella con la Fase 1)">
                  <div className="cierre-monto" style={{ height:38, alignItems:'center', display:'flex', padding:'0 10px', fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontWeight:700, color:'#8a5aa8' }}>
                    {fi2(propinasPagadasDia)}
                  </div>
                </Field>
                <div />
              </Row2>
              {ventasMCeroReal && (
                <label style={{ display:'flex', alignItems:'flex-start', gap:'0.5rem', padding:'0.6rem 0.75rem', background:'var(--c-oro-fondo)', border:'1px solid var(--c-oro-texto)', borderRadius:2, fontSize:'0.78rem', color:'var(--c-oro-texto)', cursor:'pointer', marginTop:'0.25rem' }}>
                  <input type="checkbox" checked={confirmVentasCeroM} onChange={e => setConfirmVentasCeroM(e.target.checked)} style={{ marginTop:2, flexShrink:0 }} />
                  <span>Confirmo que las ventas del turno fueron <strong>₡0</strong> — no es un error de carga.</span>
                </label>
              )}
              {postCorte && ventaSospechosaDeSerNeta(N(vmCRC), propinasPagadasDia) && (
                <label data-testid="aviso-venta-neta-m" style={{ display:'flex', alignItems:'flex-start', gap:'0.5rem', padding:'0.6rem 0.75rem', background:'var(--c-laca-fondo)', border:'1px solid var(--c-laca)', borderRadius:2, fontSize:'0.78rem', color:'var(--c-laca)', cursor:'pointer', marginTop:'0.25rem' }}>
                  <input type="checkbox" checked={confirmVentaBrutaM} onChange={e => setConfirmVentaBrutaM(e.target.checked)} style={{ marginTop:2, flexShrink:0 }} />
                  <span>
                    ⚠ Las ventas ({fi2(N(vmCRC))}) son <strong>menores</strong> que las propinas pagadas hoy ({fi2(propinasPagadasDia)}).
                    Acá va la venta <strong>BRUTA</strong>: las propinas ya restan solas. Confirmo que el monto es correcto.
                  </span>
                </label>
              )}
              {/* Sin `turnoAbierto` en el disabled: la Fase 1 se sella con la caja operando. */}
              <button
                onClick={() => conFechaConfirmada(() => { void handleConfirmParcial() })}
                disabled={saving || payingProp !== null || (ventasMCeroReal && !confirmVentasCeroM)
                  || (postCorte && ventaSospechosaDeSerNeta(N(vmCRC), propinasPagadasDia) && !confirmVentaBrutaM)}
                className="cierre-btn gold" style={{ marginTop:'0.75rem' }}>
                💾 Confirmar cierre mediodía → sellar Fase 1
              </button>
            </Section>
          ) : (
            /* Mediodía sellado */
            <div className="cierre-card" style={{ marginBottom:'1rem' }}>
              <div className="cierre-card-head" style={{ justifyContent:'space-between' }}>
                <div style={{ display:'flex', alignItems:'center', gap:'0.5rem' }}>
                  <span>🔒</span>
                  <div>
                    <div style={{ fontSize:'0.82rem', fontWeight:600, color:'var(--c-tinta)' }}>Ventas mediodía — sellado</div>
                    <div style={{ fontSize:'0.65rem', color:'var(--c-gris)' }}>Registrado · no editable</div>
                  </div>
                </div>
                <span style={{ fontSize:'0.65rem', color:'var(--c-musgo)', background:'var(--c-musgo-fondo)', padding:'2px 8px', borderRadius:10, border:'1px solid var(--c-musgo-borde)' }}>✓ Confirmado</span>
              </div>
              {[
                { l:'Ventas PoS ₡', v: fi2(parcial.vm_crc) },
                { l:'Dólares $',    v: fd(parcial.vm_usd) },
                { l:'Efectivo real ₡', v: fi2(parcial.ef_real_m_crc) },
                { l:'Propinas ₡',   v: fi2(parcial.propinas_m_crc) },
                parcial.otros_m_crc > 0 ? { l:'Otros egresos ₡', v: fi2(parcial.otros_m_crc) } : null,
              ].filter(Boolean).map((row, i) => (
                <div key={i} className="cierre-kv">
                  <span className="lbl">{(row as {l:string;v:string}).l}</span>
                  <span className="val">{(row as {l:string;v:string}).v}</span>
                </div>
              ))}
              <div className="cierre-kv total">
                <span style={{ color:'var(--c-gris)', fontSize:'0.68rem', letterSpacing:'0.08em' }}>Efectivo neto mediodía</span>
                <span style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontSize:'0.9rem', fontWeight:700, color:'var(--c-oro-texto)' }}>
                  {fi2((parcial.ef_real_m_crc||0) - (parcial.propinas_m_crc||0) - (parcial.otros_m_crc||0))}
                </span>
              </div>
            </div>
          )}

          {/* Propinas del día, debajo de las ventas de la Fase 1 (mientras sea la fase en curso) */}
          {!parcial && propinasDelDia}

          {/* ── FASE 2: Noche (solo si Fase 1 cerrada) ── */}
          {parcial && (
            <>
              <Section title="Ventas noche" icon="🌙" color="var(--c-azul)">
                <Row2>
                  <Field label="Ventas PoS ₡">
                    <MontoInput prefix="₡" value={vnCRC} onChange={setVnCRC} nombre={C_VN_CRC} ilegible={!!ilegibles[C_VN_CRC]} onIlegible={marcar(C_VN_CRC)} />
                  </Field>
                  <Field label={`Dólares $ → ₡${N(vnUSD) > 0 ? (N(vnUSD)*tc).toLocaleString('es-CR') : '—'}`}>
                    <MontoInput prefix="$" value={vnUSD} onChange={setVnUSD} nombre={C_VN_USD} ilegible={!!ilegibles[C_VN_USD]} onIlegible={marcar(C_VN_USD)} />
                  </Field>
                </Row2>
                {(N(vnCRC) > 0 || N(vnUSD) > 0) && (
                  <div className="cierre-hint blue">
                    Efectivo real ₡ (ventas − dólares): <strong>{fi2(efRealN)}</strong>
                    {N(vnUSD) > 0 && <span style={{ color:'var(--c-gris)' }}> · dólares físicos: <strong>{fd(N(vnUSD))}</strong></span>}
                  </div>
                )}
                {ventasNCeroReal && (
                  <label style={{ display:'flex', alignItems:'flex-start', gap:'0.5rem', padding:'0.6rem 0.75rem', background:'var(--c-oro-fondo)', border:'1px solid var(--c-oro-texto)', borderRadius:2, fontSize:'0.78rem', color:'var(--c-oro-texto)', cursor:'pointer', marginBottom:'0.6rem' }}>
                    <input type="checkbox" checked={confirmVentasCeroN} onChange={e => setConfirmVentasCeroN(e.target.checked)} style={{ marginTop:2, flexShrink:0 }} />
                    <span>Confirmo que las ventas del turno fueron <strong>₡0</strong> — no es un error de carga.</span>
                  </label>
                )}
                {postCorte && ventaSospechosaDeSerNeta(N(vnCRC), propinasPagadasDia) && (
                  <label data-testid="aviso-venta-neta-n" style={{ display:'flex', alignItems:'flex-start', gap:'0.5rem', padding:'0.6rem 0.75rem', background:'var(--c-laca-fondo)', border:'1px solid var(--c-laca)', borderRadius:2, fontSize:'0.78rem', color:'var(--c-laca)', cursor:'pointer', marginBottom:'0.6rem' }}>
                    <input type="checkbox" checked={confirmVentaBrutaN} onChange={e => setConfirmVentaBrutaN(e.target.checked)} style={{ marginTop:2, flexShrink:0 }} />
                    <span>
                      ⚠ Las ventas ({fi2(N(vnCRC))}) son <strong>menores</strong> que las propinas pagadas hoy ({fi2(propinasPagadasDia)}).
                      Acá va la venta <strong>BRUTA</strong>: las propinas ya restan solas. Confirmo que el monto es correcto.
                    </span>
                  </label>
                )}
                <Row2>
                  {/* Pierna N = pagadas por la vía real DESPUÉS del sellado de Fase 1. */}
                  <Field label="Propinas pagadas tras Fase 1 ₡ (vía real)">
                    <div className="cierre-monto" style={{ height:38, alignItems:'center', display:'flex', padding:'0 10px', fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontWeight:700, color:'#8a5aa8' }}>
                      {fi2(propNLeg)}
                    </div>
                  </Field>
                  <Field label="Retiro dueños → banco ₡">
                    <MontoInput prefix="₡" value={retiroN} onChange={setRetiroN} nombre={C_RETIRO} ilegible={!!ilegibles[C_RETIRO]} onIlegible={marcar(C_RETIRO)} />
                  </Field>
                </Row2>
                {N(retiroN) > 0 && (
                  <div className="cierre-hint red" style={{ padding:'0.4rem 0.7rem', fontSize:'0.72rem', marginTop:'-0.25rem', marginBottom:'0.5rem' }}>
                    Retiro de dueños a banco: <strong>−{fi2(N(retiroN))}</strong> · queda registrado como egreso (Retiro de socios) en Movimientos.
                  </div>
                )}
              </Section>

              {/* Propinas del día, debajo de las ventas de la Fase 2 (la fase en curso) */}
              {propinasDelDia}

              {/* Resumen del día (obligatorio): ANTES del conteo y la diferencia (21-nov), para que no se confunda con el motivo */}
              <div style={{ marginBottom:'0.75rem' }}>
                <Field label="Resumen del día">
                  <div role="group" aria-label="Temas del resumen" style={{ display:'flex', flexWrap:'wrap', gap:6, marginBottom:6 }}>
                    {TEMAS_RESUMEN.map(tema => (
                      <button key={tema} type="button" onClick={() => tocarTema(tema)} className="tips-btn-ghost"
                        style={{ padding:'0 12px', fontSize:'0.78rem' }}>
                        {tema}
                      </button>
                    ))}
                    <button type="button" onClick={() => setNotas(SIN_NOVEDADES)} className="tips-btn-ghost"
                      style={{ padding:'0 12px', fontSize:'0.78rem' }}>
                      {SIN_NOVEDADES}
                    </button>
                  </div>
                  <textarea ref={resumenRef} aria-label="Resumen del día" value={notas} onChange={e => setNotas(e.target.value)}
                    rows={4} placeholder={PLACEHOLDER_RESUMEN}
                    className="cierre-input"
                    style={{ width:'100%', padding:'6px 10px', fontSize:'0.82rem', resize:'vertical', fontFamily:'inherit',
                             ...(faltaResumen ? { border:'1px solid var(--c-laca)' } : {}) }} />
                  {faltaResumen && (
                    <div role="status" style={{ fontSize:'0.72rem', color:'var(--c-laca)', marginTop:4 }}>{AVISO_RESUMEN_VACIO}</div>
                  )}
                </Field>
              </div>

              {/* Separaciones */}
              <Section title="Conteo físico — separaciones" icon="📊" color="var(--c-musgo)">
                <div style={{ fontSize:'0.72rem', color:'var(--c-gris)', marginBottom:'0.75rem' }}>
                  Juntá todo el efectivo, separás las asignaciones y contás el remanente de Caja Fuerte.
                </div>
                <table className="cierre-table">
                  <thead>
                    <tr>
                      <th />
                      <th>₡ Colones</th>
                      <th>$ Dólares</th>
                    </tr>
                  </thead>
                  <tbody>
                    {FILAS_CONTEO.map((fila, i) => ({ ...fila, ...valoresConteo[i], nCRC: nombreConteo(fila.label, '₡'), nUSD: nombreConteo(fila.label, '$') })).map(row => (
                      <tr key={row.label} style={{ background: row.color === '#8a5aa8' ? 'rgba(138,90,168,.06)' : undefined }}>
                        <td style={{ padding:'0.625rem 0.75rem' }}>
                          <div style={{ fontSize:'0.8rem', fontWeight:600, color:row.color }}>{row.label}</div>
                          <div style={{ fontSize:'0.65rem', color:'var(--c-gris)', marginTop:1 }}>{row.sub}</div>
                        </td>
                        <td style={{ padding:'0.3rem 0.5rem' }}>
                          <MontoInput prefix="₡" value={row.crc} onChange={row.setCRC} compact
                            nombre={row.nCRC} ilegible={!!ilegibles[row.nCRC]} onIlegible={marcar(row.nCRC)} />
                        </td>
                        <td style={{ padding:'0.3rem 0.5rem' }}>
                          <MontoInput prefix="$" value={row.usd} onChange={row.setUSD} compact
                            nombre={row.nUSD} ilegible={!!ilegibles[row.nUSD]} onIlegible={marcar(row.nUSD)} />
                        </td>
                      </tr>
                    ))}
                    <tr className="total">
                      <td style={{ padding:'0.625rem 0.75rem', fontSize:'0.78rem', color:'var(--c-gris)' }}>Total contado</td>
                      <td style={{ padding:'0.625rem 0.5rem', fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontSize:'0.95rem', fontWeight:800, color:'var(--c-musgo)', textAlign:'center' }}>
                        {totalContadoCRC > 0 ? fi2(totalContadoCRC) : '—'}
                      </td>
                      <td style={{ padding:'0.625rem 0.5rem', fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontSize:'0.95rem', fontWeight:800, color:'var(--c-musgo)', textAlign:'center' }}>
                        {totalContadoUSD > 0 ? fd(totalContadoUSD) : '—'}
                      </td>
                    </tr>
                  </tbody>
                </table>

                {primerConteo && (
                  <div style={{ fontSize:'0.72rem', color:'var(--c-gris)', margin:'0.5rem 0' }}>
                    ↺ Reconteo — el primer conteo ({fi2(primerConteo.crc)}{primerConteo.usd ? ` · ${fd(primerConteo.usd)}` : ''}) quedó guardado.
                  </div>
                )}

                {/* Verificación */}
                {totalContadoCRC > 0 && (
                  <>
                    <div className="cierre-resumen">
                      <div className="cierre-resumen-header">Verificación — Cierre del Día</div>
                      <div className="cierre-resumen-cols">
                        <span />
                        <span>₡ Colones</span>
                        <span>US$</span>
                      </div>
                      {dPozo ? (
                        /* Post-corte: el desglose tiene que sumar EXACTO lo que muestra el total.
                           El pozo son las tres cajas físicas juntas y las ventas entran BRUTAS;
                           las propinas no aparecen como pierna porque ya restaron en el pozo. */
                        <>
                          <div className="cierre-resumen-row">
                            <span className="lbl">Pozo de efectivo (todas las cajas físicas)</span>
                            <span className="val" data-testid="resumen-pozo">{fi2(dPozo.crc - efRealMFromParcial - efRealN + N(retiroN))}</span>
                            <span className="val">{fd(dPozo.usd - vmUSDFromParcial - N(vnUSD))}</span>
                          </div>
                          <div className="cierre-resumen-row">
                            <span className="lbl">+ Ventas efectivo BRUTAS mediodía</span>
                            <span className="val">{fi2(efRealMFromParcial)}</span>
                            <span className="val">{fd(vmUSDFromParcial)}</span>
                          </div>
                          <div className="cierre-resumen-row">
                            <span className="lbl">+ Ventas efectivo BRUTAS noche</span>
                            <span className="val">{fi2(efRealN)}</span>
                            <span className="val">{fd(N(vnUSD))}</span>
                          </div>
                          {N(retiroN) > 0 && (
                            <div className="cierre-resumen-row">
                              <span className="lbl">− Retiro de dueños a banco</span>
                              <span className="val">{fi2(-N(retiroN))}</span>
                              <span className="val">$0.00</span>
                            </div>
                          )}
                          {dPozo.indeterminados.cantidad > 0 && (
                            <div className="cierre-resumen-row">
                              <span className="lbl" style={{ color:'var(--c-oro-texto)' }}>
                                ⚠ {dPozo.indeterminados.cantidad} traspaso(s) sin dirección legible ({fi2(dPozo.indeterminados.crc)}) — neutros
                              </span>
                              <span className="val">—</span>
                              <span className="val">—</span>
                            </div>
                          )}
                        </>
                      ) : (
                        <>
                          <div className="cierre-resumen-row">
                            <span className="lbl">Saldo Caja Fuerte (según sistema)</span>
                            <span className="val">{fi2(saldoBase.crc)}</span>
                            <span className="val">{fd(saldoBase.usd)}</span>
                          </div>
                          <div className="cierre-resumen-row">
                            <span className="lbl">+ Mediodía neto</span>
                            <span className="val">{fi2(netoM)}</span>
                            <span className="val">{fd(vmUSDFromParcial)}</span>
                          </div>
                          <div className="cierre-resumen-row">
                            <span className="lbl">+ Noche neto</span>
                            <span className="val">{fi2(netoN)}</span>
                            <span className="val">{fd(N(vnUSD))}</span>
                          </div>
                        </>
                      )}
                      <div className="cierre-resumen-row destacada">
                        <span className="lbl">= Debería quedar en Caja Fuerte</span>
                        <span className="val">{fi2(deberia)}</span>
                        <span className="val">{fd(deberiaUSD)}</span>
                      </div>
                      <div className="cierre-resumen-row">
                        <span className="lbl">Total contado (conteo físico)</span>
                        <span className="val">{fi2(totalContadoCRC)}</span>
                        <span className="val">{fd(totalContadoUSD)}</span>
                      </div>
                    </div>
                    {/* SPEC-caja-estandar §4: en curso «Faltan / Sobran / Cuadra» con la tolerancia en
                        palabras. Titular = el PEOR estado de ₡ y US$ (verificador #348, ronda 2): si faltan
                        dólares no dice «Cuadra». Misma frontera que `cuadra` / `cuadraUSD`. */}
                    {(() => {
                      const r = resumenDiferencia(diferencia ?? 0, difUSD, false)
                      return (
                        <div className={`cd-cierre-resultado ${CLASE_TONO[r.tono]}`} data-bloque="diferencia" data-tono={r.tono} style={{ flexDirection:'column', alignItems:'flex-start', gap:2 }}>
                          <span data-titular>Diferencia: {r.titular}</span>
                          {r.detalle.map(l => <span key={l.texto} data-linea style={{ fontWeight:400, fontSize:'0.76rem' }}>{l.texto}</span>)}
                        </div>
                      )
                    })()}
                    {/* Caja PR 3/4: la línea «Dólares: …» va UNA sola vez, en el cartel de arriba (menor del verificador
                        del #348). La caja aparte de dólares repetía esa línea, y su «debería · contado» ya está en
                        las filas «Debería quedar» y «Total contado» de la tabla (columna $). */}
                  </>
                )}

                {/* Ajuste obligatorio si hay diferencia */}
                {requiresAjuste && (() => {
                  // Un color por hecho (verificador #348): si nada falta y algo sobra, la caja va en oro, como el cartel.
                  const sobraSolo = resumenDiferencia(cuadra ? 0 : (diferencia ?? 0), cuadraUSD ? null : difUSD, false).estado === 'sobrante'
                  const cTxt = sobraSolo ? 'var(--c-oro-texto)' : 'var(--c-laca)'
                  return (
                  <div data-bloque="ajuste" data-tono={sobraSolo ? 'oro' : 'laca'} style={{ background: sobraSolo ? 'var(--c-oro-fondo-texto)' : 'var(--c-laca-fondo)', border:`2px solid ${sobraSolo ? 'var(--c-oro)' : 'var(--c-laca)'}`, borderRadius:2, padding:'0.875rem', marginBottom:'0.75rem' }}>
                    <div style={{ fontSize:'0.82rem', fontWeight:700, color:cTxt, marginBottom:'0.4rem' }}>
                      {recuentoResuelto
                        ? '⚠ Diferencia detectada — registrá el motivo para cerrar'
                        : '⚠ Diferencia detectada — al cerrar vas a poder recontar una vez'}
                    </div>
                    {/* Ambas monedas con la MISMA jerarquía (columnas moneda | monto), cada una con
                        signo — solo las que superan su tolerancia (misma condición de siempre). */}
                    <div style={{ display:'grid', gridTemplateColumns:'6em 1fr', rowGap:4, alignItems:'baseline', marginBottom:'0.75rem' }}>
                      {diferencia !== null && !cuadra && (
                        <>
                          <span style={{ fontSize:'0.66rem', color:'var(--c-gris)', letterSpacing:'0.1em' }}>₡ Colones</span>
                          <span style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontSize:'0.95rem', fontWeight:800, color: COLOR_TONO[textoDiferencia(diferencia, 'crc', false).tono] }}>
                            {textoDiferencia(diferencia, 'crc', false).titular}
                          </span>
                        </>
                      )}
                      {difUSD !== null && !cuadraUSD && (
                        <>
                          <span style={{ fontSize:'0.66rem', color:'var(--c-gris)', letterSpacing:'0.1em' }}>US$ Dólares</span>
                          <span style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontSize:'0.95rem', fontWeight:800, color: COLOR_TONO[textoDiferencia(difUSD, 'usd', false).tono] }}>
                            {textoDiferencia(difUSD, 'usd', false).titular}
                          </span>
                        </>
                      )}
                    </div>
                    <div style={{ fontSize:'0.68rem', color:'var(--c-gris)', marginBottom:'0.75rem' }}>
                      Al confirmar, la diferencia queda registrada como movimiento de <strong>Ajuste de cierre</strong> en Caja Fuerte (faltante resta · sobrante suma) — el saldo del sistema arranca mañana del físico contado.
                    </div>
                    {recuentoResuelto && (
                    <div style={{ display:'grid', gridTemplateColumns:'160px 1fr', gap:'0.5rem', alignItems:'end' }}>
                      <Field label="Tipo">
                        {/* Ítem 3: derivado del signo de la diferencia — solo lectura (no un select que contradiga la plata). */}
                        <div className="cierre-input" aria-label="Tipo de ajuste"
                          style={{ width:'100%', padding:'6px 8px', fontSize:'0.82rem', display:'flex', alignItems:'center', gap:6, background:'var(--c-panel)' }}>
                          <strong>{ajusteTipoDerivado}</strong>
                          <span style={{ fontSize:'0.66rem', color:'var(--c-gris)' }}>(según el signo de la diferencia)</span>
                        </div>
                      </Field>
                      <Field label={ETIQUETA_MOTIVO}>
                        {/* 21-nov: corto y distinto del «Resumen del día» (va en ajuste_motivo, no en notas). */}
                        <input value={ajusteMotivo} onChange={e => setAjusteMotivo(e.target.value)}
                          aria-label="¿Por qué hubo diferencia?"
                          placeholder={PLACEHOLDER_MOTIVO} maxLength={MOTIVO_MAX}
                          className="cierre-input"
                          style={{ width:'100%', padding:'6px 10px', fontSize:'0.82rem',
                                   ...(ajusteMotivo && !resumenRepiteMotivo ? {} : { border:'1px solid var(--c-laca)' }) }} />
                        <div aria-label="Caracteres del motivo" style={{ fontSize:'0.66rem', color:'var(--c-gris)', textAlign:'right', marginTop:2 }}>
                          {ajusteMotivo.length}/{MOTIVO_MAX}
                        </div>
                      </Field>
                    </div>
                    )}
                    {resumenRepiteMotivo && (
                      <div role="alert" style={{ fontSize:'0.72rem', color:'var(--c-laca)', marginTop:6 }}>{AVISO_RESUMEN_IGUAL_MOTIVO}</div>
                    )}
                  </div>
                  )
                })()}
              </Section>

              <button
                onClick={() => conFechaConfirmada(pedirCierre)}
                disabled={saving || turnoAbierto || ventasNVacias || (ventasNCeroReal && !confirmVentasCeroN)
                  || (postCorte && ventaSospechosaDeSerNeta(N(vnCRC), propinasPagadasDia) && !confirmVentaBrutaN)
                  || totalContadoCRC === 0 || (requiresAjuste && recuentoResuelto && !ajusteMotivo.trim()) || faltaResumen
                  || resumenRepiteMotivo}
                className="cierre-btn green">
                👁 Revisar resumen y cerrar el día →
              </button>
            </>
          )}
        </>
      )}

      {/* ── Más acciones: lo destructivo va al pie, lejos de la fecha (rediseño A3). Misma función y permisos. ── */}
      <div style={{ marginTop:'2rem', paddingTop:'1rem', borderTop:'1px solid var(--c-linea)' }}>
        <div style={{ fontSize:'0.65rem', color:'var(--c-gris)', letterSpacing:'0.1em', marginBottom:'0.5rem' }}>Más acciones</div>
        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:'0.75rem', flexWrap:'wrap',
                      background:'var(--c-laca-fondo)', border:'1px solid var(--c-laca)', borderRadius:4, padding:'0.75rem 1rem' }}>
          <div style={{ fontSize:'0.78rem', color:'var(--c-laca)', flex:'1 1 220px' }}>
            Deshace el cierre y borra todos los movimientos del día, para recargarlo desde cero. Antes muestra una vista previa.
          </div>
          <button type="button" onClick={handleBorrarDia} disabled={saving} title="Deshacer el cierre Y borrar TODOS los movimientos del día (recargar de cero)"
            style={{ background:'var(--c-laca)', border:'none', color:'var(--c-fondo)', borderRadius:4, padding:'0 14px', minHeight:44, fontSize:'0.82rem', fontWeight:600, cursor:'pointer' }}>
            🗑 Borrar TODO el día
          </button>
        </div>
      </div>

      {/* ── «Recontar» una vez: se ofrece al pedir el cierre fuera de tolerancia ── */}
      {ofertaRecuento && parcial && !completo && (
        <div className="cd-modal-overlay" onClick={() => setOfertaRecuento(false)}>
          <div className="cd-modal" onClick={e => e.stopPropagation()}>
            <div className="cd-modal-title">El conteo no cuadra</div>
            <div className="cd-modal-meta">Tolerancia ₡500 / US$1 · podés recontar UNA vez</div>
            {/* Caja PR 3/4 (SPEC §4): en palabras y con el color del hecho, igual que el cartel de la pantalla;
                antes «Diferencia: +₡1.500» siempre en rojo, aunque sobrara. Solo presentación. */}
            {(() => {
              const r = resumenDiferencia(diferencia ?? 0, difUSD, false)
              return (
                <div className={`cd-cierre-resultado ${CLASE_TONO[r.tono]}`} data-bloque="modal-diferencia" data-tono={r.tono}
                  style={{ marginBottom:'1rem', flexDirection:'column', alignItems:'flex-start', gap:'0.25rem' }}>
                  <span data-titular>Diferencia: {r.titular}</span>
                  {r.detalle.map(l => <span key={l.texto} data-linea style={{ fontWeight:400, fontSize:'0.76rem' }}>{l.texto}</span>)}
                </div>
              )
            })()}
            <div style={{ fontSize:'0.75rem', color:'var(--c-gris)', marginBottom:'1rem' }}>
              Si recontás, este primer conteo queda guardado y las separaciones quedan en blanco para contar de nuevo. Si después sigue fuera, se pide el motivo.
            </div>
            <div className="cd-modal-actions">
              <button className="tips-btn-ghost" onClick={() => { setSinRecontar(true); setOfertaRecuento(false) }}>
                No recontar — registrar el motivo
              </button>
              <button className="cd-btn-green" onClick={recontar}>↺ Recontar</button>
            </div>
          </div>
        </div>
      )}

      {/* ── CAMBIO B: resumen del cierre ANTES de confirmar (solo lectura; nada se recalcula) ── */}
      {showResumen && parcial && !completo && (
        <div className="cd-modal-overlay" onClick={() => setShowResumen(false)}>
          <div className="cd-modal" onClick={e => e.stopPropagation()}>
            <div className="cd-modal-title">Resumen del cierre del día</div>
            <div className="cd-modal-meta">{fecha} · TC ₡{tc.toLocaleString('es-CR')} · revisá antes de confirmar</div>

            {/* Ventas + propinas pagadas */}
            <div className="cd-resumen-block">
              <div className="cd-resumen-row">
                <span>Ventas Mediodía</span>
                <strong>{fi2(parcial.vm_crc)}{parcial.vm_usd > 0 ? ` · ${fd(parcial.vm_usd)}` : ''}</strong>
              </div>
              <div className="cd-resumen-row">
                <span>Ventas Noche</span>
                <strong>{fi2(N(vnCRC))}{N(vnUSD) > 0 ? ` · ${fd(N(vnUSD))}` : ''}</strong>
              </div>
              {propinasPagadasDia > 0 && (
                <div className="cd-resumen-row">
                  <span>Propinas pagadas en el cierre</span>
                  <strong data-salida style={{ color:'var(--c-tinta)' }}>{montoConSigno(-propinasPagadasDia, 'crc')}</strong>
                </div>
              )}
            </div>

            {/* Distribución del conteo físico */}
            <div className="cd-resumen-block">
              <div className="cd-resumen-row">
                <span>Caja Diaria mañana</span>
                <strong style={{ color:'var(--c-musgo)' }}>{fi2(N(sepDiariaCRC))}{N(sepDiariaUSD) > 0 ? ` · ${fd(N(sepDiariaUSD))}` : ''}</strong>
              </div>
              <div className="cd-resumen-row">
                <span>Caja Registradora</span>
                <strong>{fi2(N(sepRegCRC))}{N(sepRegUSD) > 0 ? ` · ${fd(N(sepRegUSD))}` : ''}</strong>
              </div>
              <div className="cd-resumen-row">
                <span>Remanente CF</span>
                <strong style={{ color:'var(--c-oro-texto)' }}>{fi2(N(remCRC))}{N(remUSD) > 0 ? ` · ${fd(N(remUSD))}` : ''}</strong>
              </div>
              <div className="cd-resumen-row total">
                <span>Total contado</span>
                <strong>{fi2(totalContadoCRC)}{totalContadoUSD > 0 ? ` · ${fd(totalContadoUSD)}` : ''}</strong>
              </div>
              {primerConteo && (
                <div className="cd-resumen-row">
                  <span>Primer conteo (antes del reconteo)</span>
                  <strong>{fi2(primerConteo.crc)}{primerConteo.usd > 0 ? ` · ${fd(primerConteo.usd)}` : ''}</strong>
                </div>
              )}
            </div>

            {/* Diferencia / ajuste (ya calculado). Caja PR 3/4 (SPEC §4): la diferencia en palabras con su color
                (cuadra musgo · faltó laca · sobró oro) y el ajuste que se registra en Caja Fuerte CON SIGNO por moneda
                (− sale · + entra). Los montos son los MISMOS del `ajuste` que se manda al confirmar (mismas condiciones
                `!cuadra` / `!cuadraUSD`); antes «⚠ Ajuste: Faltante — … +₡1.500» siempre en rojo y «Cuadra — sin
                diferencia» aunque faltaran ₡300 dentro de la tolerancia. */}
            {(() => {
              const r = resumenDiferencia(diferencia ?? 0, difUSD, false)
              const lineas = requiresAjuste
                ? lineasAjuste(diferencia !== null && !cuadra ? diferencia : 0, difUSD !== null && !cuadraUSD ? difUSD : 0)
                : []
              return (
                <div className={`cd-cierre-resultado ${CLASE_TONO[r.tono]}`} data-bloque="resumen-diferencia" data-tono={r.tono}
                  style={{ marginBottom:'1rem', flexDirection:'column', alignItems:'stretch', gap:'0.25rem' }}>
                  <span data-titular>Diferencia: {r.titular}</span>
                  {r.detalle.map(l => <span key={l.texto} data-linea style={{ fontWeight:400, fontSize:'0.76rem' }}>{l.texto}</span>)}
                  {lineas.length > 0 && (
                    <div data-bloque="ajuste-signo" style={{ marginTop:'0.4rem', paddingTop:'0.4rem', borderTop:'1px solid currentColor' }}>
                      <div data-titulo-ajuste style={{ fontSize:'0.72rem', fontWeight:600, color:'var(--c-tinta)' }}>{tituloAjuste(lineas, ajusteTipoDerivado)}</div>
                      {lineas.map(l => (
                        <div key={l.moneda} data-moneda={l.moneda} data-tono={l.tono}
                          style={{ display:'flex', justifyContent:'space-between', gap:'0.75rem', fontSize:'0.8rem', color:'var(--c-tinta)', fontWeight:400 }}>
                          <span>{l.etiqueta}</span>
                          <strong style={{ fontFamily:'var(--font-sans)', fontVariantNumeric:'tabular-nums', color: COLOR_TONO[l.tono] }}>{l.monto}</strong>
                        </div>
                      ))}
                      {ajusteMotivo.trim() && (
                        <div data-motivo style={{ fontSize:'0.76rem', fontWeight:400, color:'var(--c-tinta)', marginTop:'0.25rem', overflowWrap:'anywhere' }}>
                          Motivo: {ajusteMotivo.trim()}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })()}

            {notas.trim() && <div className="cd-modal-note" style={{ whiteSpace:'pre-wrap' }}>📝 Resumen del día: {notas.trim()}</div>}

            <div className="cd-modal-actions">
              <button className="tips-btn-ghost" onClick={() => setShowResumen(false)}>Volver a editar</button>
              <button className="cd-btn-green" disabled={saving || payingProp !== null || faltaResumen || resumenRepiteMotivo}
                onClick={() => { setShowResumen(false); handleConfirmCompleto() }}>
                {saving ? 'Cerrando…' : '✓ CONFIRMAR CIERRE DEL DÍA'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* (28-nov) Aviso de fecha: «Volver» es lo primario; «Sí» vale para esta fecha y sigue con lo que se pidió. */}
      {avisoFecha && diaPendiente && (
        <AvisoFechaPendiente accion="cerrar" fecha={fecha} pendiente={diaPendiente}
          onVolver={() => { setFecha(diaPendiente); setAvisoFecha(null) }}
          onSeguir={() => {
            fechaConfirmada.current = fecha; onConfirmarFecha?.(diaPendiente, fecha)
            const seguir = avisoFecha.seguir; setAvisoFecha(null); seguir?.()
          }} />
      )}

    </div>
  )
}

// ── Sub-components ─────────────────────────────────────────────
function Section({ title, icon, color, children }: { title:string; icon:string; color:string; children: React.ReactNode }) {
  return (
    <div className="cierre-card">
      <div className="cierre-card-head">
        <span style={{ fontSize:'1.1rem' }}>{icon}</span>
        <div style={{ fontSize:'0.85rem', fontWeight:600, color }}>{title}</div>
      </div>
      <div className="cierre-card-body">{children}</div>
    </div>
  )
}

// Igual que Section pero plegable — el encabezado resume (cantidad · total) y el cuerpo
// se despliega a pedido. Estado en memoria (lo maneja el padre), sin storage.
function CollapsibleSection({ title, icon, color, open, onToggle, children }: {
  title:string; icon:string; color:string; open:boolean; onToggle:() => void; children: React.ReactNode
}) {
  return (
    <div className="cierre-card">
      <button type="button" className="cierre-card-head" aria-expanded={open} onClick={onToggle}
        style={{ width:'100%', font:'inherit', textAlign:'left', cursor:'pointer', border:'none',
                 borderBottom: open ? '1px solid var(--c-linea)' : 'none' }}>
        <span style={{ fontSize:'1.1rem' }}>{icon}</span>
        <div style={{ fontSize:'0.85rem', fontWeight:600, color, flex:1 }}>{title}</div>
        <span style={{ color:'var(--c-gris)', fontSize:'0.8rem' }}>{open ? '▼' : '▶'}</span>
      </button>
      {open && <div className="cierre-card-body">{children}</div>}
    </div>
  )
}

function Row2({ children }: { children: React.ReactNode }) {
  // minmax(0, 1fr): con «1fr» la columna no baja del ancho propio del cuadro numérico y a 390 px el de dólares se
  // salía de la tarjeta (Caja PR 3/4).
  return <div style={{ display:'grid', gridTemplateColumns:'minmax(0, 1fr) minmax(0, 1fr)', gap:'0.625rem', marginBottom:'0.75rem' }}>{children}</div>
}

function Field({ label, children }: { label:string; children: React.ReactNode }) {
  return (
    <div>
      <div style={{ fontSize:'0.65rem', color:'var(--c-gris)', letterSpacing:'0.1em', marginBottom:4 }}>{label}</div>
      {children}
    </div>
  )
}

function MontoInput({ prefix, value, onChange, compact, nombre, ilegible, onIlegible }: {
  prefix: string; value: number|''; onChange: (v: number|'') => void; compact?: boolean
  /** R31: nombre del cuadro (aria-label y aviso), marca de ilegible y cómo avisarla al padre. */
  nombre?: string; ilegible?: boolean; onIlegible?: (malo: boolean) => void
}) {
  // Si el cuadro se desmonta, su marca de ilegible se borra: al volver a montarse no trae ese texto y una marca vieja
  // haría decir «no es un número» con el cuadro vacío (lección del #326).
  const onIlegibleRef = useRef(onIlegible)
  useEffect(() => { onIlegibleRef.current = onIlegible })
  useEffect(() => () => onIlegibleRef.current?.(false), [])
  return (
    <>
      <div className="cierre-monto" style={{ height: compact ? 34 : 38, borderColor: ilegible ? 'var(--c-laca)' : undefined }}>
        <span className="pfx" style={{ fontSize: compact ? '0.72rem' : '0.82rem' }}>{prefix}</span>
        <input
          type="number" min={0} step="any" value={value} aria-label={nombre} aria-invalid={ilegible || undefined}
          onInput={e => onIlegible?.(marcaIlegible(e.currentTarget))}
          onChange={e => { onIlegible?.(marcaIlegible(e.currentTarget)); onChange(e.target.value === '' ? '' : Number(e.target.value)) }}
          style={{ fontSize: compact ? '0.82rem' : '0.9rem' }}
          placeholder="0"
        />
      </div>
      {ilegible && (
        <div role="alert" style={{ fontSize: '0.66rem', color: 'var(--c-laca)', marginTop: 2 }}>No es un número — corregilo o borralo</div>
      )}
    </>
  )
}
