// El turno de propinas abierto: leer, guardar y cerrar (E10). La pantalla es TipsModule.tsx.
//   · Abrir solo lee. Se guarda únicamente lo que la persona cambió, campo por campo.
//   · Una lectura que falla se dice; nunca se toma como «no hay turno».
//   · Lo que no se pudo guardar queda a la vista y no deja cerrar.
//   · Cada guardado confirma que la base sigue como se vio (tipsGuardia.ts): dos aparatos no se pisan en silencio.
// El reparto sigue siendo el de calcTurno (tipCalculations.ts, sagrado).
import { useState, useEffect, useRef, useMemo } from 'react'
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
  updateSessionPools,
  savePayouts,
} from '../../shared/api/tips'
import { calcTurno, NO_PROPINA_ROLES, type DraftLine } from '../../shared/utils/tipCalculations'
import type { TipSession, TipEntry, Employee, RoleTipPoints, UserRole } from '../../shared/types/database'
import { colaDelTurno, guardarFilaTurno, guardarPozoTurno, type EnCola } from '../../shared/api/tipsTurno'
import { filaDeEntrada, pozoDeSesion, type FilaTurno, type PozoTurno } from '../../shared/api/tipsFilas'
import { getCurrentRate } from '../../shared/api/exchangeRate'
import { copiaDe } from '../../shared/offline/cache'
import { todayCR, shiftLabel } from '../../shared/utils'
import type { AvisoFila, AvisoPozo } from './AvisosGuardado'
import {
  AvisoTurno, cambiosPozo, filaGuardable, filaParaBase, fusionarFila, fusionarPozo, igualFila, igualPozo, motivoEnEspanol,
  type FilaLocal, type PozoLocal,
} from './guardadoTurno'
import { avisosCierrePropinas } from './guardasCierre'
import { esIlegible, validarTipoCambio, validarTurno } from './validarTurno'
import { sinRepartirTurno } from './sinRepartir'
import { eligibleRoster } from './tipShiftHelpers'

const ahoraMs = () => Date.now()
const POZO_CERO: PozoTurno = { efectivoCRC: 0, efectivoUSD: 0, barraCRC: 0, barraElecCRC: 0 }
const POZO_VACIO: PozoLocal = { efectivoCRC: '', efectivoUSD: '', barraCRC: '', barraElecCRC: '' }
const pozoLocalDe = (p: PozoTurno): PozoLocal => ({
  efectivoCRC: p.efectivoCRC || '', efectivoUSD: p.efectivoUSD || '', barraCRC: p.barraCRC || '', barraElecCRC: p.barraElecCRC || '',
})
/** Lo que se ve de una persona, en la forma que se compara y se guarda. null = sin marcar. */
const filaDeLinea = (l: DraftLine, covered: string | undefined): FilaLocal | null =>
  l.active ? { hours: l.hours, crc: l.propina_crc, usd: l.propina_usd, covered: covered ?? null } : null

/** Lecturas que valen solo si vinieron del servidor: con la copia del aparato no se afirma «no hay turno». */
const CLAVES_LECTURA = ['tips:open-session', 'tips:sessions', 'tips:employees-active', 'tips:role-points']
function exigirDelServidor(claves: string[]) {
  if (claves.some(k => copiaDe(k) !== null)) throw new AvisoTurno('No se pudo leer el turno: no hay conexión con el servidor.')
}

/** El reparto del turno con el rol EFECTIVO de cada persona (cobertura). La misma llamada para la pantalla y para el cierre. */
function repartir(lines: DraftLine[], coberturas: Record<string, string>, p: PozoLocal, exchangeRate: number) {
  const linesForCalc = lines.map(l => {
    const cov = coberturas[l.employeeId]
    return cov ? { ...l, role: cov as UserRole } : l
  })
  // Pool barra = efectivo + electrónico (la firma de calcTurno NO cambia).
  const args = [Number(p.efectivoCRC) || 0, Number(p.efectivoUSD) || 0, (Number(p.barraCRC) || 0) + (Number(p.barraElecCRC) || 0), exchangeRate] as const
  const { totals, updatedLines } = calcTurno(linesForCalc, ...args)
  // Merge sobre las líneas ORIGINALES → el rol NATURAL queda intacto; solo agrega pts_val/take_home.
  const displayLines = lines.map((l, i) => ({ ...l, pts_val: updatedLines[i]?.pts_val ?? 0, take_home: updatedLines[i]?.take_home ?? 0 }))
  return {
    displayLines, totals,
    // Aviso de plata sin repartir (decisión del dueño 20-nov): sobre la salida de calcTurno con el rol EFECTIVO. Solo avisa.
    sinRepartir: sinRepartirTurno({ totals, updatedLines }),
    // Guardas H1/H2: pozo que nadie puede cobrar → no deja cerrar (guardasCierre.ts).
    avisosCierre: avisosCierrePropinas(linesForCalc, ...args),
    // Nada negativo (decisión del dueño 20-nov, validarTurno.ts): con un problema no se cierra.
    problema: validarTurno({
      lineas: lines.map(l => ({ nombre: l.employeeName, activa: l.active, hours: l.hours, propina_crc: l.propina_crc, propina_usd: l.propina_usd })),
      ...p, exchangeRate,
    }),
  }
}

export function useTurnoPropinas({ profile, isManager, canOperate }: { profile: { id: string } | null; isManager: boolean; canOperate: boolean }) {
  // ── Datos base ────────────────────────────────────────────
  const [employees, setEmployees] = useState<Employee[]>([])         // activos — para crear turno
  const [allEmployees, setAllEmployees] = useState<Employee[]>([])   // todos — para Historial/Estadísticas/Quincenal
  const [rolePoints, setRolePoints] = useState<RoleTipPoints[]>([])
  const [sessions, setSessions] = useState<TipSession[]>([])
  const [openSession, setOpenSession] = useState<TipSession | null>(null)

  // ── Estado UI sesión abierta ──────────────────────────────
  const [fecha, setFecha] = useState(todayCR())
  const [shiftType, setShiftType] = useState<'AM' | 'PM'>('PM')
  const [exchangeRate, setExchangeRate] = useState(640)
  // El pozo: efectivo ₡/$ y barra EFECTIVO / ELECTRÓNICO.
  const [pozo, setPozo] = useState<PozoLocal>(POZO_VACIO)

  // Líneas del draft (por empleado). pts_val/take_home NO viven acá: se DERIVAN
  // en el render (useMemo de abajo) → nunca hay un frame con 0 (el parpadeo).
  const [lines, setLines] = useState<DraftLine[]>([])

  // ── Estado UI ─────────────────────────────────────────────
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showNewSession, setShowNewSession] = useState(false)
  const [closing, setClosing] = useState(false)
  // Lectura: `datosListos` = alguna vez se leyó todo del servidor; `fallo` = la última lectura no salió.
  const [datosListos, setDatosListos] = useState(false)
  const [fallo, setFallo] = useState(false)
  const [leyendo, setLeyendo] = useState(false)
  // Guardado: lo que no se pudo guardar, por persona y del pozo.
  const [avisosFila, setAvisosFila] = useState<Record<string, AvisoFila>>({})
  const [avisoPozo, setAvisoPozo] = useState<AvisoPozo | null>(null)
  const [sinNombre, setSinNombre] = useState(0)   // personas con propina en el turno que esta vista no puede mostrar
  // Coberturas: employeeId → role they're covering (overrides their natural role for this shift)
  const [coberturas, setCoberturas] = useState<Record<string, string>>({})

  // Espejo al instante de lo de arriba: los guardados corren después del evento y tienen que leer lo último escrito.
  const v = useRef({
    sesion: null as TipSession | null, lineas: [] as DraftLine[], cob: {} as Record<string, string>, pozo: POZO_VACIO,
    base: {} as Record<string, FilaTurno | null>, basePozo: POZO_CERO, puntos: new Map<string, number>(),
    avisosFila: {} as Record<string, AvisoFila>, avisoPozo: null as AvisoPozo | null,
  })
  const ctl = useRef({
    cadenas: new Map<string, Promise<void>>(),   // un guardado a la vez por persona (y uno para el pozo)
    enVuelo: 0, gen: 0, lectura: 0, releer: false, cerrando: false, creando: false, formAbierto: false,
    timerPozo: null as ReturnType<typeof setTimeout> | null,
  })
  // Marca la última escritura local. El refetch de realtime se pausa unos segundos después → no recarga por el auto-eco.
  const lastLocalWriteRef = useRef(0)
  // Cada recarga del turno abierto vuelve a montar los cuadros del pozo: si uno mostraba algo ilegible
  // («20000-») y lo guardado es 0 (→ ''), React no lo borraría solo y se vería distinto de lo validado.
  const [recarga, setRecarga] = useState(0)

  // ── Espejo: todo cambio de lo que se ve o se guardó pasa por acá ──
  const cambiarLineas = (fn: (p: DraftLine[]) => DraftLine[]) => { v.current.lineas = fn(v.current.lineas); setLines(v.current.lineas) }
  const cambiarCob = (c: Record<string, string>) => { v.current.cob = c; setCoberturas(c) }
  const ponerPozo = (p: PozoLocal) => { v.current.pozo = p; setPozo(p) }
  const ponerBase = (b: Record<string, FilaTurno | null>) => { v.current.base = b }
  const ponerAvisosFila = (a: Record<string, AvisoFila>) => { v.current.avisosFila = a; setAvisosFila(a) }
  const ponerAvisoFila = (id: string, a: AvisoFila | null) => {
    const n = { ...v.current.avisosFila }
    if (a) n[id] = a; else delete n[id]
    ponerAvisosFila(n)
  }
  const ponerAvisoPozo = (a: AvisoPozo | null) => { v.current.avisoPozo = a; setAvisoPozo(a) }
  const localDe = (id: string) => { const l = v.current.lineas.find(x => x.employeeId === id); return l ? filaDeLinea(l, v.current.cob[id]) : null }
  const conFila = (l: DraftLine, f: FilaLocal | null): DraftLine => ({
    ...l, active: !!f, hours: f?.hours ?? '', propina_crc: f?.crc ?? '', propina_usd: f?.usd ?? '',
    pts_rol: v.current.puntos.get(f?.covered ?? l.role) ?? 0, pts_val: 0, take_home: 0,
  })
  const ponerLocal = (id: string, f: FilaLocal | null) => {
    const c = { ...v.current.cob }
    if (f?.covered) c[id] = f.covered; else delete c[id]
    cambiarCob(c)
    cambiarLineas(p => p.map(l => l.employeeId === id ? conFila(l, f) : l))
  }
  const lineaVacia = (emp: Employee): DraftLine => conFila(
    { employeeId: emp.id, employeeName: emp.full_name, role: emp.role, active: false, hours: '', propina_crc: '', propina_usd: '', pts_rol: 0, pts_val: 0, take_home: 0 }, null)
  const personasSinGuardar = () => v.current.lineas.filter(l => !igualFila(localDe(l.employeeId), v.current.base[l.employeeId] ?? null))

  /** Deja la pantalla sin turno: nada de lo anterior puede guardarse después. */
  const soltarTurno = () => {
    if (ctl.current.timerPozo) clearTimeout(ctl.current.timerPozo)
    ctl.current.timerPozo = null
    v.current.sesion = null; v.current.basePozo = POZO_CERO
    setOpenSession(null); ponerPozo(POZO_VACIO); ponerBase({}); ponerAvisosFila({}); ponerAvisoPozo(null); cambiarCob({}); setSinNombre(0)
    cambiarLineas(p => p.map(l => conFila(l, null)))
  }

  /** Lo leído del servidor → pantalla, sin pisar lo que la persona cambió y todavía no se guardó (guardadoTurno.ts). */
  const mostrarTurno = (open: TipSession | null, entries: TipEntry[], cola: Map<string, EnCola>, activos: Employee[], todos: Employee[], pts: RoleTipPoints[]) => {
    const previa = v.current.sesion
    v.current.puntos = new Map(pts.map(r => [r.role, r.points]))
    if (previa && previa.id !== open?.id) {
      const perdidas = [
        ...personasSinGuardar().map(l => l.employeeName),
        ...(igualPozo(v.current.pozo, v.current.basePozo) ? [] : ['el pozo']),
      ]
      soltarTurno()
      setError(`El turno ${previa.session_date} · ${shiftLabel(previa.shift_type)} se cerró o se descartó en otro aparato.${
        perdidas.length ? ` Esto no quedó guardado: ${perdidas.join(', ')}. Avisá al encargado.` : ''}`)
    }
    if (!open) { cambiarLineas(() => eligibleRoster(activos, pts).map(lineaVacia)); return }

    const serv = new Map(entries.map(e => [e.employee_id, filaDeEntrada(e)]))
    // Elegibilidad por rol (mig 048): excluir roles con recibe_propina=false, pero PRESERVAR a quien ya tiene entrada
    // en este turno, también si la inactivaron en el medio (si no, su propina quedaba afuera del reparto sin aviso).
    const idsActivos = new Set(activos.map(e => e.id))
    const roster = eligibleRoster([...activos, ...todos.filter(e => !idsActivos.has(e.id) && serv.has(e.id))], pts, new Set(serv.keys()))
    const ids = new Set(roster.map(e => e.id))
    const cob: Record<string, string> = {}, nuevaBase: Record<string, FilaTurno | null> = {}, avisos: Record<string, AvisoFila> = {}
    const lineas = roster.map(emp => {
      const enCola = cola.get(emp.id), s = serv.get(emp.id) ?? null, aviso = v.current.avisosFila[emp.id]
      const mio = localDe(emp.id), baseMia = v.current.base[emp.id] ?? null
      let f = fusionarFila(mio, baseMia, s)
      if (enCola?.estado === 'pendiente') {
        // Todavía no salió de este aparato: se ve lo último que se cargó acá, no lo viejo del servidor.
        f = aviso?.tipo === 'cola' ? { local: mio, base: baseMia, choca: false } : { local: enCola.fila ?? null, base: enCola.fila ?? null, choca: false }
        avisos[emp.id] = { tipo: 'cola' }
      } else if (enCola) avisos[emp.id] = { tipo: 'rechazada' }
      if (f.choca) avisos[emp.id] = { tipo: 'choque', servidor: s }
      else if (aviso?.tipo === 'fallo' && !enCola && !igualFila(f.local, f.base)) avisos[emp.id] = aviso
      nuevaBase[emp.id] = f.base
      if (f.local?.covered) cob[emp.id] = f.local.covered
      return conFila(lineaVacia(emp), f.local)
    })
    cambiarCob(cob); cambiarLineas(() => lineas); ponerBase(nuevaBase); ponerAvisosFila(avisos)
    setSinNombre([...serv.keys()].filter(id => !ids.has(id)).length)

    const servPozo = pozoDeSesion(open)
    if (v.current.sesion) {
      const p = fusionarPozo(v.current.pozo, v.current.basePozo, servPozo)
      ponerPozo({ ...p.local }); v.current.basePozo = p.base
      ponerAvisoPozo(p.choca ? { tipo: 'choque', servidor: servPozo } : igualPozo(p.local, p.base) ? null : v.current.avisoPozo?.tipo === 'fallo' ? v.current.avisoPozo : null)
    } else { ponerPozo(pozoLocalDe(servPozo)); v.current.basePozo = servPozo }
    v.current.sesion = open
    setOpenSession(open); setShiftType(open.shift_type); setFecha(open.session_date); setExchangeRate(open.exchange_rate)
    setRecarga(n => n + 1)
  }

  // ── Cargar datos ──────────────────────────────────────────
  // Solo lee: abrir la pantalla no guarda nada. Si CUALQUIER lectura falla (o sale de la copia del aparato), no se
  // toca lo que se ve y la pantalla dice «No se pudo leer».
  const loadData = async (opts?: { silent?: boolean }): Promise<void> => {
    const yo = ++ctl.current.lectura
    const gen = ctl.current.gen
    if (!opts?.silent) setLoading(true)
    setLeyendo(true)
    try {
      const [open, allSessions, emps, allEmps, pts, currentRate] = await Promise.all([
        getOpenTipSession(),
        getTipSessions(),
        getActiveEmployees(),
        getAllEmployees(),
        getRoleTipPoints(),
        getCurrentRate(),
      ])
      const [entries, cola] = open
        ? await Promise.all([getTipEntriesBySession(open.id), colaDelTurno(open.id)])
        : [[] as TipEntry[], new Map<string, EnCola>()]
      exigirDelServidor(open ? [...CLAVES_LECTURA, `tips:entries:${open.id}`] : CLAVES_LECTURA)
      if (yo !== ctl.current.lectura) return
      // Se guardó algo mientras se leía: lo leído puede ser de antes. Se descarta y se vuelve a leer.
      if (gen !== ctl.current.gen || ctl.current.enVuelo > 0) {
        if (ctl.current.enVuelo > 0) ctl.current.releer = true
        else window.setTimeout(() => { void releerRef.current() }, 0)
        return
      }
      // Tipo de cambio del día para un turno nuevo; con el formulario abierto no se pisa lo que se escribió.
      if (!open && !ctl.current.formAbierto) setExchangeRate(currentRate)
      setEmployees(emps)
      setAllEmployees(allEmps)
      setRolePoints(pts)
      setSessions(allSessions)
      mostrarTurno(open, entries, cola, emps, allEmps, pts)
      setDatosListos(true)
      setFallo(false)
    } catch (e) {
      console.warn('[propinas] no se pudo leer:', e instanceof Error ? e.message : e)
      if (yo === ctl.current.lectura) setFallo(true)
    } finally {
      if (yo === ctl.current.lectura) { setLoading(false); setLeyendo(false) }
    }
  }
  const releerRef = useRef<() => Promise<void>>(async () => {})
  useEffect(() => { releerRef.current = () => loadData({ silent: true }) })
  useEffect(() => { ctl.current.formAbierto = showNewSession }, [showNewSession])

  useEffect(() => { void releerRef.current() }, [])

  // Volvió la señal, o la cola de este aparato terminó (o rechazó algo): se vuelve a leer.
  useEffect(() => {
    const alVolver = () => { void releerRef.current() }
    const alCambiarCola = (e: Event) => {
      const conCola = Object.values(v.current.avisosFila).some(a => a.tipo === 'cola' || a.tipo === 'rechazada')
      if (conCola && (e.type === 'satori:outbox-rejected' || (e as CustomEvent<{ count: number }>).detail?.count === 0)) alVolver()
    }
    window.addEventListener('online', alVolver)
    window.addEventListener('satori:outbox-pending', alCambiarCola)
    window.addEventListener('satori:outbox-rejected', alCambiarCola)
    return () => {
      window.removeEventListener('online', alVolver)
      window.removeEventListener('satori:outbox-pending', alCambiarCola)
      window.removeEventListener('satori:outbox-rejected', alCambiarCola)
    }
  }, [])

  // Tiempo real: si otro dispositivo abre/cierra el turno o edita entradas,
  // este recarga en silencio. pauseWhileTyping: si el cajero está escribiendo
  // en un campo, el refetch se pospone hasta que lo suelte (no se pisa nada).
  useRealtimeRefetch('rt-propinas', ['tip_sessions', 'tip_entries'],
    () => { void releerRef.current() },
    { pauseWhileTyping: true, pauseWhile: () => ctl.current.cerrando || ahoraMs() - lastLocalWriteRef.current < 3000 })

  // ── take_home/pts_val DERIVADOS (no en estado) — mata el parpadeo ─────────
  // Antes esto vivía en un useEffect que hacía setLines → cada refetch dejaba un
  // frame con take_home: 0 ("₡ —"). Derivado en el render es síncrono: nunca hay un
  // frame en 0. MISMA llamada a calcTurno y MISMO merge que hacía el effect; calcTurno
  // es no-mutante (copia su input) → seguro en render. Detalle en `repartir`.
  const { displayLines, totals, sinRepartir, avisosCierre, problema: problemaTurno } = useMemo(
    () => openSession
      ? repartir(lines, coberturas, pozo, exchangeRate)
      : { displayLines: lines, totals: null, sinRepartir: null, avisosCierre: [], problema: null },
    [lines, coberturas, pozo, exchangeRate, openSession])

  // ── Qué falta guardar ─────────────────────────────────────
  // Marcada sin horas (vacías o 0): no se manda nada a la base —la rechaza— y se dice en la fila.
  const sinHoras = (l: DraftLine) => l.active && !Number.isNaN(l.hours) && Number(l.hours) === 0
  const pendientes: string[] = openSession ? [
    ...lines.flatMap(l => {
      const a = avisosFila[l.employeeId]
      if (a?.tipo === 'choque') return [`${l.employeeName}: otro aparato la cambió, elegí cuál queda`]
      if (a?.tipo === 'fallo') return [`${l.employeeName}: no se guardó`]
      if (a?.tipo === 'cola') return [`${l.employeeName}: esperando señal para guardarse`]
      if (a?.tipo === 'rechazada') return [`${l.employeeName}: el servidor rechazó un cambio`]
      return sinHoras(l) ? [`${l.employeeName}: faltan las horas`] : []
    }),
    ...(avisoPozo ? [avisoPozo.tipo === 'choque' ? 'El pozo: otro aparato lo cambió, elegí cuál queda' : 'El pozo: no se guardó'] : []),
    ...(sinNombre ? [`${sinNombre === 1 ? 'Una persona' : `${sinNombre} personas`} con propina en este turno no se puede${sinNombre === 1 ? '' : 'n'} mostrar con tu usuario (inactiva): pedile al encargado que lo cierre`] : []),
    ...(fallo ? ['No se pudo leer el turno: tocá «Reintentar»'] : []),
  ] : []

  // ── Guardar ───────────────────────────────────────────────
  /** Corre `fn` después de lo que ya haya en la cadena de `clave`, y vuelve a leer si una lectura quedó esperando. */
  const encadenar = (clave: string, fn: () => Promise<void>): Promise<void> => {
    const p = (ctl.current.cadenas.get(clave) ?? Promise.resolve()).then(fn)
    ctl.current.cadenas.set(clave, p)
    return p
  }
  const escribiendo = async (fn: () => Promise<void>) => {
    ctl.current.enVuelo++; ctl.current.gen++; lastLocalWriteRef.current = ahoraMs()
    try { await fn() } finally {
      ctl.current.enVuelo--; ctl.current.gen++; lastLocalWriteRef.current = ahoraMs()
      if (ctl.current.enVuelo === 0 && ctl.current.releer) { ctl.current.releer = false; window.setTimeout(() => { void releerRef.current() }, 0) }
    }
  }

  /** Guarda a una persona si cambió algo. Nunca manda horas vacías o 0. */
  const guardarFila = (id: string) => encadenar(id, async () => {
    const s = v.current.sesion
    const local = localDe(id), antes = v.current.base[id] ?? null, aviso = v.current.avisosFila[id]
    if (!s || aviso?.tipo === 'choque') return
    if (igualFila(local, antes)) { if (aviso?.tipo === 'fallo') ponerAvisoFila(id, null); return }
    if (local && !filaGuardable(local)) return
    const ahora = local && filaParaBase(local)
    await escribiendo(async () => {
      try {
        const r = await guardarFilaTurno({ session_id: s.id, employee_id: id, antes, ahora })
        if (v.current.sesion?.id !== s.id) return
        if (r.estado === 'cerrado') { ctl.current.releer = true; return }
        if (r.estado === 'choque') { ponerAvisoFila(id, { tipo: 'choque', servidor: r.servidor }); return }
        if (r.estado === 'en_cola') { ponerBase({ ...v.current.base, [id]: ahora }); ponerAvisoFila(id, { tipo: 'cola' }); return }
        // Lo que se escribió mientras se guardaba se conserva (queda pendiente para el próximo guardado).
        const f = fusionarFila(localDe(id), ahora, r.fila)
        ponerBase({ ...v.current.base, [id]: f.base }); ponerLocal(id, f.local)
        ponerAvisoFila(id, f.choca ? { tipo: 'choque', servidor: r.fila } : null)
      } catch (e) {
        if (v.current.sesion?.id === s.id) ponerAvisoFila(id, { tipo: 'fallo', motivo: motivoEnEspanol(e) })
      }
    })
  })

  /** Guarda del pozo solo los cuadros que cambiaron. Uno negativo o ilegible no se manda (el cierre muestra el motivo). */
  const guardarPozo = () => {
    if (ctl.current.timerPozo) { clearTimeout(ctl.current.timerPozo); ctl.current.timerPozo = null }
    return encadenar('pozo', async () => {
      const s = v.current.sesion, antes = v.current.basePozo
      if (!s || v.current.avisoPozo?.tipo === 'choque') return
      const cambios = cambiosPozo(v.current.pozo, antes)
      if (!Object.keys(cambios).length) { ponerAvisoPozo(null); return }
      await escribiendo(async () => {
        try {
          const r = await guardarPozoTurno(s.id, antes, cambios)
          if (v.current.sesion?.id !== s.id) return
          if (r.estado === 'cerrado') { ctl.current.releer = true; return }
          if (r.estado === 'choque') { ponerAvisoPozo({ tipo: 'choque', servidor: r.servidor }); return }
          const f = fusionarPozo(v.current.pozo, { ...antes, ...cambios }, r.pozo)
          v.current.basePozo = f.base
          // Un cuadro ilegible sigue como está: acá no se vuelve a montar.
          const p = { ...f.local }
          for (const k of Object.keys(p) as (keyof PozoLocal)[]) if (Number.isNaN(v.current.pozo[k])) p[k] = Number.NaN
          ponerPozo(p); ponerAvisoPozo(f.choca ? { tipo: 'choque', servidor: r.pozo } : null)
        } catch (e) {
          if (v.current.sesion?.id === s.id) ponerAvisoPozo({ tipo: 'fallo', motivo: motivoEnEspanol(e) })
        }
      })
    })
  }

  const cambiarPozo = (campo: keyof PozoLocal, el: HTMLInputElement) => {
    if (!canOperate || ctl.current.cerrando) return
    ponerPozo({ ...v.current.pozo, [campo]: esIlegible(el) ? Number.NaN : el.value === '' ? '' : parseFloat(el.value) || 0 })
    if (ctl.current.timerPozo) clearTimeout(ctl.current.timerPozo)
    ctl.current.timerPozo = setTimeout(() => { void guardarPozo() }, 800)
  }

  // Dos aparatos con el mismo dato: la persona elige cuál queda.
  const resolverFila = (id: string, mio: boolean) => {
    const a = v.current.avisosFila[id]
    if (a?.tipo !== 'choque') return
    ponerBase({ ...v.current.base, [id]: a.servidor })
    ponerAvisoFila(id, null)
    if (mio) void guardarFila(id); else ponerLocal(id, a.servidor)
  }
  const resolverPozo = (mio: boolean) => {
    const a = v.current.avisoPozo
    if (a?.tipo !== 'choque') return
    v.current.basePozo = a.servidor
    ponerAvisoPozo(null)
    if (mio) void guardarPozo(); else { ponerPozo(pozoLocalDe(a.servidor)); setRecarga(n => n + 1) }
  }

  /** Manda lo que falte y dice si TODO quedó en la base. */
  const guardarTodo = async (): Promise<boolean> => {
    await Promise.all([guardarPozo(), ...personasSinGuardar().map(l => guardarFila(l.employeeId))])
    await Promise.all(ctl.current.cadenas.values())
    return !personasSinGuardar().length && !Object.keys(v.current.avisosFila).length
      && !v.current.avisoPozo && igualPozo(v.current.pozo, v.current.basePozo)
  }

  /**
   * Relee el turno del servidor y confirma que es exactamente el que esta pantalla conoce. Si otro aparato guardó algo
   * que acá no se vio, trae lo nuevo y lanza el aviso: ni se cierra ni se descarta con números viejos.
   */
  const confirmarConLaBase = async (s: TipSession): Promise<TipEntry[]> => {
    const [open, entries, cola] = await Promise.all([getOpenTipSession(), getTipEntriesBySession(s.id), colaDelTurno(s.id)])
    exigirDelServidor(['tips:open-session', `tips:entries:${s.id}`])
    if (cola.size) throw new AvisoTurno('Este aparato todavía tiene guardados de este turno sin mandar.')
    const serv = new Map(entries.map(e => [e.employee_id, filaDeEntrada(e)]))
    const ids = new Set([...serv.keys(), ...Object.keys(v.current.base)])
    if (open?.id !== s.id || !igualPozo(pozoDeSesion(open), v.current.basePozo)
      || [...ids].some(id => !igualFila(serv.get(id) ?? null, v.current.base[id] ?? null))) {
      ctl.current.releer = false
      await releerRef.current()
      throw new AvisoTurno('Otro aparato acaba de cambiar este turno. Revisá los números y volvé a intentar.')
    }
    return entries
  }

  // ── Abrir sesión ──────────────────────────────────────────
  const handleCreateSession = async () => {
    if (!profile || !canOperate || ctl.current.creando) return
    setError(null)
    // El tipo de cambio queda guardado en el turno: nunca 0 ni negativo (decisión del dueño 20-nov).
    const tcMalo = validarTipoCambio(exchangeRate)
    if (tcMalo) { setError(tcMalo); return }
    ctl.current.creando = true
    try {
      // Con lo que hay AHORA en la base, no con la lista de cuando se abrió la pantalla: otro aparato pudo abrirlo recién.
      const [abierto, todas] = await Promise.all([getOpenTipSession(), getTipSessions()])
      exigirDelServidor(['tips:open-session', 'tips:sessions'])
      if (abierto) {
        await releerRef.current()
        setShowNewSession(false)
        setError('Ya había un turno abierto en otro aparato: es el que se ve ahora.')
        return
      }
      // Guard: nunca crear si ya existe un registro (abierto o cerrado) para esa fecha + turno
      const dup = todas.find(s => s.session_date === fecha && s.shift_type === shiftType)
      if (dup) {
        setSessions(todas)
        setError(`Ya existe un registro para ${fecha} · ${shiftLabel(shiftType)}. Para modificarlo, andá a Historial.`)
        setShowNewSession(false)
        return
      }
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
      // Turno nuevo: todo vacío, con el roster elegible (mig 048).
      soltarTurno()
      v.current.sesion = session
      cambiarLineas(() => eligibleRoster(employees, rolePoints).map(lineaVacia))
      setOpenSession(session)
      setShowNewSession(false)
    } catch (e) {
      setError(`No se abrió el turno: ${motivoEnEspanol(e)}`)
    } finally {
      ctl.current.creando = false
    }
  }

  // ── Volver al selector (descartar el turno recién abierto) ──────
  const handleDiscardSession = async () => {
    if (!openSession || !canOperate || ctl.current.cerrando) return
    const hasData = lines.some(l => l.active)
    const msg = hasData
      ? '¿Volver a elegir fecha/turno? Se DESCARTA este turno y lo que cargaste (no se guarda).'
      : '¿Volver a elegir fecha/turno? Se descarta este turno vacío.'
    if (!window.confirm(msg)) return
    const s = openSession
    ctl.current.cerrando = true; setError(null)
    try {
      await Promise.all(ctl.current.cadenas.values())
      await confirmarConLaBase(s)      // si otro aparato cargó algo que acá no se vio, no se borra
      await deleteTipSession(s.id)
      soltarTurno()
      setShowNewSession(true)
      await loadData()
      if ((v.current.sesion as TipSession | null)?.id === s.id) setError('No se descartó el turno: tu usuario no tiene permiso para borrarlo.')
    } catch (e) {
      setError(e instanceof AvisoTurno ? `No se descartó el turno. ${e.message}` : `No se descartó el turno: ${motivoEnEspanol(e)}`)
    } finally {
      ctl.current.cerrando = false
    }
  }

  // ── Toggle empleado ───────────────────────────────────────
  const toggleLine = (employeeId: string, checked: boolean) => {
    if (!openSession?.id || !canOperate || ctl.current.cerrando) return
    if (!checked) ponerLocal(employeeId, null)
    else {
      const line = v.current.lineas.find(l => l.employeeId === employeeId)
      if (!line) return
      // Horas propuestas. En PM, sala no tiene: quedan VACÍAS (nunca 0) y la persona se guarda cuando se cargan.
      const h = shiftType === 'AM' ? 5 : NO_PROPINA_ROLES.includes(line.role) ? 8 : ''
      ponerLocal(employeeId, { hours: h, crc: '', usd: '', covered: null })
    }
    void guardarFila(employeeId)
  }

  // ── Cambiar horas ─────────────────────────────────────────
  // `ilegible`: el cuadro muestra algo que el navegador no lee como número (validarTurno.ts) → NaN, no ''.
  const handleHoursChange = (employeeId: string, val: string, ilegible = false) => {
    if (!canOperate || ctl.current.cerrando) return
    cambiarLineas(prev => prev.map(l =>
      l.employeeId === employeeId ? { ...l, hours: ilegible ? Number.NaN : val === '' ? '' : parseFloat(val) || '' } : l
    ))
  }

  // ── Coberturas ────────────────────────────────────────────
  // Assign a cobertura: employee works in a different role this shift
  const addCobertura = (empId: string, coveredRole: string) => {
    if (!empId || !coveredRole || !openSession?.id || !canOperate || ctl.current.cerrando) return
    ponerLocal(empId, { hours: shiftType === 'AM' ? 5 : 8, crc: '', usd: '', covered: coveredRole })
    void guardarFila(empId)   // al toque: que la cobertura sobreviva una recarga
  }

  const removeCobertura = (empId: string) => {
    if (!openSession?.id || !canOperate || ctl.current.cerrando) return
    ponerLocal(empId, null)
    void guardarFila(empId)
  }

  // ── Cambiar propina ───────────────────────────────────────
  const handlePropinaChange = (employeeId: string, field: 'propina_crc' | 'propina_usd', val: string, ilegible = false) => {
    if (!canOperate || ctl.current.cerrando) return
    cambiarLineas(prev => prev.map(l =>
      l.employeeId === employeeId ? { ...l, [field]: ilegible ? Number.NaN : val === '' ? '' : parseFloat(val) || '' } : l
    ))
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
      setError(`No se eliminó el turno: ${motivoEnEspanol(e)}`)
    }
  }

  // ── Cerrar turno ──────────────────────────────────────────
  const handleCloseSession = async () => {
    if (!openSession || !profile || !canOperate || ctl.current.cerrando) return
    const s = openSession
    ctl.current.cerrando = true
    setClosing(true); setError(null)
    try {
      // 1. Todo lo que se ve tiene que estar en la base. Con algo pendiente o fallido no se cierra.
      if (!(await guardarTodo())) throw new AvisoTurno('Hay algo sin guardar: mirá los avisos en la lista.')
      // 2. El reparto, sobre lo que quedó guardado (no sobre lo que se veía antes de guardar).
      const p = v.current.pozo
      const r = repartir(v.current.lineas, v.current.cob, p, exchangeRate)
      const workedLines = r.displayLines.filter(l => l.active)
      if (!workedLines.length) throw new AvisoTurno('Marcá quién trabajó primero.')
      if (r.problema) throw new AvisoTurno(r.problema)
      if (r.avisosCierre.length) throw new AvisoTurno(r.avisosCierre[0].texto)
      // 3 números que reconcilian: Total asignado = Efectivo ya en mano + Electrónico a entregar.
      const totalAsignado = Math.round(workedLines.reduce((t, l) => t + l.take_home, 0))
      const efectivoEquipo = Math.round(
        (Number(p.efectivoCRC) || 0) + (Number(p.efectivoUSD) || 0) * exchangeRate + (Number(p.barraCRC) || 0)
      )
      const electronico = Math.round(
        workedLines.reduce((t, l) => t + (Number(l.propina_crc) || 0) + (Number(l.propina_usd) || 0) * exchangeRate, 0)
        + (Number(p.barraElecCRC) || 0)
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
      // 3. Lo confirmado tiene que ser lo que hay en la base en este momento.
      const entries = await confirmarConLaBase(s)

      // Guardar pool final + el TOTAL REAL del pool (SAGRADO: totals.totalPool = calcTurno con
      // cobertura aplicada = efectivo + propinaSala(covered_role) + barra ef+elec). Se persiste en
      // el MISMO update que las columnas del pool → Historial muestra el total real sin recomputar
      // (fuente de verdad, mig 051). Coincide al peso con calcHistory().totalPool al releer.
      await updateSessionPools(s.id, {
        pool_efectivo_crc: Number(p.efectivoCRC) || 0,
        pool_efectivo_usd: Number(p.efectivoUSD) || 0,
        pool_barra_crc:    Number(p.barraCRC)    || 0,
        pool_barra_electronico_crc: Number(p.barraElecCRC) || 0,
        pool_total_crc:    r.totals.totalPool,
      })

      // El payout de cada persona. Nadie puede quedar afuera sin que se diga.
      await savePayouts(workedLines.map(l => {
        const entry = entries.find(e => e.employee_id === l.employeeId)
        if (!entry) throw new AvisoTurno(`${l.employeeName} no quedó en el turno.`)
        return { id: entry.id, points: l.pts_val, payout_crc: Math.round(l.take_home) }
      }))

      await closeTipSession(s.id, profile.id)

      // BUG C: cerrar Propinas YA NO crea el egreso en Caja automáticamente.
      // En Caja aparece como "Propinas por pagar"; el cajero lo paga (ahora) o lo
      // deja pendiente (como un proveedor). Ver CashTurno → "Propinas por pagar".
      soltarTurno()
      await loadData()
    } catch (e) {
      setError(e instanceof AvisoTurno ? `No se cerró el turno. ${e.message}` : `No se cerró el turno: ${motivoEnEspanol(e)}`)
    } finally {
      ctl.current.cerrando = false
      setClosing(false)
    }
  }

  return {
    employees, allEmployees, rolePoints, sessions, openSession, fecha, setFecha, shiftType, setShiftType, exchangeRate, setExchangeRate,
    pozo, recarga, lines, coberturas, displayLines, totals, sinRepartir, avisosCierre, problemaTurno,
    loading, error, setError, showNewSession, setShowNewSession, closing,
    datosListos, fallo, leyendo, loadData, avisosFila, avisoPozo, sinNombre, pendientes, sinHoras,
    guardarFila, guardarPozo, cambiarPozo, resolverFila, resolverPozo,
    handleCreateSession, handleDiscardSession, handleDeleteSession, handleCloseSession,
    toggleLine, handleHoursChange, handlePropinaChange, addCobertura, removeCobertura,
  }
}
