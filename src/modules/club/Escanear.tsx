/**
 * Escanear — un solo botón en caja (SPEC §2.4).
 *  · Cupón vigente → PEDIDO (de los abiertos en el PoS) → una sola confirmación con todo a la vista (E14: personas ya puestas
 *    según el pax, «Aplicá el 10 % en el PoS» y qué se registra) → «+N personas a {referente}». Igual con la tarjeta vieja.
 *    Plan B si el pedido ya se cerró o la lista no carga: elegir la factura de las últimas 2 h (en la tarjeta física, mig
 *    174: las cobradas hoy o buscarla por tiquete hasta 3 días atrás).
 *  · Pase de referente (/r/) → saldo y «Tarjeta vieja». NO habilita el canje (R-01): cualquiera puede
 *    tener una foto del QR de la recepción.
 *  · Código de canje (/k/, 6 caracteres, lo genera el referente en su portal y vence a los 10 min) →
 *    canje (1 / 1,5 / 2). Respaldo sin celular: «Canje sin celular», solo owner o manager, con nota.
 *  · Usado, vencido, dado de baja o desconocido → una línea clara.
 *  Plan B: código a mano y búsqueda (nombre, negocio o últimos 4 del teléfono), que busca mientras se escribe.
 *  · «Tarjeta vieja» (piloto; decisión del dueño 11-nov, puesta al día 16-nov): el cliente llega con la tarjeta de
 *    papel de un anfitrión. La caja toca el botón (o escanea el QR único de caja) → busca al anfitrión → se abre su ficha
 *    en «Tarjeta vieja» → pedido → confirmar. Es el MISMO camino de servidor de siempre (`club_tarjeta_manual`: interruptor
 *    del local, topes y excepción para revisión): la pantalla no agrega reglas. Solo anfitriones ya inscriptos; el botón
 *    solo aparece con `tarjeta_manual_activa` en el local. La caja no muestra ningún QR.
 *  · Mig 236: en la ficha de un anfitrión que no es socio, «Sumar como socio del Local Club» (owner, manager, cajero).
 *  · Mig 283: con el CÓDIGO DE CANJE /k/ (6 caracteres, 10 min) del ENCARGADO de un negocio cuyo equipo llegó a la meta
 *    del mes, «Invitación grupal del equipo»: el cajero elige el pedido y carga cuántos integrantes vinieron (≤ equipo
 *    activo + encargado y ≤ pax del pedido); se registran esos créditos de una sola vez (un solo uso; no toca el saldo del
 *    encargado) y el código queda gastado. Con el pase /r/, el QR de socio /s/ o buscando por nombre NO aparece.
 * Idempotencia: un `p_op` por intento; si falla la red, el reintento usa el mismo.
 */
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import {
  resolverQR, resolverMiembro, usarCupon, canjear, canjeAprobado, avisoCanje, tarjetaManual, buscar, aClubError, nuevoOp,
  opcionesCanje, fmtCreditos, fmtCreditosCrc, fmtColones, MSG_REFERENTE_INACTIVO, getPedidosAbiertos, getFacturasRecientes, buscarFacturas, posDePedido, posDeFactura,
  describirPos, describirPedido, describirFactura, marcaFactura, socioAltaCaja, socioValidar, registrarVisitaSocio, tokenPortal, getEdadSocio, type EdadSocio, type QueAplicar,
  type ResolverCupon, type ResolverReferente, type ResolverCanje, type ResolverSocio, type BusquedaFila, type ClubError, type PosRef, type PedidoAbierto,
  type FacturaReciente, conPremioDeReto, type RetoEnCaja, getCumpleEnCaja, type CumpleEnCaja, usarCumple,
  ClubError as ErrorClub, digitosTiquete, MIN_DIGITOS_TIQUETE, MSG_TIQUETE_NO_APARECE, getTarjetaManualActiva, consultaBusquedaValida, localActual, getTopeTarjetaDia,
  getInvitacionesCaja, usarInvitacionGrupal, type InvitacionCaja,
} from '../../shared/api/club'
import { textoConfirmaInvitacion, textoInvitacionUsada, fechaCR } from './encargadoTexto'
import { dateCR, todayCR } from '../../shared/utils'
import { cumpleDelFormulario, MESES_CORTOS, textoCumpleCaja } from './cumple'
import { parsearQR, urlPortal, esQrCaja } from './qrFormato'
import { linkAltaWhatsApp, puedeMandarLinkPortal, tokenDelAlta } from './altaWhatsApp'
import { ConfirmarWhatsApp } from './ConfirmarWhatsApp'
import { esCuentaSinCreditos, MSG_EQUIPO_SIN_CANJE } from './equipo'
import { pideEdadAlValidar } from './edadSocio'
import { SumarSocioFicha } from './SumarSocio'
import { AvisoAltaProvisional } from './ConfirmarAltaEscaneo'
import { Aviso, Btn, Card, Chip } from './ui'
import { AplicarEnPos, ConfirmarRegistro } from './ConfirmarRegistro'
import { anotarSinConfirmar, borrarSinConfirmar, esRechazoFinal, leerSinConfirmar, operacionYaEntro, rechazoProbado, SIN_COMPROBAR } from './registroSinConfirmar'
import { limitePersonas, MARCA_PROMO, nPersonasTxt, paxValido, PCT_BENEFICIO, personasDelPedido, textoAplicar, type BeneficioCaja } from './beneficioCaja'
import { AvisoPrimeros90 } from './Primeros90'
import { C, inputStyle, labelStyle, fmtFechaHora, TIPO_MIEMBRO_LABEL } from './estilos'
import { useAuth } from '../../shared/hooks/useAuth'
import { tokenQrEmpleado, leerQrEmpleado, registrarDescuentoEmpleado } from '../../shared/api/descuentos'
import { LOCAL_PRINCIPAL } from '../../shared/utils/ordenLocales'

const LectorQR = lazy(() => import('./LectorQR'))

export const MSG_CUMPLE_FALTA = 'Cumpleaños: elegí día y mes y marcá el permiso, o dejalo todo vacío.'
export const MSG_CUMPLE_INVALIDO = 'Cumpleaños: esa fecha no existe (revisá día y mes).'

/** Mig 174: la marca de una factura del plan B que ya tiene una tarjeta o un cupón cargado. */
export const MSG_FACTURA_USADA = 'Ya tiene una tarjeta o un cupón cargado: no se puede usar otra vez'

type Actual =
  | { kind: 'cupon'; r: ResolverCupon; codigo: string }
  | { kind: 'referente'; r: ResolverReferente; codigo: string }
  | { kind: 'canje'; r: ResolverCanje; codigo: string }
  | { kind: 'socio'; r: ResolverSocio; codigo: string }
type Accion = 'usar' | 'canje' | 'tarjeta' | 'aprobado'
type ModoRef = 'tarjeta' | 'aprobado'
type Mensaje = { tono: 'ok' | 'error' | 'info'; texto: string; link?: { href: string; texto: string }; aplicar?: BeneficioCaja }

/** Búsqueda mientras se escribe: espera entre la última tecla y la consulta (la base tiene un tope de búsquedas por minuto). */
export const ESPERA_BUSQUEDA_MS = 450
/** (16-nov, decisión del dueño) Artículo del PoS con la tarjeta vieja: el mismo del cupón (vale ₡0, es la marca). */
export const MARCA_TARJETA_VIEJA = MARCA_PROMO
export const MSG_TARJETA_VIEJA_APAGADA = 'La tarjeta vieja está apagada en este local: registrá la visita con el cupón del turista.'
export const MSG_SIN_RESULTADOS_VIEJA = 'Sin resultados. Si el anfitrión no está inscripto, no se puede cargar su tarjeta: avisale al manager.'

export default function Escanear() {
  const { profile } = useAuth()
  const gestiona = profile?.role === 'owner' || profile?.role === 'manager'
  const [camara, setCamara]       = useState(false)
  const [manual, setManual]       = useState('')
  const [q, setQ]                 = useState('')
  const [resultados, setResultados] = useState<BusquedaFila[] | null>(null)
  const [cargando, setCargando]   = useState(false)
  const [actual, setActual]       = useState<Actual | null>(null)
  const [msg, setMsg]             = useState<Mensaje | null>(null)
  // «Tarjeta vieja»: solo una entrada de pantalla; lo demás es «Tarjeta vieja»
  const [vieja, setVieja]         = useState(false)
  const [tarjetaActiva, setTarjetaActiva] = useState<boolean | null>(null)   // null = todavía no se sabe
  const [buscando, setBuscando]   = useState(false)
  const [topeDia, setTopeDia]     = useState<number | null>(null)   // tope diario de la tarjeta vieja (null = no se sabe)
  const turnoBusqueda = useRef(0)
  // Mig 284: QR del empleado (descuento de empleado 30 %): quién es, y el pedido al que se liga.
  const [empleado, setEmpleado]   = useState<{ token: string; nombre: string } | null>(null)

  useEffect(() => {
    let vivo = true
    getTarjetaManualActiva().then(v => { if (vivo) setTarjetaActiva(v) }).catch(() => { if (vivo) setTarjetaActiva(false) })
    getTopeTarjetaDia().then(v => { if (vivo) setTopeDia(v) }).catch(() => { /* sin el dato, lo controla la base */ })
    return () => { vivo = false }
  }, [])

  // El aviso final con el descuento se tiene que ver aunque se haya confirmado abajo en la pantalla.
  const avisoRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (msg?.aplicar) avisoRef.current?.scrollIntoView?.({ block: 'center' }) }, [msg])

  // formularios
  const [personas, setPersonas]   = useState('')
  const [pos, setPos]             = useState<PosRef | null>(null)
  const [pax, setPax]             = useState<number | null>(null)   // personas del pedido en el PoS; null = no vino
  const [creditos, setCreditos]   = useState<number | null>(null)
  const [modoRef, setModoRef]     = useState<ModoRef>('tarjeta')
  const [nota, setNota]           = useState('')
  const [confirmando, setConfirmando] = useState(false)
  const [enviando, setEnviando]   = useState(false)
  const [errAccion, setErrAccion] = useState<ClubError | null>(null)

  const [previo, setPrevio]       = useState<string | null>(null)   // hora del registro sin respuesta que se retomó

  const enVuelo = useRef(false)   // candado síncrono: el segundo toque llega antes de que se pinte el botón apagado
  // un p_op por intento y por acción; se descarta al terminar bien o al cambiar de cuenta
  const ops = useRef<Partial<Record<Accion, string>>>({})
  const opDe = (a: Accion) => (ops.current[a] ??= nuevoOp())

  function limpiarFormularios() {
    setPersonas(''); setPos(null); setPax(null); setCreditos(null); setConfirmando(false); setErrAccion(null); setModoRef('tarjeta'); setNota(''); setPrevio(null)
  }

  /** De qué cupón o tarjeta vieja es el registro en pantalla (null en el canje y en el socio, que siguen como estaban). */
  const idRegistro = actual?.kind === 'cupon' ? actual.codigo.toUpperCase() : actual?.kind === 'referente' && modoRef === 'tarjeta' ? actual.r.datos.id : null
  const usuario = profile?.id ?? ''
  const vivo = useRef(true)
  useEffect(() => { vivo.current = true; return () => { vivo.current = false } }, [])
  /** Si esta misma tarjeta tiene un envío sin respuesta, se retoma ese (misma operación, pedido y personas) antes que nada. */
  function retomarSinConfirmar(b: BeneficioCaja, id: string) {
    const r = leerSinConfirmar(usuario, b, id)
    if (!r) return
    ops.current[b === 'cupon' ? 'usar' : 'tarjeta'] = r.op
    setPersonas(String(r.personas)); setPos(r.pos); setPax(r.pax); setPrevio(r.hora); setErrAccion(new ErrorClub('Sin conexión', true))
  }

  const beneficio: BeneficioCaja = actual?.kind === 'cupon' ? 'cupon' : 'tarjeta'
  /** Elegir el pedido deja puestas sus personas (E14). Sin pax en el PoS, quedan vacías: se piden. */
  function elegirPos(p: PosRef | null, paxPedido?: number | null) {
    if (idRegistro) setErrAccion(null)                  // lo rechazado era de lo elegido antes
    if (p) setMsg(m => (m?.aplicar ? null : m))         // el éxito de la mesa anterior no se mezcla con esta
    const n = p ? paxValido(paxPedido) : null
    setPos(p); setPax(n); setPersonas(personasDelPedido(beneficio, n, topeDia))
  }

  function cambiarPersonas(v: string) { setPersonas(v); setErrAccion(null) }

  function abrirTarjetaVieja() {
    if (tarjetaActiva !== true) { setVieja(false); setActual(null); setMsg({ tono: 'error', texto: MSG_TARJETA_VIEJA_APAGADA }); return }
    turnoBusqueda.current++
    setActual(null); setMsg(null); setResultados(null); setQ(''); setCamara(false); setVieja(true)
  }
  function cerrarTarjetaVieja() { turnoBusqueda.current++; setVieja(false); setResultados(null); setQ(''); setBuscando(false) }

  async function resolver(texto: string, silencioso = false) {
    // El QR de caja no es un código del Club: es el atajo a «Tarjeta vieja». No da ningún permiso.
    if (esQrCaja(texto)) { abrirTarjetaVieja(); return }
    // Mig 284: el QR propio del empleado (SATORI-EMP:…) no es del Club: abre el descuento de empleado.
    const tokEmp = tokenQrEmpleado(texto)
    if (tokEmp) {
      setActual(null); setMsg(null); setCargando(true)
      try { const r = await leerQrEmpleado(tokEmp, localDescuento()); setEmpleado({ token: tokEmp, nombre: r.nombre }) }
      catch (e) { setEmpleado(null); setMsg({ tono: 'error', texto: aClubError(e).message }) }
      finally { setCargando(false) }
      return
    }
    const p = parsearQR(texto)
    if (p.tipo === 'desconocido' || !p.codigo) {
      setActual(null); setMsg({ tono: 'error', texto: 'Código no reconocido. Probá de nuevo o buscá por nombre.' })
      return
    }
    setCargando(true); if (!silencioso) setMsg(null)
    try {
      const r = await resolverQR(texto)
      if (r.tipo === 'cupon') {
        setActual({ kind: 'cupon', r, codigo: p.codigo })
      } else if (r.tipo === 'referente') {
        setActual({ kind: 'referente', r, codigo: p.codigo })
      } else if (r.tipo === 'canje') {
        setActual({ kind: 'canje', r, codigo: p.codigo })
      } else if (r.tipo === 'socio') {
        setActual({ kind: 'socio', r, codigo: p.codigo })
      } else {
        setActual(null); setMsg({ tono: 'error', texto: 'Código no reconocido: no es un cupón, un código de canje ni un pase vigente. Probá de nuevo, escribilo a mano o buscá al referente por nombre.' })
      }
      if (!silencioso) {
        ops.current = {}; limpiarFormularios()
        if (r.tipo === 'cupon') retomarSinConfirmar('cupon', p.codigo.toUpperCase())
        else if (r.tipo === 'referente') retomarSinConfirmar('tarjeta', r.datos.id)
      }
    } catch (e) {
      // Releer la ficha después de registrar (silencioso): si falla, el aviso de éxito queda; no se pisa con un error.
      if (!silencioso) setMsg({ tono: 'error', texto: aClubError(e).message })
    } finally {
      setCargando(false)
    }
  }

  // Una búsqueda a la vez: si llega la respuesta de una consulta vieja (se siguió escribiendo), se descarta.
  const buscarAhora = useCallback(async (texto: string) => {
    const turno = ++turnoBusqueda.current
    setBuscando(true); setMsg(null)
    try {
      const filas = await buscar(texto)
      if (turno === turnoBusqueda.current) setResultados(filas)
    } catch (e) {
      if (turno === turnoBusqueda.current) { setResultados(null); setMsg({ tono: 'error', texto: aClubError(e).message }) }
    } finally {
      if (turno === turnoBusqueda.current) setBuscando(false)
    }
  }, [])
  const onBuscar = () => { if (consultaBusquedaValida(q)) void buscarAhora(q) }

  // Búsqueda mientras se escribe, sobre la misma `club_buscar` (3 caracteres; la base registra y topea cada búsqueda).
  useEffect(() => {
    if (!consultaBusquedaValida(q)) { turnoBusqueda.current++; return }   // una respuesta en vuelo ya no se muestra
    const id = setTimeout(() => { void buscarAhora(q) }, ESPERA_BUSQUEDA_MS)
    return () => clearTimeout(id)
  }, [q, buscarAhora])

  async function elegir(f: BusquedaFila) {
    turnoBusqueda.current++; setResultados(null); setQ(''); setVieja(false); setBuscando(false)
    // De baja no se abre, salvo que haya quedado un registro sin confirmar: ese hay que poder reintentarlo.
    if (f.estado !== 'activo' && !leerSinConfirmar(usuario, 'tarjeta', f.id)) { setActual(null); setMsg({ tono: 'error', texto: MSG_REFERENTE_INACTIVO }); return }
    setCargando(true)
    try {
      // CLUB-AUD-30: la caja no lee el código del QR; la ficha llega por función (saldo, sin canje: R-01).
      const r = await resolverMiembro(f.id)
      if (r.tipo !== 'referente') throw new Error('No se encontró la cuenta del referente: buscalo de nuevo o escaneá su QR')
      setActual({ kind: 'referente', r, codigo: '' }); ops.current = {}; limpiarFormularios()
      retomarSinConfirmar('tarjeta', r.datos.id)
    } catch (e) {
      setMsg({ tono: 'error', texto: aClubError(e).message })
    } finally {
      setCargando(false)
    }
  }

  function cerrarCuenta() { setActual(null); ops.current = {}; limpiarFormularios() }
  /** «✕»: mientras se guarda no se cierra (la respuesta caería sobre otra ficha). */
  function cerrarPorToque() { if (!enVuelo.current) cerrarCuenta() }

  /**
   * Vuelve a leer la ficha del anfitrión después de una operación. Si se abrió por «Buscar» (o por «Tarjeta vieja») no hay
   * código que volver a resolver: se relee por su id. Antes se llamaba a `resolver('')`, que borraba el aviso de éxito y
   * mostraba «Código no reconocido…» aunque el registro había quedado guardado.
   */
  async function refrescarFicha(a: Actual) {
    if (a.codigo || (a.kind !== 'referente' && a.kind !== 'canje')) { await resolver(a.codigo, true); return }
    try {
      const r = await resolverMiembro(a.r.datos.id)
      if (r.tipo === 'referente') setActual({ kind: 'referente', r, codigo: '' }); else setActual(null)
    } catch { setActual(null) }   // la operación ya quedó: sin ficha, se vuelve al inicio con el aviso de éxito
  }

  async function confirmar() {
    if (!actual || enVuelo.current) return
    enVuelo.current = true
    setEnviando(true)
    if (!idRegistro) setErrAccion(null)   // en el cupón y la tarjeta, la duda queda a la vista hasta que haya respuesta
    const habiaDuda = !!idRegistro && !!errAccion?.esRed
    const opReg: Accion = beneficio === 'cupon' ? 'usar' : 'tarjeta'
    if (idRegistro && pos) {
      const hora = previo ?? new Date().toLocaleTimeString('es-CR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Costa_Rica' })
      anotarSinConfirmar(usuario, beneficio, idRegistro, { op: opDe(opReg), personas: Number(personas), pos, pax, hora })
    }
    // Con la pantalla ya cerrada nadie vio la respuesta: queda anotado, y al volver a escanear se muestra.
    const resuelto = () => { if (idRegistro && vivo.current) borrarSinConfirmar(usuario, beneficio, idRegistro) }
    try {
      if (actual.kind === 'cupon') {
        const n = Number(personas)
        const s = await usarCupon(actual.codigo, n, pos!, opDe('usar'))
        if (!s) throw new ErrorClub('', true)   // la función siempre devuelve una fila: sin ella no hay confirmación
        resuelto()
        setMsg(s?.pendientes > 0
          ? { tono: 'info', aplicar: 'cupon', texto: `Cupón registrado. Las ${n} ${n === 1 ? 'persona queda' : 'personas quedan'} pendientes de aprobación: ${actual.r.datos.referente} es anfitrión nuevo y pasó el tope del mes. Lo aprueba un manager en Miembros.` }
          : { tono: 'ok', aplicar: 'cupon', texto: `+${nPersonasTxt(n)} a ${actual.r.datos.referente}` })
        cerrarCuenta()
      } else if (actual.kind === 'canje' && creditos != null) {
        // El código queda usado: se cierra la cuenta (volver a escanearlo diría «ya se usó»).
        const s = await canjear(actual.r.datos.id, actual.codigo, creditos, pos!, opDe('canje'))
        const vc = actual.r.datos.valor_credito_crc
        const texto = `Canje de ${fmtCreditosCrc(creditos, vc)} a ${actual.r.datos.nombre}. Le ${Number(s.creditos) === 1 ? 'queda' : 'quedan'} ${fmtCreditosCrc(s.creditos, vc)}.`
        setMsg({ tono: 'ok', texto })
        cerrarCuenta()
        // Aviso al referente (hasta que lo mande el pase de Wallet): link de WhatsApp con el canje y el saldo.
        if (s.movimiento) {
          avisoCanje(s.movimiento)
            .then(href => { if (href) setMsg({ tono: 'ok', texto, link: { href, texto: 'Avisarle por WhatsApp' } }) })
            .catch(() => { /* sin aviso: el canje ya quedó */ })
        }
      } else if (modoRef === 'aprobado' && creditos != null) {
        const s = await canjeAprobado(actual.r.datos.id, creditos, pos!, opDe('aprobado'), nota.trim())
        const vc = 'valor_credito_crc' in actual.r.datos ? actual.r.datos.valor_credito_crc : undefined
        setMsg({ tono: 'ok', texto: `Canje sin celular de ${fmtCreditosCrc(creditos, vc)} a ${actual.r.datos.nombre}. Le ${Number(s.creditos) === 1 ? 'queda' : 'quedan'} ${fmtCreditosCrc(s.creditos, vc)}.` })
        delete ops.current.aprobado; limpiarFormularios()
        await refrescarFicha(actual)
      } else if (modoRef === 'tarjeta') {
        const n = Number(personas)
        if (!await tarjetaManual(actual.r.datos.id, n, pos!, opDe('tarjeta'))) throw new ErrorClub('', true)
        resuelto()
        setMsg({ tono: 'ok', aplicar: 'tarjeta', texto: `Tarjeta vieja: +${n} ${n === 1 ? 'persona' : 'personas'} a ${actual.r.datos.nombre}` })
        delete ops.current.tarjeta; limpiarFormularios()
        await refrescarFicha(actual)
      }
    } catch (e) {
      // Sin prueba de que no quedó, el p_op se conserva: el reintento no duplica.
      const ce = aClubError(e)
      if (!idRegistro) setErrAccion(ce)
      else if (!rechazoProbado(ce.pg, habiaDuda) || operacionYaEntro(ce.message)) setErrAccion(new ErrorClub(ce.message, true, ce.pg && !ce.esRed ? SIN_COMPROBAR : null, ce.pg))
      else {
        // Probado que no quedó. Lo que se corrija es OTRO registro, con otra operación: con la misma, la base
        // devolvería el resultado de la anterior (compara tarjeta y personas, no el pedido).
        resuelto(); delete ops.current[opReg]; setPrevio(null); setErrAccion(ce)
      }
      setConfirmando(false)
    } finally {
      enVuelo.current = false; setEnviando(false)
    }
  }

  const nPersonas = Number(personas)
  const personasOk = Number.isInteger(nPersonas) && nPersonas >= 1 && nPersonas <= limitePersonas(beneficio, pax, topeDia).max
  const facturaOk = pos !== null

  return (
    <div className="tips-body" style={{ maxWidth: 560, display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      {msg && (
        <div ref={avisoRef}><Aviso tono={msg.tono} onClose={() => setMsg(null)}>
          {msg.aplicar && <div style={{ marginBottom: 8 }}><AplicarEnPos beneficio={msg.aplicar} /></div>}
          {msg.aplicar ? <div>{msg.texto}</div> : msg.texto}
          {msg.link && (
            <div style={{ marginTop: 8 }}>
              <a href={msg.link.href} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 700, color: 'inherit' }}>{msg.link.texto} ↗</a>
            </div>
          )}
        </Aviso></div>
      )}

      {empleado && !actual && (
        <PanelDescuentoEmpleado empleado={empleado} onCerrar={() => setEmpleado(null)}
          onHecho={t => { setEmpleado(null); setMsg({ tono: 'ok', texto: t }) }} />
      )}

      {!actual && !empleado && (
        <>
          {camara ? (
            <Suspense fallback={<div style={{ textAlign: 'center', padding: '2rem', color: C.muted }}>Abriendo cámara…</div>}>
              <LectorQR onCerrar={() => setCamara(false)} onDetectar={t => { setCamara(false); resolver(t) }} />
            </Suspense>
          ) : (
            <Btn big onClick={() => { cerrarTarjetaVieja(); setMsg(null); setCamara(true) }} style={{ fontSize: '1.35rem', padding: '1.6rem 1rem' }}>
              📷 Escanear
            </Btn>
          )}

          {/* Piloto: solo con la tarjeta vieja (`tarjeta_manual`) encendida en el local. Termina en la ficha con «Tarjeta vieja» (mismo servidor). */}
          {tarjetaActiva === true && !vieja && !camara && (
            <Btn big variant="secondary" onClick={abrirTarjetaVieja}>Tarjeta vieja</Btn>
          )}
          {vieja && (
            <Card style={{ border: `2px solid ${C.ink}` }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                <div>
                  <strong style={{ fontSize: '1.1rem' }}>Tarjeta vieja</strong>
                  <div style={{ fontSize: '0.85rem', color: C.muted, marginTop: 2 }}>
                    Llegó con la tarjeta de papel de un anfitrión (sin QR): buscalo (nombre, negocio o los últimos 4 del teléfono) y
                    elegilo de la lista. Solo anfitriones ya inscriptos. No le muestres ningún QR al cliente.
                  </div>
                </div>
                <Btn variant="ghost" onClick={cerrarTarjetaVieja} aria-label="Volver">✕</Btn>
              </div>
              <Buscador q={q} setQ={setQ} onBuscar={onBuscar} buscando={buscando} resultados={resultados} elegir={elegir}
                rotulo="Anfitrión de la tarjeta" sinResultados={MSG_SIN_RESULTADOS_VIEJA} enfocar />
            </Card>
          )}

          {!vieja && <>

          <Card>
            <form onSubmit={e => { e.preventDefault(); if (manual.trim()) { resolver(manual); setManual('') } }}
              style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
              <label style={{ flex: 1 }}>
                <span style={labelStyle}>Código a mano</span>
                <input value={manual} onChange={e => setManual(e.target.value)} placeholder="Cupón, canje, socio o pase" aria-label="Código a mano: cupón (10), canje (6), socio (9) o pase (8)"
                  autoCapitalize="characters" autoComplete="off" style={{ ...inputStyle, textTransform: 'uppercase', letterSpacing: '0.12em' }} />
              </label>
              <Btn type="submit" disabled={cargando || !manual.trim()}>Ver</Btn>
            </form>
          </Card>

          <Card>
            <Buscador q={q} setQ={setQ} onBuscar={onBuscar} buscando={buscando} resultados={resultados} elegir={elegir}
              rotulo="Buscar referente (plan B)" sinResultados="Sin resultados." />
          </Card>
          <NuevoSocio rol={profile?.role}
            onHecho={(t, href) => setMsg({ tono: 'ok', texto: t, ...(href ? { link: { href, texto: 'Mandarle su link por WhatsApp' } } : {}) })} />
          </>}
          {cargando && <div style={{ textAlign: 'center', color: C.muted }}>Buscando…</div>}
        </>
      )}

      {actual?.kind === 'cupon' && (
        <PanelCupon a={actual} personas={personas} setPersonas={cambiarPersonas} pos={pos} setPos={elegirPos} pax={pax} topeDia={topeDia}
          personasOk={personasOk} facturaOk={facturaOk} confirmando={confirmando} setConfirmando={setConfirmando}
          enviando={enviando} err={errAccion} onConfirmar={confirmar} onCerrar={cerrarPorToque} previo={previo} onRevisar={() => setErrAccion(null)} />
      )}

      {actual?.kind === 'socio' && (
        <PanelSocio d={actual.r.datos} rol={profile?.role} onCerrar={cerrarCuenta}
          onValidado={async t => { await resolver(actual.codigo, true); setMsg({ tono: 'ok', texto: t }) }} />
      )}

      {(actual?.kind === 'referente' || actual?.kind === 'canje') && (
        <PanelReferente a={actual} gestiona={gestiona} nota={nota} setNota={setNota}
          modo={modoRef} setModo={m => {
            // Con la tarjeta enviándose o sin respuesta, cambiar de modo (o volver a tocar «Tarjeta vieja») no la destraba.
            if (enVuelo.current || (modoRef === 'tarjeta' && (m === 'tarjeta' || errAccion?.esRed))) return
            setModoRef(m); setCreditos(null); setConfirmando(false); setErrAccion(null) }}
          creditos={creditos} setCreditos={setCreditos} personas={personas} setPersonas={cambiarPersonas}
          pos={pos} setPos={elegirPos} pax={pax} topeDia={topeDia} personasOk={personasOk} facturaOk={facturaOk}
          confirmando={confirmando} setConfirmando={setConfirmando} enviando={enviando} err={errAccion}
          onConfirmar={confirmar} onCerrar={cerrarPorToque} previo={previo} onRevisar={() => setErrAccion(null)} />
      )}

      {/* Mig 236: un anfitrión (referente, concierge o equipo) que no es socio suma el rol acá, sin otra ficha. */}
      {actual?.kind === 'referente' && actual.r.datos.estado === 'activo' && (
        <SumarSocioFicha key={actual.r.datos.id} miembro={actual.r.datos.id} nombre={actual.r.datos.nombre} rol={profile?.role}
          onHecho={t => setMsg({ tono: 'ok', texto: t })} />
      )}
    </div>
  )
}

// ── Piezas ──────────────────────────────────────────────────────────────────

/**
 * Buscador de anfitriones (plan B y «Tarjeta vieja»): busca mientras se escribe (y con el botón), sobre `club_buscar`.
 * Muestra nombre, negocio, tipo y créditos; nunca teléfono, email ni el código del QR (CLUB-AUD-30).
 */
function Buscador({ q, setQ, onBuscar, buscando, resultados, elegir, rotulo, sinResultados, enfocar }: {
  q: string; setQ: (s: string) => void; onBuscar: () => void; buscando: boolean
  resultados: BusquedaFila[] | null; elegir: (f: BusquedaFila) => void; rotulo: string; sinResultados: string; enfocar?: boolean
}) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { if (enfocar) ref.current?.focus() }, [enfocar])
  const corta = q.trim().length > 0 && !consultaBusquedaValida(q)
  return (
    <>
      <form onSubmit={e => { e.preventDefault(); onBuscar() }} style={{ display: 'flex', gap: 8, alignItems: 'flex-end', marginTop: enfocar ? 10 : 0 }}>
        <label style={{ flex: 1 }}>
          <span style={labelStyle}>{rotulo}</span>
          <input ref={ref} value={q} onChange={e => setQ(e.target.value)} placeholder="Nombre, negocio o tel." aria-label="Buscar referente por nombre, negocio o últimos 4 del teléfono"
            autoComplete="off" style={inputStyle} />
        </label>
        <Btn type="submit" variant="secondary" disabled={!consultaBusquedaValida(q)}>Buscar</Btn>
      </form>
      {corta && <div style={{ marginTop: 6, color: C.muted, fontSize: '0.82rem' }}>Escribí al menos 3 letras (o los últimos 4 del teléfono).</div>}
      {buscando && !corta && q.trim() !== '' && <div style={{ marginTop: 8, color: C.muted, fontSize: '0.9rem' }}>Buscando…</div>}
      {resultados && !corta && (
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }} aria-live="polite">
          {resultados.length === 0 && <div style={{ color: C.muted, fontSize: '0.9rem' }}>{sinResultados}</div>}
          {resultados.map(f => (
            <button key={f.id} onClick={() => elegir(f)}
              style={{ textAlign: 'left', background: C.paper, border: `1px solid ${C.border}`, borderRadius: 8, padding: '0.7rem 0.8rem', cursor: 'pointer', minHeight: 44 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <strong>{f.nombre}</strong>
                {/* D7 A (mig 157): el equipo no tiene créditos (el saldo de antes quedó congelado) */}
                <span>{f.tipo === 'equipo' ? 'sin créditos' : `${fmtCreditos(f.creditos)} cr.`}</span>
              </div>
              <div style={{ fontSize: '0.78rem', color: C.muted, display: 'flex', gap: 6, alignItems: 'center' }}>
                {f.negocio ?? 'Sin negocio'} · {TIPO_MIEMBRO_LABEL[f.tipo] ?? f.tipo}
                {f.estado !== 'activo' && <Chip color={C.red}>baja</Chip>}
              </div>
            </button>
          ))}
        </div>
      )}
    </>
  )
}

/** «del 21/12 · » si el pedido se abrió otro día (la clave es `pedido:<fecha>:<n>`); vacío si es de hoy. */
function fechaPedido(clave: string | null | undefined): string {
  const m = /^pedido:(\d{4})-?(\d{2})-?(\d{2}):/.exec(clave ?? '')
  return m && `${m[1]}-${m[2]}-${m[3]}` !== todayCR() ? `del ${m[3]}/${m[2]} · ` : ''
}

/**
 * Pedido del PoS: lista de pedidos abiertos del local (puente, ~75 s). Un toque elige; el servidor guarda
 * el pedido y la hora del escaneo. Plan B si el pedido ya se cerró o la lista no carga: la lista de
 * facturas cobradas de las últimas 2 h (hora, total, mesa si tiene; S0b: también las que esperan el cierre de caja, marcadas).
 * `modoTarjeta` (SOLO la tarjeta física del referente, mig 174, decisión del dueño 15-nov): la lista trae las cobradas
 * HOY (día CR), se busca por los últimos dígitos del tiquete hasta 3 días CR atrás (para cargar al día siguiente una
 * tarjeta de anoche) y una factura que ya tiene tarjeta o cupón se muestra marcada y no se elige (la base también la
 * frena). Cupón, canje y visita de socio siguen igual que antes.
 * `compacto` (E14, cupón y tarjeta vieja): con uno elegido queda solo ese y «Cambiar», para que la confirmación se vea
 * entera. `set` recibe además el pax del pedido (una factura no lo trae); no viaja a la base.
 */
function SelectorPedido({ v, set, modoTarjeta = false, compacto = false, fijo = false }: {
  v: PosRef | null; set: (p: PosRef | null, pax?: number | null) => void; modoTarjeta?: boolean; compacto?: boolean; fijo?: boolean
}) {
  const [pedidos, setPedidos] = useState<PedidoAbierto[] | null>(null)
  const [facturas, setFacturas] = useState<FacturaReciente[] | null>(null)
  const [err, setErr] = useState<string | false>(false)
  const [errB, setErrB] = useState<string | false>(false)
  const [tiquete, setTiquete] = useState('')
  /** null = la lista de hoy; si no, los dígitos buscados */
  const [buscado, setBuscado] = useState<string | null>(null)
  const [planB, setPlanB] = useState(v?.modo === 'factura')
  const cargar = useCallback(() => {
    setErr(false); setPedidos(null)
    getPedidosAbiertos().then(p => { setPedidos(p); if (p.length === 0) setPlanB(true) })
      .catch(e => {
        // CLUB-AUD-27: sin puente al día, la lista no es confiable → plan B con el motivo.
        const m = aClubError(e).message
        setErr(/puente sin datos/i.test(m) ? 'Puente sin datos.' : 'No se pudo cargar la lista de pedidos.'); setPedidos([]); setPlanB(true)
      })
  }, [])
  const cargarB = useCallback((q: string | null = null) => {
    setErrB(false); setFacturas(null); setBuscado(q)
    ;(modoTarjeta ? buscarFacturas(q) : getFacturasRecientes()).then(setFacturas).catch(e => {
      setErrB(q ? aClubError(e).message : 'No se pudo cargar la lista de facturas. Probá «Actualizar».'); setFacturas([])
    })
  }, [modoTarjeta])
  const digitos = digitosTiquete(tiquete)
  const buscarTiquete = () => { if (digitos.length >= MIN_DIGITOS_TIQUETE) cargarB(digitos) }
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { cargar() }, [cargar])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (planB) cargarB() }, [planB, cargarB])
  const hora = (iso: string) => new Date(iso).toLocaleTimeString('es-CR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Costa_Rica' })
  const solo = compacto && v !== null
  const esFactura = solo ? v.modo === 'factura' : planB
  // El número de pedido se reinicia cada día: puede haber dos abiertos con el mismo. Los distingue la clave.
  const esEste = (p: PedidoAbierto) => v?.modo === 'pedido' && (v.clave ? v.clave === p.clave : v.pedido === p.pedido)
  const enLista = planB ? facturas?.some(f => v?.modo === 'factura' && f.numero_factura === v.numero_factura) : pedidos?.some(esEste)
  const opcion = (sel: boolean) => ({ textAlign: 'left' as const, minHeight: 52, borderRadius: 8, cursor: 'pointer', padding: '0.6rem 0.8rem',
                                      border: `2px solid ${sel ? C.ink : C.border}`, background: sel ? C.paper : '#fff' })
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={labelStyle}>{esFactura ? 'Factura (plan B)' : 'Pedido'}</span>
        {solo && <Btn variant="ghost" disabled={fijo} onClick={() => set(null)} style={{ color: C.ink, textDecoration: 'underline', padding: '0 0.4rem' }}>{esFactura ? 'Cambiar la factura' : 'Cambiar el pedido'}</Btn>}
      </div>
      {/* Lo elegido se ve siempre, aunque la lista esté cargando o ya no lo traiga. */}
      {solo && !enLista && (
        <div style={opcion(true)}>
          <div style={{ fontSize: '1.05rem', fontWeight: 700 }}>{describirPos(v)}</div>
          {v.modo === 'pedido' && <div style={{ fontSize: '0.8rem', color: C.muted }}>{fechaPedido(v.clave)}</div>}
        </div>
      )}
      {!planB && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {!solo && pedidos === null && <div style={{ color: C.muted }}>Cargando pedidos abiertos…</div>}
          {pedidos?.map(p => {
            const sel = esEste(p)
            if (solo && !sel) return null
            return (
              <button key={p.clave ?? p.pedido} onClick={() => { if (!solo) set(posDePedido(p), p.pax) }} aria-pressed={sel} style={opcion(sel)}>
                <div style={{ fontSize: '1.05rem', fontWeight: 700 }}>
                  {describirPedido(p)} · <span style={{ fontWeight: 500 }}>{p.salonero ?? 'sin salonero'}</span>
                </div>
                <div style={{ fontSize: '0.8rem', color: C.muted }}>
                  {fechaPedido(p.clave)}{p.pax ? `${p.pax} pax · ` : ''}act. {hora(p.actualizado)}
                </div>
              </button>
            )
          })}
          {!solo && <div style={{ display: 'flex', gap: 6 }}>
            <Btn variant="secondary" onClick={cargar} style={{ flex: 1 }}>Actualizar</Btn>
            <Btn variant="ghost" onClick={() => { setPlanB(true); set(null) }} style={{ flex: 2 }}>El pedido no está</Btn>
          </div>}
        </div>
      )}
      {planB && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {!solo && <div style={{ fontSize: '0.85rem', color: C.muted }}>
            {err ? `${err} Elegí` : pedidos?.length === 0 ? 'No hay pedidos abiertos en el PoS. Elegí' : 'Pedido ya cerrado: elegí'}{' '}
            {modoTarjeta ? 'la factura de la lista (cobradas hoy) o buscala por número de tiquete.' : 'la factura de la lista (cobradas en las últimas 2 horas).'}
          </div>}
          {modoTarjeta && !solo && <form onSubmit={e => { e.preventDefault(); buscarTiquete() }} style={{ display: 'flex', gap: 6, alignItems: 'flex-end' }}>
            <label style={{ flex: 1 }}>
              <span style={labelStyle}>Buscar por número de tiquete</span>
              <input value={tiquete} onChange={e => setTiquete(e.target.value)} inputMode="numeric" autoComplete="off"
                placeholder={`Últimos dígitos (mínimo ${MIN_DIGITOS_TIQUETE})`} style={inputStyle} />
            </label>
            <Btn type="submit" variant="secondary" disabled={digitos.length < MIN_DIGITOS_TIQUETE}>Buscar</Btn>
          </form>}
          {buscado && !solo && (
            <div style={{ fontSize: '0.85rem', color: C.muted }}>
              Tiquetes que terminan en {buscado} (hoy y los 3 días anteriores).
            </div>
          )}
          {!solo && facturas === null && <div style={{ color: C.muted }}>Cargando facturas…</div>}
          {!solo && errB && <div style={{ color: C.red, fontSize: '0.85rem' }}>{errB}</div>}
          {!solo && facturas?.length === 0 && !errB && (
            <div style={{ color: C.muted, fontSize: '0.85rem' }}>
              {buscado ? MSG_TIQUETE_NO_APARECE
                : modoTarjeta ? 'No hay facturas cobradas hoy en este local. Cobrá la cuenta en el PoS y tocá «Actualizar»; si es de otro día, buscala por número de tiquete.'
                : 'No hay facturas cobradas en las últimas 2 horas. Cobrá la cuenta en el PoS y tocá «Actualizar».'}
            </div>
          )}
          {facturas?.map(f => {
            const sel = v?.modo === 'factura' && v.numero_factura === f.numero_factura
            if (solo && !sel) return null
            const bloqueada = modoTarjeta && !!f.usada
            const dia = modoTarjeta ? dateCR(f.hora) : ''
            return (
              <button key={f.numero_factura} onClick={() => { if (!bloqueada && !solo) set(posDeFactura(f)) }} aria-pressed={sel}
                disabled={bloqueada} style={{ ...opcion(sel), ...(bloqueada ? { cursor: 'not-allowed', opacity: 0.6 } : {}) }}>
                <div style={{ fontSize: '1.05rem', fontWeight: 700 }}>
                  {dia && dia !== todayCR() ? `${dia.slice(8, 10)}/${dia.slice(5, 7)} · ` : ''}{describirFactura(f)}
                </div>
                {bloqueada && <div style={{ fontSize: '0.8rem', color: C.red, fontWeight: 600 }}>{MSG_FACTURA_USADA}</div>}
                {marcaFactura(f) && <div style={{ fontSize: '0.8rem', color: C.muted }}>{marcaFactura(f)}</div>}
              </button>
            )
          })}
          {!solo && <div style={{ display: 'flex', gap: 6 }}>
            {buscado
              ? <Btn variant="secondary" onClick={() => { setTiquete(''); cargarB(null) }} style={{ flex: 1 }}>Ver las de hoy</Btn>
              : <Btn variant="secondary" onClick={() => cargarB(null)} style={{ flex: 1 }}>Actualizar</Btn>}
            {!err && <Btn variant="ghost" onClick={() => { setPlanB(false); set(null); cargar() }} style={{ flex: 2 }}>Volver a los pedidos abiertos</Btn>}
          </div>}
        </div>
      )}
    </div>
  )
}

function Confirmacion({ texto, enviando, onConfirmar, onVolver }: { texto: string; enviando: boolean; onConfirmar: () => void; onVolver: () => void }) {
  return (
    <div style={{ border: `2px solid ${C.ink}`, borderRadius: 10, padding: '0.9rem', background: C.paper }}>
      <div style={{ fontWeight: 700, marginBottom: 10 }}>{texto}</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <Btn variant="secondary" onClick={onVolver} disabled={enviando} style={{ flex: 1 }}>Volver</Btn>
        <Btn onClick={onConfirmar} disabled={enviando} style={{ flex: 2 }}>{enviando ? 'Guardando…' : 'Confirmar'}</Btn>
      </div>
    </div>
  )
}

function ErrorAccion({ err, onReintentar }: { err: ClubError; onReintentar: () => void }) {
  return (
    <Aviso tono="error">
      {err.message}
      {err.esRed && <div style={{ marginTop: 8 }}><Btn variant="danger" onClick={onReintentar}>Reintentar</Btn></div>}
    </Aviso>
  )
}

interface PanelBase {
  personas: string; setPersonas: (s: string) => void; pos: PosRef | null; setPos: (p: PosRef | null, pax?: number | null) => void
  pax: number | null; topeDia: number | null; personasOk: boolean; facturaOk: boolean; confirmando: boolean; setConfirmando: (b: boolean) => void
  enviando: boolean; err: ClubError | null; onConfirmar: () => void; onCerrar: () => void
  previo: string | null; onRevisar: () => void
}

/** Enviando, sin respuesta o con un rechazo definitivo no se cambia el pedido. */
const seleccionFija = (p: PanelBase) => p.enviando || (!!p.err && (p.err.esRed || esRechazoFinal(p.err.message)))

/** Por qué hay que cargar las personas a mano, o null si el pedido ya las trajo. */
const faltaPax = (pos: PosRef | null, pax: number | null) =>
  pax !== null ? null : `${pos?.modo === 'factura' ? 'La factura' : 'El pedido'} no trae las personas: contalas y cargalas.`

function PanelCupon({ a, ...p }: PanelBase & { a: Extract<Actual, { kind: 'cupon' }> }) {
  const d = a.r.datos
  // Si se está retomando un envío sin respuesta, el cupón puede figurar «usado» por ese mismo envío: lo dice el reintento.
  const linea = p.previo ? null
    : d.referente_estado !== 'activo' ? MSG_REFERENTE_INACTIVO
    : d.estado === 'usado'   ? `Este cupón ya se usó (${fmtFechaHora(d.usado_en)}): no suma personas; seguí con la cuenta normal.`
    : d.estado === 'vencido' ? `Cupón vencido el ${fmtFechaHora(d.vence_en)}: no suma personas; seguí con la cuenta normal.`
    : d.estado === 'anulado' ? 'Cupón anulado: no suma personas; seguí con la cuenta normal.'
    : null
  return (
    <Card>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
        <div>
          <div style={{ fontSize: '0.7rem', color: C.muted, textTransform: 'uppercase', letterSpacing: '0.08em' }}>Cupón {PCT_BENEFICIO.cupon} %</div>
          <div style={{ fontSize: '1.2rem', fontWeight: 800, letterSpacing: '0.1em' }}>{d.codigo}</div>
        </div>
        <Btn variant="ghost" onClick={p.onCerrar} aria-label="Cerrar">✕</Btn>
      </div>
      <div style={{ margin: '0.5rem 0 1rem', color: C.muted }}>Lo refirió: <strong style={{ color: C.ink }}>{d.referente}</strong>
        {!linea && <> · vence {fmtFechaHora(d.vence_en)}</>}</div>

      {linea ? (
        <>
          <Aviso tono="error">{linea}</Aviso>
          <Btn variant="secondary" onClick={p.onCerrar} style={{ marginTop: 10, width: '100%' }}>Escanear otro</Btn>
        </>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <ConfirmarRegistro beneficio="cupon" elegido={p.pos !== null}
            selector={<SelectorPedido v={p.pos} set={p.setPos} compacto fijo={seleccionFija(p)} />}
            sinPax={faltaPax(p.pos, p.pax)} personas={p.personas} setPersonas={p.setPersonas} personasOk={p.personasOk}
            limite={limitePersonas('cupon', p.pax, p.topeDia)} registra={`+${nPersonasTxt(p.personas)} a ${d.referente}`}
            enviando={p.enviando} err={p.err} previo={p.previo} onConfirmar={p.onConfirmar} onRevisar={p.onRevisar} />
        </div>
      )}
    </Card>
  )
}

/** Cuenta regresiva del código de canje (vence a los 10 min). */
function CuentaRegresiva({ hasta }: { hasta: string }) {
  const [ahora, setAhora] = useState(() => Date.now())
  useEffect(() => { const id = setInterval(() => setAhora(Date.now()), 1000); return () => clearInterval(id) }, [])
  const s = Math.max(0, Math.round((new Date(hasta).getTime() - ahora) / 1000))
  if (s === 0) return <Aviso tono="error">El código de canje venció: pedile que genere otro en su portal.</Aviso>
  return <span>vence en {Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</span>
}

const MSG_CODIGO: Record<string, string> = {
  vencido: 'El código de canje venció: pedile que genere otro en su portal.',
  usado: 'Este código de canje ya se usó: pedile uno nuevo.',
  reemplazado: 'Este código fue reemplazado por uno más nuevo: escaneá el último que generó.',
}

function PanelReferente({ a, modo, setModo, creditos, setCreditos, gestiona, nota, setNota, ...p }: PanelBase & {
  a: Extract<Actual, { kind: 'referente' | 'canje' }>; modo: ModoRef; setModo: (m: ModoRef) => void
  creditos: number | null; setCreditos: (n: number | null) => void
  gestiona: boolean; nota: string; setNota: (s: string) => void
}) {
  const d = a.r.datos
  const conCodigo = a.kind === 'canje'
  // D7 A (mig 157): la cuenta del equipo registra personas con sus cupones, pero no tiene créditos ni canje.
  const sinCreditos = esCuentaSinCreditos(d)
  const codigoMal = conCodigo && sinCreditos ? MSG_EQUIPO_SIN_CANJE
    : a.kind === 'canje' && a.r.datos.codigo_estado !== 'vigente' ? MSG_CODIGO[a.r.datos.codigo_estado] : null
  const canjea = !sinCreditos && (conCodigo || modo === 'aprobado')
  const notaOk = nota.trim().length >= 5
  // Un registro ya enviado se resuelve aunque después se haya apagado la tarjeta vieja o dado de baja al anfitrión.
  const enCurso = a.kind === 'referente' && modo === 'tarjeta' && (p.previo !== null || p.err !== null)
  const opciones = opcionesCanje(d)
  const alcanza = (v: number) => d.personas >= v * d.personas_por_credito
  const dentroTope = (v: number) => Number(d.canjeado_hoy) + v <= Number(d.max_creditos_por_visita) + 1e-9
  return (
    <Card>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <div>
          <div style={{ fontSize: '0.7rem', color: C.muted, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
            {conCodigo ? 'Código de canje · ' : ''}{TIPO_MIEMBRO_LABEL[d.tipo_miembro] ?? 'Referente'}{d.negocio ? ` · ${d.negocio}` : ''}
          </div>
          <div style={{ fontSize: '1.25rem', fontWeight: 800 }}>{d.nombre}</div>
          {a.kind === 'canje' && !codigoMal && (
            <div style={{ fontSize: '0.85rem', color: C.muted }}>
              Código <strong style={{ color: C.ink, letterSpacing: '0.1em' }}>{a.r.datos.codigo_canje}</strong> · <CuentaRegresiva hasta={a.r.datos.codigo_vence_en} />
            </div>
          )}
        </div>
        <Btn variant="ghost" onClick={p.onCerrar} aria-label="Cerrar">✕</Btn>
      </div>

      {(d.estado !== 'activo' && !enCurso) || codigoMal ? (
        <div style={{ marginTop: 10 }}>
          <Aviso tono="error">{d.estado !== 'activo' ? MSG_REFERENTE_INACTIVO : codigoMal}</Aviso>
          <Btn variant="secondary" onClick={p.onCerrar} style={{ marginTop: 10, width: '100%' }}>Escanear otro</Btn>
        </div>
      ) : (
        <>
          {sinCreditos ? (
            <div style={{ margin: '0.9rem 0' }}>
              <div style={{ background: C.paper, borderRadius: 8, padding: '0.7rem', textAlign: 'center', marginBottom: 8 }}>
                <div style={{ fontSize: '2rem', fontWeight: 800 }}>{Number(d.personas_mes ?? 0)}</div>
                <div style={{ fontSize: '0.72rem', color: C.muted }}>personas registradas este mes</div>
              </div>
              <Aviso tono="info">{MSG_EQUIPO_SIN_CANJE}</Aviso>
            </div>
          ) : (<>
          <div style={{ display: 'flex', gap: 10, margin: '0.9rem 0' }}>
            <div style={{ flex: 1, background: C.paper, borderRadius: 8, padding: '0.7rem', textAlign: 'center' }}>
              <div style={{ fontSize: '2rem', fontWeight: 800 }}>{fmtCreditos(d.creditos)}</div>
              <div style={{ fontSize: '0.72rem', color: C.muted }}>
                {Number(d.creditos) === 1 ? 'crédito' : 'créditos'}{d.valor_credito_crc ? ` · ${fmtColones(Number(d.creditos) * d.valor_credito_crc)}` : ''} ({d.personas} personas)
              </div>
            </div>
            <div style={{ flex: 1, background: C.paper, borderRadius: 8, padding: '0.7rem', textAlign: 'center' }}>
              <div style={{ fontSize: '2rem', fontWeight: 800 }}>{d.personas_proximo}</div>
              <div style={{ fontSize: '0.72rem', color: C.muted }}>personas para el próximo medio crédito</div>
            </div>
          </div>
          {Number(d.canjeado_hoy) > 0 && (
            <div style={{ fontSize: '0.82rem', color: C.muted, marginBottom: 8 }}>
              Hoy ya canjeó {fmtCreditos(d.canjeado_hoy)} de {fmtCreditos(d.max_creditos_por_visita)}.
            </div>
          )}
          </>)}

          {/* mig 283 (ronda 2, antifraude): la invitación grupal del equipo SOLO con el código de canje /k/ del encargado */}
          {a.kind === 'canje' && <InvitacionGrupal miembro={d.id} codigo={a.codigo} />}

          {!conCodigo && (
            <>
              {!sinCreditos && (
                <Aviso tono="info">
                  Para canjear, pedile al referente su <strong>código de canje</strong>: lo genera en su portal con el botón
                  «Canjear» y vale 10 minutos. Escanealo o escribí los 6 caracteres en «Código a mano».
                </Aviso>
              )}
              <div style={{ display: 'flex', gap: 6, margin: '12px 0' }}>
                {d.tarjeta_manual_activa && (
                  <Btn variant={modo === 'tarjeta' ? 'primary' : 'secondary'} onClick={() => setModo('tarjeta')} style={{ flex: 1 }}>Tarjeta vieja</Btn>
                )}
                {gestiona && !sinCreditos && (
                  <Btn variant={modo === 'aprobado' ? 'primary' : 'secondary'} onClick={() => setModo('aprobado')} style={{ flex: 1 }}>Canje sin celular</Btn>
                )}
              </div>
            </>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {canjea ? (
              <>
                {modo === 'aprobado' && !conCodigo && (
                  <label>
                    <span style={labelStyle}>Por qué se canjea sin código (obligatorio)</span>
                    <input value={nota} onChange={e => { setNota(e.target.value); p.setConfirmando(false) }} maxLength={300}
                      placeholder="Ej.: no tiene el celular; lo conozco" style={inputStyle} />
                  </label>
                )}
                <div>
                  <span style={labelStyle}>Créditos a canjear</span>
                  {/* (09-nov) En un teléfono de 390 px «1 crédito · ₡18.000» se partía en 4 líneas (con el «·» suelto) y el
                      tercer botón se salía de la tarjeta: ahora tres líneas cortas (el número, «créditos» y los colones),
                      iguales en los tres botones, que se achican sin desbordar (minWidth 0). El nombre accesible sigue siendo el texto completo. */}
                  <div style={{ display: 'flex', gap: 8 }}>
                    {opciones.map(v => {
                      const ok = alcanza(v) && dentroTope(v)
                      const crc = d.valor_credito_crc ? fmtColones(v * Number(d.valor_credito_crc)) : null
                      return (
                        <Btn key={v} big variant={creditos === v ? 'primary' : 'secondary'} disabled={!ok}
                          title={!alcanza(v) ? 'No alcanza el saldo' : !dentroTope(v) ? 'Supera el máximo del día' : ''}
                          aria-label={fmtCreditosCrc(v, d.valor_credito_crc)}
                          onClick={() => { setCreditos(v); p.setConfirmando(false) }}
                          style={{ flex: '1 1 0', minWidth: 0, paddingLeft: 6, paddingRight: 6, lineHeight: 1.2 }}>
                          <span style={{ display: 'block', whiteSpace: 'nowrap', fontSize: '1.15em' }}>{fmtCreditos(v)}</span>
                          <span style={{ display: 'block', whiteSpace: 'nowrap', fontSize: '0.8em' }}>{v === 1 ? 'crédito' : 'créditos'}</span>
                          {crc && <span style={{ display: 'block', whiteSpace: 'nowrap', fontSize: '0.8em', fontWeight: 500, marginTop: 2 }}>{crc}</span>}
                        </Btn>
                      )
                    })}
                  </div>
                  {!opciones.some(v => alcanza(v) && dentroTope(v)) && (
                    <div style={{ fontSize: '0.85rem', color: C.muted, marginTop: 6 }}>
                      {opciones.some(alcanza) ? 'Ya llegó al máximo de créditos de hoy: el resto lo puede canjear mañana. Cobrá la cuenta sin canje.' : 'Todavía no le alcanza para canjear: cobrá la cuenta sin canje.'}
                    </div>
                  )}
                </div>
                <SelectorPedido v={p.pos} set={x => { p.setPos(x); p.setConfirmando(false) }} />
                {p.err && <ErrorAccion err={p.err} onReintentar={p.onConfirmar} />}
                {p.confirmando && creditos != null ? (
                  <Confirmacion texto={`${conCodigo ? 'Canjear' : 'Canje sin celular:'} ${fmtCreditosCrc(creditos, d.valor_credito_crc)} a ${d.nombre} · ${p.pos ? describirPos(p.pos) : ''}`}
                    enviando={p.enviando} onConfirmar={p.onConfirmar} onVolver={() => p.setConfirmando(false)} />
                ) : (
                  <Btn big disabled={creditos == null || !p.facturaOk || (!conCodigo && !notaOk)} onClick={() => p.setConfirmando(true)}>Continuar</Btn>
                )}
              </>
            ) : d.tarjeta_manual_activa || enCurso ? (
              <>
                <div style={{ fontSize: '0.85rem', color: C.muted }}>
                  La tarjeta de papel del anfitrión (sin QR) se carga acá: elegí el pedido y confirmá. {textoAplicar('tarjeta')} y
                  marcá el artículo {MARCA_TARJETA_VIEJA} (vale ₡0: es la marca), como con el cupón. Queda como
                  excepción «Tarjeta vieja» para que la revise otra persona.
                </div>
                <ConfirmarRegistro beneficio="tarjeta" elegido={p.pos !== null}
                  selector={<SelectorPedido v={p.pos} set={p.setPos} modoTarjeta compacto fijo={seleccionFija(p)} />}
                  sinPax={faltaPax(p.pos, p.pax)} personas={p.personas} setPersonas={p.setPersonas} personasOk={p.personasOk}
                  limite={limitePersonas('tarjeta', p.pax, p.topeDia)}
                  registra={`Tarjeta vieja: +${p.personas} ${Number(p.personas) === 1 ? 'persona' : 'personas'} a ${d.nombre}`}
                  enviando={p.enviando} err={p.err} previo={p.previo} onConfirmar={p.onConfirmar} onRevisar={p.onRevisar} />
              </>
            ) : null}
          </div>
        </>
      )}
    </Card>
  )
}

/**
 * LC-A1/A2: QR fijo del socio del Local Club. Solo identifica (10 % y cortesía); NUNCA da créditos.
 * Pendiente (autoalta) → «Validar socio» con «verifiqué residencia» → activo provisional (LC-DES-01).
 * D6 A (163): si no tiene la edad registrada (autoaltas de antes de la 159), también «Es mayor de 18 años».
 * «Qué aplicar» (10 % + cortesía, visita por factura con el 856) llega en la etapa A4.
 */
function PanelSocio({ d, rol, onCerrar, onValidado }: {
  d: ResolverSocio['datos']; rol: string | null | undefined; onCerrar: () => void; onValidado: (texto: string) => Promise<void>
}) {
  const [verifico, setVerifico] = useState(false)
  const [mayor, setMayor] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const baja = d.persona_estado !== 'activo' || d.estado === 'baja'
  const pendiente = !baja && d.estado === 'pendiente'
  // 173/175: el cumpleaños se lee solo para el socio activo (como antes, cuando el recuadro se montaba solo ahí)
  const [cumple, recargarCumple] = useCumpleEnCaja(d.id, !baja && !pendiente)
  // D6 A (163): rol de socio para saber si hay que preguntar la edad. undefined = no se pudo leer (se pregunta igual)
  const [edad, setEdad] = useState<EdadSocio | null | undefined | 'cargando'>('cargando')
  useEffect(() => {
    if (!pendiente) return
    let vivo = true
    getEdadSocio(d.id).then(r => { if (vivo) setEdad(r) }).catch(() => { if (vivo) setEdad(undefined) })
    return () => { vivo = false }
  }, [d.id, pendiente])
  const pideEdad = edad !== 'cargando' && pideEdadAlValidar(edad)
  async function validar() {
    setEnviando(true); setErr(null)
    try {
      const r = await socioValidar(d.id, verifico, pideEdad ? mayor : null)
      await onValidado(`${d.nombre} quedó activo provisional hasta el ${fmtFechaHora(r.provisional_hasta)}: ya tiene el beneficio; un manager confirma el alta.`)
    } catch (e) { setErr(aClubError(e).message) }
    finally { setEnviando(false) }
  }
  return (
    <Card>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <div>
          <div style={{ fontSize: '0.7rem', color: C.muted, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
            Socio del Local Club{d.es_anfitrion ? ' · también anfitrión' : ''}
          </div>
          <div style={{ fontSize: '1.25rem', fontWeight: 800 }}>{d.nombre}</div>
          <div style={{ fontSize: '0.85rem', color: C.muted }}>Socio desde {fmtFechaHora(d.desde)}</div>
        </div>
        <Btn variant="ghost" onClick={onCerrar} aria-label="Cerrar">✕</Btn>
      </div>
      {baja && <div style={{ marginTop: 10 }}><Aviso tono="error">Socio dado de baja: seguí con la cuenta normal, sin beneficio.</Aviso></div>}
      {pendiente && (
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Aviso tono="error">Socio pendiente: todavía no tiene beneficio. Validalo si confirmás que es local.</Aviso>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}>
            <input type="checkbox" checked={verifico} onChange={e => setVerifico(e.target.checked)} />
            <span>Verifiqué que es local (no anotes ningún número de documento)</span>
          </label>
          {pideEdad && (
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}>
              <input type="checkbox" checked={mayor} onChange={e => setMayor(e.target.checked)} />
              <span>Es mayor de 18 años (preguntale; el Local Club es solo para mayores)</span>
            </label>
          )}
          {err && <Aviso tono="error">{err}</Aviso>}
          <Btn onClick={validar} disabled={!verifico || edad === 'cargando' || (pideEdad && !mayor) || enviando}>{enviando ? 'Validando…' : 'Validar socio'}</Btn>
        </div>
      )}
      {!baja && !pendiente && (
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {/* Decisión del dueño (7-dic): manager u owner distinto de quien la cargó la confirma acá; si no, el aviso. */}
          {d.provisional_hasta && (
            <AvisoAltaProvisional key={d.id} miembro={d.id} nombre={d.nombre} provisionalHasta={d.provisional_hasta} rol={rol} />
          )}
          <AvisoCumple c={cumple} />
          <VisitaSocio miembro={d.id} cumple={cumple} onCumpleUsado={recargarCumple} />
          <div style={{ fontSize: '0.8rem', color: C.muted }}>
            Este QR identifica al socio (descuento y cortesía). No sirve para créditos: para canjear, el anfitrión muestra el
            código de «Canjear».
          </div>
        </div>
      )}
      <Btn variant="secondary" onClick={onCerrar} style={{ marginTop: 10, width: '100%' }}>Escanear otro</Btn>
    </Card>
  )
}

/**
 * Mig 283 (decisión del dueño, 18-dic) · Invitación grupal del equipo. Aparece solo con el código de canje /k/ de la persona
 * escaneada y si es el ENCARGADO vigente de un negocio cuyo equipo llegó a la meta del mes y la invitación no se usó ni venció. El cajero
 * elige el pedido, carga cuántos integrantes vinieron (de 1 al equipo activo + el encargado, y no más que los pax del
 * pedido: lo controla la base) y confirma: se registran
 * esos créditos de una sola vez (1 por integrante), con el pedido, quién y cuándo. Un solo uso; no se reparte. Si la
 * lectura falla, no se muestra nada y la cuenta sigue igual.
 */
export function InvitacionGrupal({ miembro, codigo }: { miembro: string; codigo: string }) {
  const [lista, setLista] = useState<InvitacionCaja[] | null>(null)
  const [abierta, setAbierta] = useState<string | null>(null)
  const [n, setN] = useState('')
  const [pos, setPos] = useState<PosRef | null>(null)
  const [confirmando, setConfirmando] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [err, setErr] = useState<ClubError | null>(null)
  const [hecho, setHecho] = useState<string | null>(null)
  const op = useRef(nuevoOp())
  useEffect(() => {
    let vivo = true
    getInvitacionesCaja(miembro).then(r => { if (vivo) setLista(Array.isArray(r) ? r : []) }).catch(() => { if (vivo) setLista([]) })
    return () => { vivo = false }
  }, [miembro])
  if (hecho) return <Aviso tono="ok">{hecho}</Aviso>
  if (!lista || lista.length === 0) return null
  async function usar(i: InvitacionCaja) {
    if (!pos) return
    setEnviando(true); setErr(null)
    try {
      const r = await usarInvitacionGrupal(i.id, miembro, Number(n), pos, op.current, codigo)
      // código malo, vencido o usado: la base lo anota y no registra nada (como el canje)
      if (r.error) { op.current = nuevoOp(); setErr(aClubError(new Error(r.error))); setConfirmando(false); return }
      setHecho(textoInvitacionUsada(Number(r.creditos), Number(r.monto_crc), i.negocio))
    } catch (e) {
      const ce = aClubError(e); if (!ce.esRed) op.current = nuevoOp()   // red: mismo op en el reintento (no duplica)
      setErr(ce); setConfirmando(false)
    } finally { setEnviando(false) }
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, margin: '8px 0' }}>
      {lista.map(i => {
        const nn = Number(n)
        const nOk = Number.isInteger(nn) && nn >= 1 && nn <= i.max_integrantes
        return (
          <div key={i.id} style={{ border: `2px dashed ${C.teal}`, borderRadius: 8, padding: '0.6rem 0.7rem', background: C.paper }}>
            <div style={{ fontSize: '0.7rem', color: C.muted, textTransform: 'uppercase', letterSpacing: '0.08em' }}>Invitación grupal del equipo</div>
            <div style={{ fontWeight: 800 }}>{i.negocio}</div>
            <div style={{ fontSize: '0.82rem' }}>
              Un crédito por integrante que vino hoy, todos en esta cuenta (hasta {i.max_integrantes}). Un solo uso · vence {fechaCR(i.vence_en)}.
            </div>
            {abierta !== i.id ? (
              <Btn variant="secondary" onClick={() => { setAbierta(i.id); setN(''); setConfirmando(false); setErr(null) }} style={{ marginTop: 6 }}>
                Usar invitación grupal
              </Btn>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
                <label><span style={labelStyle}>¿Cuántos integrantes del equipo vinieron?</span>
                  <input value={n} onChange={e => setN(e.target.value.replace(/\D/g, ''))} inputMode="numeric" style={inputStyle}
                         aria-label="Integrantes que vinieron" placeholder={`1 a ${i.max_integrantes}`} />
                </label>
                {n !== '' && !nOk && <div style={{ fontSize: '0.8rem', color: C.red }}>De 1 a {i.max_integrantes} (el equipo activo y su encargado).</div>}
                <SelectorPedido v={pos} set={setPos} />
                {err && <ErrorAccion err={err} onReintentar={() => usar(i)} />}
                {confirmando ? (
                  <Confirmacion texto={`${textoConfirmaInvitacion(nn, i.negocio, i.valor_credito_crc)} · ${pos ? describirPos(pos) : ''}`}
                    enviando={enviando} onConfirmar={() => usar(i)} onVolver={() => setConfirmando(false)} />
                ) : (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <Btn variant="secondary" onClick={() => setAbierta(null)} style={{ flex: 1 }}>Cancelar</Btn>
                    <Btn disabled={!nOk || !pos} onClick={() => setConfirmando(true)} style={{ flex: 2 }}>Continuar</Btn>
                  </div>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

/**
 * Mig 173 (D-cumple-2): ¿hoy cae en la ventana de su cumpleaños? (la base nunca devuelve la fecha). Si falla la lectura,
 * null: no se muestra nada y la visita sigue igual. Mig 175: `recargar` después de marcar el uso (pasa a «ya lo usó»).
 */
function useCumpleEnCaja(miembro: string, leer: boolean): [CumpleEnCaja | null, () => void] {
  const [c, setC] = useState<CumpleEnCaja | null>(null)
  const [vuelta, setVuelta] = useState(0)
  useEffect(() => {
    if (!leer) return
    let vivo = true
    getCumpleEnCaja(miembro).then(r => { if (vivo) setC(r) }).catch(() => { if (vivo) setC(null) })
    return () => { vivo = false }
  }, [miembro, leer, vuelta])
  return [c, useCallback(() => setVuelta(v => v + 1), [])]
}

/**
 * Mig 173: el recuadro con el beneficio, sus condiciones y el artículo de «CORTESÍA CLUB» (₡0; el tablero lo cuenta a
 * costo). Mig 175: si ya lo usó este año (en cualquier local), dice «Ya usó su beneficio de cumpleaños este año».
 */
function AvisoCumple({ c }: { c: CumpleEnCaja | null }) {
  if (!c || !c.aplica) return null
  const x = textoCumpleCaja(c)
  return (
    <div role="status" style={{ border: `2px dashed ${x.ofrecer ? C.gold : C.red}`, borderRadius: 8, padding: '0.6rem 0.7rem', background: C.paper }}>
      <div style={{ fontSize: '0.7rem', color: C.muted, textTransform: 'uppercase', letterSpacing: '0.08em' }}>Beneficio de cumpleaños</div>
      <div style={{ fontSize: '1.05rem', fontWeight: 800 }}>{x.titulo}</div>
      <div style={{ fontSize: '0.85rem' }}>{x.detalle}</div>
    </div>
  )
}

/**
 * LC-A4: visita del socio. La caja elige el pedido y registra la visita; la base dice QUÉ APLICAR (descuento de la promo
 * vigente y la cortesía sorteada). Reescanear el mismo día devuelve la misma (no se re-sortea). La app no toca el PoS.
 */
function VisitaSocio({ miembro, cumple = null, onCumpleUsado }: { miembro: string; cumple?: CumpleEnCaja | null; onCumpleUsado?: () => void }) {
  const [pos, setPos] = useState<PosRef | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [res, setRes] = useState<(QueAplicar & { reto?: RetoEnCaja }) | null>(null)
  const [err, setErr] = useState<ClubError | null>(null)
  const op = useRef(nuevoOp())
  async function registrar() {
    if (!pos) return
    setEnviando(true); setErr(null)
    // mig 169: después de registrar, el paso del premio del reto (si falla, sigue lo de antes; el premio queda guardado)
    try { setRes(await conPremioDeReto(await registrarVisitaSocio(miembro, pos, op.current))) }
    catch (e) { const ce = aClubError(e); if (!ce.esRed) op.current = nuevoOp(); setErr(ce) }   // red: mismo op en el reintento
    finally { setEnviando(false) }
  }
  if (res) {
    // en rojo todo lo que NO lleva el beneficio del socio (Grok 90: ya lo usó hoy en otro pedido; Grok 91: va como invitado)
    const noAplica = res.estado === 'paga_con_creditos' || res.estado === 'sin_promocion' || res.estado === 'ya_uso_hoy' || res.estado === 'como_invitado'
    return (
      <div style={{ border: `2px solid ${noAplica ? C.red : C.teal}`, borderRadius: 10, padding: '0.8rem', background: '#fff' }}>
        <div style={{ fontSize: '0.7rem', color: C.muted, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
          Qué aplicar{res.repetida ? ' · visita ya registrada hoy' : ''}
        </div>
        {res.reto?.estado === 'ofrecida' && (
          <div style={{ marginTop: 4 }}><Chip color={C.teal}>Premio del reto «{res.reto.nombre}»: {res.reto.cortesia} · una sola vez</Chip></div>
        )}
        <div style={{ fontSize: '1.3rem', fontWeight: 800, marginTop: 2 }}>{res.texto}</div>
        {res.avisos.length > 0 && (
          <ul style={{ margin: '6px 0 0', paddingLeft: '1.1rem', fontSize: '0.88rem' }}>
            {res.avisos.map(a => <li key={a}>{a}</li>)}
          </ul>
        )}
        {/* mig 168: la cortesía especial de bienvenida (primeros 90 días), aparte para que no se pierda */}
        <AvisoPrimeros90 p={res.primeros90} />
        {/* mig 175: el beneficio de cumpleaños se marca sobre ESTA visita (una vez por año; la base lo frena) */}
        {res.visita_id && <UsoCumple visita={res.visita_id} c={cumple} onUsado={onCumpleUsado} />}
      </div>
    )
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <SelectorPedido v={pos} set={setPos} />
      {err && <ErrorAccion err={err} onReintentar={registrar} />}
      <Btn onClick={registrar} disabled={!pos || enviando}>{enviando ? 'Registrando…' : 'Registrar visita y ver qué aplicar'}</Btn>
    </div>
  )
}

/**
 * Mig 175 (decisión del dueño 15-nov): con la visita registrada y el socio en la ventana de su cumpleaños, la caja marca
 * «usó el beneficio de cumpleaños» (queda con la visita/factura, quién y el local). Una vez por año por socio, en cualquier
 * Satori: si ya lo usó, no aparece el botón y la base rechaza otra marca. Deshacer una marca: solo el owner (Promociones).
 */
export function UsoCumple({ visita, c, onUsado }: { visita: string; c: CumpleEnCaja | null; onUsado?: () => void }) {
  const [enviando, setEnviando] = useState(false)
  const [hecho, setHecho] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  if (hecho) return <div style={{ marginTop: 8 }}><Aviso tono="ok">{hecho}</Aviso></div>
  if (!c || !c.aplica || c.ya_uso || !textoCumpleCaja(c).ofrecer) return null
  async function marcar() {
    setEnviando(true); setErr(null)
    try {
      const r = await usarCumple(visita)
      setHecho(`Beneficio de cumpleaños registrado (una vez por año). Marcá el artículo ${r.cortesia.codigo} (${r.cortesia.nombre}) de «CORTESÍA CLUB».`)
      onUsado?.()
    } catch (e) { setErr(aClubError(e).message); onUsado?.() }
    finally { setEnviando(false) }
  }
  return (
    <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
      {err && <Aviso tono="error">{err}</Aviso>}
      <Btn variant="secondary" onClick={marcar} disabled={enviando}>
        {enviando ? 'Registrando…' : `Usó el beneficio de cumpleaños (${c.beneficio})`}
      </Btn>
    </div>
  )
}

/** LC-A2: alta de socio en caja. Nombre y WhatsApp obligatorios; «verifiqué residencia» y «es mayor de 18» (D6 A); NUNCA un número de documento. */
/** D1 + mig 156: al terminar, «Mandarle su link por WhatsApp ↗» también para el cajero (el alta devuelve el token del socio nuevo). */
/**
 * Hallazgo 230 (D 16-nov): antes del alta (y del link del portal), «¿Este es su WhatsApp? +506 xxxx xxxx»: el cajero se
 * lo lee al cliente y confirma («Sí, es este») o vuelve al campo («Corregir»). Sin confirmar no hay alta ni link: el
 * link del portal abre la cuenta del socio, y a un número equivocado le llegaría a otra persona.
 */
function NuevoSocio({ onHecho, rol }: { onHecho: (texto: string, linkWhatsApp?: string | null) => void; rol: string | null | undefined }) {
  const [abierto, setAbierto] = useState(false)
  const [nombre, setNombre] = useState('')
  const [tel, setTel] = useState('')
  const [email, setEmail] = useState('')
  const [verifico, setVerifico] = useState(false)
  const [mayor, setMayor] = useState(false)   // D6 A: obligatorio; la base rechaza el alta sin él
  // 173 (D-cumple-1 A): cumpleaños opcional, solo si la persona da permiso
  const [cDia, setCDia] = useState('')
  const [cMes, setCMes] = useState('')
  const [cPermiso, setCPermiso] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [confirmando, setConfirmando] = useState(false)   // hallazgo 230: mostrando «¿Este es su WhatsApp?»
  const telRef = useRef<HTMLInputElement>(null)
  const cumple = cumpleDelFormulario(cDia, cMes, cPermiso)
  if (!abierto) {
    return <Btn variant="secondary" onClick={() => setAbierto(true)}>＋ Nuevo socio del Local Club</Btn>
  }
  /** «Dar de alta»: primero la confirmación del WhatsApp (hallazgo 230); el alta sale recién con «Sí, es este». */
  function pedirConfirmacion() {
    setErr(null)
    if (!cumple.ok) { setErr(cumple.error === 'falta' ? MSG_CUMPLE_FALTA : MSG_CUMPLE_INVALIDO); return }
    setConfirmando(true)
  }
  function corregir() {
    setConfirmando(false)
    telRef.current?.focus(); telRef.current?.select()
  }
  /** `telOk`: el número que el cajero confirmó con el cliente. El alta y el link usan ese y solo ese. */
  async function guardar(telOk: string) {
    setEnviando(true); setErr(null)
    try {
      if (!cumple.ok) { setErr(cumple.error === 'falta' ? MSG_CUMPLE_FALTA : MSG_CUMPLE_INVALIDO); return }
      const r = await socioAltaCaja(nombre.trim(), telOk.trim(), email.trim() || null, verifico, mayor, cumple.cumple)
      const texto = `${nombre.trim()} es socio (activo provisional hasta el ${fmtFechaHora(r.provisional_hasta)}). Ya tiene el beneficio hoy; un manager confirma el alta.` +
        (r.cumple === 'guardado' ? ' Cumpleaños guardado.' : r.cumple === 'ya_tenia' ? ' Ya tenía el cumpleaños cargado: no se cambió.' : '')
      // Sin link no se frena nada: el alta ya quedó (el link sale después desde Miembros).
      let link: string | null = null
      try {
        const tok = await tokenDelAlta(r, rol, tokenPortal)
        link = tok ? linkAltaWhatsApp(telOk, nombre, urlPortal(tok), telOk) : null
      } catch { link = null }
      const extra = link ? ''
        : puedeMandarLinkPortal(rol) ? ' No se pudo armar el link de WhatsApp: copialo desde Miembros («⎘ Link del portal»).'
        : ' El link de su portal se lo manda un manager desde Miembros.'
      onHecho(texto + extra, link)
      setAbierto(false); setConfirmando(false); setNombre(''); setTel(''); setEmail(''); setVerifico(false); setMayor(false); setCDia(''); setCMes(''); setCPermiso(false)
    } catch (e) { setErr(aClubError(e).message) }
    finally { setEnviando(false) }
  }
  return (
    <Card>
      <form onSubmit={e => { e.preventDefault(); if (!confirmando) pedirConfirmacion() }} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <strong>Nuevo socio del Local Club</strong>
        <label><span style={labelStyle}>Nombre y apellido</span>
          <input value={nombre} onChange={e => setNombre(e.target.value)} autoComplete="off" style={inputStyle} /></label>
        <label><span style={labelStyle}>WhatsApp</span>
          <input ref={telRef} value={tel} onChange={e => { setTel(e.target.value); setConfirmando(false) }} inputMode="tel" autoComplete="off" placeholder="8 dígitos o con código de país" style={inputStyle} /></label>
        <label><span style={labelStyle}>Email (opcional)</span>
          <input value={email} onChange={e => setEmail(e.target.value)} inputMode="email" autoComplete="off" style={inputStyle} /></label>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}>
          <input type="checkbox" checked={verifico} onChange={e => setVerifico(e.target.checked)} />
          <span>Verifiqué que es local (no anotes ningún número de documento)</span>
        </label>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}>
          <input type="checkbox" checked={mayor} onChange={e => setMayor(e.target.checked)} />
          <span>Es mayor de 18 años (preguntale; el Local Club es solo para mayores)</span>
        </label>
        {/* 173 (D-cumple-1 A): cumpleaños opcional, día y mes sin año, solo con su permiso */}
        <fieldset style={{ border: `1px solid ${C.border}`, borderRadius: 8, padding: '0.5rem 0.6rem' }}>
          <legend style={labelStyle}>Cumpleaños (opcional)</legend>
          <div style={{ display: 'flex', gap: 8 }}>
            <label style={{ flex: 1 }}><span style={labelStyle}>Día</span>
              <select value={cDia} onChange={e => setCDia(e.target.value)} style={inputStyle} aria-label="Día del cumpleaños">
                <option value="">—</option>
                {Array.from({ length: 31 }, (_, i) => <option key={i + 1} value={String(i + 1)}>{i + 1}</option>)}
              </select></label>
            <label style={{ flex: 2 }}><span style={labelStyle}>Mes</span>
              <select value={cMes} onChange={e => setCMes(e.target.value)} style={inputStyle} aria-label="Mes del cumpleaños">
                <option value="">—</option>
                {MESES_CORTOS.map((m, i) => <option key={m} value={String(i + 1)}>{m}</option>)}
              </select></label>
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}>
            <input type="checkbox" checked={cPermiso} onChange={e => setCPermiso(e.target.checked)} />
            <span>Dio permiso para usar su cumpleaños en un beneficio (preguntale; si dice que no, dejalo vacío)</span>
          </label>
        </fieldset>
        <div style={{ fontSize: '0.8rem', color: C.muted }}>
          Contale el aviso de privacidad: guardamos nombre y WhatsApp solo para el Local Club y se puede dar de baja desde su portal.
          Queda registrada la versión vigente del aviso. El cumpleaños (sin el año) se guarda solo si te dio permiso; después no se cambia en caja.
        </div>
        {err && <Aviso tono="error">{err}</Aviso>}
        {confirmando ? <ConfirmarWhatsApp tel={tel} enviando={enviando} onSi={() => guardar(tel)} onCorregir={corregir} /> : (
          <div style={{ display: 'flex', gap: 8 }}>
            <Btn type="submit" disabled={enviando || nombre.trim().length < 2 || !tel.trim() || !verifico || !mayor || !cumple.ok}>Dar de alta</Btn>
            <Btn type="button" variant="ghost" onClick={() => { setAbierto(false); setConfirmando(false); setErr(null) }}>Cancelar</Btn>
          </div>
        )}
      </form>
    </Card>
  )
}


/** Mig 284: local del descuento de empleado = el que eligió la pantalla del Club o, si no eligió, el principal. */
function localDescuento(): string { return localActual() ?? LOCAL_PRINCIPAL }

/**
 * Mig 284 · descuento de empleado (30 %, decisión del dueño 18-dic): el cajero escaneó el QR propio del empleado. Elige el
 * pedido (el mismo selector del Club: abiertos o, plan B, la factura de las últimas 2 h) y queda registrado quién lo
 * recibió, quién lo dio y ese pedido. No toca créditos, saldo ni caja.
 */
function PanelDescuentoEmpleado({ empleado, onCerrar, onHecho }: {
  empleado: { token: string; nombre: string }; onCerrar: () => void; onHecho: (texto: string) => void
}) {
  const [pos, setPos] = useState<PosRef | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const op = useRef(nuevoOp())
  async function registrar() {
    if (!pos) return
    setEnviando(true); setErr(null)
    try {
      await registrarDescuentoEmpleado({ local: localDescuento(), pos, token: empleado.token, op: op.current })
      onHecho(`Descuento de empleado registrado: ${empleado.nombre}`)
    } catch (e) {
      const ce = aClubError(e)
      if (!ce.esRed) op.current = nuevoOp()
      setErr(ce.message)
    } finally { setEnviando(false) }
  }
  return (
    <Card style={{ border: `2px solid ${C.ink}` }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
        <div>
          <strong style={{ fontSize: '1.1rem' }}>Descuento de empleado (30 %)</strong>
          <div style={{ fontSize: '1rem', marginTop: 2 }}>{empleado.nombre}</div>
          <div style={{ fontSize: '0.85rem', color: C.muted, marginTop: 2 }}>Elegí el pedido en el que se le da el descuento.</div>
        </div>
        <Btn variant="ghost" onClick={onCerrar} aria-label="Volver">✕</Btn>
      </div>
      <div style={{ marginTop: 10 }}><SelectorPedido v={pos} set={setPos} /></div>
      {err && <Aviso tono="error">{err}</Aviso>}
      <Btn big disabled={!pos || enviando} onClick={() => void registrar()} style={{ marginTop: 10, width: '100%' }}>
        {enviando ? 'Registrando…' : 'Registrar descuento de empleado'}
      </Btn>
    </Card>
  )
}
