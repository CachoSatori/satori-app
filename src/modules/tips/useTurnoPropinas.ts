// El turno de propinas abierto: leer, guardar y cerrar (E10). La pantalla es TipsModule.tsx.
//   · Abrir solo lee. Se guarda únicamente lo que la persona cambió, cuadro por cuadro.
//   · Una lectura que falla se dice; nunca se toma como «no hay turno».
//   · Lo que no se pudo guardar queda a la vista, anotado en el aparato, se reintenta solo y no deja cerrar.
//   · Dos aparatos: la regla del choque vive en guardadoTurno.ts y es una sola para la recarga, el guardado y lo anotado.
// El reparto sigue siendo el de calcTurno (tipCalculations.ts, sagrado).
import { useState, useEffect, useRef, useMemo } from 'react'
import { useRealtimeRefetch } from '../../shared/hooks/useRealtimeRefetch'
import { createTipSession, deleteTipSession } from '../../shared/api/tips'
import { calcTurno, formatCRC, NO_PROPINA_ROLES, type DraftLine } from '../../shared/utils/tipCalculations'
import type { TipSession, TipEntry, Employee, RoleTipPoints, UserRole } from '../../shared/types/database'
import {
  aplicarFila, aplicarPozo, cerrarTurno, conTope, descartarTurno, esPasajero, leerAbiertos, leerEntradas, leerTurno, leerTurnos, TIEMPOS, veLocal, type LecturaTurno,
} from '../../shared/api/tipsTurno'
import { filaDeEntrada, pozoDeSesion, type PozoTurno } from '../../shared/api/tipsFilas'
import { getCurrentRate } from '../../shared/api/exchangeRate'
import { todayCR, shiftLabel } from '../../shared/utils'
import {
  AvisoTurno, editarFila, FILA_SIN_MARCAR, filaSinGuardar, fusionarFila, fusionarPozo, igualFila, igualPozo, limpiarFila, limpiarPozo, motivoEnEspanol,
  noSumaPropia, paraMandar, platasDe, pozoParaMandar, pozoSinGuardar, resolverFila as elegirFila, resolverPozo as elegirPozo, rolTxt,
  type ChoqueFila, type EstadoFila, type EstadoPozo, type Falla, type FilaLocal, type PozoLocal,
} from './guardadoTurno'
import {
  anotado, anotarPieza, detallePendiente, olvidarPropias, olvidarTurno, POZO, propias, sueltas, tomar,
  type FilaPendiente, type PozoPendiente, type Suelta, type TurnoPendiente,
} from './pendientesPropinas'
import { avisosCierrePropinas } from './guardasCierre'
import { esIlegible, validarTipoCambio, validarTurno } from './validarTurno'
import { sinRepartirTurno } from './sinRepartir'
import { eligibleRoster } from './tipShiftHelpers'

const ahoraMs = () => Date.now()
const pozoLocalDe = (p: PozoTurno): PozoLocal => ({
  efectivoCRC: p.efectivoCRC || '', efectivoUSD: p.efectivoUSD || '', barraCRC: p.barraCRC || '', barraElecCRC: p.barraElecCRC || '',
})
const datosDe = (s: TipSession) => ({ turno: nombreTurno(s), local: (s as { location_id?: string }).location_id })
const nombreTurno = (s: TipSession) => `${s.session_date} · ${shiftLabel(s.shift_type)}`

/** Todo el turno a la vista, en una sola pieza: así un guardado que termina tarde lee siempre lo último. */
interface Turno {
  sesion: TipSession
  personas: Employee[]                  // las que se muestran
  filas: Record<string, EstadoFila>     // por persona; también las que este usuario no puede ver
  pozo: EstadoPozo
  fallas: Record<string, Falla>         // por persona, y 'pozo'
  sinCopia: Record<string, boolean>     // lo que no se pudo anotar en el aparato, por persona y 'pozo'
  ocultas: number                       // personas del turno que este usuario no puede ver (inactivas)
  otros: TipSession[]                   // otros turnos que también están abiertos
}

/** Las líneas para el reparto y la pantalla: una por persona visible, con los puntos de su rol EFECTIVO. */
function lineasDe(t: Turno, puntos: RoleTipPoints[]): { lines: DraftLine[]; coberturas: Record<string, string> } {
  const pts = new Map<string, number>(puntos.map(r => [r.role, r.points]))
  const coberturas: Record<string, string> = {}
  const lines = t.personas.map((emp): DraftLine => {
    const f = t.filas[emp.id]?.local ?? null
    if (f?.covered) coberturas[emp.id] = f.covered
    return {
      employeeId: emp.id, employeeName: emp.full_name, role: emp.role, active: !!f, hours: f?.hours ?? '', propina_crc: f?.crc ?? '', propina_usd: f?.usd ?? '',
      pts_rol: pts.get(f?.covered ?? emp.role) ?? 0, pts_val: 0, take_home: 0,
    }
  })
  return { lines, coberturas }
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

const sinHoras = (f: FilaLocal | null) => !!f && !Number.isNaN(f.hours) && Number(f.hours) === 0
export const AVISO_OCULTAS = 'Hay alguien inactivo cargado en este turno que tu usuario no puede ver: pedile al encargado que lo cierre él'

/** Todo lo que frena el cierre, dicho de quién y qué hacer. La MISMA lista para el botón y para el momento de cerrar. */
function queFalta(t: Turno): string[] {
  return [
    ...t.personas.flatMap(emp => {
      const e = t.filas[emp.id], n = emp.full_name, falla = t.fallas[emp.id]
      if (e.choques.length) return [`${n}: otro aparato también la cargó, elegí cuál queda`]
      if (noSumaPropia(e.local, emp.role)) return [`${n}: tiene ${platasDe(e.local)} de propina propia y ${rolTxt(e.local!.covered ?? emp.role)} no la suma al pozo`]
      if (falla) return [`${n}: no se guardó (${falla.motivo.replace(/\.$/, '')})`]
      return sinHoras(e.local) ? [`${n}: faltan las horas`] : []
    }),
    ...(t.pozo.choques.length ? ['El pozo: otro aparato también lo cargó, elegí cuál queda'] : []),
    ...(!t.pozo.choques.length && t.fallas[POZO] ? [`El pozo: no se guardó (${t.fallas[POZO].motivo.replace(/\.$/, '')})`] : []),
    ...(t.ocultas ? [AVISO_OCULTAS] : []),
  ]
}

export function useTurnoPropinas({ profile, isManager, canOperate }: { profile: { id: string } | null; isManager: boolean; canOperate: boolean }) {
  // ── Datos base ────────────────────────────────────────────
  const [allEmployees, setAllEmployees] = useState<Employee[]>([])   // todos — para Historial/Estadísticas/Quincenal
  const [rolePoints, setRolePoints] = useState<RoleTipPoints[]>([])
  const [sessions, setSessions] = useState<TipSession[] | null>(null)   // null = todavía no se leyeron
  const employees = useMemo(() => allEmployees.filter(e => e.is_active), [allEmployees])   // activos — para el turno

  // ── El turno abierto ──────────────────────────────────────
  // `t` es el espejo al instante de `turno`: los guardados corren después del evento y tienen que leer lo último escrito.
  const [turno, setTurno] = useState<Turno | null>(null)
  const t = useRef<Turno | null>(null)
  const poner = (nuevo: Turno | null) => { t.current = nuevo; setTurno(nuevo) }
  const ponerFila = (id: string, e: EstadoFila) => { if (t.current) poner({ ...t.current, filas: { ...t.current.filas, [id]: e } }) }
  const ponerPozo = (e: EstadoPozo) => { if (t.current) poner({ ...t.current, pozo: e }) }
  const ponerFalla = (clave: string, f: Falla | null) => {
    if (!t.current || (!f && !t.current.fallas[clave])) return
    const fallas = { ...t.current.fallas }
    if (f) fallas[clave] = f; else delete fallas[clave]
    poner({ ...t.current, fallas })
  }
  const persona = (id: string) => t.current?.personas.find(e => e.id === id)

  // ── Turno nuevo ───────────────────────────────────────────
  const [fecha, setFecha] = useState(todayCR())
  const [shiftType, setShiftType] = useState<'AM' | 'PM'>('PM')
  const [tcNuevo, setTcNuevo] = useState(640)
  const [showNewSession, setShowNewSession] = useState(false)

  // ── Estado UI ─────────────────────────────────────────────
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [closing, setClosing] = useState(false)
  // Lectura: `datosListos` = alguna vez se leyó todo del servidor; `fallo` = la última lectura no salió.
  const [datosListos, setDatosListos] = useState(false)
  const [fallo, setFallo] = useState(false)
  const [falloTurnos, setFalloTurnos] = useState(false)   // la lista de turnos: no frena el turno abierto
  const [falloTC, setFalloTC] = useState(false)           // el tipo de cambio del día: solo importa al abrir un turno
  const [leyendo, setLeyendo] = useState(false)
  // Turnos que ya no están abiertos y dejaron algo sin guardar en este aparato: no se va hasta «Entendido».
  const [perdidas, setPerdidas] = useState<{ id: string; turno: string; que: string[]; olvidar: () => void }[]>([])
  // Solo para volver a montar el cuadro del pozo al elegir «lo del otro»: si mostraba algo ilegible y lo guardado es 0, React
  // no borraría lo que se ve.
  const [remonte, setRemonte] = useState(0)

  const [dueno] = useState(() => crypto.randomUUID())        // esta pestaña, para lo anotado
  const ctl = useRef({
    sueltas: null as Suelta[] | null,            // lo que dejaron anotado otras pestañas antes de abrir esta
    sinLugar: [] as { sesionId: string; t: TurnoPendiente }[],   // turnos que se fueron con algo que no se pudo ni anotar
    cadenas: new Map<string, Promise<void>>(),   // un guardado a la vez por persona (y uno para el pozo)
    tecleando: new Set<string>(),                // con algo escrito y el cursor todavía adentro: no se manda a medias
    enVuelo: 0, gen: 0, lectura: 0, releer: false, cerrando: false, creando: false, formAbierto: false, cerreYo: '',
    espera: TIEMPOS.esperaMin, timerPozo: null as ReturnType<typeof setTimeout> | null,
  })
  // Marca la última escritura local. El refetch de realtime se pausa unos segundos después → no recarga por el auto-eco.
  const lastLocalWriteRef = useRef(0)

  // ── Anotar en el aparato ──────────────────────────────────
  const piezaPara = (x: Turno, clave: string): FilaPendiente | PozoPendiente | null => {
    if (clave === POZO) {
      const mandar = pozoParaMandar(x.pozo)
      return pozoSinGuardar(x.pozo) ? { ...x.pozo, ...(Object.keys(mandar).length && { mandar }) } : null
    }
    const e = x.filas[clave], emp = x.personas.find(p => p.id === clave)
    if (!e || !filaSinGuardar(e)) return null
    const mandar = paraMandar(e, emp?.role ?? '')
    return { ...e, nombre: emp?.full_name ?? 'Una persona inactiva', ...(mandar !== undefined && { mandar }) }
  }
  const anotar = (clave: string) => {
    const x = t.current
    if (!x || !canOperate) return
    const falta = !anotarPieza(dueno, x.sesion.id, datosDe(x.sesion), clave, piezaPara(x, clave))
    if (falta !== !!x.sinCopia[clave]) poner({ ...x, sinCopia: { ...x.sinCopia, [clave]: falta } })
  }
  // Un turno anotado que ya no está abierto: se cerró, se descartó, o es de un local que este usuario no ve (eso no se toca).
  const mirarPerdidas = async (abiertos: TipSession[]) => {
    if (!canOperate) return
    const lista = [
      ...anotado().map(a => ({ ...a, id: `${a.clave}|${a.sesionId}`, olvidar: () => olvidarTurno(a.clave, a.sesionId) })),
      ...ctl.current.sinLugar.map(a => ({ ...a, id: `sin-lugar|${a.sesionId}`, olvidar: () => { ctl.current.sinLugar = ctl.current.sinLugar.filter(x => x !== a) } })),
    ].filter(a => !abiertos.some(s => s.id === a.sesionId))
    const ve = await Promise.all(lista.map(a => (a.t.local ? veLocal(a.t.local).catch(() => false) : true)))
    const mias = lista.filter((_, i) => ve[i]).map(a => ({ id: a.id, turno: a.t.turno, que: detallePendiente(a.t), olvidar: a.olvidar }))
    mias.filter(x => !x.que.length).forEach(x => x.olvidar())           // solo casillas marcadas, sin nada escrito
    setPerdidas(mias.filter(x => x.que.length))
  }
  const olvidarPerdida = (id: string) => { perdidas.find(x => x.id === id)?.olvidar(); setPerdidas(p => p.filter(x => x.id !== id)) }

  /** Deja la pantalla sin turno: nada de lo anterior puede guardarse después. */
  const soltarTurno = () => {
    if (ctl.current.timerPozo) clearTimeout(ctl.current.timerPozo)
    ctl.current.timerPozo = null
    ctl.current.tecleando.clear()
    poner(null)
  }

  // ── Mostrar lo leído ──────────────────────────────────────
  const mostrar = ({ abiertos, sesion, entradas, personas, puntos }: LecturaTurno) => {
    const previa = t.current
    if (previa && previa.sesion.id !== sesion?.id) {
      // Lo que se estaba cargando y no llegó a la base queda anotado: se dice qué, de quién y cuánto.
      Object.keys(previa.filas).forEach(anotar); anotar(POZO)
      const sin = Object.keys(t.current!.sinCopia).filter(k => t.current!.sinCopia[k])
      if (sin.length) ctl.current.sinLugar.push({ sesionId: previa.sesion.id, t: {
        ...datosDe(previa.sesion),
        filas: Object.fromEntries(sin.filter(k => k !== POZO).map(k => [k, piezaPara(previa, k) as FilaPendiente])),
        ...(sin.includes(POZO) && { pozo: piezaPara(previa, POZO) as PozoPendiente }),
      } })
      soltarTurno()
      if (previa.sesion.id !== ctl.current.cerreYo) setError(`El turno ${nombreTurno(previa.sesion)} se cerró o se descartó en otro aparato.`)
    }
    if (sesion?.id === ctl.current.cerreYo) ctl.current.cerreYo = ''
    void mirarPerdidas(abiertos)
    if (!sesion) return

    const mismo = t.current
    ctl.current.sueltas ??= canOperate ? sueltas() : null
    const tomadas = tomar(dueno, sesion.id, ctl.current.sueltas ?? [], id =>
      mismo ? !(id === POZO ? pozoSinGuardar(mismo.pozo) : !!mismo.filas[id] && filaSinGuardar(mismo.filas[id])) : !(id === POZO ? propias(dueno, sesion.id)?.pozo : propias(dueno, sesion.id)?.filas[id]))
    if (ctl.current.sueltas) ctl.current.sueltas = tomadas.quedan
    const mio = mismo ? undefined : propias(dueno, sesion.id)
    const { [POZO]: pozoTomado, ...filasTomadas } = tomadas.piezas as Record<string, FilaPendiente> & { pozo?: PozoPendiente }
    const conocidas: Record<string, EstadoFila> = { ...(mismo?.filas ?? mio?.filas), ...filasTomadas }
    const serv = new Map(entradas.map(e => [e.employee_id, filaDeEntrada(e)]))
    const conocida = (id: string): EstadoFila => conocidas[id] ?? FILA_SIN_MARCAR
    // Elegibilidad por rol (mig 048): excluir roles con recibe_propina=false, pero PRESERVAR a quien ya tiene entrada
    // en este turno, también si la inactivaron en el medio (si no, su propina quedaba afuera del reparto sin aviso).
    const adentro = new Set([...serv.keys(), ...personas.filter(e => conocida(e.id).local).map(e => e.id)])
    const visibles = eligibleRoster(personas.filter(e => e.is_active || adentro.has(e.id)), puntos, adentro)
    const ids = new Set(visibles.map(e => e.id))
    const filas: Record<string, EstadoFila> = {}, fallas: Record<string, Falla> = {}
    // También quien ya no se puede ver pero dejó algo acá sin guardar: no se suelta callado.
    const sinSoltar = Object.entries(conocidas).filter(([, e]) => filaSinGuardar(e)).map(([id]) => id)
    for (const id of new Set([...ids, ...serv.keys(), ...sinSoltar])) {
      filas[id] = fusionarFila(conocida(id), serv.get(id) ?? null)
      if (mismo?.fallas[id] && filaSinGuardar(filas[id])) fallas[id] = mismo.fallas[id]
    }
    const servPozo = pozoDeSesion(sesion)
    const pozo = fusionarPozo(pozoTomado ?? mismo?.pozo ?? mio?.pozo ?? { local: pozoLocalDe(servPozo), base: servPozo, choques: [] }, servPozo)
    if (mismo?.fallas[POZO] && pozoSinGuardar(pozo)) fallas[POZO] = mismo.fallas[POZO]
    poner({
      sesion, personas: visibles, filas, pozo, fallas, sinCopia: mismo?.sinCopia ?? {},
      ocultas: Object.keys(filas).filter(id => !ids.has(id) && (serv.has(id) || filas[id].local)).length, otros: abiertos.filter(s => s.id !== sesion.id),
    })
    setShiftType(sesion.shift_type); setFecha(sesion.session_date)
    mandarAnotado(Object.keys(tomadas.piezas))
  }
  /** Manda lo que quedó anotado y se puede mandar. Lo que la base rechazó de verdad espera a «Reintentar». */
  const mandarAnotado = (tomadas: string[]) => {
    const x = t.current, mio = x && propias(dueno, x.sesion.id)
    if (!x || !canOperate) return
    for (const id of new Set([...Object.keys(mio?.filas ?? {}), ...Object.keys(x.fallas), ...tomadas])) {
      if (x.filas[id] && !ctl.current.tecleando.has(id) && x.fallas[id]?.sola !== false) void guardarFila(id)
    }
    if ((mio?.pozo || x.fallas[POZO] || tomadas.includes(POZO)) && x.fallas[POZO]?.sola !== false) void guardarPozo()
  }

  // ── Cargar datos ──────────────────────────────────────────
  // Solo lee. Si falla algo de lo que hace falta para mostrar el turno, no se toca lo que se ve y la pantalla dice «No se
  // pudo leer». La lista de turnos y el tipo de cambio van aparte: no frenan un turno abierto.
  const leerListas = () => {
    leerTurnos().then(l => { setSessions(l); setFalloTurnos(false) }, () => setFalloTurnos(true))
    conTope(() => getCurrentRate()).then(
      // Con el formulario abierto no se pisa lo que se escribió.
      tc => { setFalloTC(false); if (!ctl.current.formAbierto) setTcNuevo(tc) },
      () => { setFalloTC(true); if (!ctl.current.formAbierto) setTcNuevo(Number.NaN) })
  }
  const loadData = async (opts?: { silent?: boolean }): Promise<void> => {
    const yo = ++ctl.current.lectura
    const gen = ctl.current.gen
    if (!opts?.silent) setLoading(true)
    setLeyendo(true)
    leerListas()
    try {
      const l = await leerTurno(t.current?.sesion.id)
      if (yo !== ctl.current.lectura) return
      // Se guardó algo mientras se leía: lo leído puede ser de antes. Se descarta y se vuelve a leer.
      if (gen !== ctl.current.gen || ctl.current.enVuelo > 0) {
        if (ctl.current.enVuelo > 0) ctl.current.releer = true
        else window.setTimeout(() => { void releerRef.current() }, 0)
        return
      }
      setAllEmployees(l.personas)
      setRolePoints(l.puntos)
      mostrar(l)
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

  // Reintento solo: mientras algo no se pudo leer o guardar por red, se relee (y al leer bien se manda lo anotado), cada vez
  // más espaciado. Al volver la señal, enseguida.
  const [intento, setIntento] = useState(0)
  const insistir = fallo || !!turno && Object.values(turno.fallas).some(f => f.sola)
  useEffect(() => {
    if (!insistir) { ctl.current.espera = TIEMPOS.esperaMin; return }
    const id = window.setTimeout(() => {
      ctl.current.espera = Math.min(ctl.current.espera * 2, TIEMPOS.esperaMax)
      void (ctl.current.cerrando ? Promise.resolve() : releerRef.current()).finally(() => setIntento(n => n + 1))
    }, ctl.current.espera)
    return () => window.clearTimeout(id)
  }, [insistir, intento])
  useEffect(() => {
    const alVolver = () => { ctl.current.espera = TIEMPOS.esperaMin; void releerRef.current() }
    window.addEventListener('online', alVolver)
    return () => window.removeEventListener('online', alVolver)
  }, [])

  // Tiempo real: si otro dispositivo abre/cierra el turno o edita entradas,
  // este recarga en silencio. pauseWhileTyping: si el cajero está escribiendo
  // en un campo, el refetch se pospone hasta que lo suelte (no se pisa nada).
  useRealtimeRefetch('rt-propinas', ['tip_sessions', 'tip_entries'],
    () => { void releerRef.current() },
    { pauseWhileTyping: true, pauseWhile: () => ctl.current.cerrando || ahoraMs() - lastLocalWriteRef.current < 3000 })

  // ── take_home/pts_val DERIVADOS (no en estado) — mata el parpadeo ─────────
  // Derivado en el render es síncrono: nunca hay un frame con «₡ —». calcTurno es no-mutante (copia su input).
  const { lines, coberturas, displayLines, totals, sinRepartir, avisosCierre, problema: problemaTurno } = useMemo(() => {
    if (!turno) return { lines: [] as DraftLine[], coberturas: {} as Record<string, string>, displayLines: [] as DraftLine[], totals: null, sinRepartir: null, avisosCierre: [], problema: null }
    const l = lineasDe(turno, rolePoints)
    return { ...l, ...repartir(l.lines, l.coberturas, turno.pozo.local, turno.sesion.exchange_rate) }
  }, [turno, rolePoints])
  const pendientes = turno ? [...queFalta(turno), ...(fallo ? ['No se pudo leer el turno: se reintenta solo'] : [])] : []

  // ── Guardar ───────────────────────────────────────────────
  /** Corre `fn` después de lo que ya haya en la cadena de `clave`: un guardado a la vez por persona. */
  const encadenar = (clave: string, fn: () => Promise<void>): Promise<void> => {
    const p = (ctl.current.cadenas.get(clave) ?? Promise.resolve()).then(fn)
    ctl.current.cadenas.set(clave, p)
    return p
  }
  /** Manda algo del turno: lo cuenta, dice si tarda y deja escrito por qué no se pudo. */
  const escribiendo = async (clave: string, sesionId: string, fn: () => Promise<void>) => {
    ctl.current.enVuelo++; ctl.current.gen++; lastLocalWriteRef.current = ahoraMs()
    const lento = window.setTimeout(() => ponerFalla(clave, { motivo: 'el servidor está tardando.', sola: true }), TIEMPOS.lento)
    try { await fn() } catch (e) {
      if (t.current?.sesion.id === sesionId) ponerFalla(clave, { motivo: motivoEnEspanol(e), sola: esPasajero(e) })
    } finally {
      window.clearTimeout(lento)
      ctl.current.enVuelo--; ctl.current.gen++; lastLocalWriteRef.current = ahoraMs()
      // Quedó algo de otra pestaña esperando a que esto terminara: se toma en la próxima lectura.
      const esperan = !!t.current && !Object.keys(t.current.fallas).length && !!ctl.current.sueltas?.some(x => x.sesionId === sesionId)
      if (ctl.current.enVuelo === 0 && (ctl.current.releer || esperan)) { ctl.current.releer = false; window.setTimeout(() => { void releerRef.current() }, 0) }
    }
  }

  /** Guarda a una persona si cambió algo. Lo que choca se pregunta; lo demás se manda igual. */
  const guardarFila = (id: string) => encadenar(id, async () => {
    const s = t.current?.sesion
    if (!s || !t.current?.filas[id]) return
    ctl.current.tecleando.delete(id)
    ponerFila(id, limpiarFila(t.current.filas[id]))
    anotar(id)
    const rol = persona(id)?.role ?? ''
    if (paraMandar(t.current.filas[id], rol) === undefined) { ponerFalla(id, null); return }
    await escribiendo(id, s.id, async () => {
      // Más de una vuelta solo si chocó un cuadro y quedaron otros por mandar.
      for (let vuelta = 0; vuelta < 3; vuelta++) {
        const antes = t.current!.filas[id].base, ahora = paraMandar(t.current!.filas[id], rol)
        if (ahora === undefined) break
        const r = await aplicarFila({ session_id: s.id, employee_id: id, antes, ahora })
        if (t.current?.sesion.id !== s.id) return
        if (r.estado === 'cerrado') { ctl.current.releer = true; return }
        // Lo que se escribió mientras se guardaba se conserva: queda para el próximo guardado.
        const e = t.current.filas[id]
        ponerFila(id, fusionarFila(r.estado === 'guardado' ? { ...e, base: ahora } : e, r.fila))
        anotar(id)
        if (r.estado === 'guardado') break
      }
      ponerFalla(id, null)
    })
  })

  /** Guarda del pozo solo los cuadros que cambiaron. Uno negativo o ilegible no se manda (el cierre muestra el motivo). */
  const guardarPozo = () => {
    if (ctl.current.timerPozo) { clearTimeout(ctl.current.timerPozo); ctl.current.timerPozo = null }
    return encadenar(POZO, async () => {
      const s = t.current?.sesion
      if (!s || !t.current) return
      ponerPozo(limpiarPozo(t.current.pozo))
      anotar(POZO)
      if (!Object.keys(pozoParaMandar(t.current.pozo)).length) { ponerFalla(POZO, null); return }
      await escribiendo(POZO, s.id, async () => {
        for (let vuelta = 0; vuelta < 3; vuelta++) {
          const antes = t.current!.pozo.base, cambios = pozoParaMandar(t.current!.pozo)
          if (!Object.keys(cambios).length) break
          const r = await aplicarPozo(s.id, antes, cambios)
          if (t.current?.sesion.id !== s.id) return
          if (r.estado === 'cerrado') { ctl.current.releer = true; return }
          const e = t.current.pozo
          ponerPozo(fusionarPozo(r.estado === 'guardado' ? { ...e, base: { ...antes, ...cambios } } : e, r.pozo))
          anotar(POZO)
          if (r.estado === 'guardado') break
        }
        ponerFalla(POZO, null)
      })
    })
  }

  const cambiarPozo = (campo: keyof PozoLocal, el: HTMLInputElement) => {
    if (!canOperate || !t.current || ctl.current.cerrando) return
    const valor = esIlegible(el) ? Number.NaN : el.value === '' ? '' : parseFloat(el.value) || 0
    ponerPozo({ ...t.current.pozo, local: { ...t.current.pozo.local, [campo]: valor } })
    if (ctl.current.timerPozo) clearTimeout(ctl.current.timerPozo)
    ctl.current.timerPozo = setTimeout(() => { void guardarPozo() }, 800)
  }

  // Dos aparatos con el mismo cuadro: quien está cargando elige cuál queda. Ningún otro cuadro cambia.
  const resolverFila = (id: string, k: ChoqueFila, mio: boolean) => {
    if (!t.current?.filas[id] || !canOperate || ctl.current.cerrando) return
    ponerFila(id, elegirFila(t.current.filas[id], k, mio))
    void guardarFila(id)
  }
  const resolverPozo = (k: keyof PozoTurno, mio: boolean) => {
    if (!t.current || !canOperate || ctl.current.cerrando) return
    ponerPozo(elegirPozo(t.current.pozo, k, mio))
    if (!mio) setRemonte(n => n + 1)
    void guardarPozo()
  }

  /** Manda lo que falte y dice si TODO quedó en la base. */
  const guardarTodo = async (): Promise<boolean> => {
    const sinGuardar = () => Object.entries(t.current?.filas ?? {}).filter(([, e]) => filaSinGuardar(e)).map(([id]) => id)
    await Promise.all([guardarPozo(), ...sinGuardar().map(guardarFila)])
    await Promise.all(ctl.current.cadenas.values())
    return !!t.current && !sinGuardar().length && !pozoSinGuardar(t.current.pozo)
  }

  /**
   * Relee el turno del servidor y confirma que es exactamente el que esta pantalla conoce. Si otro aparato guardó algo
   * que acá no se vio, trae lo nuevo y lanza el aviso: ni se cierra ni se descarta con números viejos.
   */
  const confirmarConLaBase = async (s: TipSession): Promise<TipEntry[]> => {
    const [abiertos, entries] = await Promise.all([leerAbiertos(), leerEntradas(s.id)])
    const hoy = abiertos.find(x => x.id === s.id), x = t.current
    const serv = new Map(entries.map(e => [e.employee_id, filaDeEntrada(e)]))
    if (!hoy || !x || !igualPozo(pozoDeSesion(hoy), x.pozo.base)
      || [...new Set([...serv.keys(), ...Object.keys(x.filas)])].some(id => !igualFila(serv.get(id) ?? null, x.filas[id]?.base ?? null))) {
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
    const tcMalo = validarTipoCambio(tcNuevo)
    if (tcMalo) { setError(tcMalo); return }
    ctl.current.creando = true
    try {
      // Con lo que hay AHORA en la base, no con la lista de cuando se abrió la pantalla: otro aparato pudo abrirlo recién.
      const [abiertos, todas] = await Promise.all([leerAbiertos(), leerTurnos()])
      if (abiertos.length) {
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
      const session = await conTope(() => createTipSession({
        session_date:  fecha,
        shift_type:    shiftType,
        exchange_rate: tcNuevo,
        opened_by:     profile.id,
      }))
      // Guard: si por algún motivo el turno no volvió con id, NO seguimos.
      // Cargar líneas sin un turno persistido haría que cada entrada se guarde
      // con session_id nulo → viola la restricción NOT NULL de tip_entries.
      if (!session?.id) {
        setError('No se pudo crear el turno (sin id). Recargá la app y reintentá.')
        return
      }
      setShowNewSession(false)
      mostrar({ abiertos: [session], sesion: session, entradas: [], personas: allEmployees, puntos: rolePoints })
    } catch (e) {
      setError(`No se abrió el turno: ${motivoEnEspanol(e)}`)
    } finally {
      ctl.current.creando = false
    }
  }

  // ── Volver al selector (descartar el turno recién abierto) ──────
  const handleDiscardSession = async () => {
    const x = t.current
    if (!x || !canOperate || ctl.current.cerrando) return
    if (x.ocultas) { setError(`No se descartó el turno. ${AVISO_OCULTAS} o que lo descarte.`); return }
    const hasData = Object.values(x.filas).some(e => e.local)
    const msg = hasData
      ? '¿Volver a elegir fecha/turno? Se DESCARTA este turno y lo que cargaste (no se guarda).'
      : '¿Volver a elegir fecha/turno? Se descarta este turno vacío.'
    if (!window.confirm(msg)) return
    ctl.current.cerrando = true; setError(null)
    try {
      await Promise.all(ctl.current.cadenas.values())
      await confirmarConLaBase(x.sesion)      // si otro aparato cargó algo que acá no se vio, no se borra
      await descartarTurno(x.sesion.id)
      olvidarPropias(dueno, x.sesion.id)
      soltarTurno()
      setShowNewSession(true)
      await loadData()
    } catch (e) {
      setError(e instanceof AvisoTurno ? `No se descartó el turno. ${e.message}` : `No se descartó el turno: ${motivoEnEspanol(e)}`)
    } finally {
      ctl.current.cerrando = false
    }
  }

  // ── Editar a una persona ──────────────────────────────────
  const editar = (id: string, local: FilaLocal | null) => { if (t.current?.filas[id]) ponerFila(id, editarFila(t.current.filas[id], local)) }
  const puedoEditar = (id: string) => !!t.current?.filas[id] && canOperate && !ctl.current.cerrando

  const toggleLine = (id: string, checked: boolean) => {
    if (!puedoEditar(id)) return
    const { sesion, filas } = t.current!
    // Horas propuestas. En PM, sala no tiene: quedan VACÍAS (nunca 0) y la persona se guarda cuando se cargan.
    const h = sesion.shift_type === 'AM' ? 5 : NO_PROPINA_ROLES.includes(persona(id)!.role) ? 8 : ''
    // Volver a marcar a quien la base todavía tiene: vuelve como estaba.
    editar(id, !checked ? null : filas[id].base ?? { hours: h, crc: '', usd: '', covered: null })
    void guardarFila(id)
  }

  // `ilegible`: el cuadro muestra algo que el navegador no lee como número (validarTurno.ts) → NaN, no ''.
  const escribir = (id: string, campo: 'hours' | 'crc' | 'usd', val: string, ilegible: boolean) => {
    const f = t.current?.filas[id]?.local
    if (!f || !puedoEditar(id)) return
    ctl.current.tecleando.add(id)
    editar(id, { ...f, [campo]: ilegible ? Number.NaN : val === '' ? '' : parseFloat(val) || '' })
  }
  const handleHoursChange = (id: string, val: string, ilegible = false) => escribir(id, 'hours', val, ilegible)
  const handlePropinaChange = (id: string, field: 'propina_crc' | 'propina_usd', val: string, ilegible = false) =>
    escribir(id, field === 'propina_crc' ? 'crc' : 'usd', val, ilegible)

  // ── Coberturas ────────────────────────────────────────────
  // Assign a cobertura: employee works in a different role this shift
  const addCobertura = (empId: string, coveredRole: string) => {
    if (!empId || !coveredRole || !puedoEditar(empId)) return
    editar(empId, { hours: t.current!.sesion.shift_type === 'AM' ? 5 : 8, crc: '', usd: '', covered: coveredRole })
    void guardarFila(empId)   // al toque: que la cobertura sobreviva una recarga
  }
  const removeCobertura = (empId: string) => {
    if (!puedoEditar(empId)) return
    editar(empId, null)
    void guardarFila(empId)
  }

  // ── Eliminar sesión (desde el historial) ──────────────────
  const handleDeleteSession = async (session: TipSession) => {
    if (!isManager) return
    if (!window.confirm(`¿Estás seguro de eliminar el turno ${session.session_date} ${shiftLabel(session.shift_type)}?\n\nSe borra la sesión y todas sus propinas. No se puede deshacer.`)) return
    setError(null)
    try {
      await conTope(() => deleteTipSession(session.id))
      await loadData()
    } catch (e) {
      setError(`No se eliminó el turno: ${motivoEnEspanol(e)}`)
    }
  }

  // ── Cerrar turno ──────────────────────────────────────────
  const handleCloseSession = async () => {
    if (!t.current || !profile || !canOperate || ctl.current.cerrando) return
    const s = t.current.sesion
    ctl.current.cerrando = true
    setClosing(true); setError(null)
    let pidiendo = false   // ya se mandó el cierre: si falla la red, no se sabe si entró
    try {
      // 1. Todo lo que se ve tiene que estar en la base. Con algo pendiente, en choque o fallido no se cierra.
      const todo = await guardarTodo()
      if (!t.current) return                                   // lo cerraron en otro aparato mientras se guardaba: ya se dijo
      const falta = queFalta(t.current)
      if (falta.length) throw new AvisoTurno(`${falta[0]}.`)
      if (!todo) throw new AvisoTurno('Hay algo sin guardar: mirá los avisos en la lista.')
      // 2. El reparto, sobre lo que quedó guardado (no sobre lo que se veía antes de guardar).
      const { filas, pozo } = t.current, p = pozo.local, tc = s.exchange_rate
      const l = lineasDe(t.current, rolePoints), r = repartir(l.lines, l.coberturas, p, tc)
      const workedLines = r.displayLines.filter(x => x.active)
      if (!workedLines.length) throw new AvisoTurno('Marcá quién trabajó primero.')
      if (r.problema) throw new AvisoTurno(r.problema)
      if (r.avisosCierre.length) throw new AvisoTurno(r.avisosCierre[0].texto)
      // 3 números que reconcilian: Total asignado = Efectivo ya en mano + Electrónico a entregar.
      const totalAsignado = Math.round(workedLines.reduce((a, x) => a + x.take_home, 0))
      const efectivoEquipo = Math.round(
        (Number(p.efectivoCRC) || 0) + (Number(p.efectivoUSD) || 0) * tc + (Number(p.barraCRC) || 0)
      )
      const electronico = Math.round(
        workedLines.reduce((a, x) => a + (Number(x.propina_crc) || 0) + (Number(x.propina_usd) || 0) * tc, 0)
        + (Number(p.barraElecCRC) || 0)
      )
      const ok = window.confirm(
        `¿Cerrar turno y guardar payouts?\n\n` +
        `Empleados: ${workedLines.length}\n` +
        `Total asignado: ${formatCRC(totalAsignado)}\n` +
        `  · Efectivo ya en mano del equipo: ${formatCRC(efectivoEquipo)}\n` +
        `  · Electrónico a entregar por el encargado: ${formatCRC(electronico)}\n\n` +
        `El efectivo se lo queda el equipo. Solo el electrónico genera "Propinas por pagar" en Caja.\n\n` +
        `Esta acción no se puede deshacer.`
      )
      if (!ok) return
      // 3. Lo confirmado tiene que ser lo que hay en la base en este momento.
      const entries = await confirmarConLaBase(s)

      // El payout de cada persona, una por una de las que hay en la base (ya se confirmó que son las mismas que se ven).
      const linea = new Map(workedLines.map(x => [x.employeeId, x]))
      const pagos = entries.map(e => {
        const x = linea.get(e.employee_id)!
        return { id: e.id, vista: filas[e.employee_id].base!, points: x.pts_val, payout_crc: Math.round(x.take_home) }
      })
      // El TOTAL REAL del pool (SAGRADO: totals.totalPool = calcTurno con cobertura aplicada = efectivo +
      // propinaSala(covered_role) + barra ef+elec) queda guardado: Historial lo muestra sin recomputar (mig 051).
      pidiendo = true
      const cerro = await cerrarTurno(s.id, pozo.base, r.totals.totalPool, pagos, profile.id)
      pidiendo = false
      if (!cerro) { await releerRef.current(); throw new AvisoTurno('Otro aparato acaba de cambiar este turno. Revisá los números y volvé a intentar.') }

      // BUG C: cerrar Propinas YA NO crea el egreso en Caja automáticamente.
      // En Caja aparece como "Propinas por pagar"; el cajero lo paga (ahora) o lo
      // deja pendiente (como un proveedor). Ver CashTurno → "Propinas por pagar".
      soltarTurno()
      await loadData()
    } catch (e) {
      if (pidiendo && esPasajero(e)) {
        ctl.current.cerreYo = s.id                             // si resulta que entró, no fue «otro aparato»
        setError(`No se pudo confirmar el cierre: ${motivoEnEspanol(e)} Si el turno sigue acá abajo, volvé a cerrarlo; si no está, quedó cerrado.`)
        void releerRef.current()
      } else setError(e instanceof AvisoTurno ? `No se cerró el turno. ${e.message}` : `No se cerró el turno: ${motivoEnEspanol(e)}`)
    } finally {
      ctl.current.cerrando = false
      setClosing(false)
    }
  }

  return {
    employees, allEmployees, rolePoints, sessions, openSession: turno?.sesion ?? null, fecha, setFecha, shiftType, setShiftType,
    tcNuevo, setTcNuevo, falloTC, falloTurnos, otrosAbiertos: turno?.otros ?? [], perdidas, olvidarPerdida,
    pozo: turno?.pozo ?? null, filas: turno?.filas ?? {}, fallas: turno?.fallas ?? {}, sinCopia: turno?.sinCopia ?? {}, ocultas: turno?.ocultas ?? 0, remonte,
    lines, coberturas, displayLines, totals, sinRepartir, avisosCierre, problemaTurno,
    loading, error, setError, showNewSession, setShowNewSession, closing,
    datosListos, fallo, leyendo, loadData, pendientes,
    guardarFila, guardarPozo, cambiarPozo, resolverFila, resolverPozo,
    handleCreateSession, handleDiscardSession, handleDeleteSession, handleCloseSession,
    toggleLine, handleHoursChange, handlePropinaChange, addCobertura, removeCobertura,
  }
}
