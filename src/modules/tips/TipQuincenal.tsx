/**
 * TipQuincenal — Vista quincenal de propinas (Q1: días 1-15, Q2: días 16-fin)
 * BUG-4 FIX: now fetches its own data independently from calcCache.
 * No longer requires Historial to be opened first.
 */
import { useState, useEffect, useMemo } from 'react'
import type { TipSession, Employee, RoleTipPoints } from '../../shared/types/database'
import type { HistoryCalc } from '../../shared/utils/tipCalculations'
import { formatCRC } from '../../shared/utils/tipCalculations'
import { getTipEntriesBySession } from '../../shared/api/tips'
import { shiftLabel } from '../../shared/utils'
import { copiaDe } from '../../shared/offline/cache'
import { ErrorLectura } from '../../shared/ui/estandar'
import { sinRepartirHistoria, textoSinRepartirTurnoCerrado } from './sinRepartir'
import { avisosPagado, clavePuesto, esRepartoPagado, repartoPagado, sumarFaltantes } from './repartoPagado'

interface Props {
  sessions:   TipSession[]
  calcCache:  Record<string, HistoryCalc>
  employees:  Employee[]
  rolePoints: RoleTipPoints[]
}

const ordenTurno = (shift: string) => (shift === 'AM' ? 0 : 1)

function getMonths(sessions: TipSession[]): string[] {
  const m = new Set<string>()
  sessions.filter(s => s.status === 'closed').forEach(s => m.add(s.session_date.slice(0, 7)))
  return [...m].sort().reverse()
}

const MONTH_NAMES: Record<string, string> = {
  '01':'Ene','02':'Feb','03':'Mar','04':'Abr','05':'May','06':'Jun',
  '07':'Jul','08':'Ago','09':'Sep','10':'Oct','11':'Nov','12':'Dic',
}

export default function TipQuincenal({ sessions, calcCache, employees, rolePoints }: Props) {
  const months     = useMemo(() => getMonths(sessions), [sessions])
  const [month, setMonth] = useState(months[0] ?? '')
  // Local cache so we can load independently of TipHistory
  const [localCache, setLocalCache] = useState<Record<string, HistoryCalc>>({})
  const [loading, setLoading] = useState(false)
  const [fallo, setFallo] = useState(false)   // faltó leer algún turno: la planilla quedaría corta

  const empMap = useMemo(() => new Map(employees.map(e => [e.id, e])), [employees])

  // Merge parent cache + local cache
  const mergedCache = useMemo(() => ({ ...calcCache, ...localCache }), [calcCache, localCache])

  // Sessions for selected month
  const monthSessions = useMemo(() =>
    sessions.filter(s => s.status === 'closed' && s.session_date.startsWith(month)),
  [sessions, month])

  // Auto-load any sessions not yet in either cache
  useEffect(() => {
    const missing = monthSessions.filter(s => !mergedCache[s.id])
    if (fallo || !missing.length) return
    setLoading(true)
    Promise.all(missing.map(async s => {
      const entries = await getTipEntriesBySession(s.id)
      if (copiaDe(`tips:entries:${s.id}`) !== null) throw new Error('copia del aparato')
      // Lo PAGADO (decisión del dueño 20-nov): montos y pozo guardados, no recalculados (repartoPagado.ts).
      const calc = repartoPagado(s, entries, employees, rolePoints)
      return [s.id, calc] as [string, HistoryCalc]
    }))
    .then(results => {
      const newEntries = Object.fromEntries(results)
      setLocalCache(prev => ({ ...prev, ...newEntries }))
    })
    .catch(e => { console.error(e); setFallo(true) })
    .finally(() => setLoading(false))
  }, [month, monthSessions, mergedCache, employees, rolePoints, fallo])

  // Q1/Q2 split
  const q1Sessions = monthSessions.filter(s => Number(s.session_date.slice(8, 10)) <= 15)
  const q2Sessions = monthSessions.filter(s => Number(s.session_date.slice(8, 10)) > 15)

  // Aggregate per employee
  const empData = useMemo(() => {
    const acc: Record<string, {
      id: string; name: string; role: string; horasPuesto: Record<string, number>
      q1Days:0; q1Hours:0; q1Earn:0
      q2Days:0; q2Hours:0; q2Earn:0
      total:0; promDia:0; sinDato:0
    }> = {}

    const processSession = (s: TipSession, isQ1: boolean) => {
      const calc = mergedCache[s.id]
      if (!calc) return
      for (const row of calc.rows) {
        const emp = empMap.get(row.employeeId)
        if (!emp) continue
        if (!acc[emp.id]) acc[emp.id] = {
          id: emp.id, name: emp.full_name, role: emp.role, horasPuesto: {},
          q1Days:0, q1Hours:0, q1Earn:0, q2Days:0, q2Hours:0, q2Earn:0, total:0, promDia:0, sinDato:0,
        } as typeof acc[string]
        const e = acc[emp.id]
        // Turno sin payout guardado: cuenta el día y las horas, no suma plata (no se recalcula).
        if ('sinDato' in row && row.sinDato) e.sinDato++
        if (isQ1) { e.q1Days++; e.q1Hours += row.hours; e.q1Earn += row.payout_crc }
        else      { e.q2Days++; e.q2Hours += row.hours; e.q2Earn += row.payout_crc }
        e.total += row.payout_crc
        // Su puesto propio en esos turnos (una cobertura no lo cambia).
        if (!row.coveredRole) e.horasPuesto[clavePuesto(row)] = (e.horasPuesto[clavePuesto(row)] ?? 0) + row.hours
      }
    }

    q1Sessions.forEach(s => processSession(s, true))
    q2Sessions.forEach(s => processSession(s, false))

    return Object.values(acc)
      .map(e => ({ ...e, role: Object.entries(e.horasPuesto).sort((a, b) => b[1] - a[1]).map(([r]) => r).join(' / ') || e.role, promDia: (e.q1Days + e.q2Days) > 0 ? e.total / (e.q1Days + e.q2Days) : 0 }))
      .sort((a, b) => b.total - a.total)
  }, [q1Sessions, q2Sessions, mergedCache, empMap])

  // Aviso de plata sin repartir (decisión del dueño 20-nov): turnos del mes cuyo reparto deja pozo que nadie
  // cobra (p. ej. turnos cerrados antes de las guardas del 17-nov). Solo avisa; la planilla sale igual.
  // Con lo pagado, el aviso sale de repartoPagado (pozo guardado − lo pagado a cada uno, también a los ocultos).
  const avisosSinRepartir = monthSessions
    .map(s => {
      const c = mergedCache[s.id]
      return { s, aviso: !c ? null : esRepartoPagado(c) ? c.sinRepartir : sinRepartirHistoria(c) }
    })
    .filter((x): x is { s: TipSession; aviso: NonNullable<typeof x.aviso> } => x.aviso !== null)
    // Por fecha y, dentro del día, Mediodía (AM) antes que Noche (PM).
    .sort((a, b) => a.s.session_date.localeCompare(b.s.session_date) || ordenTurno(a.s.shift_type) - ordenTurno(b.s.shift_type))

  const q1Total    = q1Sessions.reduce((s, ss) => s + (mergedCache[ss.id]?.totalPool ?? 0), 0)
  const q2Total    = q2Sessions.reduce((s, ss) => s + (mergedCache[ss.id]?.totalPool ?? 0), 0)
  // Pagos a personas que esta vista no puede leer (hoy inactivas): sin nombre, con lo que se les pagó.
  const ocultosQ = (ss: TipSession[]) => ss.reduce((t, x) => {
    const c = mergedCache[x.id]
    return esRepartoPagado(c) ? { entradas: t.entradas + c.ocultos.entradas, pagado: t.pagado + c.ocultos.pagado } : t
  }, { entradas: 0, pagado: 0 })
  const ocultosQ1 = ocultosQ(q1Sessions)
  const ocultosQ2 = ocultosQ(q2Sessions)
  const hayOcultos = ocultosQ1.entradas + ocultosQ2.entradas > 0
  const avisosMes = avisosPagado(sumarFaltantes(monthSessions.map(s => mergedCache[s.id])), formatCRC)
  const grandTotal = empData.reduce((s, e) => s + e.total, 0) + ocultosQ1.pagado + ocultosQ2.pagado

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

  const [y, m] = month.split('-')

  return (
    <div>
      {/* Month picker */}
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '1.25rem', flexWrap: 'wrap' }}>
        <span style={{ fontSize: '0.72rem', color: 'var(--c-gris)', letterSpacing: '0.1em', fontWeight: 700 }}>Mes:</span>
        {months.slice(0, 12).map(mo => {
          const [my, mm] = mo.split('-')
          return (
            <button key={mo} onClick={() => setMonth(mo)}
              className={`vt-range-btn ${month === mo ? 'active' : ''}`}
              style={{ fontSize: '0.72rem' }}>
              {(MONTH_NAMES[mm] ?? mm).slice(0, 3)} {my}
            </button>
          )
        })}
      </div>

      {loading && (
        <div style={{ padding: '1rem', color: 'var(--c-gris)', fontSize: '0.82rem' }}>
          ⟳ Cargando datos del mes…
        </div>
      )}

      {avisosMes.length > 0 && (
        <div role="note" data-testid="quincenal-avisos-pagado" style={{ margin: '0 0 0.75rem', padding: '0.45rem 0.6rem', fontSize: '0.74rem', background: 'var(--c-oro-fondo)', borderLeft: '2px solid var(--c-oro-texto)', color: 'var(--c-gris)' }}>
          {avisosMes.map(a => <div key={a}>⚠ {a}</div>)}
        </div>
      )}

      {/* Summary header */}
      <div style={{ background: 'var(--c-panel)', borderRadius: 2, padding: '1rem 1.25rem', marginBottom: '1rem', color: 'var(--c-tinta)' }}>
        <div style={{ fontFamily: 'var(--font-serif)', fontSize: '1rem', fontWeight: 700, color: 'var(--c-oro-texto)', marginBottom: '0.75rem' }}>
          {MONTH_NAMES[m] ?? m} {y}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '1rem' }}>
          {[
            { label: 'Q1 (1-15) pool', val: formatCRC(q1Total), sub: `${q1Sessions.length} turnos` },
            { label: 'Q2 (16-fin) pool', val: formatCRC(q2Total), sub: `${q2Sessions.length} turnos` },
            { label: 'Total mes', val: formatCRC(q1Total + q2Total), sub: `${q1Sessions.length + q2Sessions.length} turnos` },
          ].map(k => (
            <div key={k.label}>
              <div style={{ fontSize: '0.62rem', letterSpacing: '0.12em', color: 'var(--c-gris)' }}>{k.label}</div>
              <div style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontSize: '1rem', fontWeight: 800, color: 'var(--c-oro-texto)', lineHeight: 1.2 }}>{k.val}</div>
              <div style={{ fontSize: '0.65rem', color: 'var(--c-gris)' }}>{k.sub}</div>
            </div>
          ))}
        </div>
      </div>

      {empData.length === 0 && !hayOcultos && !loading ? (
        <div className="tips-empty-state">
          <p className="tips-empty-text">No hay datos para este mes</p>
        </div>
      ) : (
        <>
          <div style={{ overflowX: 'auto' }}>
            <table className="admin-table" style={{ width: '100%', fontSize: '0.82rem' }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left' }}>Empleado</th>
                  <th style={{ textAlign: 'center', background: 'var(--c-teal-fondo)' }} colSpan={3}>Q1 — días 1-15</th>
                  <th style={{ textAlign: 'center', background: 'var(--c-oro-fondo)' }} colSpan={3}>Q2 — días 16-fin</th>
                  <th style={{ textAlign: 'right' }}>Total mes</th>
                  <th style={{ textAlign: 'right' }}>Prom/día</th>
                </tr>
                <tr style={{ fontSize: '0.68rem' }}>
                  <th></th>
                  <th style={{ textAlign: 'right', background: 'var(--c-teal-fondo)' }}>Días</th>
                  <th style={{ textAlign: 'right', background: 'var(--c-teal-fondo)' }}>Horas</th>
                  <th style={{ textAlign: 'right', background: 'var(--c-teal-fondo)', borderRight: '1px solid var(--t-border)' }}>Cobrado</th>
                  <th style={{ textAlign: 'right', background: 'var(--c-oro-fondo)' }}>Días</th>
                  <th style={{ textAlign: 'right', background: 'var(--c-oro-fondo)' }}>Horas</th>
                  <th style={{ textAlign: 'right', background: 'var(--c-oro-fondo)', borderRight: '1px solid var(--t-border)' }}>Cobrado</th>
                  <th style={{ textAlign: 'right' }}></th>
                  <th style={{ textAlign: 'right' }}></th>
                </tr>
              </thead>
              <tbody>
                {empData.map(e => (
                  <tr key={e.id} className="admin-row">
                    <td>
                      <div className="admin-emp-name">{e.name}</div>
                      <div style={{ fontSize: '0.65rem', color: 'var(--c-gris)' }}>
                        {e.q1Days + e.q2Days} días · {(e.q1Hours + e.q2Hours).toFixed(1)}h
                        {e.sinDato > 0 && <span data-testid="quincenal-sin-dato"> · {e.sinDato} sin dato guardado</span>}
                      </div>
                    </td>
                    <td style={{ textAlign: 'right', background: 'var(--c-fondo)', color: 'var(--c-gris)' }}>{e.q1Days || '—'}</td>
                    <td style={{ textAlign: 'right', background: 'var(--c-fondo)', color: 'var(--c-gris)' }}>{e.q1Hours > 0 ? e.q1Hours.toFixed(1)+'h' : '—'}</td>
                    <td style={{ textAlign: 'right', background: 'var(--c-fondo)', fontWeight: 700, color: 'var(--t-teal)', borderRight: '1px solid var(--t-border)' }}>
                      {e.q1Earn > 0 ? formatCRC(e.q1Earn) : '—'}
                    </td>
                    <td style={{ textAlign: 'right', background: 'var(--c-fondo)', color: 'var(--c-gris)' }}>{e.q2Days || '—'}</td>
                    <td style={{ textAlign: 'right', background: 'var(--c-fondo)', color: 'var(--c-gris)' }}>{e.q2Hours > 0 ? e.q2Hours.toFixed(1)+'h' : '—'}</td>
                    <td style={{ textAlign: 'right', background: 'var(--c-fondo)', fontWeight: 700, color: 'var(--c-oro-texto)', borderRight: '1px solid var(--t-border)' }}>
                      {e.q2Earn > 0 ? formatCRC(e.q2Earn) : '—'}
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 800, fontSize: '0.9rem', color: 'var(--t-ink)' }}>{formatCRC(e.total)}</td>
                    <td style={{ textAlign: 'right', color: 'var(--c-gris)', fontSize: '0.78rem' }}>{formatCRC(e.promDia)}/día</td>
                  </tr>
                ))}
                {hayOcultos && (
                  <tr className="admin-row" data-testid="quincenal-ocultos">
                    <td>
                      <div className="admin-emp-name">Personas inactivas</div>
                      <div style={{ fontSize: '0.65rem', color: 'var(--c-gris)' }}>sin nombre en esta vista · {ocultosQ1.entradas + ocultosQ2.entradas} pagos</div>
                    </td>
                    <td colSpan={2} style={{ background: 'var(--c-fondo)' }}></td>
                    <td style={{ textAlign: 'right', background: 'var(--c-fondo)', fontWeight: 700, color: 'var(--t-teal)', borderRight: '1px solid var(--t-border)' }}>
                      {ocultosQ1.pagado > 0 ? formatCRC(ocultosQ1.pagado) : '—'}
                    </td>
                    <td colSpan={2} style={{ background: 'var(--c-fondo)' }}></td>
                    <td style={{ textAlign: 'right', background: 'var(--c-fondo)', fontWeight: 700, color: 'var(--c-oro-texto)', borderRight: '1px solid var(--t-border)' }}>
                      {ocultosQ2.pagado > 0 ? formatCRC(ocultosQ2.pagado) : '—'}
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 800, fontSize: '0.9rem', color: 'var(--t-ink)' }}>{formatCRC(ocultosQ1.pagado + ocultosQ2.pagado)}</td>
                    <td></td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr style={{ background: 'var(--c-panel)', color: 'var(--c-tinta)', borderTop: '2px solid var(--c-tinta)', fontWeight: 700 }}>
                  <td style={{ padding: '0.6rem 0.75rem' }}>TOTAL</td>
                  <td colSpan={2} style={{ padding: '0.6rem 0.5rem' }}></td>
                  <td style={{ textAlign: 'right', padding: '0.6rem 0.5rem', borderRight: '1px solid var(--c-linea)' }}>{formatCRC(empData.reduce((s,e) => s + e.q1Earn, 0) + ocultosQ1.pagado)}</td>
                  <td colSpan={2} style={{ padding: '0.6rem 0.5rem' }}></td>
                  <td style={{ textAlign: 'right', padding: '0.6rem 0.5rem', borderRight: '1px solid var(--c-linea)' }}>{formatCRC(empData.reduce((s,e) => s + e.q2Earn, 0) + ocultosQ2.pagado)}</td>
                  <td style={{ textAlign: 'right', padding: '0.6rem 0.75rem', fontSize: '1rem' }}>{formatCRC(grandTotal)}</td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>
          {avisosSinRepartir.length > 0 && (
            <div role="alert" data-testid="aviso-sin-repartir" style={{ marginTop: '0.75rem', padding: '0.6rem 0.8rem', borderLeft: '3px solid var(--c-laca)', background: 'var(--c-panel)', fontSize: '0.82rem', lineHeight: 1.4 }}>
              {avisosSinRepartir.map(({ s, aviso }) => (
                <div key={s.id}>⚠ {textoSinRepartirTurnoCerrado(s.session_date, shiftLabel(s.shift_type), aviso)}</div>
              ))}
            </div>
          )}
          <div style={{ marginTop: '0.75rem', display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              className="tips-btn-ghost"
              style={{ fontSize: '0.78rem' }}
              onClick={() => {
                const BOM = '﻿'
                const [y, m2] = month.split('-')
                const hdrs = ['Empleado','Rol','Q1 Días','Q1 Horas','Q1 Propinas (₡)','Q2 Días','Q2 Horas','Q2 Propinas (₡)','Total Mes (₡)','Prom/Día (₡)']
                const rows = empData.map(e => [
                  e.name, e.role,
                  e.q1Days, e.q1Hours.toFixed(1), e.q1Earn,
                  e.q2Days, e.q2Hours.toFixed(1), e.q2Earn,
                  e.total, e.promDia.toFixed(0),
                ].map(v => `"${v}"`).join(','))
                // Lo pagado a personas que esta vista no puede leer: una fila sin nombre, para que el total cuadre.
                if (hayOcultos) rows.push([
                  'Personas inactivas (sin nombre en esta vista)', '',
                  '', '', ocultosQ1.pagado, '', '', ocultosQ2.pagado, ocultosQ1.pagado + ocultosQ2.pagado, '',
                ].map(v => `"${v}"`).join(','))
                const csv = BOM + [hdrs.join(','), ...rows].join('\n')
                const a = document.createElement('a')
                a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
                a.download = `propinas_${y}_${m2}_quincenal.csv`
                a.click()
              }}
            >
              ⬇ CSV planilla
            </button>
            <button
              className="tips-btn-ghost"
              style={{ fontSize: '0.78rem' }}
              onClick={() => window.print()}
            >
              🖨 Imprimir / PDF
            </button>
            <span style={{ fontSize: '0.72rem', color: 'var(--c-gris)' }}>
              💡 Ctrl+P para guardar como PDF para nómina
            </span>
          </div>
        </>
      )}
    </div>
  )
}
