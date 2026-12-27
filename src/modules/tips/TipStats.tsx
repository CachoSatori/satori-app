/**
 * TipStats — Estadísticas de propinas para el manager
 * Pool analytics, AM vs PM, distribución por día de semana,
 * top earners, tendencia semanal dentro del mes
 */
import { useState, useMemo, useEffect } from 'react'
import type { TipSession, Employee, RoleTipPoints } from '../../shared/types/database'
import type { HistoryCalc } from '../../shared/utils/tipCalculations'
import { formatCRC } from '../../shared/utils/tipCalculations'
import { avisosPagado, clavePuesto, repartoPagado, sumarFaltantes } from './repartoPagado'
import { getTipEntriesBySession, getAttendanceHistory } from '../../shared/api/tips'
import type { AttendanceRow } from '../../shared/api/tips'
import { ROLE_LABELS } from '../../shared/constants'
import { distribucionPorPuesto } from './tipStatsHelpers'
import { copiaDe } from '../../shared/offline/cache'
import { ErrorLectura } from '../../shared/ui/estandar'

interface Props {
  sessions:   TipSession[]
  calcCache:  Record<string, HistoryCalc>
  employees:  Employee[]
  rolePoints: RoleTipPoints[]
}

function getMonths(sessions: TipSession[]): string[] {
  const m = new Set<string>()
  sessions.filter(s => s.status === 'closed').forEach(s => m.add(s.session_date.slice(0, 7)))
  return [...m].sort().reverse()
}

const DOW_LABELS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
const MONTH_NAMES: Record<string, string> = {
  '01':'Ene','02':'Feb','03':'Mar','04':'Abr','05':'May','06':'Jun',
  '07':'Jul','08':'Ago','09':'Sep','10':'Oct','11':'Nov','12':'Dic',
}

// Color por puesto — paleta cálida/teal consistente con el panel de Estadísticas.
const ROLE_COLORS: Record<string, string> = {
  salonero: 'var(--t-gold)',
  barman:   'var(--t-teal)',
  barback:  '#6aa5a0',
  runner:   '#c8a030',
  cocina:   '#a07830',
  cajero:   '#5a7a8a',
  manager:  '#8a8070',
}
const roleColor = (r: string) => ROLE_COLORS[r] ?? '#8a8070'

export default function TipStats({ sessions, calcCache, employees, rolePoints }: Props) {
  const months = useMemo(() => getMonths(sessions), [sessions])
  const [month, setMonth] = useState(months[0] ?? '')

  const empMap = useMemo(() => new Map(employees.map(e => [e.id, e])), [employees])

  // ── Filtro por empleado (ver propinas de una persona por quincena/mes) ──
  const [selEmp, setSelEmp] = useState('')                 // '' = todos (vista agregada)
  const [attendance, setAttendance] = useState<AttendanceRow[]>([])
  const [falloAsistencia, setFalloAsistencia] = useState(false)
  useEffect(() => {
    if (falloAsistencia) return
    getAttendanceHistory(12).then(setAttendance).catch(() => setFalloAsistencia(true))
  }, [falloAsistencia])

  // Resumen por mes (Q1/Q2) del empleado seleccionado — como en "Mis Propinas".
  const empByMonth = useMemo(() => {
    if (!selEmp) return []
    const acc: Record<string, { q1Days:number; q1Hours:number; q1Earn:number; q2Days:number; q2Hours:number; q2Earn:number }> = {}
    for (const r of attendance) {
      if (r.employee_id !== selEmp) continue
      const ym = r.session_date.slice(0, 7)
      const day = Number(r.session_date.slice(8, 10))
      if (!acc[ym]) acc[ym] = { q1Days:0, q1Hours:0, q1Earn:0, q2Days:0, q2Hours:0, q2Earn:0 }
      const e = acc[ym]
      if (day <= 15) { e.q1Days++; e.q1Hours += r.hours_worked; e.q1Earn += r.payout_crc ?? 0 }
      else           { e.q2Days++; e.q2Hours += r.hours_worked; e.q2Earn += r.payout_crc ?? 0 }
    }
    return Object.entries(acc).sort((a, b) => b[0].localeCompare(a[0]))
  }, [selEmp, attendance])

  const empTotals = useMemo(() => {
    const rows = attendance.filter(r => r.employee_id === selEmp)
    return {
      earn:   rows.reduce((s, r) => s + (r.payout_crc ?? 0), 0),
      hours:  rows.reduce((s, r) => s + r.hours_worked, 0),
      shifts: rows.length,
    }
  }, [selEmp, attendance])

  // Sessions for selected month
  const monthSessions = useMemo(() =>
    sessions.filter(s => s.status === 'closed' && s.session_date.startsWith(month)),
  [sessions, month])

  // ── Auto-carga: calcular el reparto de las sesiones del mes que no estén
  // ya en el cache compartido (antes Stats quedaba vacío si no se visitaba
  // Historial primero). Solo carga lo necesario del mes seleccionado.
  const [localCache, setLocalCache] = useState<Record<string, HistoryCalc>>({})
  const [loading, setLoading] = useState(false)
  const [fallo, setFallo] = useState(false)   // faltó leer algún turno: los totales quedarían cortos

  useEffect(() => {
    const missing = monthSessions.filter(s => !calcCache[s.id] && !localCache[s.id])
    if (fallo || !missing.length) return
    let cancelled = false
    setLoading(true)
    ;(async () => {
      const out: Record<string, HistoryCalc> = {}
      let falto = false
      for (const s of missing) {
        try {
          const entries = await getTipEntriesBySession(s.id)
          if (copiaDe(`tips:entries:${s.id}`) !== null) throw new Error('copia del aparato')
          // «Recibió» = lo PAGADO (decisión del dueño 20-nov), igual que Historial y Quincenal (repartoPagado.ts).
          out[s.id] = repartoPagado(s, entries, employees, rolePoints)
        } catch { falto = true }
      }
      if (!cancelled) { setLocalCache(prev => ({ ...prev, ...out })); setLoading(false); if (falto) setFallo(true) }
    })()
    return () => { cancelled = true }
  }, [monthSessions, calcCache, localCache, employees, rolePoints, fallo])

  // Cache efectivo = compartido + el cargado localmente
  const cache = useMemo(() => ({ ...calcCache, ...localCache }), [calcCache, localCache])

  // AM vs PM split
  const amSessions = monthSessions.filter(s => s.shift_type === 'AM')
  const pmSessions = monthSessions.filter(s => s.shift_type === 'PM')

  const getPoolTotal = (ss: TipSession[]) =>
    ss.reduce((t, s) => {
      const c = cache[s.id]
      return t + (c?.totalPool ?? 0)
    }, 0)

  const totalPool  = getPoolTotal(monthSessions)
  const amPool     = getPoolTotal(amSessions)
  const pmPool     = getPoolTotal(pmSessions)
  const avgPerShift = monthSessions.length > 0 ? totalPool / monthSessions.length : 0
  // Promedio separado por turno — AM y PM tienen pools muy distintos y el
  // promedio general solo distorsiona la métrica.
  const avgAM = amSessions.length > 0 ? amPool / amSessions.length : 0
  const avgPM = pmSessions.length > 0 ? pmPool / pmSessions.length : 0

  // Day of week averages
  const dowData = useMemo(() => {
    const acc: Record<number, { sum: number; cnt: number }> = {}
    for (const s of monthSessions) {
      const calc = cache[s.id]
      if (!calc) continue
      const d = new Date(s.session_date + 'T12:00:00').getDay()
      if (!acc[d]) acc[d] = { sum: 0, cnt: 0 }
      acc[d].sum += calc.totalPool
      acc[d].cnt++
    }
    return acc
  }, [monthSessions, cache])

  // Top earners with AM/PM split + datáfono generado (lo que ingresó cada uno
  // por su datáfono) vs recibido (lo que se llevó del pool).
  const earners = useMemo(() => {
    const acc: Record<string, { name: string; role: string; total: number; generated: number; shifts: number; amTotal: number; amShifts: number; pmTotal: number; pmShifts: number }> = {}
    for (const s of monthSessions) {
      const calc = cache[s.id]
      if (!calc) continue
      const isAM = s.shift_type === 'AM'
      for (const row of calc.rows) {
        const emp = empMap.get(row.employeeId)
        if (!emp) continue
        const gen = Math.round((row.propina_crc || 0) + (row.propina_usd || 0) * (s.exchange_rate || 0))
        if (row.payout_crc <= 0 && gen <= 0) continue
        if (!acc[emp.id]) acc[emp.id] = { name: emp.full_name, role: emp.role, total: 0, generated: 0, shifts: 0, amTotal: 0, amShifts: 0, pmTotal: 0, pmShifts: 0 }
        acc[emp.id].total     += row.payout_crc
        acc[emp.id].generated += gen
        acc[emp.id].shifts++
        if (isAM) { acc[emp.id].amTotal += row.payout_crc; acc[emp.id].amShifts++ }
        else       { acc[emp.id].pmTotal += row.payout_crc; acc[emp.id].pmShifts++ }
      }
    }
    return Object.values(acc).sort((a, b) => b.total - a.total)
  }, [monthSessions, cache, empMap])

  // Lo que no se puede mostrar con nombre o no tiene dato guardado: se avisa arriba de las tarjetas.
  const avisosMes = useMemo(() => avisosPagado(sumarFaltantes(monthSessions.map(s => cache[s.id])), formatCRC), [monthSessions, cache])

  // Datáfono del mes: generado (tarjeta/efectivo individual) vs pool recibido.
  // Las sesiones viejas (pre-mayo) no tienen datáfono → generado = 0; el KPI
  // simplemente queda en ₡0 sin romper nada.
  const totalGenerated = useMemo(() => earners.reduce((s, e) => s + e.generated, 0), [earners])

  // Distribución del take-home por PUESTO (incluye cocina) — % que se lleva cada rol.
  // Con el puesto de CADA turno (el que cubrió, o el deducido de lo guardado), no el que la persona tiene hoy.
  const byRole = useMemo(() => distribucionPorPuesto(monthSessions.flatMap(s => cache[s.id]?.rows ?? [])
    .map(r => ({ role: clavePuesto(r), total: r.payout_crc }))), [monthSessions, cache])

  // Weekly trend within month
  const weeklyData = useMemo(() => {
    const weeks: Record<number, { pool: number; shifts: number }> = {}
    for (const s of monthSessions) {
      const day = parseInt(s.session_date.slice(8, 10))
      const week = Math.ceil(day / 7)
      if (!weeks[week]) weeks[week] = { pool: 0, shifts: 0 }
      const c = cache[s.id]
      weeks[week].pool   += c?.totalPool ?? 0
      weeks[week].shifts++
    }
    return Object.entries(weeks).map(([w, d]) => ({ week: Number(w), ...d })).sort((a, b) => a.week - b.week)
  }, [monthSessions, cache])

  if (!months.length) {
    return (
      <div className="tips-empty-state">
        <p className="tips-empty-text">Sin turnos cerrados aún</p>
      </div>
    )
  }

  if (fallo) {
    return <ErrorLectura titulo="No se pudieron leer los turnos del mes." onReintentar={() => setFallo(false)}>Los totales saldrían incompletos.</ErrorLectura>
  }

  // month available for future use (display label in header etc)

  return (
    <div>
      {/* Filtro por empleado */}
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap' }}>
        <span style={{ fontSize: '0.72rem', color: 'var(--c-gris)', letterSpacing: '0.1em', fontWeight: 700 }}>Empleado:</span>
        <select className="tips-input-dark" value={selEmp} onChange={e => setSelEmp(e.target.value)}
          style={{ minWidth: 200 }}>
          <option value="">— Todos (vista general) —</option>
          {[...employees].sort((a, b) => a.full_name.localeCompare(b.full_name)).map(e => (
            <option key={e.id} value={e.id}>{e.full_name}{e.is_active ? '' : ' (inactivo)'}</option>
          ))}
        </select>
      </div>

      {/* ── Vista por empleado (quincena/mes) ── */}
      {selEmp && falloAsistencia && (
        <ErrorLectura titulo="No se pudieron leer las propinas de esta persona." onReintentar={() => setFalloAsistencia(false)} />
      )}
      {selEmp && !falloAsistencia && (
        <div style={{ marginBottom: '1.5rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '0.625rem', marginBottom: '1rem' }}>
            {[
              { label: 'Total (12m)', val: formatCRC(empTotals.earn),  color: 'var(--c-oro-texto)' },
              { label: 'Turnos',      val: String(empTotals.shifts),    color: '' },
              { label: 'Horas',       val: empTotals.hours.toFixed(1) + 'h', color: 'var(--t-teal)' },
            ].map(k => (
              <div key={k.label} style={{ background: 'var(--c-panel)', padding: '0.875rem 1rem', borderRadius: 2, borderLeft: '3px solid var(--c-oro)' }}>
                <div style={{ fontSize: '0.62rem', letterSpacing: '0.15em', color: 'var(--c-gris)', marginBottom: '0.4rem' }}>{k.label}</div>
                <div style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontSize: '1rem', fontWeight: 800, color: k.color || 'var(--c-tinta)' }}>{k.val}</div>
              </div>
            ))}
          </div>

          {empByMonth.length === 0 ? (
            <div className="tips-empty-state"><p className="tips-empty-text">Sin propinas registradas para este empleado</p></div>
          ) : (
            <table className="admin-table" style={{ width: '100%', fontSize: '0.8rem' }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left' }}>Mes</th>
                  <th style={{ textAlign: 'right' }}>Turnos</th>
                  <th style={{ textAlign: 'right' }}>Horas</th>
                  <th style={{ textAlign: 'right', color: 'var(--t-teal)' }}>Q1 (1-15)</th>
                  <th style={{ textAlign: 'right', color: 'var(--c-oro-texto)' }}>Q2 (16-fin)</th>
                  <th style={{ textAlign: 'right' }}>Total</th>
                </tr>
              </thead>
              <tbody>
                {empByMonth.map(([ym, d]) => {
                  const [y, mm] = ym.split('-')
                  const total = d.q1Earn + d.q2Earn
                  return (
                    <tr key={ym} className="admin-row">
                      <td style={{ fontWeight: 600 }}>{MONTH_NAMES[mm] ?? mm} {y}</td>
                      <td style={{ textAlign: 'right', color: 'var(--c-gris)' }}>{d.q1Days + d.q2Days}</td>
                      <td style={{ textAlign: 'right', color: 'var(--c-gris)', fontSize: '0.74rem' }}>{(d.q1Hours + d.q2Hours).toFixed(0)}h</td>
                      <td style={{ textAlign: 'right', color: 'var(--t-teal)', fontSize: '0.76rem' }}>{d.q1Earn > 0 ? formatCRC(d.q1Earn) : '—'}</td>
                      <td style={{ textAlign: 'right', color: 'var(--c-oro-texto)', fontSize: '0.76rem' }}>{d.q2Earn > 0 ? formatCRC(d.q2Earn) : '—'}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatCRC(total)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {!selEmp && (<>
      {/* Month picker */}
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '1.25rem', flexWrap: 'wrap' }}>
        <span style={{ fontSize: '0.72rem', color: 'var(--c-gris)', letterSpacing: '0.1em', fontWeight: 700 }}>Mes:</span>
        {months.slice(0, 12).map(mo => {
          const [, mm] = mo.split('-')
          return (
            <button key={mo} onClick={() => setMonth(mo)}
              className={`vt-range-btn ${month === mo ? 'active' : ''}`}
              style={{ fontSize: '0.72rem' }}>
              {(MONTH_NAMES[mm] ?? mm).slice(0, 3)} {mo.slice(0, 4)}
            </button>
          )
        })}
      </div>

      {monthSessions.length === 0 ? (
        <div className="tips-empty-state">
          <p className="tips-empty-text">Sin datos para este mes</p>
        </div>
      ) : loading && totalPool === 0 ? (
        <div className="tips-empty-state">
          <p className="tips-empty-text">Calculando estadísticas…</p>
        </div>
      ) : (
        <>
          {avisosMes.length > 0 && (
            <div role="note" data-testid="stats-avisos-pagado" style={{ margin: '0 0 0.75rem', padding: '0.45rem 0.6rem', fontSize: '0.74rem', background: 'var(--c-oro-fondo)', borderLeft: '2px solid var(--c-oro-texto)', color: 'var(--c-gris)' }}>
              {avisosMes.map(a => <div key={a}>⚠ {a}</div>)}
            </div>
          )}
          {/* KPI cards */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '0.625rem', marginBottom: '1.25rem' }}>
            {[
              { label: 'Pool total',      val: formatCRC(totalPool),   color: 'var(--c-oro-texto)' },
              { label: 'Turnos',          val: String(monthSessions.length), color: '' },
              { label: 'Promedio general', val: formatCRC(avgPerShift), color: '' },
              { label: `Prom. AM (${amSessions.length}t)`, val: formatCRC(avgAM), color: 'var(--c-oro-texto)' },
              { label: `Prom. PM (${pmSessions.length}t)`, val: formatCRC(avgPM), color: 'var(--t-teal)' },
              { label: 'AM — pool total', val: formatCRC(amPool), color: 'var(--c-oro-texto)' },
              { label: 'PM — pool total', val: formatCRC(pmPool), color: 'var(--t-teal)' },
              { label: 'Datáfono generado', val: formatCRC(totalGenerated), color: 'var(--c-oro-texto)' },
            ].map(k => (
              <div key={k.label} style={{ background: 'var(--c-panel)', padding: '0.875rem 1rem', borderRadius: 2, borderLeft: '3px solid var(--c-oro)' }}>
                <div style={{ fontSize: '0.62rem', letterSpacing: '0.15em', color: 'var(--c-gris)', marginBottom: '0.4rem' }}>{k.label}</div>
                <div style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontSize: '1rem', fontWeight: 800, color: k.color || 'var(--c-oro-texto)' }}>{k.val}</div>
              </div>
            ))}
          </div>

          {/* AM vs PM bar */}
          {amPool > 0 && pmPool > 0 && (
            <div style={{ marginBottom: '1.25rem', background: 'var(--t-panel)', border: '1px solid var(--t-border)', borderRadius: 2, padding: '0.875rem 1rem' }}>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.1em', color: 'var(--c-gris)', marginBottom: '0.5rem' }}>
                Distribución AM vs PM
              </div>
              <div style={{ display: 'flex', height: 12, borderRadius: 6, overflow: 'hidden', marginBottom: '0.4rem' }}>
                <div style={{ width: `${amPool / totalPool * 100}%`, background: 'var(--c-oro)' }} />
                <div style={{ flex: 1, background: 'var(--t-teal)' }} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem' }}>
                <span style={{ color: 'var(--c-oro-texto)' }}>AM {(amPool / totalPool * 100).toFixed(1)}% · {formatCRC(amPool)}</span>
                <span style={{ color: 'var(--t-teal)' }}>PM {(pmPool / totalPool * 100).toFixed(1)}% · {formatCRC(pmPool)}</span>
              </div>
            </div>
          )}

          {/* Distribución por puesto — % del take-home total que se lleva cada ROL (incluye cocina) */}
          {byRole.total > 0 && (
            <div style={{ marginBottom: '1.25rem', background: 'var(--t-panel)', border: '1px solid var(--t-border)', borderRadius: 2, padding: '0.875rem 1rem' }}>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.1em', color: 'var(--c-gris)', marginBottom: '0.625rem' }}>
                Distribución por puesto
              </div>
              {byRole.rows.map(r => (
                <div key={r.role} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.35rem' }}>
                  <span style={{ width: 84, fontSize: '0.72rem', color: 'var(--c-gris)', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {ROLE_LABELS[r.role] ?? r.role}
                  </span>
                  <div style={{ flex: 1, height: 8, background: 'var(--t-border)', borderRadius: 4, overflow: 'hidden' }}>
                    <div style={{ width: `${r.pct}%`, height: '100%', background: roleColor(r.role), borderRadius: 4 }} />
                  </div>
                  <span style={{ fontSize: '0.72rem', fontWeight: 700, color: roleColor(r.role), minWidth: 42, textAlign: 'right' }}>
                    {r.pct.toFixed(1)}%
                  </span>
                  <span style={{ fontSize: '0.72rem', color: 'var(--c-gris)', minWidth: 80, textAlign: 'right' }}>
                    {formatCRC(r.total)}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.25rem' }}>
            {/* Day of week */}
            <div>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.1em', color: 'var(--c-gris)', marginBottom: '0.625rem' }}>
                Pool promedio por día
              </div>
              {[1,2,3,4,5,6,0].map(d => {
                const v = dowData[d]
                if (!v) return null
                const avg = v.sum / v.cnt
                const maxAvg = Math.max(...Object.values(dowData).map(x => x.sum / x.cnt))
                return (
                  <div key={d} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.3rem' }}>
                    <span style={{ width: 28, fontSize: '0.72rem', color: 'var(--c-gris)' }}>{DOW_LABELS[d]}</span>
                    <div style={{ flex: 1, height: 6, background: 'var(--t-border)', borderRadius: 3, overflow: 'hidden' }}>
                      <div style={{ width: `${avg / maxAvg * 100}%`, height: '100%', background: 'var(--t-teal)', borderRadius: 3 }} />
                    </div>
                    <span style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--t-teal)', minWidth: 80, textAlign: 'right' }}>
                      {formatCRC(avg)}
                    </span>
                  </div>
                )
              })}
            </div>

            {/* Weekly trend */}
            <div>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.1em', color: 'var(--c-gris)', marginBottom: '0.625rem' }}>
                Tendencia semanal
              </div>
              {weeklyData.map(w => {
                const maxW = Math.max(...weeklyData.map(x => x.pool))
                const label = w.week === 1 ? '1-7' : w.week === 2 ? '8-14' : w.week === 3 ? '15-21' : w.week === 4 ? '22-28' : '29-fin'
                return (
                  <div key={w.week} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.3rem' }}>
                    <span style={{ width: 36, fontSize: '0.68rem', color: 'var(--c-gris)' }}>Sem {label}</span>
                    <div style={{ flex: 1, height: 6, background: 'var(--t-border)', borderRadius: 3, overflow: 'hidden' }}>
                      <div style={{ width: `${w.pool / maxW * 100}%`, height: '100%', background: 'var(--c-oro)', borderRadius: 3 }} />
                    </div>
                    <span style={{ fontSize: '0.72rem', color: 'var(--c-oro-texto)', fontWeight: 600, minWidth: 80, textAlign: 'right' }}>
                      {formatCRC(w.pool)}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>

          {/* Top earners with AM/PM split */}
          {earners.length > 0 && (
            <>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.1em', color: 'var(--c-gris)', marginBottom: '0.625rem' }}>
                Empleados del mes — detalle AM/PM
              </div>
              <table className="admin-table" style={{ width: '100%', fontSize: '0.78rem' }}>
                <thead>
                  <tr>
                    <th style={{ textAlign: 'left' }}>#</th>
                    <th style={{ textAlign: 'left' }}>Empleado</th>
                    <th style={{ textAlign: 'right' }}>Turnos</th>
                    <th style={{ textAlign: 'right', color: 'var(--c-oro-texto)' }}>AM</th>
                    <th style={{ textAlign: 'right', color: 'var(--t-teal)' }}>PM</th>
                    <th style={{ textAlign: 'right', color: 'var(--c-oro-texto)' }} title="Lo que ingresó por su datáfono">Generó</th>
                    <th style={{ textAlign: 'right' }} title="Lo que recibió del pool">Recibió</th>
                    <th style={{ textAlign: 'right' }}>Prom/turno</th>
                  </tr>
                </thead>
                <tbody>
                  {earners.map((e, i) => (
                    <tr key={e.name} className="admin-row">
                      <td style={{ fontWeight: 700, color: i === 0 ? 'var(--c-oro-texto)' : 'var(--c-gris)' }}>
                        {i === 0 ? '🏆' : i + 1}
                      </td>
                      <td className="admin-emp-name">{e.name}</td>
                      <td style={{ textAlign: 'right', color: 'var(--c-gris)' }}>{e.shifts}</td>
                      <td style={{ textAlign: 'right', color: 'var(--c-oro-texto)', fontSize: '0.72rem' }}>
                        {e.amShifts > 0 ? `${formatCRC(e.amTotal)} (${e.amShifts}t)` : '—'}
                      </td>
                      <td style={{ textAlign: 'right', color: 'var(--t-teal)', fontSize: '0.72rem' }}>
                        {e.pmShifts > 0 ? `${formatCRC(e.pmTotal)} (${e.pmShifts}t)` : '—'}
                      </td>
                      <td style={{ textAlign: 'right', color: 'var(--c-oro-texto)', fontSize: '0.72rem' }}>
                        {e.generated > 0 ? formatCRC(e.generated) : '—'}
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--t-teal)' }}>
                        {formatCRC(e.total)}
                      </td>
                      <td style={{ textAlign: 'right', color: 'var(--c-gris)' }}>
                        {formatCRC(e.shifts > 0 ? e.total / e.shifts : 0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </>
      )}
      </>)}
    </div>
  )
}
