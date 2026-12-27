import { useState, useEffect, useLayoutEffect, useMemo, useCallback, useRef } from 'react'
import type { TipSession, Employee, RoleTipPoints, UserRole } from '../../shared/types/database'
import { getTipEntriesBySession } from '../../shared/api/tips'
import { corregirTurno, ErrorCorreccion, leerPrevia, type Eleccion, type Previa } from '../../shared/api/propinaCorreccion'
import CorreccionCerrada from './CorreccionCerrada'
import EliminarTurno from './EliminarTurno'
import { electronicoDe, revisar, textoGuardado } from './correccionTurno'
import { fechaCorta } from '../cash/fechaPendiente'
import { formatCRC, formatNum, ROL_LABELS, ROL_ORDER, NO_PROPINA_ROLES, type HistoryCalc, type HistoryRow } from '../../shared/utils/tipCalculations'
import { copiaDe } from '../../shared/offline/cache'
import { ErrorLectura } from '../../shared/ui/estandar'
import { avisosCierrePropinas } from './guardasCierre'
import { sinRepartirTurno } from './sinRepartir'
import CambiosPorPersona, { ResumenCambios } from './CambiosPorPersona'
import PuestosPorConfirmar from './PuestosPorConfirmar'
import { personaDe, repartirEdicion, textoPuesto, TEXTO_BLOQUEO, type FilaEdicion, type RepartoCongelado } from './repartoCongelado'
import { opcionesDe, type PuestoDecidido } from './puestoDelTurno'
import { avisosPagado, esRepartoPagado, personasDelTurno, puestoDe, repartoPagado, sumarFaltantes, TEXTO_SIN_DATO, type RepartoPagado } from './repartoPagado'
import { alEscribir, esIlegible, sinIlegibles, validarHorasEdicion, validarTurno, valorInput } from './validarTurno'
import { shiftLabel } from '../../shared/utils'

interface Props {
  sessions:        TipSession[]
  employees:       Employee[]
  rolePoints:      RoleTipPoints[]
  onCalcReady?:    (sessionId: string, calc: HistoryCalc) => void
  onSaved?:        () => void | Promise<void>
  isManager?:      boolean
}

interface EditRow extends FilaEdicion {
  deEseDia: string | null    // etiqueta del puesto propio de ese turno; null = el turno no lo dice (cubrió otro, o no estaba)
  seguro:   UserRole | null  // el mismo, si el turno deja uno solo
  estaba:   boolean
  hoy:      UserRole | null
}

/** Qué se lee del puesto propio de una fila en edición. Lo decide puestoDelTurno.ts; acá solo se nombra. */
function puestoEnFila(r: EditRow, d: PuestoDecidido | undefined): { texto: string; hoy: string | null; opcion: string; propio: UserRole | null } {
  const hoy = r.hoy ? ROL_LABELS[r.hoy] : null
  if (d?.pendiente) return { texto: 'Puesto por confirmar', hoy, opcion: 'Su puesto (por confirmar)', propio: null }
  const propio = d?.elegido ?? r.seguro
  const dia = d?.elegido ? ROL_LABELS[d.elegido] : r.deEseDia
  if (dia) return { texto: dia, hoy: hoy && !dia.includes(hoy) ? hoy : null, opcion: `${hoy && hoy !== dia ? 'Ese día' : 'Su rol'} (${dia})`, propio }
  // El turno no dice su puesto propio: el de hoy se nombra como de hoy, nunca como el de ese día.
  return r.estaba ? { texto: 'Cubrió otro puesto', hoy, opcion: 'Su puesto de ese día', propio } : { texto: hoy ?? '—', hoy: null, opcion: `Su rol (${hoy ?? '—'})`, propio: r.hoy }
}

const MSHORT = ['','Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic']
const BAR_ROLES = new Set(['barman', 'barback'])
const MUTED = 'var(--c-gris)', BORDER = 'var(--c-linea)', GOLD = 'var(--c-oro-texto)', TEAL = 'var(--c-teal)', RED = 'var(--c-laca)'

// Pool total a la vista sin click. Fuente de verdad = pool_total_crc (SAGRADO calcHistory().totalPool
// persistido al cerrar/editar, mig 051): incluye la propinaSala (propinas individuales de sala) que el
// fallback NO puede ver sin releer las entries. Si es NULL (turnos históricos sin backfill) cae al
// fallback: efectivo + barra ef + barra elec de la sesión — subcuenta porque le falta propinaSala,
// pero es lo único reconstruible sin fetch por turno. `??` a propósito: un total real de ₡0 es válido.
function poolTotalOf(s: TipSession) {
  return s.pool_total_crc ?? (
    (s.pool_efectivo_crc || 0) + (s.pool_efectivo_usd || 0) * (s.exchange_rate || 0)
    + (s.pool_barra_crc || 0) + (s.pool_barra_electronico_crc || 0)
  )
}
// Desglose de barra para una fila: servicio (pool general por puntos) + pool barra (resto)
function barraSplit(r: HistoryRow, generalRate: number) {
  if (!BAR_ROLES.has(r.role) || filaSinDato(r)) return null
  const serv = Math.round(r.pts_val * generalRate)
  return { serv, barra: Math.max(0, r.payout_crc - serv) }
}

// Lo pagado (repartoPagado.ts): una fila sin payout guardado dice «sin dato guardado», nunca un recálculo.
const filaSinDato = (r: HistoryRow) => 'sinDato' in r && (r as { sinDato: boolean }).sinDato
const montoFila = (r: HistoryRow) => (filaSinDato(r) ? TEXTO_SIN_DATO : formatCRC(r.payout_crc))
// Con personas ocultas no se edita desde esta vista (el recálculo las dejaría afuera).
const incompleto = (c: HistoryCalc | null | undefined) => esRepartoPagado(c) && c.incompleto
// ₡/pto, Pts y barra/serv solo si salen de lo guardado y cuadran con lo pagado; si no, solo lo pagado.
const sinDesglose = (c: HistoryCalc | null | undefined) => esRepartoPagado(c) && !c.desgloseCoherente
// Un turno que no se puede volver a repartir con lo guardado no se edita (repartoCongelado.ts).
const bloqueoDe = (c: HistoryCalc | null | undefined) => (esRepartoPagado(c) && c.congelado.bloqueo ? TEXTO_BLOQUEO[c.congelado.bloqueo] : null)
const TEXTO_PUESTO_HOY = 'De este turno no quedó guardado el puesto de cada persona: donde no se pudo saber, se muestra el de hoy.'
const conPuestoDeHoy = (c: HistoryCalc) => c.rows.some(r => 'puestoDeHoy' in r && r.puestoDeHoy === true)
const avisosDe = (c: HistoryCalc | null | undefined) => (esRepartoPagado(c) ? avisosPagado(sumarFaltantes([c]), formatCRC) : [])

export default function TipHistory({ sessions, employees, rolePoints, onCalcReady, onSaved, isManager }: Props) {
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [calcCache,  setCalcCache]  = useState<Record<string, HistoryCalc>>({})
  const [loadingId,  setLoadingId]  = useState<string | null>(null)
  const [falloId,    setFalloId]    = useState<string | null>(null)   // turno cuyo detalle no se pudo leer
  const [modalId,    setModalId]    = useState<string | null>(null)
  const [copied,     setCopied]     = useState(false)

  // ── Edición dentro del modal (mini-formulario, sin salir de Historial) ──
  const [editMode,  setEditMode]  = useState(false)
  const [saving,    setSaving]    = useState(false)
  const [editErr,   setEditErr]   = useState<string | null>(null)
  const [ePoolCRC,  setEPoolCRC]  = useState<number | ''>('')
  const [ePoolUSD,  setEPoolUSD]  = useState<number | ''>('')
  const [ePoolBarra, setEPoolBarra] = useState<number | ''>('')           // barra EFECTIVO
  const [ePoolBarraElec, setEPoolBarraElec] = useState<number | ''>('')   // barra ELECTRÓNICO
  const [eRows,     setERows]     = useState<EditRow[]>([])
  // Corrección (mig 318): lo que la base tenía al tocar «✏ Editar» (`previa`) y un id por edición: reintentar no duplica.
  const [abriendo,  setAbriendo]  = useState(false)
  const [previa,    setPrevia]    = useState<Previa | null>(null)
  const [congelado, setCongelado] = useState<RepartoCongelado | null>(null)   // puntos y puestos con que se cerró
  const [pedidoId,  setPedidoId]  = useState('')
  const [motivo,    setMotivo]    = useState('')
  const [eleccion,  setEleccion]  = useState<Eleccion | null>(null)
  const [montoOk,   setMontoOk]   = useState<number | null>(null)
  const [guardado,  setGuardado]  = useState<string | null>(null)
  const [eliminando, setEliminando] = useState(false)
  const modalActual = useRef<string | null>(null)
  // Un guardado sin respuesta (o que chocó) deja la copia de la pantalla en duda: al salir se vuelve a leer todo.
  const enDuda = useRef<string | null>(null)
  const releer = useRef<string | null>(null)

  const rolHoy = useMemo(() => new Map(employees.map(e => [e.id, e.role])), [employees])

  useLayoutEffect(() => { modalActual.current = modalId }, [modalId])
  const closeModal = useCallback(() => {
    setModalId(null); setEditMode(false); setEliminando(false); setEditErr(null)
    const sid = enDuda.current
    if (!sid) return
    enDuda.current = null
    setCalcCache(prev => { const n = { ...prev }; delete n[sid]; return n })
    releer.current = sid   // y otra vez cuando lleguen los turnos nuevos (el efecto de abajo): el pozo sale de ahí
    void Promise.resolve(onSaved?.()).catch(() => {})
  }, [onSaved])

  const [filterEmp,   setFilterEmp]   = useState<string>('all')
  const [filterMonth, setFilterMonth] = useState<string>('all')

  const closed = sessions.filter(s => s.status === 'closed')

  const availableMonths = useMemo(() => {
    const m = new Set<string>()
    closed.forEach(s => { if (s.session_date) m.add(s.session_date.slice(0, 7)) })
    return [...m].sort().reverse()
  }, [closed])

  const filteredSessions = useMemo(
    () => closed.filter(s => filterMonth === 'all' || s.session_date?.startsWith(filterMonth)),
    [closed, filterMonth],
  )

  // ── Cargar el cálculo de una sesión (entradas → reparto) ──
  const loadCalc = useCallback(async (s: TipSession, aunqueEste = false): Promise<HistoryCalc | null> => {
    if (calcCache[s.id] && !aunqueEste) return calcCache[s.id]
    setLoadingId(s.id); setFalloId(null)
    try {
      const entries = await getTipEntriesBySession(s.id)
      if (copiaDe(`tips:entries:${s.id}`) !== null) throw new Error('copia del aparato')
      // Lo PAGADO (decisión del dueño 20-nov): montos y pozo guardados, no recalculados (repartoPagado.ts).
      const calc = repartoPagado(s, entries, employees, rolePoints)
      setCalcCache(prev => ({ ...prev, [s.id]: calc }))
      onCalcReady?.(s.id, calc)
      return calc
    } catch {
      setFalloId(s.id)
      return null
    } finally {
      setLoadingId(null)
    }
  }, [calcCache, employees, rolePoints, onCalcReady])

  // Llegaron los turnos después de un guardado en duda: el detalle que se abrió en el medio usó el pozo viejo.
  const cargar = useRef(loadCalc)
  useLayoutEffect(() => { cargar.current = loadCalc })
  useEffect(() => {
    const s = sessions.find(x => x.id === releer.current)
    releer.current = null
    if (s) void cargar.current(s, true)
  }, [sessions])

  const handleExpand = (s: TipSession) => {
    if (expandedId === s.id) { setExpandedId(null); return }
    setExpandedId(s.id)
    loadCalc(s)
  }
  const openModal = (s: TipSession) => { setModalId(s.id); setEditMode(false); setEliminando(false); setEditErr(null); setGuardado(null); loadCalc(s) }

  // Cerrar modal con Escape (no cierra si está guardando)
  useEffect(() => {
    if (!modalId) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !saving) closeModal() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [modalId, saving, closeModal])

  // ── Entrar en modo edición: se lee de la base cómo está el turno AHORA y se arma el mini-formulario con eso ──
  // (nunca con la copia de la pantalla: lo que se ve es lo que la base compara al guardar).
  const abrirEdicion = async (session: TipSession) => {
    if (abriendo) return
    setAbriendo(true); setEditErr(null)
    try {
      const p = await leerPrevia(session.id)
      if (modalActual.current !== session.id) return   // cerró o abrió otro turno mientras se leía
      const calc = repartoPagado(p.turno, p.entradas as Parameters<typeof repartoPagado>[1], employees, rolePoints)
      setCalcCache(prev => ({ ...prev, [session.id]: calc }))
      if (incompleto(calc)) { setEditErr('No se puede editar desde esta vista: faltan personas inactivas.'); return }
      const bloqueo = bloqueoDe(calc)
      if (bloqueo) { setEditErr(bloqueo); return }
      setPrevia(p); setCongelado(calc.congelado); setPedidoId(crypto.randomUUID()); setMotivo(''); setEleccion(null); setMontoOk(null)
      startEdit(p.turno, calc)
    } catch (e) {
      if (modalActual.current === session.id) setEditErr(e instanceof Error ? e.message : 'No se pudo leer: volvé a intentar.')
    } finally {
      setAbriendo(false)
    }
  }

  const startEdit = (session: Previa['turno'], calc: RepartoPagado) => {
    const existing = new Map(calc.rows.map(r => [r.employeeId, r]))
    const deTurno  = new Map(calc.congelado.lineas.map(l => [l.entrada.employee_id, l]))
    const empById  = new Map(employees.map(e => [e.id, e]))
    const ids = new Set<string>([
      ...employees.filter(e => e.is_active).map(e => e.id),
      ...calc.rows.map(r => r.employeeId),
    ])
    const rows: EditRow[] = [...ids].map((id): EditRow => {
      const emp = empById.get(id)
      const r   = existing.get(id)
      const l = r?.coveredRole ? undefined : deTurno.get(id)
      return {
        employeeId:   id,
        employeeName: emp?.full_name ?? r?.employeeName ?? '—',
        deEseDia:     l ? textoPuesto(l) : null,
        seguro:       l?.alternativas.length === 1 ? l.alternativas[0] : null,
        estaba:       !!r,
        hoy:          emp?.role ?? null,
        coveredRole:  (r?.coveredRole ?? '') as UserRole | '',
        active:       !!r,
        hours:        r ? r.hours : '',
        propina_crc:  r ? r.propina_crc : '',
        propina_usd:  r ? r.propina_usd : '',
      }
    })
    const orden = (r: EditRow) => ROL_ORDER.indexOf((r.coveredRole || deTurno.get(r.employeeId)?.rol || r.hoy) as UserRole)
    rows.sort((a, b) => orden(a) - orden(b) || a.employeeName.localeCompare(b.employeeName))
    setERows(rows)
    setEPoolCRC(session.pool_efectivo_crc || '')
    setEPoolUSD(session.pool_efectivo_usd || '')
    setEPoolBarra(session.pool_barra_crc || '')
    setEPoolBarraElec(session.pool_barra_electronico_crc || '')
    setEditErr(null)
    setEditMode(true)
  }

  const setRow = (id: string, patch: Partial<EditRow>) =>
    setERows(rows => rows.map(r => r.employeeId === id ? { ...r, ...patch } : r))

  // El reparto de lo que hay en el formulario: lo que se ve es lo que se manda.
  const reparto = useMemo(() => editMode && previa && congelado
    ? repartirEdicion(congelado, eRows, { efectivoCRC: ePoolCRC, efectivoUSD: ePoolUSD, barraCRC: ePoolBarra, barraElecCRC: ePoolBarraElec }, previa.turno.exchange_rate, rolHoy)
    : null, [editMode, previa, congelado, eRows, ePoolCRC, ePoolUSD, ePoolBarra, ePoolBarraElec, rolHoy])

  // ── Guardar cambios: UNA operación en la base (mig 318): propinas, Caja y rastro, todo o nada ──
  const handleSaveEdit = async (session: TipSession, prevCalc: HistoryCalc | null) => {
    // Defensa: con personas ocultas el recálculo las dejaría afuera y pisaría lo pagado («✏ Editar» ya está gris).
    if (!previa || !reparto || incompleto(prevCalc)) { setEditErr('No se puede editar desde esta vista: faltan personas inactivas.'); return }
    const rate  = previa.turno.exchange_rate
    // El mismo reparto que se ve en pantalla: con los puntos y puestos del turno, nunca los de hoy (repartoCongelado.ts).
    // `totals.totalPool` es el total real del pozo (SAGRADO, calcTurno) → se persiste abajo (mig 051).
    const { draft, totals, updatedLines } = reparto
    if (!updatedLines.some(l => l.active)) { setEditErr('Marcá al menos un empleado que trabajó'); return }
    // Nada negativo (decisión del dueño 20-nov): defensa; el botón ya está deshabilitado con el aviso.
    const problema = validarTurno({
      lineas: eRows.map(r => ({ nombre: r.employeeName, activa: r.active, hours: r.hours, propina_crc: r.propina_crc, propina_usd: r.propina_usd })),
      efectivoCRC: ePoolCRC, efectivoUSD: ePoolUSD, barraCRC: ePoolBarra, barraElecCRC: ePoolBarraElec, exchangeRate: rate,
    })
    if (problema) { setEditErr(problema); return }
    // Guardas H1/H2 (mismas que el cierre): pozo que nadie puede cobrar → no se guarda.
    const avisos = avisosCierrePropinas(draft, Number(ePoolCRC) || 0, Number(ePoolUSD) || 0, (Number(ePoolBarra) || 0) + (Number(ePoolBarraElec) || 0), rate)
    if (avisos.length) { setEditErr(avisos[0].texto); return }
    // 0 horas: la base lo rechaza (CHECK hours_worked > 0); mejor un mensaje claro que el error crudo.
    const sinHoras = validarHorasEdicion(eRows.map(r => ({ nombre: r.employeeName, activa: r.active, hours: r.hours })))
    if (sinHoras) { setEditErr(sinHoras); return }

    if (reparto.falta) { setEditErr(reparto.falta); return }

    const electronico = electronicoDe(eRows, rate, ePoolBarraElec)
    const rev = revisar(previa, electronico, { motivo, eleccion, montoConfirmado: montoOk }, formatCRC, fechaCorta)
    if (rev.falta) { setEditErr(rev.falta); return }

    setSaving(true); setEditErr(null)
    const sid = session.id
    const soltarCopia = () => setCalcCache(prev => { const n = { ...prev }; delete n[sid]; return n })
    try {
      const trabajo = new Map(updatedLines.filter(l => l.active).map(l => [l.employeeId, l]))
      const res = await corregirTurno({
        id: pedidoId, sesion: sid, huella: previa.huella,
        personas: eRows.filter(r => r.active).map(r => ({
          employee_id: r.employeeId,
          hours_worked: Number(r.hours) || 0,
          tip_amount_crc: Number(r.propina_crc) || 0,
          tip_amount_usd: Number(r.propina_usd) || 0,
          covered_role: r.coveredRole || null,
          points: trabajo.get(r.employeeId)?.pts_val ?? 0,
          payout_crc: Math.round(trabajo.get(r.employeeId)?.take_home ?? 0),
          rol: reparto.puestos.get(r.employeeId)!.rol,
          rol_confirmado: !r.coveredRole && !!reparto.puestos.get(r.employeeId)!.elegido,
        })),
        quitar: previa.entradas.map(e => e.employee_id).filter(id => !trabajo.has(id)),
        pozos: {
          pool_efectivo_crc: Number(ePoolCRC) || 0,
          pool_efectivo_usd: Number(ePoolUSD) || 0,
          pool_barra_crc:    Number(ePoolBarra) || 0,
          pool_barra_electronico_crc: Number(ePoolBarraElec) || 0,
          pool_total_crc:    totals.totalPool,
        },
        motivo: rev.cerrado ? motivo.trim() : null,
        eleccion: rev.eleccion,
        confirmaMonto: rev.pideMonto,
      })
      // Ya quedó guardado: si la recarga falla, eso no es un error de la corrección.
      enDuda.current = null
      soltarCopia()
      setGuardado(textoGuardado(res, formatCRC))
      closeModal()
      await Promise.resolve(onSaved?.()).catch(() => {})
    } catch (e) {
      if (e instanceof ErrorCorreccion && (e.cambio || e.incierto)) enDuda.current = sid   // al salir se lee de nuevo
      setEditErr(e instanceof Error ? e.message : 'Error guardando los cambios')
    } finally {
      setSaving(false)
    }
  }

  const activeEmps = employees.filter(e => e.is_active).sort((a, b) => a.full_name.localeCompare(b.full_name))

  const sessionsToShow = useMemo(() => {
    if (filterEmp === 'all') return filteredSessions
    return filteredSessions.filter(s => {
      const calc = calcCache[s.id]
      if (!calc) return true
      return calc.rows.some(r => r.employeeId === filterEmp)
    })
  }, [filteredSessions, filterEmp, calcCache])

  function fmtMonth(ym: string) { const [y, m] = ym.split('-'); return `${MSHORT[Number(m)]} ${y}` }

  function copySession(s: TipSession, calc: HistoryCalc) {
    const L = [`Propinas ${s.session_date} · ${shiftLabel(s.shift_type)}`, `Pool total: ${formatCRC(calc.totalPool)}`, '']
    calc.rows.forEach(r => L.push(`• ${r.employeeName} (${puestoDe(r)}, ${r.hours}h): ${montoFila(r)}`))
    if (esRepartoPagado(calc) && calc.ocultos.entradas > 0) {
      L.push(`• Personas inactivas sin nombre en esta vista (${calc.ocultos.entradas}): ${formatCRC(calc.ocultos.pagado)}`)
    }
    navigator.clipboard?.writeText(L.join('\n')).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) }).catch(() => window.prompt('Copiá:', L.join('\n')))
  }

  if (!closed.length) {
    return <div className="tips-empty-state"><p className="tips-empty-text">No hay turnos cerrados aún</p></div>
  }

  const modalSession = closed.find(s => s.id === modalId) || null
  const modalCalc = modalId ? calcCache[modalId] : null

  return (
    <div className="tips-history">
      {guardado && <div role="status" data-testid="correccion-guardada" style={{ padding: '0.55rem 0.75rem', marginBottom: '0.5rem', background: 'var(--c-teal-fondo)', borderLeft: `3px solid ${TEAL}`, fontSize: '0.82rem' }}>{guardado}</div>}
      {/* ── Filtros ── */}
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', padding: '0.75rem 0', marginBottom: '0.5rem', borderBottom: `1px solid ${BORDER}` }}>
        <select className={`date-filter ${filterMonth !== 'all' ? 'active' : ''}`} value={filterMonth} onChange={e => setFilterMonth(e.target.value)}>
          <option value="all">Todos los meses</option>
          {availableMonths.map(ym => <option key={ym} value={ym}>{fmtMonth(ym)}</option>)}
        </select>
        <select className={`date-filter ${filterEmp !== 'all' ? 'active' : ''}`} value={filterEmp} onChange={e => setFilterEmp(e.target.value)}>
          <option value="all">Todos los empleados</option>
          {activeEmps.map(e => <option key={e.id} value={e.id}>{e.full_name}</option>)}
        </select>
        <span style={{ fontSize: '0.68rem', color: MUTED, marginLeft: 'auto' }}>
          {sessionsToShow.length} turno{sessionsToShow.length !== 1 ? 's' : ''}
        </span>
      </div>

      {sessionsToShow.length === 0 ? (
        <div className="tips-empty-state"><p className="tips-empty-text">Sin turnos para los filtros seleccionados</p></div>
      ) : (
        sessionsToShow.map(s => {
          const isOpen    = expandedId === s.id
          const calc      = calcCache[s.id]
          const isLoading = loadingId === s.id && isOpen
          const total     = calc ? calc.totalPool : poolTotalOf(s)
          const filteredRows = calc?.rows.filter(r => filterEmp === 'all' || r.employeeId === filterEmp)

          return (
            <div key={s.id} className={`hist-item${isOpen ? ' open' : ''}`}>
              {/* Barra de la sesión: click → expand inline */}
              <div className="hist-header" onClick={() => handleExpand(s)} style={{ cursor: 'pointer' }}>
                <div>
                  <div className="hist-fecha">{s.session_date} · {shiftLabel(s.shift_type)}</div>
                  <div className="hist-meta">
                    {calc ? `${personasDelTurno(calc)} ${personasDelTurno(calc) === 1 ? 'empleado' : 'empleados'}` : 'Tocá para ver el detalle'}
                    {filterEmp !== 'all' && calc && (() => {
                      const row = calc.rows.find(r => r.employeeId === filterEmp)
                      return row ? <span style={{ color: GOLD, marginLeft: '0.4rem' }}> · {row.employeeName}: {montoFila(row)}</span> : null
                    })()}
                  </div>
                </div>
                <div className="hist-right" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <div className="hist-total">{formatCRC(total)}</div>
                  <button
                    onClick={e => { e.stopPropagation(); openModal(s) }}
                    style={{ fontSize: '0.7rem', padding: '4px 12px', border: `1px solid ${TEAL}`, background: 'var(--c-teal-fondo)', color: TEAL, borderRadius: 3, cursor: 'pointer', fontWeight: 700, whiteSpace: 'nowrap' }}
                    title="Ver detalle y acciones">
                    Ver
                  </button>
                  <span className="hist-toggle">{isOpen ? '▲' : '▼'}</span>
                </div>
              </div>

              {/* Desglose inline (al click en la barra) */}
              {isOpen && (
                <div className="hist-body">
                  {isLoading && <div className="hist-loading">Cargando…</div>}
                  {!calc && falloId === s.id && <ErrorLectura titulo="No se pudo leer el detalle de este turno." onReintentar={() => { void loadCalc(s) }} />}
                  {calc && (
                    <>
                      <div className="hist-pool-row">
                        <span>Pool <strong>{formatCRC(calc.totalPool)}</strong></span>
                        {calc.barraPool > 0 && <span>🍸 Barra <strong>{formatCRC(calc.barraPool)}</strong></span>}
                        {!sinDesglose(calc) && <>
                          <span>₡/pto <strong>{formatCRC(calc.generalRate)}</strong></span>
                          <span>Pts <strong>{formatNum(calc.totalPoints)}</strong></span>
                        </>}
                      </div>
                      {avisosDe(calc).length > 0 && (
                        <div role="note" data-testid="hist-avisos-pagado" style={{ margin: '0.35rem 0', padding: '0.45rem 0.6rem', fontSize: '0.74rem', background: 'var(--c-oro-fondo)', borderLeft: `2px solid ${GOLD}`, color: MUTED }}>
                          {avisosDe(calc).map(a => <div key={a}>⚠ {a}</div>)}
                        </div>
                      )}
                      <div className="hist-emp-grid">
                        {(filteredRows ?? calc.rows).map(row => {
                          const split = sinDesglose(calc) ? null : barraSplit(row, calc.generalRate)
                          return (
                            <div key={row.employeeId} className="hist-emp-row" style={{ background: filterEmp === row.employeeId ? 'var(--c-oro-fondo)' : undefined }}>
                              <div>
                                <div className="hist-emp-name" style={{ color: filterEmp === row.employeeId ? GOLD : undefined }}>{row.employeeName}</div>
                                <div className="hist-emp-meta">
                                  {puestoDe(row)} · {row.hours}h{!sinDesglose(calc) && <> · {formatNum(row.pts_val)} pts</>}
                                  {split && <span style={{ color: MUTED }}> · 🍸 barra {formatCRC(split.barra)} · serv {formatCRC(split.serv)}</span>}
                                </div>
                              </div>
                              <div className="hist-emp-take">{montoFila(row)}</div>
                            </div>
                          )
                        })}
                      </div>
                      {conPuestoDeHoy(calc) && <div role="note" data-testid="hist-puesto-hoy" style={{ marginTop: '0.35rem', fontSize: '0.74rem', color: MUTED }}>{TEXTO_PUESTO_HOY}</div>}
                      {s.notes && (
                        <div style={{ marginTop: '0.5rem', padding: '0.5rem 0.75rem', background: 'var(--c-panel)', borderRadius: 2, fontSize: '0.78rem', color: MUTED, borderLeft: `2px solid ${GOLD}` }}>📝 {s.notes}</div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )
        })
      )}

      {/* ── MODAL ── */}
      {modalSession && (() => {
        // Preview en vivo del reparto mientras se edita
        const rateEdit = previa?.turno.exchange_rate ?? modalSession.exchange_rate
        const previewArgs = [Number(ePoolCRC) || 0, Number(ePoolUSD) || 0, (Number(ePoolBarra) || 0) + (Number(ePoolBarraElec) || 0), rateEdit] as const
        const preview = reparto
        // Guardas H1/H2: con pozo que nadie cobra, «Guardar cambios» queda deshabilitado con aviso.
        const avisosEdit = reparto ? avisosCierrePropinas(reparto.draft, ...previewArgs) : []
        // Nada negativo (decisión del dueño 20-nov): con un problema, solo se muestra ese aviso y no se guarda.
        const problemaEdit = editMode ? validarTurno({
          lineas: eRows.map(r => ({ nombre: r.employeeName, activa: r.active, hours: r.hours, propina_crc: r.propina_crc, propina_usd: r.propina_usd })),
          efectivoCRC: ePoolCRC, efectivoUSD: ePoolUSD, barraCRC: ePoolBarra, barraElecCRC: ePoolBarraElec, exchangeRate: rateEdit,
        }) : null
        // Con los montos bien escritos: qué pasa en Caja y, si el día ya cerró, motivo y elección (mig 318).
        const rev = editMode && previa && !problemaEdit
          ? revisar(previa, electronicoDe(eRows, rateEdit, ePoolBarraElec), { motivo, eleccion, montoConfirmado: montoOk }, formatCRC, fechaCorta) : null
        const bloqueaEdit = !!problemaEdit || avisosEdit.length > 0 || !!reparto?.falta || !!rev?.falta
        const bloqueo = editMode ? null : bloqueoDe(modalCalc)
        // Aviso de plata sin repartir (decisión del dueño 20-nov): sobre la salida del reparto. Solo avisa.
        const sinRepartir = preview ? sinRepartirTurno(preview) : null
        const payoutMap = new Map(preview?.updatedLines.map(l => [l.employeeId, Math.round(l.take_home)]) ?? [])
        const headPool  = editMode && preview ? preview.totals.totalPool : (modalCalc ? modalCalc.totalPool : poolTotalOf(modalSession))

        return (
        <div onClick={() => { if (!saving) closeModal() }}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 1000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '1rem', overflowY: 'auto' }}>
          <div onClick={e => e.stopPropagation()}
            style={{ background: 'var(--c-fondo)', color: 'var(--c-tinta)', borderRadius: 8, maxWidth: editMode ? 640 : 560, width: '100%', marginTop: '4vh', boxShadow: '0 12px 48px rgba(0,0,0,0.4)', overflow: 'hidden' }}>
            {/* Header */}
            <div style={{ background: 'var(--c-tinta)', padding: '1rem 1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ color: GOLD, fontWeight: 700, fontSize: '1rem' }}>
                  {editMode && <span style={{ color: TEAL }}>✏ Editando · </span>}
                  {modalSession.session_date} · {shiftLabel(modalSession.shift_type)}
                </div>
                <div style={{ color: 'var(--c-gris-claro)', fontSize: '0.72rem' }}>
                  Pool total: <strong style={{ color: 'var(--c-fondo)' }}>{formatCRC(headPool)}</strong>
                  {!editMode && modalCalc && modalCalc.barraPool > 0 && <span> · 🍸 Barra {formatCRC(modalCalc.barraPool)}</span>}
                  {editMode && <span> · TC ₡{modalSession.exchange_rate?.toLocaleString('es-CR')}</span>}
                </div>
              </div>
              <button onClick={() => { if (!saving) closeModal() }} style={{ background: 'none', border: 'none', color: 'var(--c-gris-claro)', fontSize: '1.3rem', cursor: 'pointer', lineHeight: 1 }} title="Cerrar (Esc)">✕</button>
            </div>

            {/* ── Cuerpo ── */}
            <div style={{ padding: '0.75rem 1.25rem 1rem', maxHeight: '62vh', overflowY: 'auto' }}>
              {!editMode ? (
                /* ── LECTURA ── */
                !modalCalc && falloId === modalSession.id ? (
                  <ErrorLectura titulo="No se pudo leer el detalle de este turno." onReintentar={() => { void loadCalc(modalSession) }} />
                ) : !modalCalc ? (
                  <div style={{ padding: '2rem', textAlign: 'center', color: MUTED }}>Cargando detalle…</div>
                ) : (
                  <>
                  {avisosDe(modalCalc).length > 0 && (
                    <div role="note" data-testid="modal-avisos-pagado" style={{ margin: '0 0 0.5rem', padding: '0.45rem 0.6rem', fontSize: '0.74rem', background: 'var(--c-oro-fondo)', borderLeft: `2px solid ${GOLD}`, color: MUTED }}>
                      {avisosDe(modalCalc).map(a => <div key={a}>⚠ {a}</div>)}
                    </div>
                  )}
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                    <thead>
                      <tr style={{ borderBottom: `1px solid ${BORDER}` }}>
                        <th style={{ textAlign: 'left', padding: '0.4rem 0.3rem', color: MUTED, fontWeight: 500, fontSize: '0.66rem', letterSpacing: '0.06em' }}>Empleado</th>
                        <th style={{ textAlign: 'right', padding: '0.4rem 0.3rem', color: MUTED, fontWeight: 500, fontSize: '0.66rem' }}>Hs</th>
                        <th style={{ textAlign: 'right', padding: '0.4rem 0.3rem', color: MUTED, fontWeight: 500, fontSize: '0.66rem' }}>Pts</th>
                        <th style={{ textAlign: 'right', padding: '0.4rem 0.3rem', color: MUTED, fontWeight: 500, fontSize: '0.66rem' }}>Propina</th>
                      </tr>
                    </thead>
                    <tbody>
                      {modalCalc.rows.map(row => {
                        const split = sinDesglose(modalCalc) ? null : barraSplit(row, modalCalc.generalRate)
                        return (
                          <tr key={row.employeeId} style={{ borderBottom: `1px solid ${BORDER}` }}>
                            <td style={{ padding: '0.4rem 0.3rem' }}>
                              <div style={{ fontWeight: 600 }}>{row.employeeName}</div>
                              <div style={{ fontSize: '0.66rem', color: MUTED }}>
                                {puestoDe(row)}
                                {row.coveredRole && <span style={{ color: TEAL }}> · 👥 cobertura</span>}
                                {split && <span> · 🍸 barra <strong style={{ color: GOLD }}>{formatCRC(split.barra)}</strong> · serv <strong style={{ color: TEAL }}>{formatCRC(split.serv)}</strong></span>}
                              </div>
                            </td>
                            <td style={{ textAlign: 'right', padding: '0.4rem 0.3rem', color: MUTED }}>{row.hours}</td>
                            <td style={{ textAlign: 'right', padding: '0.4rem 0.3rem', color: MUTED }}>{sinDesglose(modalCalc) ? '—' : formatNum(row.pts_val)}</td>
                            <td style={{ textAlign: 'right', padding: '0.4rem 0.3rem', fontWeight: 700, color: GOLD }}>{montoFila(row)}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                  {conPuestoDeHoy(modalCalc) && <div role="note" data-testid="modal-puesto-hoy" style={{ marginTop: '0.5rem', fontSize: '0.74rem', color: MUTED }}>{TEXTO_PUESTO_HOY}</div>}
                  </>
                )
              ) : (
                /* ── EDICIÓN — mini formulario tipo creación ── */
                <>
                  <p data-testid="puntos-del-cierre" style={{ margin: '0 0 0.75rem', fontSize: '0.8rem', color: MUTED }}>Se reparte con los puntos y puestos de ese turno, no con los de hoy.</p>
                  {/* Pools */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px,1fr))', gap: '0.6rem', marginBottom: '0.9rem' }}>
                    <div className="tips-field">
                      <div className="tips-field-label">💵 Efectivo ₡</div>
                      <input type="number" className="tips-input-dark" min={0} step="any" value={valorInput(ePoolCRC)}
                        {...alEscribir(el => setEPoolCRC(esIlegible(el) ? Number.NaN : el.value === '' ? '' : Number(el.value)))} />
                    </div>
                    <div className="tips-field">
                      <div className="tips-field-label">💵 Efectivo $</div>
                      <input type="number" className="tips-input-dark" min={0} step={0.01} value={valorInput(ePoolUSD)}
                        {...alEscribir(el => setEPoolUSD(esIlegible(el) ? Number.NaN : el.value === '' ? '' : Number(el.value)))} />
                    </div>
                    <div className="tips-field">
                      <div className="tips-field-label">🍸 Barra efectivo ₡</div>
                      <input type="number" className="tips-input-dark" min={0} step="any" value={valorInput(ePoolBarra)}
                        title="Barra efectivo — ya en mano de la barra, no genera cuenta por pagar"
                        {...alEscribir(el => setEPoolBarra(esIlegible(el) ? Number.NaN : el.value === '' ? '' : Number(el.value)))} />
                    </div>
                    <div className="tips-field">
                      <div className="tips-field-label">🍸 Barra electrónico ₡</div>
                      <input type="number" className="tips-input-dark" min={0} step="any" value={valorInput(ePoolBarraElec)}
                        title="Barra electrónico (datáfono/SINPE) — el encargado lo entrega, genera cuenta por pagar"
                        {...alEscribir(el => setEPoolBarraElec(esIlegible(el) ? Number.NaN : el.value === '' ? '' : Number(el.value)))} />
                    </div>
                  </div>

                  {/* Empleados */}
                  <div style={{ background: 'var(--c-fondo)', border: `1px solid ${BORDER}`, borderRadius: 2 }}>
                    {eRows.map(r => {
                      const d = reparto?.puestos.get(r.employeeId)
                      const puesto = puestoEnFila(r, d)
                      // Barra y cocina no cargan propina propia. Un monto ya cargado (o ilegible) sí se ve, para poder borrarlo; un 0 no es un monto.
                      const hasPropina = [r.propina_crc, r.propina_usd].some(v => v !== '' && v !== 0) || (d ? (d.pendiente ? d.opciones : [d.rol]) : []).some(x => !NO_PROPINA_ROLES.includes(x))
                      const pay = payoutMap.get(r.employeeId) ?? 0
                      return (
                        <div key={r.employeeId} style={{ borderBottom: `1px solid ${BORDER}`, padding: '0.5rem 0.7rem', background: r.active ? 'var(--c-teal-fondo)' : undefined }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                            <input type="checkbox" checked={r.active} onChange={e => { const active = e.target.checked; setERows(rows => rows.map(x => x.employeeId === r.employeeId ? { ...sinIlegibles(x), active } : x)) }}
                              style={{ width: 15, height: 15, accentColor: TEAL, cursor: 'pointer', flexShrink: 0 }} />
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontSize: '0.82rem', fontWeight: 700, letterSpacing: '0.02em' }}>{r.employeeName}</div>
                              <div style={{ fontSize: '0.62rem', color: MUTED }}>
                                {puesto.texto}{puesto.hoy && <> · hoy {puesto.hoy}</>}
                                {r.coveredRole && <span style={{ color: TEAL, fontWeight: 700 }}> → 👥 {ROL_LABELS[r.coveredRole]}</span>}
                              </div>
                            </div>
                            {r.active && (
                              <div style={{ fontSize: '0.82rem', fontWeight: 700, color: GOLD, whiteSpace: 'nowrap' }}>{formatCRC(pay)}</div>
                            )}
                          </div>
                          {r.active && (
                            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.45rem', paddingLeft: '1.6rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                              <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                <span style={{ fontSize: '0.55rem', letterSpacing: '0.1em', color: MUTED, fontWeight: 700 }}>Horas</span>
                                <input type="number" className="tips-input-dark" min={0} step={0.5} value={valorInput(r.hours)} style={{ width: 70 }}
                                  {...alEscribir(el => setRow(r.employeeId, { hours: esIlegible(el) ? Number.NaN : el.value === '' ? '' : Number(el.value) }))} />
                              </label>
                              <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                <span style={{ fontSize: '0.55rem', letterSpacing: '0.1em', color: MUTED, fontWeight: 700 }}>👥 Cubrió como</span>
                                <select className="tips-input-dark" value={r.coveredRole} style={{ minWidth: 110 }}
                                  onChange={e => {
                                    const nv = (e.target.value || '') as UserRole | ''
                                    const puede = nv || !congelado ? [nv] : opcionesDe(personaDe(congelado, { ...r, coveredRole: '' }, rateEdit, rolHoy))
                                    // Al ocultarse los cuadros de propina se limpian (también lo ilegible).
                                    setRow(r.employeeId, puede.every(x => NO_PROPINA_ROLES.includes(x as UserRole))
                                      ? { coveredRole: nv, confirmado: null, propina_crc: '', propina_usd: '' }
                                      : { coveredRole: nv, confirmado: null })
                                  }}>
                                  <option value="">{puesto.opcion}</option>
                                  {ROL_ORDER.filter(role => role !== puesto.propio || role === r.coveredRole).map(role => (
                                    <option key={role} value={role}>{ROL_LABELS[role]}</option>
                                  ))}
                                </select>
                              </label>
                              {hasPropina && (
                                <>
                                  <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                    <span style={{ fontSize: '0.55rem', letterSpacing: '0.1em', color: MUTED, fontWeight: 700 }}>Electrónico ₡</span>
                                    <input type="number" className="tips-input-dark" min={0} step="any" value={valorInput(r.propina_crc)} style={{ width: 90 }}
                                      {...alEscribir(el => setRow(r.employeeId, { propina_crc: esIlegible(el) ? Number.NaN : el.value === '' ? '' : Number(el.value) }))} />
                                  </label>
                                  <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                    <span style={{ fontSize: '0.55rem', letterSpacing: '0.1em', color: MUTED, fontWeight: 700 }}>Electrónico $</span>
                                    <input type="number" className="tips-input-dark" min={0} step={0.01} value={valorInput(r.propina_usd)} style={{ width: 80 }}
                                      {...alEscribir(el => setRow(r.employeeId, { propina_usd: esIlegible(el) ? Number.NaN : el.value === '' ? '' : Number(el.value) }))} />
                                  </label>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                  {reparto && !problemaEdit && (
                    <PuestosPorConfirmar personas={reparto.porConfirmar} deshabilitado={saving}
                      onElegir={(id, rol) => setRow(id, NO_PROPINA_ROLES.includes(rol) && !eRows.some(r => r.employeeId === id && r.coveredRole) ? { confirmado: rol, propina_crc: '', propina_usd: '' } : { confirmado: rol })} />
                  )}
                  {reparto && !problemaEdit && <CambiosPorPersona cambios={reparto.cambios} avisos={reparto.avisos} />}
                  {rev && (
                    <CorreccionCerrada r={rev} motivo={motivo} onMotivo={setMotivo} onElegir={setEleccion} deshabilitado={saving}
                      confirmado={montoOk === rev.corresponde} onConfirmar={si => setMontoOk(si ? rev.corresponde : null)} />
                  )}
                </>
              )}
              {editErr && <div role="alert" data-testid="error-edicion" style={{ marginTop: '0.6rem', color: RED, fontSize: '0.8rem' }}>{editErr}</div>}
              {!editMode && modalSession.notes && (
                <div style={{ marginTop: '0.75rem', padding: '0.5rem 0.75rem', background: 'var(--c-panel)', borderRadius: 2, fontSize: '0.78rem', color: MUTED, borderLeft: `2px solid ${GOLD}` }}>📝 {modalSession.notes}</div>
              )}
            </div>

            {/* ── Acciones ── */}
            <div style={{ display: 'flex', gap: '0.5rem', padding: '0.875rem 1.25rem', borderTop: `1px solid ${BORDER}`, flexWrap: 'wrap', justifyContent: 'flex-end', background: 'var(--c-panel)' }}>
              {editMode ? (
                <>
                  {problemaEdit ? (
                    <div role="alert" data-testid="avisos-edicion" style={{ flexBasis: '100%', padding: '0.5rem 0.75rem', borderLeft: `3px solid ${RED}`, background: 'var(--c-fondo)', fontSize: '0.8rem', lineHeight: 1.4 }}>
                      <div data-testid="aviso-negativos" style={{ fontWeight: 700 }}>⚠ {problemaEdit}</div>
                    </div>
                  ) : (sinRepartir || avisosEdit.length > 0) && (
                    <div role="alert" data-testid="avisos-edicion" style={{ flexBasis: '100%', padding: '0.5rem 0.75rem', borderLeft: `3px solid ${RED}`, background: 'var(--c-fondo)', fontSize: '0.8rem', lineHeight: 1.4 }}>
                      {sinRepartir && <div data-testid="aviso-sin-repartir" style={{ fontWeight: 700 }}>⚠ {sinRepartir.texto}</div>}
                      {avisosEdit.map(a => <div key={a.tipo}>⚠ {sinRepartir ? a.detalle : a.texto}</div>)}
                    </div>
                  )}
                  {reparto?.falta && !problemaEdit && !avisosEdit.length && (
                    <div role="alert" data-testid="falta-reparto" style={{ flexBasis: '100%', padding: '0.5rem 0.75rem', borderLeft: `3px solid ${RED}`, background: 'var(--c-fondo)', fontSize: '0.8rem', lineHeight: 1.4 }}>⚠ {reparto.falta}</div>
                  )}
                  {rev?.falta && !reparto?.falta && !avisosEdit.length && !sinRepartir && (
                    <div data-testid="falta-correccion" style={{ flexBasis: '100%', fontSize: '0.8rem', color: MUTED }}>{rev.falta}</div>
                  )}
                  {reparto && !problemaEdit && <ResumenCambios cambios={reparto.cambios} />}
                  <button onClick={() => handleSaveEdit(modalSession, modalCalc)} disabled={saving || bloqueaEdit}
                    style={{ padding: '7px 16px', borderRadius: 4, border: `1px solid ${TEAL}`, background: TEAL, color: 'var(--c-fondo)', fontWeight: 700, fontSize: '0.82rem', cursor: (saving || bloqueaEdit) ? 'default' : 'pointer', opacity: (saving || bloqueaEdit) ? 0.6 : 1 }}>
                    {saving ? 'Guardando…' : '💾 Guardar cambios'}
                  </button>
                  <button onClick={() => { if (enDuda.current) { closeModal(); return } setEditMode(false); setEditErr(null) }} disabled={saving}
                    style={{ padding: '7px 14px', borderRadius: 4, border: `1px solid ${BORDER}`, background: 'transparent', color: MUTED, fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}>
                    Cancelar
                  </button>
                </>
              ) : eliminando ? (
                <EliminarTurno key={modalSession.id} sesion={modalSession.id} turno={`${modalSession.session_date} · ${shiftLabel(modalSession.shift_type)}`} onOcupado={setSaving}
                  onSalir={enDudaAhora => { if (enDudaAhora) { enDuda.current = modalSession.id; closeModal() } else setEliminando(false) }}
                  onListo={() => { setGuardado(`✓ Turno ${modalSession.session_date} · ${shiftLabel(modalSession.shift_type)} eliminado. Quedó registrado con su motivo.`); closeModal(); void Promise.resolve(onSaved?.()).catch(() => {}) }} />
              ) : (
                <>
                  {isManager && bloqueo && !incompleto(modalCalc) && (
                    <div role="note" data-testid="turno-solo-lectura" style={{ flexBasis: '100%', fontSize: '0.8rem', lineHeight: 1.4, color: MUTED }}>{bloqueo}</div>
                  )}
                  {isManager && (
                    <button onClick={() => { void abrirEdicion(modalSession) }} disabled={!modalCalc || incompleto(modalCalc) || !!bloqueo || abriendo}
                      title={incompleto(modalCalc) ? 'No se puede editar desde esta vista: faltan personas inactivas y el recálculo pisaría lo que se les pagó.' : bloqueo ?? undefined}
                      style={{ padding: '7px 14px', borderRadius: 4, border: `1px solid ${TEAL}`, background: 'var(--c-teal-fondo)', color: TEAL, fontWeight: 700, fontSize: '0.8rem', cursor: modalCalc && !incompleto(modalCalc) && !bloqueo ? 'pointer' : 'default', opacity: modalCalc && !incompleto(modalCalc) && !bloqueo ? 1 : 0.5 }}>
                      {abriendo ? 'Leyendo…' : '✏ Editar'}
                    </button>
                  )}
                  {isManager && (
                    <button onClick={() => { setEditErr(null); setEliminando(true) }} disabled={!modalCalc || !!bloqueo} title={bloqueo ?? undefined}
                      style={{ padding: '7px 14px', borderRadius: 4, border: `1px solid ${RED}`, background: 'transparent', color: RED, fontWeight: 700, fontSize: '0.8rem', cursor: modalCalc && !bloqueo ? 'pointer' : 'default', opacity: modalCalc && !bloqueo ? 1 : 0.5 }}>
                      🗑 Eliminar
                    </button>
                  )}
                  <button onClick={() => modalCalc && copySession(modalSession, modalCalc)} disabled={!modalCalc}
                    style={{ padding: '7px 14px', borderRadius: 4, border: `1px solid ${BORDER}`, background: 'transparent', color: copied ? TEAL : MUTED, fontWeight: 700, fontSize: '0.8rem', cursor: modalCalc ? 'pointer' : 'default' }}>
                    {copied ? '✓ Copiado' : '⎘ Copiar'}
                  </button>
                  <button onClick={() => closeModal()}
                    style={{ padding: '7px 14px', borderRadius: 4, border: `1px solid ${BORDER}`, background: 'transparent', color: MUTED, fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}>
                    Cerrar
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
        )
      })()}
    </div>
  )
}
