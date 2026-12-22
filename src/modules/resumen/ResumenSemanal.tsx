/**
 * ResumenSemanal — Digest de la semana para revisión del lunes
 * Compara esta semana vs semana anterior en ventas, propinas y equipo.
 */
import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import { supabase } from '../../shared/api/supabase'
import { COLUMNAS_POZO, leerPozos } from '../../shared/api/pozoPropinas'
import type { TurnoPozo } from '../../shared/utils/pozoPropinas'
import { todayCR, fi } from '../../shared/utils'
import { ventasDelRango } from '../ventas/ventasFuente'
import { ventasDeLaSemana } from './ventasSemana'
import { ventaPorPersonaDeTotales } from '../ventas/indicadores'
import { ErrorLectura } from '../../shared/ui/estandar'
import { leyendo, queNoSeLeyo } from './lecturaFallida'

// ── Date helpers ───────────────────────────────────────────────
function startOfWeek(date: string): string {
  const d = new Date(date + 'T12:00:00')
  const day = d.getDay() // 0=Dom, 1=Lun...
  const diff = day === 0 ? -6 : 1 - day // CR week starts Monday
  d.setDate(d.getDate() + diff)
  return d.toISOString().slice(0, 10)
}
function addDays(date: string, n: number): string {
  const d = new Date(date + 'T12:00:00')
  d.setDate(d.getDate() + n)
  return d.toISOString().slice(0, 10)
}
function fmtShort(d: string): string {
  const [, m, dd] = d.split('-')
  const MSHORT = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic']
  return `${Number(dd)} ${MSHORT[Number(m)-1]}`
}

// Mientras la semana no terminó, comparar contra la semana anterior completa
// da un ▼ engañoso: se muestra «En curso» en vez del %.
function semanaEnCurso(today: string, semanaHasta: string): boolean {
  return today <= semanaHasta
}

const DAYS_CR = ['Dom','Lun','Mar','Mié','Jue','Vie','Sáb']
function dowLabel(date: string): string {
  return DAYS_CR[new Date(date + 'T12:00:00').getDay()]
}

// ── Weekly snapshot ─────────────────────────────────────────────
interface DayData { fecha: string; ventaNeta: number; pax: number }
interface SalData { nombre: string; total: number; pax: number; promPax: number; days: number }
interface WeekSnapshot {
  from: string; to: string
  ventaNeta: number; ventaBruta: number; pax: number; promPax: number
  days: DayData[]
  topSal: SalData[]
  propinas: number; propTurnos: number
  bestDay: DayData | null; worstDay: DayData | null
}

async function fetchWeek(from: string, to: string): Promise<WeekSnapshot> {
  // Ventas: del PoS (16-nov: nunca más el xls). Un día sin factura no aparece.
  const { dias } = await leyendo('las ventas', ventasDelRango(from, to))
  const { ventaNeta, ventaBruta, pax, promPax, days, salMap } = ventasDeLaSemana(dias)

  // Propinas: el pozo de cada turno cerrado (el total guardado al cerrar, con la electrónica de cada salonero)
  const turnos = await leyendo('las propinas', (async () => {
    const { data, error } = await supabase
      .from('tip_sessions').select(COLUMNAS_POZO)
      .eq('status','closed').gte('session_date', from).lte('session_date', to)
    if (error) throw new Error(error.message)
    return [...(await leerPozos((data ?? []) as unknown as TurnoPozo[])).values()]
  })())
  const propinas = turnos.reduce((a, b) => a + b, 0)

  const sortedDays = [...days].sort((a, b) => b.ventaNeta - a.ventaNeta)
  const topSal = Object.entries(salMap)
    .map(([nombre, d]) => ({ nombre, total: d.total, pax: d.pax, days: d.days, promPax: ventaPorPersonaDeTotales(d.salon, d.pax) ?? 0 }))
    .sort((a, b) => b.promPax - a.promPax)
    .slice(0, 5)

  return {
    from, to, ventaNeta, ventaBruta, pax,
    // D4: salón ÷ personas (antes, neta TOTAL ÷ personas: sumaba el delivery).
    promPax,
    days: days.sort((a, b) => a.fecha.localeCompare(b.fecha)),
    topSal,
    propinas,
    propTurnos: turnos.length,
    bestDay:  sortedDays[0]  ?? null,
    worstDay: sortedDays[sortedDays.length - 1] ?? null,
  }
}

// ── Component ───────────────────────────────────────────────────
export default function ResumenSemanal() {
  const { profile } = useAuth()
  const navigate    = useNavigate()
  const today       = todayCR()

  const weekStarts = useMemo(() => {
    const current  = startOfWeek(today)
    const previous = startOfWeek(addDays(current, -1))
    return { current, previous }
  }, [today])

  const [thisWeek, setThisWeek]   = useState<WeekSnapshot | null>(null)
  const [lastWeek, setLastWeek]   = useState<WeekSnapshot | null>(null)
  const [loading, setLoading]     = useState(true)
  /** Qué no se pudo leer («las ventas», «las propinas»). Con algo sin leer no hay números ni «Compartir». */
  const [fallo, setFallo]         = useState<string | null>(null)
  const vuelta = useRef(0)

  const cargar = useCallback(() => {
    const mia = ++vuelta.current   // una lectura vieja que termina tarde no pisa a la nueva
    const tw_from = weekStarts.current
    const tw_to   = addDays(tw_from, 6)
    const lw_from = weekStarts.previous
    const lw_to   = addDays(lw_from, 6)

    setLoading(true)
    Promise.all([fetchWeek(tw_from, tw_to), fetchWeek(lw_from, lw_to)])
      .then(([tw, lw]) => { if (mia === vuelta.current) { setThisWeek(tw); setLastWeek(lw); setFallo(null) } })
      .catch(e => { console.error(e); if (mia === vuelta.current) { setThisWeek(null); setLastWeek(null); setFallo(queNoSeLeyo(e)) } })
      .finally(() => { if (mia === vuelta.current) setLoading(false) })
  }, [weekStarts])
  useEffect(() => { cargar() }, [cargar])

  const varVenta = thisWeek && lastWeek && lastWeek.ventaNeta > 0
    ? ((thisWeek.ventaNeta - lastWeek.ventaNeta) / lastWeek.ventaNeta * 100)
    : null
  const varProp = thisWeek && lastWeek && lastWeek.propinas > 0
    ? ((thisWeek.propinas - lastWeek.propinas) / lastWeek.propinas * 100)
    : null

  const enCurso = thisWeek ? semanaEnCurso(today, thisWeek.to) : false

  const isManager = ['owner','manager','contador'].includes(profile?.role ?? '')
  const [copied, setCopied] = useState(false)

  const buildWeekShare = () => {
    if (!thisWeek) return ''
    const pctV = enCurso ? ' (semana en curso)' : varVenta !== null ? ` (${varVenta >= 0 ? '▲' : '▼'}${Math.abs(varVenta).toFixed(1)}% vs sem ant)` : ''
    const pctP = enCurso ? '' : varProp !== null ? ` (${varProp >= 0 ? '▲' : '▼'}${Math.abs(varProp).toFixed(1)}% vs sem ant)` : ''
    return [
      `📅 *SATORI — Semana ${fmtShort(thisWeek.from)} al ${fmtShort(thisWeek.to)}*`,
      '━━━━━━━━━━━━━━━━━━━━',
      `💰 Ventas: *${fi(thisWeek.ventaNeta)}*${pctV}`,
      thisWeek.pax > 0 ? `👥 PAX: ${thisWeek.pax}  •  Prom/PAX: *${fi(thisWeek.promPax)}*` : '',
      thisWeek.propinas > 0 ? `💵 Propinas: *${fi(thisWeek.propinas)}*${pctP}` : '',
      thisWeek.days.length > 0 ? `📆 ${thisWeek.days.length} días trabajados` : '',
      '━━━━━━━━━━━━━━━━━━━━',
      '_Satori · Santa Teresa, CR_',
    ].filter(Boolean).join('\n')
  }

  async function doShare() {
    const text = buildWeekShare()
    if (navigator.share) { try { await navigator.share({ text }); return } catch (_) {} }
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2500) }
    catch (_) { window.prompt('Copiá:', text) }
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--c-panel)', fontFamily: 'var(--font-sans)', color: 'var(--c-tinta)' }}>

      {/* Header */}
      <div style={{ background: 'var(--c-panel)', borderBottom: '1px solid var(--c-linea)', padding: '0 1.75rem', height: 52, display: 'flex', alignItems: 'center', justifyContent: 'space-between', position: 'sticky', top: 0, zIndex: 100 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          {/* A11 · Daruma como el ::before de los otros módulos: 22×24 y 1rem hasta el kanji */}
          <img src={`${import.meta.env.BASE_URL}marca/daruma.png`} alt="" width={22} height={24} style={{ display: 'block', flex: '0 0 auto', objectFit: 'contain', marginRight: '0.25rem' }} />
          <span style={{ fontFamily: 'var(--font-serif)', fontSize: '1.3rem', color: 'var(--c-oro-texto)' }}>週</span>
          <div>
            <div style={{ fontFamily: 'var(--font-serif)', fontWeight: 700, fontSize: '0.9rem', color: 'var(--c-oro-texto)' }}>Semana</div>
            <div style={{ fontSize: '0.6rem', color: 'var(--c-gris)' }}>Satori</div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          {thisWeek && (
            <span style={{ fontSize: '0.72rem', color: 'var(--c-gris)' }}>
              {fmtShort(thisWeek.from)} — {fmtShort(thisWeek.to)}
            </span>
          )}
          {thisWeek && thisWeek.ventaNeta > 0 && (
            <button onClick={doShare}
              style={{ padding:'4px 10px', borderRadius:2, border:'1px solid var(--c-musgo-borde)', background: copied ? 'var(--c-musgo-fondo)' : 'transparent', color: copied ? 'var(--c-musgo)' : 'var(--c-gris)', fontSize:'0.72rem', cursor:'pointer' }}>
              {copied ? '✓ Copiado' : '📤 Compartir'}
            </button>
          )}
          <button className="cash-back-btn" style={{ borderColor: 'var(--c-linea)', color: 'var(--c-gris)' }} onClick={() => navigate('/')}>← Inicio</button>
        </div>
      </div>

      <div style={{ background: 'var(--c-panel)', color: 'var(--c-tinta)', minHeight: 'calc(100vh - 52px)', padding: '1.5rem' }}>
        {fallo ? (
          <ErrorLectura titulo={`No se pudieron leer ${fallo}.`} onReintentar={cargar} reintentando={loading}>
            No quiere decir que no hubo: por eso no se muestran números ni se puede compartir. Revisá la conexión y reintentá.
          </ErrorLectura>
        ) : loading ? (
          <div style={{ padding: '4rem', textAlign: 'center', color: 'var(--c-gris)' }}>Cargando semana…</div>
        ) : !thisWeek ? null : (
          <>
            {/* Main KPIs vs last week */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '0.875rem', marginBottom: '1.5rem' }}>
              {[
                {
                  label: 'Ventas esta semana',
                  val: fi(thisWeek.ventaNeta),
                  sub: lastWeek && lastWeek.ventaNeta > 0 ? fi(lastWeek.ventaNeta) + ' sem. ant.' : undefined,
                  var: varVenta,
                  color: 'var(--c-oro-texto)',
                  border: 'var(--c-oro)',
                },
                {
                  label: 'PAX totales',
                  val: String(thisWeek.pax),
                  sub: 'Prom/PAX: ' + fi(thisWeek.promPax),
                  color: 'var(--c-tinta)',
                  border: 'var(--c-musgo)',
                },
                {
                  label: 'Propinas pagadas',
                  val: fi(thisWeek.propinas),
                  sub: `${thisWeek.propTurnos} turnos`,
                  var: varProp,
                  color: 'var(--c-musgo)',
                  border: 'var(--c-musgo)',
                },
                {
                  label: 'Días trabajados',
                  val: String(thisWeek.days.filter(d => d.ventaNeta > 0).length),
                  sub: `de ${thisWeek.days.length} días esta semana`,
                  color: 'var(--c-tinta)',
                  border: 'var(--c-linea)',
                },
              ].map(k => (
                <div key={k.label} style={{ background: 'var(--c-panel)', color: 'var(--c-tinta)', borderRadius: 3, padding: '1rem 1.1rem', borderLeft: `3px solid ${k.border}` }}>
                  <div style={{ fontSize: '0.62rem', color: 'var(--c-gris)', marginBottom: '0.3rem' }}>{k.label}</div>
                  <div style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontSize: '1.1rem', fontWeight: 800, color: k.color, lineHeight: 1 }}>{k.val}</div>
                  {k.sub && <div style={{ fontSize: '0.65rem', color: 'var(--c-gris)', marginTop: '0.2rem' }}>{k.sub}</div>}
                  {k.var !== null && k.var !== undefined && enCurso && (
                    <div style={{ fontSize: '0.72rem', fontWeight: 700, marginTop: '0.2rem', color: 'var(--c-gris)' }}>
                      En curso
                    </div>
                  )}
                  {k.var !== null && k.var !== undefined && !enCurso && (
                    <div style={{ fontSize: '0.72rem', fontWeight: 700, marginTop: '0.2rem', color: k.var >= 0 ? 'var(--c-musgo)' : 'var(--c-laca)' }}>
                      {k.var >= 0 ? '▲' : '▼'} {Math.abs(k.var).toFixed(1)}% vs sem. ant.
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Day-by-day bars */}
            {thisWeek.days.filter(d => d.ventaNeta > 0).length > 0 && (
              <div style={{ background: 'var(--c-panel)', color: 'var(--c-tinta)', borderRadius: 3, padding: '1.1rem', marginBottom: '1.25rem' }}>
                <div style={{ fontSize: '0.68rem', color: 'var(--c-oro-texto)', marginBottom: '0.75rem', fontWeight: 700 }}>Ventas por día</div>
                {(() => {
                  const maxV = Math.max(...thisWeek.days.map(d => d.ventaNeta), 1)
                  return thisWeek.days.filter(d => d.ventaNeta > 0).map(d => (
                    <div key={d.fecha} style={{ display: 'flex', alignItems: 'center', gap: '0.625rem', marginBottom: '0.4rem' }}>
                      <div style={{ width: 36, fontSize: '0.68rem', color: 'var(--c-gris)', flexShrink: 0 }}>
                        {dowLabel(d.fecha)}
                      </div>
                      <div style={{ flex: 1, height: 14, background: 'var(--c-panel)', borderRadius: 2, overflow: 'hidden' }}>
                        <div style={{
                          height: '100%',
                          width: `${d.ventaNeta / maxV * 100}%`,
                          background: d.fecha === thisWeek.bestDay?.fecha ? 'var(--c-oro)' : 'var(--c-gris-claro)',
                          borderRadius: 2,
                          transition: 'width 0.4s',
                        }} />
                      </div>
                      <div style={{ width: 100, fontSize: '0.72rem', textAlign: 'right', fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: d.fecha === thisWeek.bestDay?.fecha ? 'var(--c-oro-texto)' : 'var(--c-tinta)' }}>
                        {fi(d.ventaNeta)}
                      </div>
                    </div>
                  ))
                })()}
                {thisWeek.bestDay && (
                  <div style={{ marginTop: '0.5rem', fontSize: '0.68rem', color: 'var(--c-gris)', borderTop: '1px solid var(--c-linea)', paddingTop: '0.5rem' }}>
                    Mejor día: <strong style={{ color: 'var(--c-oro-texto)' }}>{dowLabel(thisWeek.bestDay.fecha)} {fmtShort(thisWeek.bestDay.fecha)}</strong> — {fi(thisWeek.bestDay.ventaNeta)}
                    {thisWeek.worstDay && thisWeek.worstDay.fecha !== thisWeek.bestDay.fecha && (
                      <span style={{ marginLeft: '1rem' }}>
                        Más bajo: <strong style={{ color: 'var(--c-gris)' }}>{dowLabel(thisWeek.worstDay.fecha)}</strong> — {fi(thisWeek.worstDay.ventaNeta)}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Split: saloneros + last week comparison */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.25rem' }}>

              {/* Top saloneros */}
              {thisWeek.topSal.length > 0 && (
                <div style={{ background: 'var(--c-panel)', color: 'var(--c-tinta)', borderRadius: 3, padding: '1.1rem' }}>
                  <div style={{ fontSize: '0.68rem', color: 'var(--c-oro-texto)', marginBottom: '0.75rem', fontWeight: 700 }}>
                    🏆 Top Prom/PAX
                  </div>
                  {thisWeek.topSal.map((s, i) => (
                    <div key={s.nombre} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.35rem 0', borderBottom: '1px solid var(--c-linea)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <span style={{ fontSize: '0.82rem' }}>{i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i+1}.`}</span>
                        <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>{s.nombre}</span>
                        <span style={{ fontSize: '0.62rem', color: 'var(--c-gris)' }}>{s.days}d</span>
                      </div>
                      <span style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontWeight: 700, fontSize: '0.85rem', color: 'var(--c-oro-texto)' }}>
                        {fi(s.promPax)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* vs last week */}
              {lastWeek && lastWeek.ventaNeta > 0 && (
                <div style={{ background: 'var(--c-panel)', color: 'var(--c-tinta)', borderRadius: 3, padding: '1.1rem' }}>
                  <div style={{ fontSize: '0.68rem', color: 'var(--c-gris)', marginBottom: '0.75rem', fontWeight: 700 }}>
                    vs Semana anterior ({fmtShort(lastWeek.from)}–{fmtShort(lastWeek.to)})
                  </div>
                  {[
                    { label: 'Ventas', cur: thisWeek.ventaNeta, prev: lastWeek.ventaNeta, esConteo: false },
                    { label: 'PAX', cur: thisWeek.pax, prev: lastWeek.pax, esConteo: true },
                    { label: 'Prom/PAX', cur: thisWeek.promPax, prev: lastWeek.promPax, esConteo: false },
                    { label: 'Propinas', cur: thisWeek.propinas, prev: lastWeek.propinas, esConteo: false },
                  ].map(row => {
                    const diff = row.prev > 0 ? (row.cur - row.prev) / row.prev * 100 : null
                    const col  = diff === null ? 'var(--c-gris)' : diff >= 0 ? 'var(--c-musgo)' : 'var(--c-laca)'
                    return (
                      <div key={row.label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.35rem 0', borderBottom: '1px solid var(--c-linea)', fontSize: '0.8rem' }}>
                        <span style={{ color: 'var(--c-gris)' }}>{row.label}</span>
                        <div style={{ textAlign: 'right' }}>
                          <span style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{row.esConteo ? row.cur.toLocaleString('es-CR') : fi(row.cur)}</span>
                          {enCurso && (
                            <span style={{ marginLeft: '0.5rem', fontSize: '0.65rem', fontWeight: 700, color: 'var(--c-gris)' }}>
                              En curso
                            </span>
                          )}
                          {diff !== null && !enCurso && (
                            <span style={{ marginLeft: '0.5rem', fontSize: '0.65rem', fontWeight: 700, color: col }}>
                              {diff >= 0 ? '▲' : '▼'}{Math.abs(diff).toFixed(0)}%
                            </span>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Quick links */}
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              {isManager && [
                { path: '/ventas',   label: '売 Ventas completo' },
                { path: '/propinas', label: '心 Propinas' },
                { path: '/caja',     label: '金 Caja' },
                { path: '/resumen',  label: '日 Resumen diario' },
              ].map(l => (
                <button key={l.path} onClick={() => navigate(l.path)}
                  style={{ background: 'var(--c-panel)', border: '1px solid var(--c-linea)', borderRadius: 2, padding: '0.4rem 0.875rem', color: 'var(--c-gris)', fontSize: '0.72rem', cursor: 'pointer', letterSpacing: '0.06em' }}>
                  {l.label}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
