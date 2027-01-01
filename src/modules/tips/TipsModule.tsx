import { useState, useEffect, useCallback, useRef, useMemo, Suspense, lazy } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import { useRealtimeRefetch } from '../../shared/hooks/useRealtimeRefetch'
import {
  getOpenTipSession,
  getTipSessions,
  getTipEntriesBySession,
  getActiveEmployees,
  getAllEmployees,
  getRoleTipPoints,
  createTipSession,
  closeTipSession,
  deleteTipSession,
  upsertTipEntry,
  deleteTipEntry,
  updateSessionPools,
  savePayouts,
} from '../../shared/api/tips'
import {
  calcTurno,
  formatCRC,
  formatNum,
  ROL_ORDER,
  ROL_NAMES,
  BAR_ROLES,
  NO_PROPINA_ROLES,
  type DraftLine,
} from '../../shared/utils/tipCalculations'
import type { TipSession, Employee, RoleTipPoints } from '../../shared/types/database'
import { avisosCierrePropinas } from './guardasCierre'
import { alEscribir, esIlegible, montoGuardable, sinIlegibles, validarTipoCambio, validarTurno, valorInput } from './validarTurno'
import { sinRepartirTurno } from './sinRepartir'
import { availableForCobertura, eligibleRoster } from './tipShiftHelpers'
const TipHistory   = lazy(() => import('./TipHistory'))
const TipQuincenal = lazy(() => import('./TipQuincenal'))
const TipStats     = lazy(() => import('./TipStats'))
const TipCocina    = lazy(() => import('./TipCocina'))
import { todayCR, shiftLabel } from '../../shared/utils'
import { diaConNombre, relojCaja } from '../../shared/utils/jornada'
import { fechaPropuesta } from './fechaPropuesta'
import { getCurrentRate } from '../../shared/api/exchangeRate'
import type { HistoryCalc } from '../../shared/utils/tipCalculations'

type View = 'turno' | 'historial' | 'quincenal' | 'stats' | 'cocina'

export default function TipsModule() {
  const { profile } = useAuth()
  const navigate    = useNavigate()
  const isManager = profile?.role === 'owner' || profile?.role === 'manager'
  // Operar el turno (abrir, cargar horas/datáfono, coberturas, cerrar): también el cajero.
  // isManager queda para gestión (borrar sesiones, reportes, editar historial).
  const canOperate = isManager || profile?.role === 'cajero'

  // ── Vistas ────────────────────────────────────────────────
  const [view, setView] = useState<View>('turno')
  // Cache calculos de historial para reutilizar en vista quincenal
  const [tipCalcCache, setTipCalcCache] = useState<Record<string, HistoryCalc>>({})

  // ── Datos base ────────────────────────────────────────────
  const [employees, setEmployees] = useState<Employee[]>([])         // activos — para crear turno
  const [allEmployees, setAllEmployees] = useState<Employee[]>([])   // todos — para Historial/Estadísticas/Quincenal
  const [rolePoints, setRolePoints] = useState<RoleTipPoints[]>([])
  const [sessions, setSessions] = useState<TipSession[]>([])
  const [openSession, setOpenSession] = useState<TipSession | null>(null)

  // ── Estado UI sesión abierta ──────────────────────────────
  const [fecha, setFecha] = useState(todayCR())
  const [shiftType, setShiftType] = useState<'AM' | 'PM'>('PM')
  // (31-dic) La fecha que se propone al cargar un turno; si la persona la cambia a mano, ya no se toca.
  const fechaTocada = useRef(false)
  const [exchangeRate, setExchangeRate] = useState(640)
  const [efectivoCRC, setEfectivoCRC] = useState<number | ''>('')
  const [efectivoUSD, setEfectivoUSD] = useState<number | ''>('')
  const [barraCRC, setBarraCRC] = useState<number | ''>('')                       // barra EFECTIVO
  const [barraElecCRC, setBarraElecCRC] = useState<number | ''>('')               // barra ELECTRÓNICO

  // Líneas del draft (por empleado). pts_val/take_home NO viven acá: se DERIVAN
  // en el render (useMemo de abajo) → nunca hay un frame con 0 (el parpadeo).
  const [lines, setLines] = useState<DraftLine[]>([])

  // ── Estado UI ─────────────────────────────────────────────
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showNewSession, setShowNewSession] = useState(false)
  const [closing, setClosing] = useState(false)
  // Coberturas: employeeId → role they're covering (overrides their natural role for this shift)
  const [coberturas, setCoberturas] = useState<Record<string, string>>({})
  const [showCobPicker, setShowCobPicker] = useState(false)
  const [cobEmpId, setCobEmpId] = useState('')
  const [cobRole,  setCobRole]  = useState('')

  // Refs para evitar re-saves infinitos
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Marca la última escritura local (autosave/toggle/blur/cobertura). El refetch de
  // realtime se pausa unos segundos después → no pisa la edición con el auto-eco.
  const lastLocalWriteRef = useRef(0)
  // Cada recarga del turno abierto vuelve a montar los cuadros del pozo: si uno mostraba algo ilegible
  // («20000-») y lo guardado es 0 (→ ''), React no lo borraría solo y se vería distinto de lo validado.
  const [recarga, setRecarga] = useState(0)

  // ── Cargar datos ──────────────────────────────────────────
  const loadData = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true)
    setError(null)
    try {
      const [open, allSessions, emps, allEmps, pts, currentRate] = await Promise.all([
        getOpenTipSession(),
        getTipSessions(),
        getActiveEmployees(),
        getAllEmployees(),
        getRoleTipPoints(),
        getCurrentRate(),
      ])
      // Use DB rate as default if no session is open
      if (!open) setExchangeRate(currentRate)
      setEmployees(emps)
      setAllEmployees(allEmps)
      setRolePoints(pts)
      setSessions(allSessions)
      setOpenSession(open)

      if (open) {
        // Restaurar pools del session
        setEfectivoCRC(open.pool_efectivo_crc || '')
        setEfectivoUSD(open.pool_efectivo_usd || '')
        setBarraCRC(open.pool_barra_crc || '')
        setBarraElecCRC(open.pool_barra_electronico_crc || '')
        setShiftType(open.shift_type)
        setFecha(open.session_date)
        setExchangeRate(open.exchange_rate)
        setRecarga(n => n + 1)

        // Cargar entradas
        const entries = await getTipEntriesBySession(open.id)
        const ptsMap = new Map(pts.map(r => [r.role, r.points]))

        // Reconstruir coberturas guardadas (rol cubierto por entrada)
        const cobMap: Record<string, string> = {}
        entries.forEach(e => { if (e.covered_role) cobMap[e.employee_id] = e.covered_role })
        setCoberturas(cobMap)

        // Elegibilidad por rol (mig 048): excluir roles con recibe_propina=false, pero
        // PRESERVAR a quien ya tiene entrada en este turno (no re-tocar turnos en curso).
        const keepIds = new Set(entries.map(e => e.employee_id))
        const draftLines: DraftLine[] = eligibleRoster(emps, pts, keepIds).map(emp => {
          const entry = entries.find(e => e.employee_id === emp.id)
          const effRole = (entry?.covered_role ?? emp.role)
          const pts_rol = ptsMap.get(effRole) ?? 0
          return {
            employeeId:   emp.id,
            employeeName: emp.full_name,
            role:         emp.role,
            active:       !!entry,
            hours:        entry?.hours_worked ?? '',
            propina_crc:  entry?.tip_amount_crc ?? '',
            propina_usd:  entry?.tip_amount_usd ?? '',
            pts_rol,
            pts_val:      0,
            take_home:    0,
          }
        })
        setLines(draftLines)
      } else {
        // Sin sesión: armar líneas vacías para cuando se cree. Roster elegible (mig 048):
        // los roles con recibe_propina=false no entran al turno nuevo.
        const ptsMap = new Map(pts.map(r => [r.role, r.points]))
        const draftLines: DraftLine[] = eligibleRoster(emps, pts).map(emp => ({
          employeeId:   emp.id,
          employeeName: emp.full_name,
          role:         emp.role,
          active:       false,
          hours:        '',
          propina_crc:  '',
          propina_usd:  '',
          pts_rol:      ptsMap.get(emp.role) ?? 0,
          pts_val:      0,
          take_home:    0,
        }))
        setLines(draftLines)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error cargando datos')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { loadData() }, [loadData])

  // Tiempo real: si otro dispositivo abre/cierra el turno o edita entradas,
  // este recarga en silencio. pauseWhileTyping: si el cajero está escribiendo
  // en un campo, el refetch se pospone hasta que lo suelte (no se pisa nada).
  useRealtimeRefetch('rt-propinas', ['tip_sessions', 'tip_entries'],
    () => { loadData({ silent: true }) },
    { pauseWhileTyping: true, pauseWhile: () => Date.now() - lastLocalWriteRef.current < 3000 })

  // ── take_home/pts_val DERIVADOS (no en estado) — mata el parpadeo ─────────
  // Antes esto vivía en un useEffect que hacía setLines → cada refetch dejaba un
  // frame con take_home: 0 ("₡ —"). Derivado en el render es síncrono: nunca hay un
  // frame en 0. MISMA llamada a calcTurno y MISMO merge que hacía el effect; calcTurno
  // es no-mutante (copia su input) → seguro en render.
  const { displayLines, totals, sinRepartir } = useMemo(() => {
    if (!openSession) return { displayLines: lines, totals: null, sinRepartir: null }
    // Cobertura = trabajó ese puesto: el rol EFECTIVO (cubierto) define puntos y la
    // membresía del pool de barra.
    const linesForCalc = lines.map(l => {
      const cov = coberturas[l.employeeId]
      return cov ? { ...l, role: cov as import('../../shared/types/database').UserRole } : l
    })
    const { totals: t, updatedLines } = calcTurno(
      linesForCalc,
      Number(efectivoCRC) || 0,
      Number(efectivoUSD) || 0,
      // Pool barra = efectivo + electrónico (la firma de calcTurno NO cambia). El reparto es
      // idéntico al del valor único de antes → el take_home por empleado no se mueve.
      (Number(barraCRC) || 0) + (Number(barraElecCRC) || 0),
      exchangeRate,
    )
    // Merge sobre las líneas ORIGINALES → el rol NATURAL queda intacto; solo agrega
    // pts_val/take_home (los campos editables no se tocan).
    const merged = lines.map((l, i) => ({
      ...l,
      pts_val:   updatedLines[i]?.pts_val   ?? 0,
      take_home: updatedLines[i]?.take_home ?? 0,
    }))
    // Aviso de plata sin repartir (decisión del dueño 20-nov): sobre la salida de calcTurno con el rol
    // EFECTIVO (updatedLines), no sobre `merged` (que lleva el rol natural). Solo avisa, no bloquea.
    return { displayLines: merged, totals: t, sinRepartir: sinRepartirTurno({ totals: t, updatedLines }) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, coberturas, efectivoCRC, efectivoUSD, barraCRC, barraElecCRC, exchangeRate, openSession?.id])

  // ── Guardas H1/H2: pozo que nadie puede cobrar → no deja cerrar (guardasCierre.ts) ──
  // Mismos datos que la llamada a calcTurno de arriba (rol efectivo con cobertura).
  const avisosCierre = useMemo(() => {
    if (!openSession) return []
    const linesForCalc = lines.map(l => {
      const cov = coberturas[l.employeeId]
      return cov ? { ...l, role: cov as import('../../shared/types/database').UserRole } : l
    })
    return avisosCierrePropinas(
      linesForCalc,
      Number(efectivoCRC) || 0,
      Number(efectivoUSD) || 0,
      (Number(barraCRC) || 0) + (Number(barraElecCRC) || 0),
      exchangeRate,
    )
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, coberturas, efectivoCRC, efectivoUSD, barraCRC, barraElecCRC, exchangeRate, openSession?.id])

  // ── Nada negativo (decisión del dueño 20-nov, validarTurno.ts): con un problema no se cierra ──
  const problemaTurno = useMemo(() => {
    if (!openSession) return null
    return validarTurno({
      lineas: lines.map(l => ({ nombre: l.employeeName, activa: l.active, hours: l.hours, propina_crc: l.propina_crc, propina_usd: l.propina_usd })),
      efectivoCRC, efectivoUSD, barraCRC, barraElecCRC, exchangeRate,
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, efectivoCRC, efectivoUSD, barraCRC, barraElecCRC, exchangeRate, openSession?.id])

  // ── Auto-guardar pools en Supabase ────────────────────────
  const scheduleSavePools = useCallback(() => {
    if (!openSession) return
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    // Nada negativo (20-nov): con un pozo negativo o que no es número, este autoguardado se saltea (el
    // cierre muestra el motivo); lo que está en pantalla se guarda apenas se corrige. Las filas siguen.
    if (![efectivoCRC, efectivoUSD, barraCRC, barraElecCRC].every(montoGuardable)) return
    saveTimerRef.current = setTimeout(() => {
      lastLocalWriteRef.current = Date.now()
      updateSessionPools(openSession.id, {
        pool_efectivo_crc: Number(efectivoCRC) || 0,
        pool_efectivo_usd: Number(efectivoUSD) || 0,
        pool_barra_crc:    Number(barraCRC)    || 0,
        pool_barra_electronico_crc: Number(barraElecCRC) || 0,
      }).catch(() => {})
    }, 800)
  }, [openSession, efectivoCRC, efectivoUSD, barraCRC, barraElecCRC])

  useEffect(() => { scheduleSavePools() }, [scheduleSavePools])

  // ── Formulario del turno nuevo: propone la fecha (de madrugada, la de ayer si le falta ese turno) ──
  const abrirFormulario = () => {
    fechaTocada.current = false
    setFecha(fechaPropuesta({ reloj: relojCaja(), turno: shiftType, sessions }))
    setShowNewSession(true)
  }
  const cambiarTurno = (t: 'AM' | 'PM') => {
    setShiftType(t)
    if (!fechaTocada.current) setFecha(fechaPropuesta({ reloj: relojCaja(), turno: t, sessions }))
  }

  // ── Abrir sesión ──────────────────────────────────────────
  const handleCreateSession = async () => {
    if (!profile) return
    // El tipo de cambio queda guardado en el turno: nunca 0 ni negativo (decisión del dueño 20-nov).
    const tcMalo = validarTipoCambio(exchangeRate)
    if (tcMalo) { setError(tcMalo); return }
    // Guard: nunca crear si ya existe un registro (abierto o cerrado) para esa fecha + turno
    const dup = sessions.find(s => s.session_date === fecha && s.shift_type === shiftType)
    if (dup) {
      setError(`Ya existe un registro para ${fecha} · ${shiftLabel(shiftType)}. Para modificarlo, andá a Historial.`)
      setShowNewSession(false)
      return
    }
    try {
      const session = await createTipSession({
        session_date:  fecha,
        shift_type:    shiftType,
        exchange_rate: exchangeRate,
        opened_by:     profile.id,
      })
      // Guard: si por algún motivo el turno no volvió con id, NO seguimos.
      // Cargar líneas sin un turno persistido haría que cada entrada se guarde
      // con session_id nulo → viola la restricción NOT NULL de tip_entries.
      if (!session?.id) {
        setError('No se pudo crear el turno (sin id). Recargá la app y reintentá.')
        return
      }
      setOpenSession(session)
      setShowNewSession(false)
      // Resetear líneas — roster elegible (mig 048): roles con recibe_propina=false fuera.
      const ptsMap = new Map(rolePoints.map(r => [r.role, r.points]))
      setLines(eligibleRoster(employees, rolePoints).map(emp => ({
        employeeId:   emp.id,
        employeeName: emp.full_name,
        role:         emp.role,
        active:       false,
        hours:        '',
        propina_crc:  '',
        propina_usd:  '',
        pts_rol:      ptsMap.get(emp.role) ?? 0,
        pts_val:      0,
        take_home:    0,
      })))
      setEfectivoCRC('')
      setEfectivoUSD('')
      setBarraCRC('')
      setBarraElecCRC('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error creando sesión')
    }
  }

  // ── Volver al selector (descartar el turno recién abierto) ──────
  const handleDiscardSession = async () => {
    if (!openSession) return
    const hasData = lines.some(l => l.active)
    const msg = hasData
      ? '¿Volver a elegir fecha/turno? Se DESCARTA este turno y lo que cargaste (no se guarda).'
      : '¿Volver a elegir fecha/turno? Se descarta este turno vacío.'
    if (!window.confirm(msg)) return
    try { await deleteTipSession(openSession.id) } catch { /* ignore */ }
    setOpenSession(null)
    setEfectivoCRC(''); setEfectivoUSD(''); setBarraCRC(''); setBarraElecCRC('')
    setCoberturas({})
    fechaTocada.current = true   // «Cambiar fecha/turno» parte de la fecha que tenía el turno descartado
    setShowNewSession(true)
    await loadData()
  }

  // ── Toggle empleado ───────────────────────────────────────
  const toggleLine = async (employeeId: string, checked: boolean) => {
    if (!openSession?.id) return  // nunca persistir entradas sin turno con id
    lastLocalWriteRef.current = Date.now()  // ambas ramas escriben → corta el auto-eco
    if (!checked) {
      // Desmarcar: eliminar entrada
      await deleteTipEntry(openSession.id, employeeId).catch(() => {})
      setLines(prev => prev.map(l =>
        l.employeeId === employeeId
          ? { ...l, active: false, hours: '', propina_crc: '', propina_usd: '', pts_val: 0, take_home: 0 }
          : l
      ))
    } else {
      // Marcar: poner horas default
      const defaultHours = shiftType === 'AM' ? 5 : 8
      const line = lines.find(l => l.employeeId === employeeId)
      if (!line) return
      const h = NO_PROPINA_ROLES.includes(line.role) ? defaultHours : (shiftType === 'AM' ? 5 : 0)
      setLines(prev => prev.map(l =>
        l.employeeId === employeeId ? { ...l, active: true, hours: h } : l
      ))
      // Persistir
      await upsertTipEntry({
        session_id:     openSession.id,
        employee_id:    employeeId,
        hours_worked:   h,
        tip_amount_crc: 0,
        tip_amount_usd: 0,
        covered_role:   coberturas[employeeId] ?? null,
      }).catch(() => {})
    }
  }

  // ── Cambiar horas ─────────────────────────────────────────
  // `ilegible`: el cuadro muestra algo que el navegador no lee como número (validarTurno.ts) → NaN, no ''.
  const handleHoursChange = (employeeId: string, val: string, ilegible = false) => {
    setLines(prev => prev.map(l =>
      l.employeeId === employeeId ? { ...l, hours: ilegible ? Number.NaN : val === '' ? '' : parseFloat(val) || '' } : l
    ))
  }

  // ── Coberturas ────────────────────────────────────────────
  // Assign a cobertura: employee works in a different role this shift
  const addCobertura = (empId: string, coveredRole: string) => {
    if (!empId || !coveredRole) return
    const ptsMap = new Map(rolePoints.map(r => [r.role, r.points]))
    setCoberturas(prev => ({ ...prev, [empId]: coveredRole }))
    const defaultHours = shiftType === 'AM' ? 5 : 8
    setLines(prev => prev.map(l => {
      if (l.employeeId !== empId) return l
      return { ...sinIlegibles(l), active: true, hours: defaultHours, pts_rol: ptsMap.get(coveredRole as import('../../shared/types/database').UserRole) ?? l.pts_rol }
    }))
    setShowCobPicker(false); setCobEmpId(''); setCobRole('')
    // Persistir al toque: que la cobertura sobreviva un refetch (mismo shape que toggleLine).
    if (!openSession?.id) return
    lastLocalWriteRef.current = Date.now()
    upsertTipEntry({
      session_id:     openSession.id,
      employee_id:    empId,
      hours_worked:   defaultHours,
      tip_amount_crc: 0,
      tip_amount_usd: 0,
      covered_role:   coveredRole,
    }).catch(() => {})
  }

  const removeCobertura = (empId: string) => {
    const ptsMap = new Map(rolePoints.map(r => [r.role, r.points]))
    setCoberturas(prev => { const n = { ...prev }; delete n[empId]; return n })
    setLines(prev => prev.map(l => {
      if (l.employeeId !== empId) return l
      // Lo ilegible de un cuadro que se oculta vuelve a vacío: al volver a marcarla no bloquearía sin verse.
      return { ...sinIlegibles(l), active: false, hours: '', pts_rol: ptsMap.get(l.role) ?? l.pts_rol }
    }))
    // La línea queda inactiva: persistir la baja para que el refetch no la resucite.
    if (!openSession?.id) return
    lastLocalWriteRef.current = Date.now()
    deleteTipEntry(openSession.id, empId).catch(() => {})
  }

  // ── Cambiar propina ───────────────────────────────────────
  const handlePropinaChange = (employeeId: string, field: 'propina_crc' | 'propina_usd', val: string, ilegible = false) => {
    setLines(prev => prev.map(l =>
      l.employeeId === employeeId ? { ...l, [field]: ilegible ? Number.NaN : val === '' ? '' : parseFloat(val) || '' } : l
    ))
  }

  // ── Auto-save entrada al dejar campo ─────────────────────
  const handleLineBlur = async (employeeId: string) => {
    if (!openSession?.id) return  // nunca persistir entradas sin turno con id
    const line = lines.find(l => l.employeeId === employeeId)
    if (!line || !line.active) return
    const hours = Number(line.hours) || 0
    if (hours <= 0) return
    // Propina negativa o que no es número: no se guarda esta fila (el cierre muestra el motivo).
    if (!montoGuardable(line.propina_crc) || !montoGuardable(line.propina_usd)) return
    lastLocalWriteRef.current = Date.now()
    await upsertTipEntry({
      session_id:     openSession.id,
      employee_id:    employeeId,
      hours_worked:   hours,
      tip_amount_crc: Number(line.propina_crc) || 0,
      tip_amount_usd: Number(line.propina_usd) || 0,
      covered_role:   coberturas[employeeId] ?? null,
    }).catch(() => {})
  }

  // ── Eliminar sesión (desde el historial) ──────────────────
  const handleDeleteSession = async (session: TipSession) => {
    if (!isManager) return
    if (!window.confirm(`¿Estás seguro de eliminar el turno ${session.session_date} ${shiftLabel(session.shift_type)}?\n\nSe borra la sesión y todas sus propinas. No se puede deshacer.`)) return
    setError(null)
    try {
      await deleteTipSession(session.id)
      await loadData()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error eliminando turno')
    }
  }

  // ── Cerrar turno ──────────────────────────────────────────
  const handleCloseSession = async () => {
    if (!openSession || !profile || !totals) return
    const workedLines = displayLines.filter(l => l.active)
    if (!workedLines.length) { setError('Marcá quién trabajó primero'); return }
    if (problemaTurno) { setError(problemaTurno); return }                 // defensa: el botón ya está deshabilitado
    if (avisosCierre.length) { setError(avisosCierre[0].texto); return }   // defensa: el botón ya está deshabilitado
    // 3 números que reconcilian: Total asignado = Efectivo ya en mano + Electrónico a entregar.
    const totalAsignado = Math.round(workedLines.reduce((s, l) => s + l.take_home, 0))
    const efectivoEquipo = Math.round(
      (Number(efectivoCRC) || 0) + (Number(efectivoUSD) || 0) * exchangeRate + (Number(barraCRC) || 0)
    )
    const electronico = Math.round(
      workedLines.reduce((s, l) => s + (Number(l.propina_crc) || 0) + (Number(l.propina_usd) || 0) * exchangeRate, 0)
      + (Number(barraElecCRC) || 0)
    )
    const crc = (n: number) => `₡ ${n.toLocaleString('es-CR')}`

    const ok = window.confirm(
      `¿Cerrar turno y guardar payouts?\n\n` +
      `Empleados: ${workedLines.length}\n` +
      `Total asignado: ${crc(totalAsignado)}\n` +
      `  · Efectivo ya en mano del equipo: ${crc(efectivoEquipo)}\n` +
      `  · Electrónico a entregar por el encargado: ${crc(electronico)}\n\n` +
      `El efectivo se lo queda el equipo. Solo el electrónico genera "Propinas por pagar" en Caja.\n\n` +
      `Esta acción no se puede deshacer.`
    )
    if (!ok) return
    setClosing(true)
    try {
      // Flush any unsaved line state to DB before reading back
      // (handles the case where a field was edited but not blurred before clicking close)
      await Promise.all(workedLines.map(l => handleLineBlur(l.employeeId)))

      // Guardar pool final + el TOTAL REAL del pool (SAGRADO: totals.totalPool = calcTurno con
      // cobertura aplicada = efectivo + propinaSala(covered_role) + barra ef+elec). Se persiste en
      // el MISMO update que las columnas del pool → Historial muestra el total real sin recomputar
      // (fuente de verdad, mig 051). Coincide al peso con calcHistory().totalPool al releer.
      await updateSessionPools(openSession.id, {
        pool_efectivo_crc: Number(efectivoCRC) || 0,
        pool_efectivo_usd: Number(efectivoUSD) || 0,
        pool_barra_crc:    Number(barraCRC)    || 0,
        pool_barra_electronico_crc: Number(barraElecCRC) || 0,
        pool_total_crc:    totals.totalPool,
      })

      // Guardar todas las entradas con payout
      const entries = await getTipEntriesBySession(openSession.id)
      const payouts = workedLines.map(l => {
        const entry = entries.find(e => e.employee_id === l.employeeId)
        if (!entry) return null
        return { id: entry.id, points: l.pts_val, payout_crc: Math.round(l.take_home) }
      }).filter((p): p is NonNullable<typeof p> => p !== null)

      await savePayouts(payouts)

      await closeTipSession(openSession.id, profile.id)

      // BUG C: cerrar Propinas YA NO crea el egreso en Caja automáticamente.
      // En Caja aparece como "Propinas por pagar"; el cajero lo paga (ahora) o lo
      // deja pendiente (como un proveedor). Ver CashTurno → "Propinas por pagar".

      setOpenSession(null)
      setEfectivoCRC('')
      setEfectivoUSD('')
      setBarraCRC('')
      setBarraElecCRC('')
      // Resetear líneas
      setLines(prev => prev.map(l => ({
        ...l, active: false, hours: '', propina_crc: '', propina_usd: '', pts_val: 0, take_home: 0,
      })))
      await loadData()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error cerrando turno')
    } finally {
      setClosing(false)
    }
  }

  // ── Loading ───────────────────────────────────────────────
  if (loading) {
    return (
      <div className="module-loading">
        <span className="loading-mark">心</span>
      </div>
    )
  }

  // ── Render ────────────────────────────────────────────────
  return (
    <div className="tips-module">

      {/* Header */}
      <div className="tips-header">
        <div className="tips-header-left">
          <span className="tips-kanji">心</span>
          <div>
            <h2 className="tips-title">Propinas</h2>
            <p className="tips-subtitle">Pool del turno · Satori</p>
          </div>
          {profile?.role && <span className="role-badge">{profile.role}</span>}
        </div>
        <button className="cash-back-btn" style={{ borderColor:'var(--c-linea)', color:'var(--c-gris)', whiteSpace:'nowrap' }}
          onClick={() => navigate('/')}>← Inicio</button>
      </div>

      {/* Nav tabs — barra estilo dashboard */}
      <div className="vt-nav-tabs">
        <div className={`vt-nav-tab ${view === 'turno' ? 'active' : ''}`} onClick={() => setView('turno')}>Turno actual</div>
        <div className={`vt-nav-tab ${view === 'historial' ? 'active' : ''}`} onClick={() => setView('historial')}>Historial</div>
        {isManager && <div className={`vt-nav-tab ${view === 'quincenal' ? 'active' : ''}`} onClick={() => setView('quincenal')}>Quincenal</div>}
        {isManager && <div className={`vt-nav-tab ${view === 'stats' ? 'active' : ''}`} onClick={() => setView('stats')}>Estadísticas</div>}
        {isManager && <div className={`vt-nav-tab ${view === 'cocina' ? 'active' : ''}`} onClick={() => setView('cocina')}>Cocina</div>}
      </div>

      {error && (
        <div className="tips-error">
          <span>{error}</span>
          <button onClick={() => setError(null)}>✕</button>
        </div>
      )}

      {/* ─── TURNO ACTUAL ─── */}
      {view === 'turno' && (
        <div className="tips-body">

          {/* Sin sesión abierta */}
          {!openSession && !showNewSession && (
            <div className="tips-empty-state">
              <p className="tips-empty-text">No hay turno abierto</p>
              {canOperate ? (
                <>
                  <button className="tips-btn-primary" onClick={abrirFormulario}>
                    + Cargar turno
                  </button>
                  <p style={{ fontSize: '0.75rem', color: 'var(--t-muted)', marginTop: '0.6rem', lineHeight: 1.4, maxWidth: 320, textAlign: 'center' }}>
                    Acá registrás el turno de hoy <strong>o de un día anterior</strong> — al abrirlo elegís la fecha y el turno (AM/PM).
                  </p>
                </>
              ) : (
                <p style={{ fontSize: '0.75rem', color: 'var(--t-muted)' }}>Pedile al encargado que abra el turno.</p>
              )}
            </div>
          )}

          {/* Formulario abrir sesión */}
          {!openSession && showNewSession && (() => {
            const dupSession = sessions.find(s => s.session_date === fecha && s.shift_type === shiftType)
            return (
            <div className="tips-new-session">
              <div className="tips-section-label">Nuevo turno</div>
              <p style={{ fontSize: '0.72rem', color: 'var(--t-muted)', marginBottom: '0.75rem', lineHeight: 1.4 }}>
                Elegí la fecha y el turno de la propina que vas a ingresar. Si te atrasaste, podés registrar un turno de otro día.
              </p>
              <div data-testid="fecha-que-se-carga" style={{ fontSize: '1.2rem', fontWeight: 700, lineHeight: 1.35, color: 'var(--c-tinta)', marginBottom: '0.25rem' }}>
                {fecha ? <>Vas a cargar las propinas del {diaConNombre(fecha)} · {shiftLabel(shiftType)}</> : 'Elegí la fecha de las propinas'}
              </div>
              <p style={{ fontSize: '0.8rem', marginBottom: '0.75rem', lineHeight: 1.4 }}>
                {fecha === relojCaja().ayer ? 'Es la fecha de ayer. ' : fecha === relojCaja().hoy ? 'Es la fecha de hoy. ' : ''}Si no es ese día, cambiala abajo.
              </p>
              <div className="tips-config-grid">
                <div className="tips-field">
                  <div className="tips-field-label">Fecha</div>
                  <input type="date" className="tips-input-dark" aria-label="Fecha de las propinas" value={fecha} max={todayCR()}
                    onChange={e => { fechaTocada.current = true; setFecha(e.target.value) }}
                    onClick={e => { try { (e.currentTarget as HTMLInputElement).showPicker?.() } catch { /* noop */ } }} />
                </div>
                <div className="tips-field">
                  <div className="tips-field-label">Turno</div>
                  <select className="tips-input-dark" value={shiftType}
                    onChange={e => cambiarTurno(e.target.value as 'AM' | 'PM')}>
                    <option value="PM">PM — Noche</option>
                    <option value="AM">AM — Mediodía</option>
                  </select>
                </div>
                <div className="tips-field">
                  <div className="tips-field-label">Tipo de cambio (₡/USD)</div>
                  <input type="number" className="tips-input-dark" value={valorInput(exchangeRate)} min={1} step="any"
                    {...alEscribir(el => setExchangeRate(esIlegible(el) ? Number.NaN : Number(el.value) || 640))} />
                </div>
              </div>

              {/* Aviso: ya existe registro para esa fecha + turno */}
              {dupSession && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap', background: 'var(--c-laca-fondo)', border: '1px solid var(--c-laca-borde)', borderRadius: 2, padding: '0.6rem 0.85rem', marginBottom: '0.75rem' }}>
                  <span style={{ fontSize: '0.75rem', color: 'var(--t-red)', lineHeight: 1.4 }}>
                    Ya hay un registro para <strong>{fecha} · {shiftLabel(shiftType)}</strong> ({dupSession.status === 'open' ? 'abierto' : 'cerrado'}). No se puede crear otro. Para modificarlo, andá a Historial.
                  </span>
                  <button className="tips-btn-ghost" onClick={() => { setShowNewSession(false); setView('historial') }}>
                    Ir a Historial →
                  </button>
                </div>
              )}

              <div className="tips-new-session-actions">
                <button className="tips-btn-teal" onClick={handleCreateSession} disabled={!!dupSession || !fecha}
                  style={dupSession ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}>
                  ▶ Abrir turno
                </button>
                <button className="tips-btn-ghost" onClick={() => setShowNewSession(false)}>
                  Cancelar
                </button>
              </div>
            </div>
            )
          })()}

          {/* Sesión abierta */}
          {openSession && (
            <>
              {/* ── Banner turno activo / editando ── */}
              <div style={{ background: openSession?.session_date !== (fecha ?? '') ? 'var(--c-oro-fondo)' : 'var(--c-musgo-fondo)', borderBottom:'2px solid var(--c-musgo-borde)', padding:'0.5rem 1.25rem', display:'flex', alignItems:'center', justifyContent:'space-between', flexWrap:'wrap', gap:'0.5rem' }}>
                <div style={{ display:'flex', alignItems:'center', gap:'0.75rem' }}>
                  <span style={{ fontSize:'0.72rem', color: 'var(--c-musgo)', fontWeight:700, letterSpacing:'0.1em' }}>
                    ● TURNO ACTIVO
                  </span>
                  <span data-testid="fecha-turno-activo" style={{ fontSize:'1.15rem', color:'var(--c-oro-texto)', fontWeight:700 }}>
                    {diaConNombre(openSession.session_date)}
                  </span>
                  <span style={{ fontSize:'0.78rem', color:'var(--c-gris)', background:'var(--c-panel)', padding:'2px 8px', borderRadius:10, border:'1px solid var(--c-linea)' }}>
                    {shiftLabel(openSession.shift_type)}
                  </span>
                </div>
                <div style={{ display:'flex', alignItems:'center', gap:'0.75rem' }}>
                  <span style={{ fontSize:'0.72rem', color:'var(--c-gris)' }}>
                    TC: ₡{openSession.exchange_rate?.toLocaleString('es-CR') ?? '—'} · {lines.filter(l=>l.active).length} empleados activos
                  </span>
                  {canOperate && (
                    <button onClick={handleDiscardSession}
                      style={{ background:'var(--c-tinta)', border:'1px solid var(--c-tinta)', color:'var(--c-fondo)', borderRadius:3, fontSize:'0.7rem', fontWeight:600, padding:'3px 10px', cursor:'pointer', whiteSpace:'nowrap' }}
                      title="Descartar este turno y volver a elegir fecha/turno">
                      ← Cambiar fecha/turno
                    </button>
                  )}
                </div>
              </div>

              {/* Config bar */}
              <div className="tips-config-bar">
                <div className="tips-config-meta">
                  <strong>{openSession.session_date}</strong> · {shiftLabel(openSession.shift_type)}
                </div>
                <div className="tips-config-meta">
                  Tipo de cambio: <strong>₡{openSession.exchange_rate.toLocaleString('es-CR')}</strong>
                </div>
                <div className="tips-config-meta tips-status-open">
                  ● Abierto
                </div>
              </div>

              {/* Pool efectivo */}
              <div className="tips-efectivo-row">
                <span className="tips-efectivo-label">💵 Efectivo</span>
                <div className="tips-efectivo-inputs">
                  <div className="tips-money-field">
                    <span className="tips-money-prefix">₡</span>
                    <input type="number" className="tips-money-input" placeholder="0" step="any" min={0}
                      key={`ef-crc-${recarga}`} value={valorInput(efectivoCRC)}
                      {...alEscribir(el => setEfectivoCRC(esIlegible(el) ? Number.NaN : el.value === '' ? '' : parseFloat(el.value) || 0))} />
                  </div>
                  <div className="tips-money-field">
                    <span className="tips-money-prefix">$</span>
                    <input type="number" className="tips-money-input" placeholder="0.00" step={0.01} min={0}
                      key={`ef-usd-${recarga}`} value={valorInput(efectivoUSD)}
                      {...alEscribir(el => setEfectivoUSD(esIlegible(el) ? Number.NaN : el.value === '' ? '' : parseFloat(el.value) || 0))} />
                  </div>
                </div>
                <span className="tips-field-hint">Propina en efectivo al pool general</span>
              </div>

              {/* Empleados por sección */}
              {ROL_ORDER.filter(rol => {
                return lines.some(l => l.role === rol) ||
                  Object.entries(coberturas).some(([, cr]) => cr === rol)
              }).map(rol => {
                // Natural role employees (excluding those who are coberturas in a different role)
                // Cobertura employees in THIS role
                const rolLines = displayLines.filter(l =>
                  coberturas[l.employeeId]
                    ? coberturas[l.employeeId] === rol   // show under covered role
                    : l.role === rol                      // show under natural role
                )
                const isBar = BAR_ROLES.includes(rol)
                const pts = rolePoints.find(r => r.role === rol)?.points ?? 0

                return (
                  <div key={rol} className="tips-rol-section">
                    {/* Sección barra: mostrar pool_barra antes del primer grupo de barra */}
                    {isBar && rol === 'barman' && (
                      <div className="tips-barra-row">
                        <span className="tips-barra-label">🍸 Pool Barra</span>
                        <div className="tips-efectivo-inputs">
                          <div style={{ display:'flex', flexDirection:'column', gap:2 }}>
                            <span style={{ fontSize:'0.55rem', letterSpacing:'0.08em', color:'var(--t-muted)', fontWeight:700 }}>Barra efectivo</span>
                            <div className="tips-money-field">
                              <span className="tips-money-prefix">₡</span>
                              <input type="number" className="tips-money-input" placeholder="0" step="any" min={0}
                                title="Barra efectivo — ya en mano de la barra, no genera cuenta por pagar"
                                key={`barra-crc-${recarga}`} value={valorInput(barraCRC)}
                                {...alEscribir(el => setBarraCRC(esIlegible(el) ? Number.NaN : el.value === '' ? '' : parseFloat(el.value) || 0))} />
                            </div>
                          </div>
                          <div style={{ display:'flex', flexDirection:'column', gap:2 }}>
                            <span style={{ fontSize:'0.55rem', letterSpacing:'0.08em', color:'var(--t-muted)', fontWeight:700 }}>Barra electrónico</span>
                            <div className="tips-money-field">
                              <span className="tips-money-prefix">₡</span>
                              <input type="number" className="tips-money-input" placeholder="0" step="any" min={0}
                                title="Barra electrónico (datáfono/SINPE) — el encargado lo entrega, genera cuenta por pagar"
                                key={`barra-elec-${recarga}`} value={valorInput(barraElecCRC)}
                                {...alEscribir(el => setBarraElecCRC(esIlegible(el) ? Number.NaN : el.value === '' ? '' : parseFloat(el.value) || 0))} />
                            </div>
                          </div>
                        </div>
                        <span className="tips-field-hint">
                          Efectivo + electrónico, dividido entre barra por horas
                          {((Number(barraCRC) || 0) + (Number(barraElecCRC) || 0)) > 0 && (() => {
                            const sub = displayLines.filter(l =>
                              l.active && BAR_ROLES.includes((coberturas[l.employeeId] as import('../../shared/types/database').UserRole) ?? l.role)
                            ).reduce((s, l) => s + l.take_home, 0)
                            return sub > 0 ? ` · barra recibe ${formatCRC(sub)} (pool gral + barra)` : ''
                          })()}
                        </span>
                      </div>
                    )}

                    <div className="tips-sl">
                      {ROL_NAMES[rol]}
                      <span className="tips-sl-pts">{pts} pts/hora</span>
                    </div>
                    <div className="tips-emp-rows">
                      {rolLines.map(line => {
                        const isCob = !!coberturas[line.employeeId]
                        return (
                          <div key={line.employeeId} style={{ position:'relative' }}>
                            {isCob && (
                              <div style={{ position:'absolute', top:8, right:8, zIndex:2, display:'flex', alignItems:'center', gap:'0.3rem' }}>
                                <span style={{ fontSize:'0.6rem', background:'var(--c-oro-fondo)', color:'var(--c-oro-texto)', padding:'1px 6px', borderRadius:10, fontWeight:800, letterSpacing:'0.08em' }}>COB</span>
                                <button onClick={() => removeCobertura(line.employeeId)}
                                  style={{ background:'none', border:'none', color:'var(--c-laca)', cursor:'pointer', fontSize:'0.75rem', lineHeight:1, padding:'0 2px' }} title="Quitar cobertura">×</button>
                              </div>
                            )}
                            <TipLineRow
                              line={line}
                              isBar={NO_PROPINA_ROLES.includes(coberturas[line.employeeId] as import('../../shared/types/database').UserRole ?? line.role)}
                              isBarra={BAR_ROLES.includes((coberturas[line.employeeId] as import('../../shared/types/database').UserRole) ?? line.role)}
                              generalRate={totals?.generalRate ?? 0}
                              isManager={canOperate}
                              shiftType={shiftType}
                              onToggle={checked => !isCob && toggleLine(line.employeeId, checked)}
                              onHoursChange={(val, ilegible) => handleHoursChange(line.employeeId, val, ilegible)}
                              onPropinaChange={(field, val, ilegible) => handlePropinaChange(line.employeeId, field, val, ilegible)}
                              onBlur={() => handleLineBlur(line.employeeId)}
                            />
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}

              {/* ── Sección coberturas ── */}
              {canOperate && (
                <div style={{ marginTop:'0.75rem', background:'var(--c-panel)', border:'1px solid var(--c-linea)', borderRadius:2, padding:'0.75rem' }}>
                  <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom: showCobPicker ? '0.75rem' : 0 }}>
                    <div style={{ fontSize:'0.72rem', fontWeight:700, color:'var(--c-oro-texto)', letterSpacing:'0.08em' }}>
                      👥 Coberturas {Object.keys(coberturas).length > 0 && `(${Object.keys(coberturas).length})`}
                    </div>
                    <button onClick={() => setShowCobPicker(p => !p)}
                      style={{ fontSize:'0.72rem', padding:'3px 10px', border:'1px solid var(--c-oro-texto)', background:'transparent', color:'var(--c-oro-texto)', borderRadius:2, cursor:'pointer' }}>
                      {showCobPicker ? '✕ Cancelar' : '+ Agregar cobertura'}
                    </button>
                  </div>
                  {showCobPicker && (
                    <div style={{ display:'flex', gap:'0.5rem', flexWrap:'wrap', alignItems:'flex-end' }}>
                      <div>
                        <div style={{ fontSize:'0.62rem', color:'var(--c-gris)', marginBottom:3, letterSpacing:'0.1em' }}>Empleado</div>
                        <select value={cobEmpId} onChange={e => setCobEmpId(e.target.value)}
                          style={{ background:'var(--c-fondo)', border:'1px solid var(--c-linea)', color: cobEmpId ? 'var(--c-oro-texto)' : 'var(--c-gris)', padding:'5px 8px', borderRadius:2, fontSize:'0.78rem' }}>
                          <option value="">— seleccionar —</option>
                          {availableForCobertura(eligibleRoster(employees, rolePoints), lines).map(e => (
                            <option key={e.id} value={e.id}>{e.full_name}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <div style={{ fontSize:'0.62rem', color:'var(--c-gris)', marginBottom:3, letterSpacing:'0.1em' }}>Cubre rol de</div>
                        <select value={cobRole} onChange={e => setCobRole(e.target.value)}
                          style={{ background:'var(--c-fondo)', border:'1px solid var(--c-linea)', color: cobRole ? 'var(--c-oro-texto)' : 'var(--c-gris)', padding:'5px 8px', borderRadius:2, fontSize:'0.78rem' }}>
                          <option value="">— seleccionar rol —</option>
                          {ROL_ORDER.map(r => <option key={r} value={r}>{ROL_NAMES[r]}</option>)}
                        </select>
                      </div>
                      <button
                        onClick={() => addCobertura(cobEmpId, cobRole)}
                        disabled={!cobEmpId || !cobRole}
                        style={{ padding:'5px 14px', borderRadius:2, background: cobEmpId && cobRole ? 'var(--c-tinta)' : 'var(--c-panel)', color: cobEmpId && cobRole ? 'var(--c-fondo)' : 'var(--c-gris-claro)', fontWeight:700, fontSize:'0.78rem', border:'none', cursor: cobEmpId && cobRole ? 'pointer' : 'not-allowed' }}>
                        Agregar
                      </button>
                    </div>
                  )}
                  {Object.keys(coberturas).length === 0 && !showCobPicker && (
                    <div style={{ fontSize:'0.72rem', color:'var(--c-gris)', marginTop:'0.25rem' }}>
                      Sin coberturas este turno · "Juan cubre a María en barra" → usá este picker
                    </div>
                  )}
                </div>
              )}

              {/* Pool totals */}
              {totals && (
                <div className="tips-pool-bar">
                  <div className="tips-pool-item">
                    <div className="tips-pool-label">Pool total</div>
                    <div className="tips-pool-val gold">{formatCRC(totals.totalPool)}</div>
                  </div>
                  <div className="tips-pool-item">
                    <div className="tips-pool-label">Total puntos</div>
                    <div className="tips-pool-val dim">{formatNum(totals.totalPoints)}</div>
                  </div>
                  <div className="tips-pool-item">
                    <div className="tips-pool-label">Valor por punto</div>
                    <div className="tips-pool-val teal">{formatCRC(totals.generalRate)}</div>
                  </div>
                  {totals.barraPool > 0 && (
                    <div className="tips-pool-item">
                      <div className="tips-pool-label">Subtotal barra</div>
                      <div className="tips-pool-val teal">
                        {formatCRC(displayLines.filter(l =>
                          l.active && BAR_ROLES.includes((coberturas[l.employeeId] as import('../../shared/types/database').UserRole) ?? l.role)
                        ).reduce((s, l) => s + l.take_home, 0))}
                      </div>
                    </div>
                  )}
                  <div className="tips-pool-item">
                    <div className="tips-pool-label">Distribuido</div>
                    <div className="tips-pool-val gold">
                      {formatCRC(displayLines.filter(l => l.active).reduce((s, l) => s + l.take_home, 0))}
                    </div>
                  </div>
                </div>
              )}

              {/* Cerrar turno */}
              {canOperate && lines.some(l => l.active) && (
                <>
                {problemaTurno ? (
                  <div role="alert" data-testid="avisos-cierre" style={{ marginBottom: '0.6rem', padding: '0.6rem 0.8rem', borderLeft: '3px solid var(--c-laca)', background: 'var(--c-panel)', fontSize: '0.82rem', lineHeight: 1.4 }}>
                    <div data-testid="aviso-negativos" style={{ fontWeight: 700 }}>⚠ {problemaTurno}</div>
                  </div>
                ) : (sinRepartir || avisosCierre.length > 0) && (
                  <div role="alert" data-testid="avisos-cierre" style={{ marginBottom: '0.6rem', padding: '0.6rem 0.8rem', borderLeft: '3px solid var(--c-laca)', background: 'var(--c-panel)', fontSize: '0.82rem', lineHeight: 1.4 }}>
                    {sinRepartir && <div data-testid="aviso-sin-repartir" style={{ fontWeight: 700 }}>⚠ {sinRepartir.texto}</div>}
                    {avisosCierre.map(a => <div key={a.tipo}>⚠ {sinRepartir ? a.detalle : a.texto}</div>)}
                  </div>
                )}
                <div className="tips-close-bar">
                  <button className="tips-btn-danger" onClick={handleCloseSession} disabled={closing || !!problemaTurno || avisosCierre.length > 0}>
                    {closing ? 'Cerrando…' : '▶ Cerrar turno y guardar payouts'}
                  </button>
                </div>
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* ─── HISTORIAL / QUINCENAL / STATS — lazy-loaded ─── */}
      <Suspense fallback={<div style={{ padding:'3rem', textAlign:'center', opacity:0.4 }}>⏳</div>}>
        {view === 'historial' && (
          <div className="tips-body">
            <TipHistory
              sessions={sessions}
              employees={allEmployees}
              rolePoints={rolePoints}
              onCalcReady={(id, calc) => setTipCalcCache(prev => ({ ...prev, [id]: calc }))}
              onDeleteSession={handleDeleteSession}
              onSaved={loadData}
              isManager={isManager}
            />
          </div>
        )}

        {view === 'quincenal' && (
          <div className="tips-body">
            <TipQuincenal
              sessions={sessions}
              calcCache={tipCalcCache}
              employees={allEmployees}
              rolePoints={rolePoints}
            />
          </div>
        )}

        {view === 'stats' && (
          <div className="tips-body">
            <TipStats
              sessions={sessions}
              calcCache={tipCalcCache}
              employees={allEmployees}
              rolePoints={rolePoints}
            />
          </div>
        )}

        {view === 'cocina' && isManager && (
          <div className="tips-body">
            <TipCocina employees={employees} />
          </div>
        )}
      </Suspense>
    </div>
  )
}

// ── Componente fila de empleado ────────────────────────────────

interface TipLineRowProps {
  line: DraftLine
  isBar: boolean          // bar o cocina = sin campo propina
  isBarra: boolean        // SOLO barra (barman/barback) — tiene desglose pool barra + servicio
  generalRate: number     // ₡ por punto del pool general (para separar servicio)
  isManager: boolean
  shiftType: 'AM' | 'PM'
  onToggle: (checked: boolean) => void
  onHoursChange: (val: string, ilegible: boolean) => void
  onPropinaChange: (field: 'propina_crc' | 'propina_usd', val: string, ilegible: boolean) => void
  onBlur: () => void
}

function TipLineRow({ line, isBar, isBarra, generalRate, isManager, shiftType, onToggle, onHoursChange, onPropinaChange, onBlur }: TipLineRowProps) {
  const defaultHrs = shiftType === 'AM' ? 5 : (NO_PROPINA_ROLES.includes(line.role) ? 8 : 0)
  // Desglose para barra: servicio = puntos × ₡/pto del pool general; pool barra = resto del take home
  const servicio = Math.round((line.pts_val || 0) * generalRate)
  const poolBarra = Math.max(0, Math.round(line.take_home) - servicio)

  return (
    <div className={`tips-emp-row${line.active ? ' worked' : ''}`}>
      <label className="tips-emp-label" htmlFor={`chk-${line.employeeId}`}>
        {isManager ? (
          <input
            type="checkbox"
            id={`chk-${line.employeeId}`}
            className="tips-emp-chk"
            checked={line.active}
            onChange={e => onToggle(e.target.checked)}
          />
        ) : (
          <span className={`tips-emp-dot ${line.active ? 'active' : ''}`} />
        )}
        <span className="tips-emp-name">{line.employeeName}</span>
      </label>

      {line.active && (
        <div className={`tips-emp-fields ${isBar ? 'three-col' : 'four-col'}`}>
          {/* Horas */}
          <div className="tips-emp-field">
            <div className="tips-emp-field-label">Horas</div>
            <input
              type="number" className="tips-emp-input" min={0} max={24} step={0.25}
              value={valorInput(line.hours)}
              placeholder={String(defaultHrs)}
              {...alEscribir(el => onHoursChange(el.value, esIlegible(el)))}
              onBlur={onBlur}
              disabled={!isManager}
            />
          </div>

          {/* Propina CRC+USD — solo para roles de sala */}
          {!isBar && (
            <>
              <div className="tips-emp-field">
                <div className="tips-emp-field-label">Electrónico ₡</div>
                <div className="tips-money-wrap">
                  <span className="tips-money-sm-prefix">₡</span>
                  <input
                    type="number" className="tips-emp-input-money" min={0} step="any"
                    value={valorInput(line.propina_crc)} placeholder="0"
                    {...alEscribir(el => onPropinaChange('propina_crc', el.value, esIlegible(el)))}
                    onBlur={onBlur}
                    disabled={!isManager}
                  />
                </div>
              </div>
              <div className="tips-emp-field">
                <div className="tips-emp-field-label">Electrónico $</div>
                <div className="tips-money-wrap">
                  <span className="tips-money-sm-prefix">$</span>
                  <input
                    type="number" className="tips-emp-input-money" min={0} step={0.01}
                    value={valorInput(line.propina_usd)} placeholder="0"
                    {...alEscribir(el => onPropinaChange('propina_usd', el.value, esIlegible(el)))}
                    onBlur={onBlur}
                    disabled={!isManager}
                  />
                </div>
              </div>
            </>
          )}

          {/* Puntos */}
          <div className="tips-emp-field">
            <div className="tips-emp-field-label">Puntos</div>
            <div className="tips-pts-badge">
              {line.pts_val > 0 ? formatNum(line.pts_val) : '—'}
            </div>
          </div>

          {/* Take home */}
          <div className="tips-emp-field">
            <div className="tips-emp-field-label">Take Home</div>
            <div className={`tips-take-badge${line.take_home > 0 ? '' : ' zero'}`}>
              {line.take_home > 0 ? formatCRC(line.take_home) : '₡ —'}
            </div>
            {/* Desglose de barra: pool barra exclusivo + parte del servicio general */}
            {isBarra && line.take_home > 0 && (
              <div style={{ fontSize: '0.6rem', color: 'var(--c-gris)', marginTop: 3, lineHeight: 1.4, textAlign: 'right', whiteSpace: 'nowrap' }}>
                <div>🍸 Pool barra <strong style={{ color: 'var(--c-oro-texto)' }}>{formatCRC(poolBarra)}</strong></div>
                <div>Servicio <strong style={{ color: 'var(--c-teal)' }}>{formatCRC(servicio)}</strong></div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
