/**
 * MiRendimiento — "La casa del empleado" (TEMA CLARO, espeja Caja)
 * Ruta /mi-rendimiento — roles: salonero, barman, barback, runner, cocina, manager (solo lo suyo) y
 * owner (además «Ver como» a otro empleado, solo lectura — ver MiRendimientoWrap).
 *
 * Hub personal donde el empleado ve su rendimiento y sus propinas:
 *   Mi evolución — él contra sí mismo: semana y mes a la fecha vs el período anterior, 12 semanas (MiEvolucion)
 *   Resumen      — KPIs ricos del período (vs general y vs meta) y «Mis tapas» (A-001: N5–N7, mig 255)
 *   Por día      — promedios por día de la semana + gráfico + yo-vs-resto
 *   Productos    — top General / Comidas / Bebidas (toggle ₡ / uds)
 *   Semana       — semanas calendario (actual + 4 previas)
 *   Propinas     — historial mensual + ICP + benchmark del equipo (Q1/Q2)
 *   Competencias — mis competencias activas
 *
 * Un FILTRO DE PERÍODO GLOBAL (Hoy · Esta semana · Este mes · Rango) gobierna
 * las sub-vistas de ventas. Propinas tiene su propio selector de mes.
 * Solo lectura (sagrados intactos). Desde la 191 el personal lee SOLO sus facturas: las comparaciones con el
 * equipo (ranking, «vs general», «Yo vs restaurante», ICP del equipo, competencias) le llegan ya agregadas de la
 * base (mig 194, `useEquipoAgregado`), sin filas ni montos de otras personas. Gerencia y «Ver como» siguen
 * comparando con los datos que ya leen.
 */
import MiQrDescuento from '../../pages/cuenta/MiQrDescuento'
import { useState, useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import type { DiasMap, ProductMap, Meta, Comp } from '../../shared/types/ventas'
import type { Employee } from '../../shared/types/database'
import type { AttendanceRow } from '../../shared/api/tips'
import {
  aggSalonero, aggGeneral, allSaloneros, allDates,
  fi, getMeta, topProds, dowLabel,
} from './ventasUtils'
import {
  resolvePeriod, datesInPeriod, dowBreakdown, bestDowIndex,
  icpVsTeam, icpEquipoDelMes, sumElectronicTips, shiftMonth, monthLabelLong, lastWorkedDate,
  dailyPromPaxSeries, movingAverage, ROLES_CON_EQUIPO, rankingVentaPorPersona, diasEntre,
  type PeriodKind, type RankingPeriodo,
} from './miRendimientoUtils'
import { umbralMuestraChica } from './equipoV2'
import MiEvolucion from './MiEvolucion'
import MisTapas from './MisTapas'
import {
  calificar, minimosDe, participa, rankingCompetencia, textoMiEstado, textoMinimos, textoNoCalifica, textoUnidades, tieneMinimos,
  ventasDesdeElInicio,
} from './competenciaCalificacion'
import { useEquipoAgregado, useMisCompetencias } from './useEquipoAgregado'
import { textoMotivoEquipo, textoMuestraChica } from './equipoTextos'
import type { MiCompetencia } from '../../shared/api/rendimientoEquipo'
import { ErrorLectura } from '../../shared/ui/estandar'
import { todayCR } from '../../shared/utils'
import { ROLE_LABELS } from '../../shared/constants'
import { claveDeEmpleado, nombresDeEmpleados } from '../../shared/ndf/personasNdf'

interface Props {
  dias:       DiasMap
  pm:         ProductMap
  metas?:     Meta
  comps?:     Comp[]
  employee:   Employee | null    // empleado vinculado (para propinas)
  attendance: AttendanceRow[]     // TODAS las filas (para benchmark del equipo)
  noLink:     boolean             // perfil sin empleado vinculado
  /**
   * El OWNER está mirando a OTRO empleado («Ver como», solo lectura). Cambia de quién es la vista:
   * nombre, rol y vínculo salen de `employee`, no del perfil logueado, y se apaga la heurística que
   * adivina el nombre de ventas por el perfil (adivinaría el del owner). Sin esto, todo igual que antes.
   */
  verComo?:   boolean
  /** Se eligió a otra persona y todavía no llegó lo suyo: no se pinta nada (el «Cargando…» lo pone quien carga). */
  cargando?: boolean
  /** Falló la lectura de la ficha o de las propinas (no es «sin vínculo»): se dice y se ofrece «Reintentar». */
  lecturaFallida?: LecturaFallida | null
}

interface LecturaFallida { onReintentar: () => void; reintentando: boolean }

type Tab = 'evolucion' | 'resumen' | 'dia' | 'productos' | 'semana' | 'propinas' | 'competencias' | 'miqr'

const DOW_ORDER = [1, 2, 3, 4, 5, 6, 0]  // Lun … Dom
const MONTHS_SHORT = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic']

// Colores Caja: verde/dorado/rojo según % de meta
function metaCol(ratio: number): string {
  if (!isFinite(ratio) || ratio <= 0) return 'var(--c-gris)'
  if (ratio >= 1)    return 'var(--c-musgo)'
  if (ratio >= 0.85) return 'var(--c-oro-texto)'
  return 'var(--c-laca)'
}

const PERIODS: { id: PeriodKind; label: string }[] = [
  { id: 'hoy',    label: 'Hoy' },
  { id: 'semana', label: 'Esta semana' },
  { id: 'mes',    label: 'Este mes' },
  { id: 'rango',  label: 'Rango' },
]

export default function MiRendimiento({ dias, pm, metas, comps = [], employee, attendance, noLink, verComo = false, lecturaFallida = null, cargando = false }: Props) {
  const { profile: perfilLogueado } = useAuth()
  // De quién es la vista: el perfil logueado, o el empleado que el owner eligió en «Ver como».
  const profile = useMemo(
    () => verComo
      ? (employee ? { role: employee.role, full_name: employee.full_name } : null)
      : perfilLogueado,
    [verComo, employee, perfilLogueado],
  )
  const navigate    = useNavigate()
  const [params]    = useSearchParams()
  // Mig 191: el personal (no gerencia) recibe del PoS SOLO sus propias facturas. Lo que compara contra el equipo
  // (general, ranking, «resto», ICP del equipo, competencias) no se puede sacar de ahí: le llega ya agregado de la
  // base (mig 194). Gerencia y el owner en «Ver como» comparan con los datos que leen (todo el equipo).
  // Mig 261 (decisión del dueño 12-dic): la vista del PERSONAL no muestra ningún monto total de venta, solo promedios.
  // Es la de quien se mira: el perfil logueado, o el empleado elegido en «Ver como» (el owner ve lo mismo que esa persona).
  const vistaPersonal = !ROLES_CON_EQUIPO.includes((verComo ? employee?.role : perfilLogueado?.role) ?? '')
  // H3 (261): «Ver como» a alguien del personal = EXACTAMENTE su vista: las comparaciones salen de la base con SU id
  // (`p_empleado`), no de los datos del owner. «Ver como» a gerencia sigue comparando con los datos que lee el owner.
  const conEquipo = verComo ? !vistaPersonal : ROLES_CON_EQUIPO.includes(perfilLogueado?.role ?? '')
  const delServidor = !conEquipo
  const empleadoVerComo = verComo && vistaPersonal ? employee?.id ?? null : null
  const today       = todayCR()

  const allSals = useMemo(() => allSaloneros(dias), [dias])
  const dates   = useMemo(() => allDates(dias), [dias])

  // ── Match nombre ↔ empleado (heurístico ACTUAL, sin cambios) ──
  // Con la ficha caída no se adivina: el primer nombre puede ser el de otra persona.
  const fichaCaida = !!lecturaFallida && !employee
  const inferredName = useMemo(() => {
    if (verComo || fichaCaida || !profile?.full_name) return null
    const firstName = profile.full_name.split(' ')[0].toUpperCase()
    const exact = allSals.find(n => n.toUpperCase() === profile.full_name!.toUpperCase())
    if (exact) return exact
    return allSals.find(n => n.toUpperCase().startsWith(firstName)) ?? null
  }, [verComo, fichaCaida, profile, allSals])

  // Vínculo explícito: primero `pos_login` con la regla de nombre del ranking (ventas del PoS), y si
  // esa clave no está en los datos, `pos_name` (Admin → Empleados; es el vínculo del modo Excel).
  // Fallback null-safe: sin vínculo → heurística actual; si tampoco matchea → '' (arranca en Propinas).
  const linkedName = useMemo(
    () => claveDeEmpleado(employee, nombresDeEmpleados(employee ? [employee] : []), allSals),
    [employee, allSals],
  )
  const activeName = linkedName ?? inferredName ?? ''

  // Rol sin venta individual (cocina/runner/barback) → arranca en Propinas.
  const isTipsFirst = !activeName || ['cocina', 'runner', 'barback'].includes(profile?.role ?? '')
  const urlTab = params.get('tab') as Tab | null
  const [tab, setTab] = useState<Tab>(
    urlTab ?? (isTipsFirst ? 'propinas' : 'evolucion'),
  )

  // ── Período global ───────────────────────────────────────────
  const [periodKind, setPeriodKind] = useState<PeriodKind>('mes')
  const [rangeFrom, setRangeFrom]   = useState<string>('')
  const [rangeTo, setRangeTo]       = useState<string>('')
  const rawPeriod = useMemo(
    () => resolvePeriod(periodKind, today, { from: rangeFrom, to: rangeTo }),
    [periodKind, today, rangeFrom, rangeTo],
  )
  // "Hoy" sin turno cargado hoy → caer al ÚLTIMO día trabajado (con su fecha), para
  // que "Hoy" siga siendo útil. Null-safe: si nunca trabajó, se queda con Hoy (empty-state
  // actual). Gobierna Resumen / Por día / Productos (todo lo atado a periodDates).
  const { period, periodDates } = useMemo(() => {
    const base = datesInPeriod(dates, rawPeriod)
    if (periodKind === 'hoy' && activeName &&
        aggSalonero(activeName, [today], dias, pm).days === 0) {
      const last = lastWorkedDate(activeName, dates, dias, pm, today)
      if (last) {
        return {
          period: { ...rawPeriod, label: `Último día · ${last.slice(8, 10)}/${last.slice(5, 7)}` },
          periodDates: [last],
        }
      }
    }
    return { period: rawPeriod, periodDates: base }
  }, [rawPeriod, periodKind, activeName, today, dias, pm, dates])

  // ── El equipo agregado (mig 194), solo para el personal ──────
  const desdeP = periodDates.length ? periodDates.reduce((a, b) => (a < b ? a : b)) : ''
  const hastaP = periodDates.length ? periodDates.reduce((a, b) => (a > b ? a : b)) : ''
  const equipoPeriodo = useEquipoAgregado(delServidor && !!activeName, desdeP, hastaP, empleadoVerComo)

  // ── Agregados de ventas del período ──────────────────────────
  const myAgg  = useMemo(
    () => (activeName ? aggSalonero(activeName, periodDates, dias, pm) : null),
    [activeName, periodDates, dias, pm],
  )
  const genAgg = useMemo(() => aggGeneral(periodDates, dias, pm), [periodDates, dias, pm])

  // Ranking del período por VENTA POR PERSONA (mig 261, decisión del dueño 12-dic; antes, por venta total). Entran solo
  // quienes llegan a la muestra mínima de personas de «Equipo» (`umbralMuestraChica`: 30, no más de 10 por día del
  // período). Si yo no llego, sin posición y con el aviso. Es una POSICIÓN: no expone montos.
  const muestraMin = umbralMuestraChica(desdeP && hastaP ? diasEntre(desdeP, hastaP) : 1)
  const dayRank = useMemo<RankingPeriodo | null>(() => {
    if (delServidor) {
      const d = equipoPeriodo.datos
      const r = d?.ranking
      if (r) return { pos: r.posicion, of: r.de, muestraMin: r.muestra_min ?? muestraMin }
      return d?.ranking_motivo === 'muestra_chica' ? { pos: null, of: null, muestraMin: d.muestra_min ?? muestraMin } : null
    }
    if (!activeName || periodDates.length === 0) return null
    return rankingVentaPorPersona(activeName, allSals.map(n => aggSalonero(n, periodDates, dias, pm)), muestraMin)
  }, [delServidor, equipoPeriodo.datos, activeName, periodDates, allSals, dias, pm, muestraMin])

  // La referencia de «vs general»: la del restaurante, calculada acá (gerencia) o la que devuelve la 194 (personal).
  const refGeneral = useMemo<RefGeneral | null>(() => {
    if (!delServidor) {
      return { promPax: genAgg.promPax, pax: genAgg.pax, comidaPax: genAgg.pax > 0 ? genAgg.iCom / genAgg.pax : 0,
               bebPax: genAgg.bebPax, promTicket: genAgg.promTicket }
    }
    const g = equipoPeriodo.datos?.general
    if (!g) return null
    // Personal: solo proporciones del local (sin PAX total ni plata; decisión del dueño 18-nov, opción C).
    return { promPax: g.prom_pax ?? 0, comidaPax: g.comida_pax ?? 0, bebPax: g.beb_pax ?? 0, promTicket: g.prom_ticket ?? 0 }
  }, [delServidor, genAgg, equipoPeriodo.datos])
  const avisoPeriodo = delServidor ? (equipoPeriodo.cargando ? 'Cargando la comparación con el equipo…' : textoMotivoEquipo(equipoPeriodo.datos)) : null

  // ── Por día de la semana ─────────────────────────────────────
  const dowRows = useMemo(
    () => dowBreakdown(activeName, periodDates, dias, pm),
    [activeName, periodDates, dias, pm],
  )
  const bestDow = useMemo(() => bestDowIndex(dowRows), [dowRows])
  const maxDowProm = Math.max(1, ...dowRows.map(r => r.mine.promPax))

  // ── Semana calendario (actual + 4 previas) ───────────────────
  const weekData = useMemo(() => {
    if (!activeName) return []
    const weeks: Array<{ label: string; promPax: number; bebPax: number; comidaPax: number; paxPerDay: number; pax: number; days: number }> = []
    const now = new Date(today + 'T12:00:00')
    const dow = now.getDay()
    const monday = new Date(now); monday.setDate(monday.getDate() - (dow === 0 ? 6 : dow - 1))
    for (let w = 0; w < 5; w++) {
      const from = new Date(monday); from.setDate(from.getDate() - w * 7)
      const to   = new Date(from);   to.setDate(to.getDate() + 6)
      const fromStr = from.toISOString().slice(0, 10)
      const toStr   = to.toISOString().slice(0, 10)
      const wDates  = dates.filter(d => d >= fromStr && d <= toStr)
      const agg     = aggSalonero(activeName, wDates, dias, pm)
      if (w === 0 || agg.days > 0) {
        const label = w === 0 ? 'Esta semana' : w === 1 ? 'Semana pasada' : `Hace ${w} sem`
        weeks.push({
          label,
          promPax:   agg.promPax,
          bebPax:    agg.bebPax,
          comidaPax: agg.pax > 0 ? agg.iCom / agg.pax : 0,
          paxPerDay: agg.days > 0 ? agg.pax / agg.days : 0,
          pax:       agg.pax,
          days:      agg.days,
        })
      }
    }
    return weeks
  }, [activeName, dates, dias, pm, today])

  // Serie diaria de Prom/PAX (primer día trabajado → hoy) para el gráfico de línea de Semana.
  const promPaxSeries = useMemo(
    () => dailyPromPaxSeries(activeName, dates, dias, pm, today),
    [activeName, dates, dias, pm, today],
  )

  // ── Propinas: mes seleccionado + agregados ───────────────────
  const myAttendance = useMemo(
    () => attendance.filter(r => employee && r.employee_id === employee.id),
    [attendance, employee],
  )
  const [selMonth, setSelMonth] = useState<string>(today.slice(0, 7))
  const finMes = (() => { const [y, m] = selMonth.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) })()
  const equipoICP = useEquipoAgregado(delServidor && !!activeName, `${selMonth}-01`, finMes < today ? finMes : today, empleadoVerComo)

  // Agrupar mis propinas por mes (Q1/Q2) — misma lógica que Mis Propinas
  const byMonth = useMemo(() => {
    const acc: Record<string, { q1Days: number; q1Hours: number; q1Earn: number; q2Days: number; q2Hours: number; q2Earn: number }> = {}
    for (const r of myAttendance) {
      const ym  = r.session_date.slice(0, 7)
      const day = Number(r.session_date.slice(8, 10))
      if (!acc[ym]) acc[ym] = { q1Days: 0, q1Hours: 0, q1Earn: 0, q2Days: 0, q2Hours: 0, q2Earn: 0 }
      const e = acc[ym]
      if (day <= 15) { e.q1Days++; e.q1Hours += r.hours_worked; e.q1Earn += r.payout_crc ?? 0 }
      else           { e.q2Days++; e.q2Hours += r.hours_worked; e.q2Earn += r.payout_crc ?? 0 }
    }
    return acc
  }, [myAttendance])

  const monthsWithData = useMemo(
    () => Object.keys(byMonth).sort((a, b) => b.localeCompare(a)),
    [byMonth],
  )

  // ICP ELECTRÓNICO del mes: propina electrónica GENERADA / ventas × 100 + benchmark equipo.
  // Numerador = tip_amount_crc + tip_amount_usd×TC (lo que el empleado registra), NO payout_crc.
  const icp = useMemo(() => {
    const monthDates = dates.filter(d => d.startsWith(selMonth))
    const myVentas   = activeName ? aggSalonero(activeName, monthDates, dias, pm).total : 0
    const myGen      = sumElectronicTips(myAttendance.filter(r => r.session_date.startsWith(selMonth)))
    const equipo     = icpEquipoDelMes(attendance.filter(r => r.session_date.startsWith(selMonth)), monthDates, dias, pm)
    const teamGen    = equipo.gen
    const teamVentas = equipo.ventas
    const res = icpVsTeam(myGen, myVentas, teamGen, teamVentas)
    if (delServidor) {
      // Personal: el ICP del equipo viene de la base (194); el suyo, de sus facturas y sus propinas.
      const t = equipoICP.datos?.icp_equipo ?? null
      return { ...res, team: t ?? 0, diff: t === null ? 0 : res.mine - t, teamDisponible: t !== null, myGen, myVentas, teamGen: 0, teamVentas: 0 }
    }
    return { ...res, teamDisponible: true, myGen, myVentas, teamGen, teamVentas }
  }, [selMonth, dates, activeName, dias, pm, myAttendance, attendance, delServidor, equipoICP.datos])
  const avisoICP = delServidor && !icp.teamDisponible
    ? (equipoICP.cargando ? 'Cargando el ICP del equipo…' : textoMotivoEquipo(equipoICP.datos)) : null

  // Competencias: el personal recibe su lugar de la base (194), con el nombre y los puntos del líder (decisiones A y B, 18-nov); del resto, nada.
  const idsComps = useMemo(() => comps.filter(c => participa(c, activeName)).map(c => c.id), [comps, activeName])
  const misComps = useMisCompetencias(delServidor && !!activeName, idsComps, empleadoVerComo)

  // Totales de propinas (12m)
  const totalEarned = myAttendance.reduce((s, r) => s + (r.payout_crc ?? 0), 0)
  const totalHours  = myAttendance.reduce((s, r) => s + r.hours_worked, 0)
  const totalShifts = myAttendance.length
  const curEarn     = myAttendance.filter(r => r.session_date.startsWith(today.slice(0, 7))).reduce((s, r) => s + (r.payout_crc ?? 0), 0)

  if (cargando) return null

  // ── No se pudo leer la ficha: sin saber quién es, no se muestran ventas de nadie ─
  if (fichaCaida) {
    return (
      <div className="tips-module">
        <Header profile={profile} name={activeName} navigate={navigate} />
        <div className="cd-content"><SinPropinas {...lecturaFallida} /></div>
      </div>
    )
  }

  // ── Estado vacío total: sin ventas y sin propinas ────────────
  if (allSals.length === 0 && !employee && noLink) {
    return (
      <div className="tips-module">
        <Header profile={profile} name={activeName} navigate={navigate} />
        <div className="cd-content">
          <div className="mr-empty">
            <div className="mr-empty-icon">🔗</div>
            <div className="mr-empty-title">Perfil no vinculado</div>
            <div className="mr-empty-sub">Pedile al dueño que vincule tu perfil en Admin → Empleados para ver tus propinas.</div>
          </div>
        </div>
      </div>
    )
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: 'evolucion',    label: '📈 Mi evolución' },
    { id: 'resumen',      label: '心 Resumen' },
    { id: 'dia',          label: '📅 Por día' },
    { id: 'productos',    label: '🍱 Productos' },
    { id: 'semana',       label: '🗓️ Semana' },
    { id: 'propinas',     label: 'Propinas' },
    { id: 'competencias', label: '🏆 Competencias' },
    // Mig 284: el QR propio del descuento de empleado (no en «Ver como»: sería el QR del owner, no el de la persona).
    ...(verComo ? [] : [{ id: 'miqr' as Tab, label: '🎟 Mi QR' }]),
  ]

  const salesTab = tab === 'resumen' || tab === 'dia' || tab === 'productos'
  const wide = tab === 'dia' || tab === 'productos' || tab === 'propinas'

  return (
    <div className="tips-module">
      <Header profile={profile} name={activeName} navigate={navigate} />

      {/* Nav tabs (shell de Caja) */}
      <div className="cd-nav-tabs">
        {tabs.map(t => (
          <div key={t.id} className={`cd-nav-tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
            {t.label}
          </div>
        ))}
      </div>

      <div className={`cd-content ${wide ? 'cd-content-wide' : ''}`}>

        {/* Filtro de período global (solo sub-vistas de ventas) */}
        {salesTab && (
          <div className="mr-period-bar">
            <span className="mr-period-lbl">Período</span>
            <div className="vt-range-bar" style={{ margin: 0 }}>
              {PERIODS.map(p => (
                <button key={p.id}
                  className={`vt-range-btn ${periodKind === p.id ? 'active' : ''}`}
                  onClick={() => setPeriodKind(p.id)}>
                  {p.label}
                </button>
              ))}
            </div>
            {periodKind === 'rango' && (
              <span style={{ display: 'flex', gap: '0.35rem', alignItems: 'center' }}>
                <input type="date" className="vt-date-input" value={rangeFrom} max={today} onChange={e => setRangeFrom(e.target.value)} />
                <span style={{ color: 'var(--c-gris)' }}>→</span>
                <input type="date" className="vt-date-input" value={rangeTo} max={today} onChange={e => setRangeTo(e.target.value)} />
              </span>
            )}
            <span className="vt-range-label">{period.label}</span>
          </div>
        )}

        {/* Aviso: rol sin venta individual */}
        {salesTab && !activeName && (
          <div className="mr-empty">
            <div className="mr-empty-icon">¥</div>
            <div className="mr-empty-title">Tu rol trabaja con propinas</div>
            <div className="mr-empty-sub">
              No tenés ventas individuales registradas. Andá a la pestaña <strong>Propinas</strong> para ver tu historial.
            </div>
            <button className="vt-range-btn active" style={{ marginTop: '1rem' }} onClick={() => setTab('propinas')}>Ver mis propinas →</button>
          </div>
        )}

        {/* ══════════════ MI EVOLUCIÓN ══════════════ */}
        {tab === 'evolucion' && (
          activeName
            ? <MiEvolucion nombre={activeName} fechas={dates} dias={dias} pm={pm} hoy={today}
                           propinas={lecturaFallida ? null : myAttendance} consultarEquipo={!verComo || vistaPersonal} vistaPersonal={vistaPersonal}
                           empleadoId={empleadoVerComo} />
            : <div className="mr-empty"><div className="mr-empty-icon">📈</div><div className="mr-empty-title">Sin ventas individuales</div><div className="mr-empty-sub">Tu evolución se arma con tus ventas. Mirá tus propinas en <strong>Propinas</strong>.</div></div>
        )}

        {/* ══════════════ RESUMEN ══════════════ */}
        {tab === 'resumen' && activeName && (
          <>
            <ResumenTab myAgg={myAgg} genAgg={genAgg} metas={metas} activeName={activeName} pm={pm} dayRank={dayRank} period={period}
                        refGeneral={refGeneral} aviso={avisoPeriodo} />
            {/* A-001 (mig 255 + 263): mis tapas y postres (N5–N9) y su evolución; el equipo solo con 4 o más personas. */}
            <MisTapas nombre={activeName} local={employee?.location_id ?? null} desde={desdeP} hasta={hastaP} delServidor={delServidor}
                      tapasPeriodo={equipoPeriodo.datos?.tapas} cargando={equipoPeriodo.cargando}
                      sinVentas={equipoPeriodo.datos?.motivo === 'sin_ventas'} />
          </>
        )}

        {/* ══════════════ POR DÍA ══════════════ */}
        {tab === 'dia' && activeName && (
          <DiaTab dowRows={dowRows} bestDow={bestDow} maxDowProm={maxDowProm}
                  restPorDow={delServidor ? restDelServidor(equipoPeriodo.datos?.por_dow) : null}
                  aviso={avisoPeriodo} />
        )}

        {/* ══════════════ PRODUCTOS ══════════════ */}
        {tab === 'productos' && activeName && (
          <ProductosTab myAgg={myAgg} pm={pm} />
        )}

        {/* ══════════════ SEMANA ══════════════ */}
        {tab === 'semana' && (
          activeName
            ? <SemanaTab weekData={weekData} series={promPaxSeries} today={today} />
            : <div className="mr-empty"><div className="mr-empty-icon">🗓️</div><div className="mr-empty-title">Sin ventas individuales</div></div>
        )}

        {/* ══════════════ PROPINAS ══════════════ */}
        {tab === 'propinas' && lecturaFallida && <SinPropinas {...lecturaFallida} />}
        {tab === 'propinas' && !lecturaFallida && (
          <PropinasTab
            noLink={noLink} employee={employee}
            byMonth={byMonth} monthsWithData={monthsWithData}
            selMonth={selMonth} setSelMonth={setSelMonth} today={today}
            icp={icp} activeName={activeName} avisoEquipo={avisoICP} vistaPersonal={vistaPersonal}
            totals={{ curEarn, totalShifts, totalHours, totalEarned }}
          />
        )}

        {/* ══════════════ COMPETENCIAS ══════════════ */}
        {tab === 'miqr' && !verComo && <MiQrDescuento />}
        {tab === 'competencias' && (
          activeName
            ? <CompetenciasTab comps={comps} activeName={activeName} dias={dias} pm={pm} today={today}
                               delServidor={delServidor ? misComps : null} />
            : <div className="mr-empty"><div className="mr-empty-icon">🏆</div><div className="mr-empty-title">Sin competencias</div><div className="mr-empty-sub">Las competencias aplican a roles con venta individual.</div></div>
        )}
      </div>
    </div>
  )
}

/** La lectura de las propinas (o de la ficha) falló: nunca «Perfil no vinculado», que manda a reclamarle al encargado. */
function SinPropinas({ onReintentar, reintentando }: LecturaFallida) {
  return (
    <ErrorLectura titulo="No pudimos leer tus propinas." onReintentar={onReintentar} reintentando={reintentando}>
      Puede ser la señal. Probá de nuevo.
    </ErrorLectura>
  )
}

/** Contra qué se mide «vs general»: el restaurante en el período (aggGeneral o la 194). */
interface RefGeneral { promPax: number; pax?: number; comidaPax: number; bebPax: number; promTicket: number }

/** `por_dow` de la 194 → Prom/PAX del restaurante por día de semana (sale siempre, decisión del dueño; null solo si ese día no hubo PAX). */
function restDelServidor(porDow: { dow: number; prom_pax: number | null }[] | undefined): Record<number, number | null> {
  const out: Record<number, number | null> = {}
  for (const d of porDow ?? []) out[d.dow] = d.prom_pax
  return out
}

// ── Header (shell de Caja) ────────────────────────────────────
function Header({ profile, name, navigate }: { profile: { role?: string; full_name?: string | null } | null; name: string; navigate: (to: string) => void }) {
  return (
    <div className="cd-module-header">
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
        <span className="tips-kanji" style={{ fontSize: '1.6rem' }}>人</span>
        <div>
          <div style={{ fontFamily: 'var(--font-serif)', fontSize: '1.1rem', fontWeight: 700, color: 'var(--c-tinta)' }}>Mi Rendimiento</div>
          <div style={{ fontSize: '0.68rem', color: 'var(--c-gris)' }}>
            Satori · {name || profile?.full_name || 'Empleado'}
          </div>
        </div>
        {profile?.role && <span className="role-badge">{ROLE_LABELS[profile.role] ?? profile.role}</span>}
      </div>
      <button className="cash-back-btn" onClick={() => navigate('/')}>← Inicio</button>
    </div>
  )
}

// ── KPI card (reutiliza .cd-saldo-card) ───────────────────────
function Kpi({ label, value, accent, delta, meta, sub }: {
  label: string; value: string; accent?: string
  delta?: { pct: number; ref: string } | null
  meta?: { pctOfMeta: number } | null
  sub?: string
}) {
  return (
    <div className="cd-saldo-card" style={accent ? { borderLeftColor: accent } : undefined}>
      <div className="cd-saldo-label">{label}</div>
      <div className="cd-saldo-val" style={accent ? { color: accent } : undefined}>{value}</div>
      {delta && (
        <div className={`mr-delta ${delta.pct >= 0 ? 'up' : 'down'}`}>
          {delta.pct >= 0 ? '▲ +' : '▼ '}{Math.abs(delta.pct).toFixed(1)}% {delta.ref}
        </div>
      )}
      {meta && (
        <div className="mr-meta-chip" style={{ background: `color-mix(in srgb, ${metaCol(meta.pctOfMeta / 100)} 13%, transparent)`, color: metaCol(meta.pctOfMeta / 100) }}>
          {meta.pctOfMeta.toFixed(0)}% de meta
        </div>
      )}
      {sub && <div className="mr-kpi-sub">{sub}</div>}
    </div>
  )
}

// ── RESUMEN ───────────────────────────────────────────────────
function ResumenTab({ myAgg, metas, activeName, pm, dayRank, period, refGeneral, aviso }: {
  refGeneral: RefGeneral | null
  aviso: string | null
  myAgg: ReturnType<typeof aggSalonero> | null
  genAgg: ReturnType<typeof aggGeneral>
  metas?: Meta; activeName: string; pm: ProductMap
  dayRank: RankingPeriodo | null
  period: ReturnType<typeof resolvePeriod>
}) {
  if (!myAgg || myAgg.days === 0) {
    return (
      <div className="mr-empty">
        <div className="mr-empty-icon">🌙</div>
        <div className="mr-empty-title">Sin datos en este período</div>
        <div className="mr-empty-sub">Probá con “Este mes” o un rango más amplio. El turno puede no estar cargado aún.</div>
      </div>
    )
  }
  const delta = (mine: number, gen: number | undefined) => (gen && gen > 0 ? { pct: (mine - gen) / gen * 100, ref: 'vs general' } : null)
  const metaChip = (metric: 'promPax' | 'bebPax' | 'ratioCB' | 'ventas' | 'ticketItem', actual: number) => {
    if (!metas) return null
    const m = getMeta(metas, activeName, metric)
    if (!m) return null
    return { pctOfMeta: actual / m * 100 }
  }
  // Unidades por PAX (foco del empleado; el dueño no quiere exponer ventas ₡ del local).
  const comidaPax    = myAgg.pax > 0 ? myAgg.iCom / myAgg.pax : 0
  const g = refGeneral
  const top5 = topProds(myAgg.prods, 'unidades', 5, undefined, pm)

  return (
    <>
      <div className="vt-sl">{period.label} · {activeName} · {myAgg.days} día{myAgg.days !== 1 ? 's' : ''}</div>

      {dayRank && dayRank.pos !== null && (
        <div className="mr-card accent" data-testid="mr-ranking" style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <span style={{ fontSize: '1.5rem' }}>{dayRank.pos === 1 ? '🥇' : dayRank.pos === 2 ? '🥈' : dayRank.pos === 3 ? '🥉' : '🏅'}</span>
          <div>
            <div style={{ fontWeight: 800, fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontSize: '1.05rem', color: 'var(--c-tinta)' }}>
              #{dayRank.pos} <span style={{ color: 'var(--c-gris)', fontWeight: 400 }}>de {dayRank.of} en venta por persona · {period.label}</span>
            </div>
          </div>
        </div>
      )}
      {dayRank && dayRank.pos === null && (
        <div className="mr-icp-sub" role="note" data-testid="mr-ranking-muestra">{textoMuestraChica(dayRank.muestraMin)}</div>
      )}

      <div className="cd-saldos-bar">
        <Kpi label="Prom/PAX"         value={fi(myAgg.promPax)} accent="var(--c-musgo)" delta={delta(myAgg.promPax, g?.promPax)} meta={metaChip('promPax', myAgg.promPax)} />
        <Kpi label="PAX"              value={String(Math.round(myAgg.pax))} delta={delta(myAgg.pax, g?.pax)} />
        <Kpi label="Comida/PAX (uds)" value={comidaPax.toFixed(2)} accent="var(--c-oro-texto)" delta={delta(comidaPax, g?.comidaPax)} />
        <Kpi label="Bebida/PAX (uds)" value={myAgg.bebPax.toFixed(2)} accent="var(--c-teal)" delta={delta(myAgg.bebPax, g?.bebPax)} meta={metaChip('bebPax', myAgg.bebPax)} />
      </div>

      <div className="vt-sl">Detalle</div>
      <div className="cd-saldos-bar">
        <Kpi label="Ratio C/B (uds)" value={`${myAgg.ratioU.toFixed(2)}:1`} sub={`${Math.round(myAgg.iCom)} com · ${Math.round(myAgg.iBeb)} beb`} />
        <Kpi label="Prom/Plato"     value={fi(myAgg.promPlato)} />
        <Kpi label="Prom/Bebida"    value={fi(myAgg.promBebida)} />
        <Kpi label="Ticket / ítem"  value={fi(myAgg.promTicket)} meta={metaChip('ticketItem', myAgg.promTicket)}
             delta={delta(myAgg.promTicket, g?.promTicket)} />
      </div>
      {aviso && <div className="mr-icp-sub" role="note">{aviso}</div>}

      {top5.length > 0 && (
        <>
          <div className="vt-sl">Top productos del período</div>
          <div className="mr-prod-block">
            {top5.map((p, i) => (
              <div key={p.nombre} className="mr-prod-row">
                <span className="mr-prod-rank">{i + 1}</span>
                <span className="mr-prod-name">
                  {p.nombre}
                  {pm[p.nombre] && <span className={`vt-prod-tipo ${pm[p.nombre].tipo}`} style={{ marginLeft: '0.4rem' }}>{pm[p.nombre].tipo}</span>}
                </span>
                <span className="mr-prod-val">{p.q} uds</span>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  )
}

// ── POR DÍA ───────────────────────────────────────────────────
function DiaTab({ dowRows, bestDow, maxDowProm, restPorDow, aviso }: {
  dowRows: ReturnType<typeof dowBreakdown>; bestDow: number; maxDowProm: number
  /** Personal: el Prom/PAX del restaurante por día de semana, de la 194 (`null` = se usa `r.rest`, gerencia). */
  restPorDow: Record<number, number | null> | null
  aviso: string | null
}) {
  const restDe = (r: (typeof dowRows)[number]): number | null => (restPorDow ? (restPorDow[r.dow] ?? null) : r.rest.promPax)
  const hayRest = !restPorDow || Object.values(restPorDow).some(v => v !== null)
  const worked = dowRows.filter(r => r.days > 0)
  if (worked.length === 0) {
    return <div className="mr-empty"><div className="mr-empty-icon">📅</div><div className="mr-empty-title">Sin datos en este período</div><div className="mr-empty-sub">Elegí un período con turnos trabajados.</div></div>
  }
  const ordered = DOW_ORDER.map(d => dowRows[d])

  return (
    <>
      <div className="vt-sl">Promedio por día de la semana</div>
      <div className="mr-dow-grid">
        {ordered.map(r => {
          const has = r.days > 0
          const best = r.dow === bestDow
          return (
            <div key={r.dow} className={`mr-dow-card ${best ? 'best' : ''} ${has ? '' : 'empty'}`}>
              <div className="mr-dow-day">{dowLabel(r.dow)}</div>
              <div className="mr-dow-val">{has ? fi(r.mine.promPax) : '—'}</div>
              {has && (
                <>
                  <div className="mr-dow-sub">{Math.round(r.mine.pax / r.days)} PAX · {r.mine.bebPax.toFixed(2)} b/px</div>
                  <div className="mr-dow-sub">C/B {r.mine.ratioCB.toFixed(1)}</div>
                </>
              )}
              {best && <span className="mr-dow-badge">★ Mejor día</span>}
            </div>
          )
        })}
      </div>

      {/* Gráfico de barras Prom/PAX */}
      <div className="vt-sl">Prom/PAX por día</div>
      <div className="mr-bars">
        {ordered.map(r => {
          const h = r.days > 0 ? Math.max(6, Math.round(r.mine.promPax / maxDowProm * 100)) : 0
          return (
            <div key={r.dow} className="mr-bar-col">
              <div className="mr-bar-track">
                {r.days > 0 && <div className={`mr-bar-fill ${r.dow === bestDow ? 'best' : ''}`} style={{ height: `${h}%` }} title={fi(r.mine.promPax)} />}
              </div>
              <div className="mr-bar-lbl">{dowLabel(r.dow)}</div>
            </div>
          )
        })}
      </div>

      {/* Tabla yo vs restaurante (personal: el restaurante sale agregado de la 194) */}
      {aviso && <div className="mr-icp-sub" role="note" style={{ marginTop: '1.25rem' }}>{aviso}</div>}
      {hayRest && <>
      <div className="vt-sl" style={{ marginTop: '1.25rem' }}>Yo vs restaurante</div>
      <div className="mr-tbl-wrap">
        <table className="mr-tbl">
          <thead>
            <tr>
              <th>Día</th>
              <th className="r">Días</th>
              <th className="r">Mi Prom/PAX</th>
              <th className="r">Rest. Prom/PAX</th>
              <th className="r">Dif.</th>
            </tr>
          </thead>
          <tbody>
            {ordered.filter(r => r.days > 0).map(r => {
              const rest = restDe(r)
              const diff = rest && rest > 0 ? (r.mine.promPax - rest) / rest * 100 : null
              return (
                <tr key={r.dow} className={r.dow === bestDow ? 'best' : ''}>
                  <td>{dowLabel(r.dow)}{r.dow === bestDow ? ' ★' : ''}</td>
                  <td className="r muted">{r.days}</td>
                  <td className="r" style={{ fontWeight: 700 }}>{fi(r.mine.promPax)}</td>
                  <td className="r muted">{rest === null ? '—' : fi(rest)}</td>
                  <td className="r" style={{ color: diff === null ? undefined : diff >= 0 ? 'var(--c-musgo)' : 'var(--c-laca)', fontWeight: 700 }}>
                    {diff === null ? '—' : `${diff >= 0 ? '+' : ''}${diff.toFixed(0)}%`}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      </>}
    </>
  )
}

// ── PRODUCTOS (siempre en unidades; el toggle ₡/uds fue removido) ──
function ProductosTab({ myAgg, pm }: {
  myAgg: ReturnType<typeof aggSalonero> | null; pm: ProductMap
}) {
  if (!myAgg || Object.keys(myAgg.prods).length === 0) {
    return <div className="mr-empty"><div className="mr-empty-icon">🍱</div><div className="mr-empty-title">Sin productos en este período</div></div>
  }
  const blocks: { title: string; tipos?: string[] }[] = [
    { title: 'General' },
    { title: 'Comidas', tipos: ['comida'] },
    { title: 'Bebidas', tipos: ['bebida'] },
  ]
  return (
    <>
      {blocks.map(b => {
        const list = topProds(myAgg.prods, 'unidades', 8, b.tipos, pm)
        if (list.length === 0) return null
        const max = Math.max(1, ...list.map(p => p.q))
        return (
          <div key={b.title} className="mr-prod-block">
            <div className="mr-prod-hd">{b.title}</div>
            {list.map((p, i) => (
              <div key={p.nombre} className="mr-prod-row">
                <span className="mr-prod-rank">{i + 1}</span>
                <span className="mr-prod-name">
                  {p.nombre}
                  {pm[p.nombre] && <span className={`vt-prod-tipo ${pm[p.nombre].tipo}`} style={{ marginLeft: '0.4rem' }}>{pm[p.nombre].tipo}</span>}
                </span>
                <div className="mr-prod-bar"><div className="mr-prod-bar-fill" style={{ width: `${p.q / max * 100}%` }} /></div>
                <span className="mr-prod-val">{p.q} uds</span>
              </div>
            ))}
          </div>
        )
      })}
    </>
  )
}

// ── Gráfico de línea SVG: Prom/PAX diario + tendencia (prom. móvil) ──
// Curva suave (Catmull-Rom → bézier) para la línea de tendencia. Sin librerías.
function smoothPath(pts: { x: number; y: number }[]): string {
  if (pts.length === 0) return ''
  if (pts.length < 3) return 'M ' + pts.map(p => `${p.x},${p.y}`).join(' L ')
  let d = `M ${pts[0].x},${pts[0].y}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const p3 = pts[i + 2] ?? p2
    const cp1x = p1.x + (p2.x - p0.x) / 6
    const cp1y = p1.y + (p2.y - p0.y) / 6
    const cp2x = p2.x - (p3.x - p1.x) / 6
    const cp2y = p2.y - (p3.y - p1.y) / 6
    d += ` C ${cp1x},${cp1y} ${cp2x},${cp2y} ${p2.x},${p2.y}`
  }
  return d
}

function PromPaxLineChart({ series, today }: {
  series: Array<{ date: string; promPax: number }>; today: string
}) {
  // Null-safe: con < 2 puntos no se dibuja el SVG (mensaje limpio).
  if (series.length < 2) {
    return <div className="mr-icp-sub" style={{ margin: '0.25rem 0 1.25rem' }}>Aún sin historial suficiente para el gráfico (hacen falta al menos 2 días trabajados).</div>
  }
  const W = 720, H = 240, padL = 46, padR = 14, padT = 14, padB = 30
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  // Escala Y en ₡: 0 → múltiplo de 15k sobre el máximo (cap de gridlines para no saturar).
  const yMaxData = Math.max(0, ...series.map(p => p.promPax))
  let step = 15000
  let yMax = Math.max(step, Math.ceil(yMaxData / step) * step)
  while (yMax / step > 6) { step *= 2; yMax = Math.ceil(yMaxData / step) * step }
  const yOf = (v: number) => padT + (1 - v / yMax) * plotH

  // Escala X por fecha: primer día trabajado → hoy.
  const toDayNum = (d: string) => Math.round(new Date(d + 'T12:00:00').getTime() / 86400000)
  const firstNum = toDayNum(series[0].date)
  const span = Math.max(1, toDayNum(today) - firstNum)
  const xOf = (d: string) => padL + (toDayNum(d) - firstNum) / span * plotW

  // Tendencia: promedio móvil trailing (ventana 5, menos si hay pocos puntos).
  const n = series.length
  const win = Math.min(5, Math.max(2, Math.floor(n / 2)))
  const trend = movingAverage(series.map(p => p.promPax), win)

  const dailyPts = series.map(p => ({ x: xOf(p.date), y: yOf(p.promPax) }))
  const trendPts = series.map((p, i) => ({ x: xOf(p.date), y: yOf(trend[i]) }))

  const gridVals: number[] = []
  for (let v = 0; v <= yMax + 1; v += step) gridVals.push(v)

  // Etiquetas X: primera, algunas intermedias y última (por índice, sin saturar).
  const labelCount = Math.min(5, n)
  const labelIdxs = [...new Set(Array.from({ length: labelCount }, (_, k) =>
    Math.round(k * (n - 1) / (labelCount - 1))))]
  const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`
  const kLabel = (v: number) => v === 0 ? '₡0' : `₡${Math.round(v / 1000)}k`

  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }}
           role="img" aria-label="Prom/PAX diario e histórico con línea de tendencia">
        {/* Gridlines Y punteadas + etiquetas ₡ */}
        {gridVals.map(v => (
          <g key={v}>
            <line x1={padL} y1={yOf(v)} x2={padL + plotW} y2={yOf(v)}
                  stroke="var(--c-linea)" strokeWidth={1} strokeDasharray="3 4" />
            <text x={padL - 6} y={yOf(v) + 3} textAnchor="end" fontSize={10}
                  fill="var(--c-gris-claro)" fontFamily="var(--font-sans)">{kLabel(v)}</text>
          </g>
        ))}
        {/* Eje X (base) */}
        <line x1={padL} y1={yOf(0)} x2={padL + plotW} y2={yOf(0)} stroke="var(--c-gris-claro)" strokeWidth={1} />
        {/* Etiquetas X (fechas) */}
        {labelIdxs.map(i => (
          <text key={series[i].date} x={xOf(series[i].date)} y={H - 9} textAnchor="middle" fontSize={10}
                fill="var(--c-gris-claro)" fontFamily="var(--font-sans)">{ddmm(series[i].date)}</text>
        ))}
        {/* Línea fina diaria + puntos */}
        <polyline points={dailyPts.map(p => `${p.x},${p.y}`).join(' ')}
                  fill="none" stroke="var(--c-gris-claro)" strokeWidth={1.3} strokeLinejoin="round" opacity={0.9} />
        {dailyPts.map((p, i) => <circle key={series[i].date} cx={p.x} cy={p.y} r={2} fill="var(--c-gris-claro)" />)}
        {/* Línea gruesa de tendencia (dorada) */}
        <path d={smoothPath(trendPts)} fill="none" stroke="var(--c-oro)" strokeWidth={2.6}
              strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <div className="mr-icp-sub" style={{ marginTop: '0.35rem', marginBottom: '1.1rem' }}>
        Línea fina: Prom/PAX por día trabajado · <span style={{ color: 'var(--c-oro-texto)', fontWeight: 700 }}>línea dorada</span>: tendencia (prom. móvil {win}).
      </div>
    </>
  )
}

// ── SEMANA (foco Prom/PAX, sin ₡) ─────────────────────────────
function SemanaTab({ weekData, series, today }: {
  weekData: Array<{ label: string; promPax: number; bebPax: number; comidaPax: number; paxPerDay: number; pax: number; days: number }>
  series: Array<{ date: string; promPax: number }>
  today: string
}) {
  if (weekData.length === 0) return <div className="mr-empty"><div className="mr-empty-icon">🗓️</div><div className="mr-empty-title">Sin datos semanales</div></div>
  const worked = weekData.filter(w => w.days > 0)
  return (
    <>
      <div className="vt-sl">Semanas calendario</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(180px,1fr))', gap: '0.75rem', marginBottom: '1.25rem' }}>
        {weekData.map((w, i) => (
          <div key={w.label} className={`mr-card ${i === 0 ? 'accent' : ''}`}>
            <div style={{ fontSize: '0.62rem', color: i === 0 ? 'var(--c-oro-texto)' : 'var(--c-gris)', fontWeight: 700, marginBottom: '0.4rem' }}>{w.label}</div>
            {w.days > 0 ? (
              <>
                <div style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontSize: '1.25rem', fontWeight: 800, color: 'var(--c-tinta)' }}>
                  {fi(w.promPax)}<span style={{ fontSize: '0.68rem', color: 'var(--c-gris)', fontWeight: 600 }}> /PAX</span>
                </div>
                <div style={{ fontSize: '0.72rem', color: 'var(--c-gris)', marginTop: 4 }}>{w.days} día{w.days !== 1 ? 's' : ''} · {w.pax} PAX · {w.paxPerDay.toFixed(1)} PAX/día</div>
                <div style={{ fontSize: '0.74rem', color: 'var(--c-gris)', marginTop: 2 }}>{w.bebPax.toFixed(2)} beb/px · {w.comidaPax.toFixed(2)} com/px</div>
              </>
            ) : <div style={{ color: 'var(--c-gris)', fontSize: '0.78rem' }}>Sin datos</div>}
          </div>
        ))}
      </div>

      {/* Histórico DIARIO de Prom/PAX (línea fina + tendencia dorada), del primer día trabajado a hoy */}
      <div className="vt-sl">Prom/PAX · histórico diario</div>
      <PromPaxLineChart series={series} today={today} />

      <div className="mr-tbl-wrap" style={{ marginTop: '1.25rem' }}>
        <table className="mr-tbl">
          <thead><tr><th>Semana</th><th className="r">Días</th><th className="r">PAX</th><th className="r">PAX/día</th><th className="r">Prom/PAX</th><th className="r">Bebida/PAX</th><th className="r">Comida/PAX</th></tr></thead>
          <tbody>
            {worked.map((w, i) => (
              <tr key={w.label} style={{ fontWeight: i === 0 ? 700 : 400 }}>
                <td style={{ color: i === 0 ? 'var(--c-oro-texto)' : undefined }}>{w.label}</td>
                <td className="r muted">{w.days}</td>
                <td className="r">{w.pax}</td>
                <td className="r muted">{w.paxPerDay.toFixed(1)}</td>
                <td className="r" style={{ fontWeight: 700 }}>{fi(w.promPax)}</td>
                <td className="r muted">{w.bebPax.toFixed(2)}</td>
                <td className="r muted">{w.comidaPax.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

// ── PROPINAS ──────────────────────────────────────────────────
function PropinasTab({ noLink, employee, byMonth, monthsWithData, selMonth, setSelMonth, today, icp, activeName, totals, avisoEquipo, vistaPersonal }: {
  avisoEquipo: string | null
  /** Mig 261: la vista del personal no muestra su venta (sí su propina generada). */
  vistaPersonal: boolean
  noLink: boolean; employee: Employee | null
  byMonth: Record<string, { q1Days: number; q1Hours: number; q1Earn: number; q2Days: number; q2Hours: number; q2Earn: number }>
  monthsWithData: string[]
  selMonth: string; setSelMonth: (m: string) => void; today: string
  icp: { mine: number; team: number; diff: number; teamDisponible: boolean; myGen: number; myVentas: number; teamGen: number; teamVentas: number }
  activeName: string
  totals: { curEarn: number; totalShifts: number; totalHours: number; totalEarned: number }
}) {
  if (noLink && !employee) {
    return (
      <div className="mr-empty">
        <div className="mr-empty-icon">🔗</div>
        <div className="mr-empty-title">Perfil no vinculado</div>
        <div className="mr-empty-sub">Tu cuenta no está vinculada a un empleado todavía. Pedile al dueño que la vincule en Admin → Empleados.</div>
      </div>
    )
  }

  const curYm = today.slice(0, 7)
  const sel = byMonth[selMonth]
  const total = sel ? sel.q1Earn + sel.q2Earn : 0
  const canNext = selMonth < curYm
  const showIcp = activeName && icp.myVentas > 0
  // Prom/turno = cobrado / turnos. Null-safe: turnos=0 → "—".
  const avgShift = (earn: number, days: number) => (days > 0 ? fi(earn / days) : '—')

  return (
    <>
      {/* Totales */}
      <div className="cd-saldos-bar">
        <Kpi label="Este mes"        value={fi(totals.curEarn)} accent="var(--c-teal)" />
        <Kpi label="Turnos (12m)"    value={String(totals.totalShifts)} />
        <Kpi label="Horas (12m)"     value={totals.totalHours.toFixed(0) + 'h'} />
        <Kpi label="Total cobrado"   value={fi(totals.totalEarned)} accent="var(--c-oro-texto)" sub="últimos 12 meses" />
      </div>

      {/* Selector de mes */}
      <div className="mr-period-bar" style={{ justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <button className="vt-range-btn" onClick={() => setSelMonth(shiftMonth(selMonth, -1))}>← Mes ant.</button>
          <span style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontWeight: 800, color: 'var(--c-tinta)', minWidth: 120, textAlign: 'center' }}>{monthLabelLong(selMonth)}</span>
          <button className="vt-range-btn" disabled={!canNext} style={canNext ? undefined : { opacity: 0.4, cursor: 'default' }} onClick={() => canNext && setSelMonth(shiftMonth(selMonth, 1))}>Mes sig. →</button>
        </div>
        {monthsWithData.length > 0 && (
          <select className="mr-select" value={monthsWithData.includes(selMonth) ? selMonth : ''} onChange={e => e.target.value && setSelMonth(e.target.value)}>
            <option value="">Ir a mes…</option>
            {monthsWithData.map(ym => <option key={ym} value={ym}>{monthLabelLong(ym)}</option>)}
          </select>
        )}
      </div>

      {/* ICP electrónico + benchmark del equipo */}
      {showIcp ? (
        <>
          <div className="vt-sl">ICP electrónico · propina electrónica generada / {vistaPersonal ? 'tu venta' : 'ventas'}</div>
          <div className="mr-icp">
            <div className="mr-icp-card">
              <div className="mr-icp-label">Mi ICP electrónico · {monthLabelLong(selMonth)}</div>
              <div className="mr-icp-val">{icp.mine.toFixed(1)}%</div>
              <div className="mr-icp-sub" data-testid="mr-icp-sub">
                {vistaPersonal ? `${fi(icp.myGen)} de propina electrónica generada` : `${fi(icp.myGen)} generado / ${fi(icp.myVentas)} ventas`}
              </div>
            </div>
            {icp.teamDisponible && (
            <div className="mr-icp-card team">
              <div className="mr-icp-label">Equipo (benchmark)</div>
              <div className="mr-icp-val">{icp.team.toFixed(1)}%</div>
              <div className="mr-icp-sub" style={{ color: icp.diff >= 0 ? 'var(--c-musgo)' : 'var(--c-laca)', fontWeight: 700 }}>
                {icp.diff >= 0 ? '▲ +' : '▼ '}{Math.abs(icp.diff).toFixed(1)} pts vs equipo
              </div>
            </div>
            )}
          </div>
          {avisoEquipo && <div className="mr-icp-sub" role="note" style={{ marginBottom: '0.75rem' }}>{avisoEquipo}</div>}
          <div className="mr-icp-sub" style={{ marginTop: '-0.5rem', marginBottom: '1.25rem' }}>
            Mide la propina <strong>electrónica</strong> que generaste (tarjeta/SINPE), no lo cobrado del reparto del pool (eso es tu take-home, arriba).
          </div>
        </>
      ) : (
        <div className="mr-icp-sub" style={{ marginBottom: '1rem' }}>
          {activeName ? 'Sin ventas registradas este mes para calcular el ICP electrónico.' : 'El ICP electrónico compara la propina electrónica generada vs tus ventas (roles con venta individual).'}
        </div>
      )}

      {/* Detalle quincenal del mes */}
      <div className="vt-sl">Detalle · {monthLabelLong(selMonth)}</div>
      {!sel ? (
        <div className="mr-empty"><div className="mr-empty-icon">📭</div><div className="mr-empty-title">Sin registros ese mes</div></div>
      ) : (
        <div className="mr-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
            <span style={{ fontWeight: 700, color: 'var(--c-tinta)' }}>{monthLabelLong(selMonth)}</span>
            <span style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontWeight: 800, color: 'var(--c-teal)', fontSize: '1.05rem' }}>{fi(total)}</span>
          </div>
          {/* Prom/turno general del mes (cobrado / turnos) */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'var(--c-panel)', borderRadius: 3, padding: '0.5rem 0.75rem', marginBottom: '0.5rem' }}>
            <span style={{ fontSize: '0.62rem', color: 'var(--c-gris)' }}>Prom / turno</span>
            <span style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontWeight: 800, color: 'var(--c-tinta)' }}>
              {avgShift(sel.q1Earn + sel.q2Earn, sel.q1Days + sel.q2Days)}
              <span style={{ fontSize: '0.62rem', color: 'var(--c-gris)', fontWeight: 600 }}> · {sel.q1Days + sel.q2Days} turno{(sel.q1Days + sel.q2Days) !== 1 ? 's' : ''}</span>
            </span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
            {[
              { label: 'Q1 (1–15)',   days: sel.q1Days, hours: sel.q1Hours, earn: sel.q1Earn, color: 'var(--c-teal)' },
              { label: 'Q2 (16–fin)', days: sel.q2Days, hours: sel.q2Hours, earn: sel.q2Earn, color: 'var(--c-oro-texto)' },
            ].map(q => (
              <div key={q.label} style={{ background: 'var(--c-panel)', borderRadius: 3, padding: '0.6rem 0.75rem' }}>
                <div style={{ fontSize: '0.6rem', color: 'var(--c-gris)', marginBottom: '0.25rem' }}>{q.label}</div>
                <div style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontWeight: 800, fontSize: '0.95rem', color: q.color }}>{q.earn > 0 ? fi(q.earn) : '—'}</div>
                <div style={{ fontSize: '0.64rem', color: 'var(--c-gris)', marginTop: '0.15rem' }}>{q.days} turnos · {q.hours.toFixed(1)}h</div>
                <div style={{ fontSize: '0.64rem', color: 'var(--c-gris)', marginTop: '0.15rem', fontWeight: 700 }}>Prom/turno {avgShift(q.earn, q.days)}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Histórico por mes */}
      {monthsWithData.length > 0 && (
        <>
          <div className="vt-sl">Histórico</div>
          <div className="mr-tbl-wrap">
            <table className="mr-tbl">
              <thead><tr><th>Mes</th><th className="r">Turnos</th><th className="r">Horas</th><th className="r">Q1</th><th className="r">Q2</th><th className="r">Total</th></tr></thead>
              <tbody>
                {monthsWithData.map(ym => {
                  const d = byMonth[ym]
                  const t = d.q1Earn + d.q2Earn
                  const isSel = ym === selMonth
                  return (
                    <tr key={ym} className={isSel ? 'best' : ''} style={{ cursor: 'pointer' }} onClick={() => setSelMonth(ym)}>
                      <td style={{ fontWeight: isSel ? 700 : 400 }}>{MONTHS_SHORT[Number(ym.slice(5, 7)) - 1]} {ym.slice(2, 4)}</td>
                      <td className="r muted">{d.q1Days + d.q2Days}</td>
                      <td className="r muted">{(d.q1Hours + d.q2Hours).toFixed(0)}h</td>
                      <td className="r" style={{ color: 'var(--c-teal)' }}>{d.q1Earn > 0 ? fi(d.q1Earn) : '—'}</td>
                      <td className="r" style={{ color: 'var(--c-oro-texto)' }}>{d.q2Earn > 0 ? fi(d.q2Earn) : '—'}</td>
                      <td className="r" style={{ fontWeight: 700 }}>{fi(t)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  )
}

// ── COMPETENCIAS ──────────────────────────────────────────────
/**
 * Con mínimos (dueño, 28-dic): si ya califico o qué me falta. Terminada, no se le dice a nadie que ganó.
 * `leidas = false`: no hay con qué afirmarlo (ventas sin leer): se dice, en vez de un «te falta» falso.
 */
function MiCalificacion({ comp, mia, status, leidas, delServidor }: {
  comp: Comp; delServidor?: MiCompetencia | null; mia: { pts: number; uds: number }; status: 'finished' | 'upcoming' | 'active'; leidas: boolean
}) {
  const m = minimosDe(comp)
  if (!tieneMinimos(m)) return null
  const terminada = status === 'finished'
  return (
    <div role="status">
      {status !== 'upcoming' && (leidas
        ? <div className={`mr-comp-estado ${calificar(mia, m).califica ? 'si' : ''}`}>{textoMiEstado(mia, comp, terminada)}</div>
        : <div className="mr-comp-nota">No pudimos confirmar tus ventas ahora: volvé a abrir la pantalla en un rato para ver si calificás.</div>)}
      {terminada && <ResultadoPersonal mia={delServidor} />}
      <div className="mr-comp-nota">
        Para calificar: {textoMinimos(comp, m)}.{' '}
        {terminada ? 'El resultado lo confirma gerencia.' : 'Gana quien tenga más puntos entre los que califican.'}
      </div>
    </div>
  )
}

/** Cómo salió, dicho por la base (313). Antes de la 313, o si no se sabe, no se dice nada. */
function ResultadoPersonal({ mia }: { mia: MiCompetencia | null | undefined }) {
  const texto = mia?.resultado === 'nadie' ? 'Nadie calificó: no hay premio.'
    : mia?.resultado === 'empate' ? 'Empate entre los que calificaron: lo define gerencia.'
    : mia?.resultado === 'ganador' && mia.ganador_nombre ? `Ganó ${mia.ganador_nombre}.` : null
  return texto ? <div className="mr-comp-estado">{texto}</div> : null
}

const medalla = (pos: number) => (pos === 1 ? '🥇' : pos === 2 ? '🥈' : pos === 3 ? '🥉' : `#${pos}`)

/** El personal: mi posición, mis puntos y el líder con su nombre y sus puntos (194; decisión del dueño «A»). */
function CompetenciaPersonal({ mia, myPts, comp, status }: {
  mia: MiCompetencia | null | undefined; myPts: number; comp: Comp; status: 'finished' | 'upcoming' | 'active'
}) {
  const m = minimosDe(comp)
  // La 313 dice si el líder califica. Sin ese dato llegan solo sus puntos: se afirma que no califica ÚNICAMENTE si no
  // llega en puntos (si llega, podrían faltarle unidades, y eso acá no se sabe).
  const liderNoLlega = mia?.lider_califica !== undefined ? mia.lider_califica === false : !!mia?.participa && m.puntos !== null && typeof mia.lider_puntos === 'number' && mia.lider_puntos < m.puntos
  // Terminada con mínimos, la medalla parecería un premio: el puesto va en número.
  const enNumero = tieneMinimos(m) && status === 'finished'
  const caja = { background: 'var(--c-panel)', borderRadius: 3, padding: '0.5rem', textAlign: 'center' as const }
  const num = { fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontSize: '1.3rem', fontWeight: 800 }
  const pos = mia?.participa ? mia.posicion : undefined
  return (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '0.5rem', marginBottom: '0.5rem' }}>
        <div style={caja}>
          <div style={{ fontSize: '0.58rem', color: 'var(--c-gris)' }}>Mi posición</div>
          <div style={{ ...num, color: pos === 1 ? 'var(--c-oro-texto)' : 'var(--c-teal)' }}>
            {pos ? (enNumero ? `#${pos}` : medalla(pos)) : '—'}
          </div>
          {pos && mia?.de ? <div style={{ fontSize: '0.66rem', color: 'var(--c-gris)' }}>de {mia.de}</div> : null}
        </div>
        <div style={caja}>
          <div style={{ fontSize: '0.58rem', color: 'var(--c-gris)' }}>Mis puntos</div>
          <div style={{ ...num, color: 'var(--c-oro-texto)' }}>{myPts}</div>
        </div>
        <div style={caja}>
          <div style={{ fontSize: '0.58rem', color: 'var(--c-gris)' }}>Líder</div>
          <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--c-gris)', marginTop: 4 }}>{mia?.lider_nombre ?? '—'}</div>
          {liderNoLlega && <div className="mr-comp-no">{textoNoCalifica(status === 'finished')}</div>}
          <div style={{ fontSize: '0.66rem', color: 'var(--c-gris)' }}>{mia?.lider_puntos ?? 0} pts</div>
        </div>
      </div>
      {mia === null && <div className="mr-icp-sub" role="note">La posición en la competencia no está disponible ahora.</div>}
      <div className="mr-icp-sub">Se muestra el líder; no la tabla con los puntos de cada uno.</div>
    </>
  )
}

function CompetenciasTab({ comps, activeName, dias, pm, today, delServidor }: {
  comps: Comp[]; activeName: string; dias: DiasMap; pm: ProductMap; today: string
  /** Personal: su lugar en cada competencia, de la 194 (por id). `null` = gerencia / «Ver como» (ranking local). */
  delServidor: Record<string, MiCompetencia | null> | null
}) {
  const conEquipo = delServidor === null
  const myComps = comps.filter(c => participa(c, activeName))
  if (myComps.length === 0) {
    return (
      <div className="mr-empty">
        <div className="mr-empty-icon">🏆</div>
        <div className="mr-empty-title">Sin competencias activas</div>
        <div className="mr-empty-sub">El encargado puede crear competencias en Ventas → Competencias.</div>
      </div>
    )
  }
  const sorted = [...myComps].sort((a, b) => {
    const st = (c: Comp) => today > c.fin ? 2 : today < c.inicio ? 1 : 0
    return st(a) - st(b)
  })
  return (
    <>
      <div className="vt-sl">Mis competencias · {activeName}</div>
      {sorted.map(comp => {
        const status = today > comp.fin ? 'finished' : today < comp.inicio ? 'upcoming' : 'active'
        const ranking = rankingCompetencia(comp, dias, pm)
        const minimos = minimosDe(comp)
        const conMinimos = tieneMinimos(minimos) && status !== 'upcoming'
        const myRank = ranking.findIndex(r => r.sal === activeName) + 1
        const mio    = ranking.find(r => r.sal === activeName) ?? { pts: 0, uds: 0 }
        const myPts  = mio.pts
        const mia    = delServidor?.[comp.id]
        // Personal: mis puntos de la pantalla y los de la base tienen que coincidir; si no, alguna lectura falló.
        const leidas = conEquipo ? ventasDesdeElInicio(comp, dias)
          : mia?.participa ? mia.mis_puntos === myPts : Object.keys(dias).length > 0
        const leader = ranking[0]
        const statusColor = status === 'active' ? 'var(--c-musgo)' : status === 'upcoming' ? 'var(--c-oro-texto)' : 'var(--c-gris)'
        const statusLabel = status === 'active' ? '● En curso' : status === 'upcoming' ? '○ Próxima' : '✓ Finalizada'
        return (
          <div key={comp.id} className="mr-card" style={{ borderLeft: `3px solid ${statusColor}` }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.6rem' }}>
              <div>
                <div style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontSize: '0.95rem', fontWeight: 800, color: 'var(--c-tinta)' }}>{comp.nombre}</div>
                <div style={{ fontSize: '0.66rem', color: 'var(--c-gris)', marginTop: 2 }}>
                  {comp.inicio} → {comp.fin}
                  {comp.premio && <span style={{ color: 'var(--c-oro-texto)', marginLeft: '0.5rem' }}>🏅 {comp.premio}</span>}
                </div>
              </div>
              <span style={{ fontSize: '0.66rem', color: statusColor, fontWeight: 700 }}>{statusLabel}</span>
            </div>
            <MiCalificacion comp={comp} mia={mio} status={status} leidas={leidas} delServidor={mia} />
            {!conEquipo && <CompetenciaPersonal mia={mia} myPts={myPts} comp={comp} status={status} />}
            {conEquipo && <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '0.5rem', marginBottom: '0.75rem' }}>
              <div style={{ background: 'var(--c-panel)', borderRadius: 3, padding: '0.5rem', textAlign: 'center' }}>
                <div style={{ fontSize: '0.58rem', color: 'var(--c-gris)' }}>Mi posición</div>
                <div style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontSize: '1.3rem', fontWeight: 800, color: myRank === 1 ? 'var(--c-oro-texto)' : 'var(--c-teal)' }}>
                  {conMinimos && status === 'finished' ? `#${myRank}` : medalla(myRank)}
                </div>
              </div>
              <div style={{ background: 'var(--c-panel)', borderRadius: 3, padding: '0.5rem', textAlign: 'center' }}>
                <div style={{ fontSize: '0.58rem', color: 'var(--c-gris)' }}>Mis puntos</div>
                <div style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontSize: '1.3rem', fontWeight: 800, color: 'var(--c-oro-texto)' }}>{myPts}</div>
              </div>
              <div style={{ background: 'var(--c-panel)', borderRadius: 3, padding: '0.5rem', textAlign: 'center' }}>
                <div style={{ fontSize: '0.58rem', color: 'var(--c-gris)' }}>Líder</div>
                <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--c-gris)', marginTop: 4 }}>{leader?.sal ?? '—'}</div>
                {conMinimos && leidas && leader && !calificar(leader, minimos).califica &&
                  <div className="mr-comp-no">{textoNoCalifica(status === 'finished')}</div>}
                <div style={{ fontSize: '0.66rem', color: 'var(--c-gris)' }}>{leader?.pts ?? 0} pts</div>
              </div>
            </div>
            {ranking.length > 0 && (
              <div className="mr-tbl-wrap" style={{ marginBottom: 0 }}>
                <table className="mr-tbl">
                  <thead><tr><th style={{ width: 32 }}>#</th><th>Salonero</th><th className="r">Puntos</th></tr></thead>
                  <tbody>
                    {ranking.map((r, i) => (
                      <tr key={r.sal} className={r.sal === activeName ? 'best' : ''}>
                        <td style={{ fontWeight: 700, color: i === 0 ? 'var(--c-oro-texto)' : 'var(--c-gris)' }}>{i < 3 && !(conMinimos && status === 'finished') ? medalla(i + 1) : i + 1}</td>
                        <td style={{ fontWeight: r.sal === activeName ? 700 : 400 }}>{r.sal === activeName ? `▶ ${r.sal}` : r.sal}
                          {conMinimos && leidas && (
                            <div className="mr-comp-nota" style={{ marginBottom: 0 }}>
                              {textoUnidades(r.uds, comp)} · {calificar(r, minimos).califica ? (status === 'finished' ? 'calificó' : 'califica') : textoNoCalifica(status === 'finished')}
                            </div>
                          )}
                        </td>
                        <td className="r" style={{ fontWeight: 700 }}>{r.pts}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            </>}
          </div>
        )
      })}
    </>
  )
}
