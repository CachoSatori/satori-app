import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import { supabase } from '../../shared/api/supabase'
import { COLUMNAS_POZO, leerPozos } from '../../shared/api/pozoPropinas'
import type { TurnoPozo } from '../../shared/utils/pozoPropinas'
import { leerCierreDe } from '../../shared/api/cuadroCierre'
import type { Cuadro } from '../cash/cuadro'
import { todayCR, fi, fd } from '../../shared/utils'
import { formatDate } from '../cash/cashUtils'
import { COLOR_TONO } from '../cash/textoDiferencia'
import { leerCajaDelDia, type CajaDia } from './cajaDelDia'
import { CORTE_POS, restarDias, ventasDelRango } from '../ventas/ventasFuente'
import { totalesDelDia } from '../ventas/totalesVentas'

// ── Types ─────────────────────────────────────────────────────
interface DaySnapshot {
  date: string

  // Ventas (del PoS, día CR de factura; `totalesDelDia` = la misma suma que el módulo Ventas)
  ventaNeta:   number
  ventaBruta:  number
  salon:       number
  delivery:    number
  pax:         number
  promPax:     number
  hasVentas:   boolean
  /** La lectura del PoS falló (no es lo mismo que «no hubo ventas»). */
  ventasError: boolean

  // Caja por fecha, la misma cuenta que Movimientos (24-dic). 'fallo' = no se pudo leer (no es lo mismo que ₡0 ni «sin turno»).
  caja:          CajaDia | 'fallo'
  /** Si el Cierre del día cuadró. `mediodia` = falta cerrar la noche; null = el día no tiene cierre. */
  cierre:        Cuadro | 'mediodia' | null | 'fallo'

  // Propinas: TODOS los turnos del día (antes, uno solo); el pozo de cada uno, de `leerPozos`
  tipPool:    number
  tipPayout:  number
  tipWorkers: number
  hasTips:    boolean
  tipTurnos:  number
  /** No se pudieron leer (no es lo mismo que «sin turno»). */
  tipsError:  boolean
  tipsStatus: string
}

async function fetchSnapshot(date: string): Promise<DaySnapshot> {
  const snap: DaySnapshot = {
    date, hasVentas: false, ventasError: false, hasTips: false,
    ventaNeta: 0, ventaBruta: 0, salon: 0, delivery: 0, pax: 0, promPax: 0,
    caja: 'fallo', cierre: 'fallo',
    tipPool: 0, tipPayout: 0, tipWorkers: 0, tipTurnos: 0, tipsError: false, tipsStatus: '',
  }

  // Todas juntas; cada una falla por su cuenta
  const [ventasRes, cajaRes, cierreRes, tipsRes] = await Promise.allSettled([
    // Ventas: del PoS (16-nov: nunca más el xls)
    ventasDelRango(date, date),

    // Caja: antes solo lo que tenía turno, y las ventas del Cierre del día se guardan sin turno (24-dic)
    leerCajaDelDia(date),
    leerCierreDe(date),

    // Tips — show open OR closed sessions (INT-4 FIX)
    supabase.from('tip_sessions')
      .select(COLUMNAS_POZO)
      .eq('session_date', date),
  ])

  // Process ventas
  if (ventasRes.status === 'fulfilled') {
    const t = totalesDelDia(ventasRes.value.dias[date])
    snap.hasVentas  = t.ventaNeta > 0
    snap.ventaNeta  = t.ventaNeta
    snap.ventaBruta = t.ventaBruta
    snap.salon      = t.salon
    snap.delivery   = t.delivery
    snap.pax        = t.pax
    snap.promPax    = t.promPax
  } else {
    snap.ventasError = true
  }

  if (cajaRes.status === 'fulfilled') snap.caja = cajaRes.value
  else console.error(cajaRes.reason)
  if (cierreRes.status === 'fulfilled') snap.cierre = cierreRes.value
  else console.error(cierreRes.reason)

  // Propinas del día: la suma de sus turnos. Si algo no se lee, se dice: nunca un pozo a medias.
  try {
    if (tipsRes.status === 'rejected') throw tipsRes.reason
    if (tipsRes.value.error) throw new Error(tipsRes.value.error.message)
    const turnos = (tipsRes.value.data ?? []) as unknown as TurnoPozo[]
    if (turnos.length > 0) {
      const [pozos, pagos] = await Promise.all([
        leerPozos(turnos),
        supabase.from('tip_entries').select('employee_id, payout_crc').in('session_id', turnos.map(t => t.id)),
      ])
      if (pagos.error) throw new Error(pagos.error.message)
      const es = (pagos.data ?? []) as { employee_id: string; payout_crc: number | null }[]
      snap.hasTips    = true
      snap.tipTurnos  = turnos.length
      snap.tipsStatus = turnos.some(t => t.status === 'open') ? 'open' : 'closed'
      snap.tipPool    = [...pozos.values()].reduce((a, b) => a + b, 0)
      snap.tipPayout  = es.reduce((s, e) => s + (e.payout_crc ?? 0), 0)
      // una persona en dos turnos cuenta una vez
      snap.tipWorkers = new Set(es.filter(e => (e.payout_crc ?? 0) > 0).map(e => e.employee_id)).size
    }
  } catch (e) {
    console.error(e)
    snap.tipsError = true
  }

  return snap
}

// ── Caja: lo que dicen la pantalla y el texto de «Compartir» ──
const cerrado = (c: DaySnapshot['cierre']): c is Cuadro => typeof c === 'object' && c !== null
/** El día tuvo Caja: un turno, un movimiento o un cierre. */
const hayCaja = (s: DaySnapshot) => (s.caja !== 'fallo' && (s.caja.turnos.length > 0 || s.caja.movimientos > 0)) || cerrado(s.cierre) || s.cierre === 'mediodia'
/** El turno abierto si hay uno; si no, el más nuevo. */
const turnoDe = (s: DaySnapshot) => (s.caja === 'fallo' ? undefined : s.caja.turnos.find(t => t.status === 'open') ?? s.caja.turnos[0])

function textoCierre(c: DaySnapshot['cierre']): string {
  if (c === 'fallo') return 'no se pudo leer'
  if (c === 'mediodia') return 'falta cerrar la noche'
  return c === null ? 'sin cierre' : [c.titular, c.detalle].filter(Boolean).join(' · ')
}

/** Lo que hay que saber para leer los números de Caja de ese día. */
function notasCaja(s: DaySnapshot): string[] {
  if (s.caja === 'fallo') return []
  const { selladoEl, cierresDeOtroDia: otros } = s.caja
  return [
    cerrado(s.cierre) || s.cierre === 'fallo' ? '' : s.date === todayCR() ? 'Las ventas de hoy entran al hacer el Cierre del día.' : 'Este día no tiene Cierre del día.',
    selladoEl ? `Las ventas del cierre de este día cuentan el ${formatDate(selladoEl)}, cuando se selló.` : '',
    otros.length > 0 ? `Incluye las ventas ${otros.length === 1 ? 'del cierre' : 'de los cierres'} del ${otros.map(formatDate).join(', ')}, ${otros.length === 1 ? 'sellado' : 'sellados'} el ${formatDate(s.date)}.` : '',
  ].filter(Boolean)
}

// ── Share helper ──────────────────────────────────────────────
function buildShareText(date: string, snap: DaySnapshot): string {
  const dayLabel = new Date(date + 'T12:00:00').toLocaleDateString('es-CR', { weekday: 'long', day: 'numeric', month: 'long' })
  const lines: string[] = [
    `🍣 *SATORI — ${dayLabel}*`,
    '━━━━━━━━━━━━━━━━━━━━━',
  ]
  if (snap.hasVentas) {
    lines.push(`💰 Ventas: *${fi(snap.ventaNeta)}*`)
    if (snap.pax > 0) {
      lines.push(`👥 PAX: ${snap.pax}  •  Prom/PAX: *${fi(snap.promPax)}*`)
    }
    if (snap.delivery > 0) {
      lines.push(`🛵 Delivery: ${fi(snap.delivery)}  •  Salón: ${fi(snap.salon)}`)
    }
  } else {
    lines.push('📂 Ventas: sin ventas en el PoS')
  }
  lines.push('━━━━━━━━━━━━━━━━━━━━━')
  if (snap.hasTips) {
    const status = snap.tipsStatus === 'closed' ? '✅ cerrado' : '🔴 abierto'
    lines.push(`💵 Propinas: *${fi(snap.tipPool)}* (${snap.tipWorkers} emps) ${status}`)
  } else {
    lines.push(snap.tipsError ? '💵 Propinas: no se pudieron leer' : '💵 Propinas: sin turno')
  }
  if (snap.caja === 'fallo') {
    lines.push('🏦 Caja: no se pudo leer')
  } else if (hayCaja(snap)) {
    const { ingresos, egresos, resultado } = snap.caja.cuenta
    const turno = turnoDe(snap)
    const status = !turno ? 'sin turno' : turno.status === 'closed' ? '✅ cerrado' : '🔴 abierto'
    lines.push(`🏦 Caja: +${fi(ingresos.crc)} / -${fi(egresos.crc)} ${status}`)
    lines.push(`   Saldo: *${fi(resultado.crc)}*`)
    lines.push('   _Sin las ventas con tarjeta y con los pagos pendientes ya restados._')
    if (ingresos.usd !== 0 || egresos.usd !== 0) lines.push(`   Dólares aparte: +${fd(ingresos.usd)} / -${fd(egresos.usd)}`)
    for (const n of notasCaja(snap)) lines.push(`   ${n}`)
  } else {
    lines.push('🏦 Caja: sin turno')
  }
  if (snap.cierre === 'fallo' || hayCaja(snap)) lines.push(`🔒 Cierre de caja: *${textoCierre(snap.cierre)}*`)
  lines.push('━━━━━━━━━━━━━━━━━━━━━')
  lines.push('_Satori Sushi Bar · Santa Teresa, CR_')
  return lines.join('\n')
}

async function shareResumen(text: string, setCopied: (v: boolean) => void) {
  // Try Web Share API (mobile)
  if (navigator.share) {
    try { await navigator.share({ text }); return } catch (_) { /* fallback */ }
  }
  // Fallback: clipboard
  try {
    await navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2500)
  } catch (_) {
    // Last resort: prompt
    window.prompt('Copiá el texto:', text)
  }
}

// ── Component ─────────────────────────────────────────────────
export default function ResumenDiario() {
  const { profile } = useAuth()
  const navigate    = useNavigate()
  const today       = todayCR()
  const [date, setDate]         = useState(today)
  const [snap, setSnap]         = useState<DaySnapshot | null>(null)
  const [loading, setLoading]   = useState(true)
  const [copied, setCopied]     = useState(false)
  useEffect(() => {
    setLoading(true)
    let vivo = true   // al pasar rápido de día, la respuesta del anterior no pisa la del elegido
    fetchSnapshot(date)
      .then(s => { if (vivo) setSnap(s) })
      .catch(console.error)
      .finally(() => { if (vivo) setLoading(false) })
    return () => { vivo = false }
  }, [date])

  // Día a día (antes saltaba entre los días con xls cargado; ahora todo día tiene PoS).
  const hasPrev  = date > CORTE_POS
  const hasNext  = date < today
  const goPrev   = () => { if (hasPrev) setDate(restarDias(date, 1)) }
  const goNext   = () => { if (hasNext) setDate(restarDias(date, -1)) }
  const goToday  = () => setDate(today)

  const isOwner = profile?.role === 'owner' || profile?.role === 'manager' || profile?.role === 'contador'

  return (
    <div className="resumen-module">
      {/* Header */}
      <div className="resumen-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <span style={{ fontFamily: 'var(--font-serif)', fontSize: '1.4rem', color: 'var(--c-oro-texto)' }}>日</span>
          <div>
            <div style={{ fontFamily: 'var(--font-serif)', fontWeight: 700, fontSize: '1rem', color: 'var(--c-oro-texto)' }}>
              Resumen del Día
            </div>
            <div style={{ fontSize: '0.6rem', color: 'var(--c-gris)' }}>
              Satori · Santa Teresa
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <input
            type="date"
            value={date}
            max={todayCR()}
            onChange={e => setDate(e.target.value)}
            style={{ background: 'var(--c-panel)', border: '1px solid var(--c-linea)', borderRadius: 2, padding: '0.35rem 0.5rem', color: 'var(--c-tinta)', fontSize: '0.82rem', fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums' }}
          />
          {snap && (snap.hasVentas || snap.hasTips || hayCaja(snap)) && (
            <button
              onClick={() => shareResumen(buildShareText(date, snap), setCopied)}
              style={{ padding:'0.35rem 0.75rem', borderRadius:2, border:'1px solid var(--c-musgo-borde)', background: copied ? 'var(--c-musgo-fondo)' : 'transparent', color: copied ? 'var(--c-musgo)' : 'var(--c-musgo)', fontSize:'0.75rem', cursor:'pointer', whiteSpace:'nowrap', transition:'all .2s' }}>
              {copied ? '✓ Copiado' : '📤 Compartir'}
            </button>
          )}
          <button className="cash-back-btn" style={{ borderColor: 'var(--c-linea)', color: 'var(--c-gris)' }}
            onClick={() => navigate('/')}>← Inicio</button>
        </div>
      </div>

      {/* Day navigation bar */}
      <div style={{ background:'var(--c-panel)', borderBottom:'1px solid var(--c-linea)', padding:'0.4rem 1rem', display:'flex', alignItems:'center', justifyContent:'space-between', gap:'0.5rem' }}>
        <button onClick={goPrev} disabled={!hasPrev}
          style={{ padding:'4px 12px', borderRadius:2, border:'1px solid var(--c-linea)', background:'transparent', color: hasPrev ? 'var(--c-gris)' : 'var(--c-gris-claro)', cursor: hasPrev ? 'pointer' : 'default', fontSize:'0.8rem' }}>
          ‹ Anterior
        </button>
        <div style={{ fontSize:'0.72rem', color:'var(--c-gris)', textAlign:'center' }}>
          {new Date(date + 'T12:00:00').toLocaleDateString('es-CR', { weekday:'long', day:'numeric', month:'long', year:'numeric' })}
          {date !== today && (
            <button onClick={goToday}
              style={{ marginLeft:'0.75rem', fontSize:'0.65rem', padding:'2px 8px', border:'1px solid var(--c-linea)', background:'transparent', color:'var(--c-oro-texto)', borderRadius:10, cursor:'pointer' }}>
              Hoy
            </button>
          )}
        </div>
        <button onClick={goNext} disabled={!hasNext}
          style={{ padding:'4px 12px', borderRadius:2, border:'1px solid var(--c-linea)', background:'transparent', color: hasNext ? 'var(--c-gris)' : 'var(--c-gris-claro)', cursor: hasNext ? 'pointer' : 'default', fontSize:'0.8rem' }}>
          Siguiente ›
        </button>
      </div>

      {loading ? (
        <div className="resumen-body">
          <div style={{ padding: '4rem', textAlign: 'center', color: 'var(--c-gris)' }}>Cargando…</div>
        </div>
      ) : snap ? (
        <div className="resumen-body">
          <div className="resumen-date-label" style={{ display:'none' }}>
            {new Date(date + 'T12:00:00').toLocaleDateString('es-CR', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
          </div>

          <div className="resumen-grid">

            {/* ── VENTAS ── */}
            <div className={`resumen-card ${snap.hasVentas ? '' : 'empty'}`} onClick={() => navigate('/ventas')}>
              <div className="resumen-card-header">
                <span className="resumen-card-kanji">売</span>
                <div>
                  <div className="resumen-card-title">Ventas</div>
                  <div className="resumen-card-sub">POS del día</div>
                </div>
                {snap.hasVentas
                  ? <span className="resumen-status ok">✓ Cargado</span>
                  : <span className="resumen-status pending">Sin datos</span>}
              </div>
              {snap.hasVentas ? (
                <div className="resumen-card-body">
                  <div className="resumen-kpi-row">
                    <div className="resumen-kpi">
                      <div className="resumen-kpi-label">Venta Neta</div>
                      <div className="resumen-kpi-val gold">{fi(snap.ventaNeta)}</div>
                    </div>
                    <div className="resumen-kpi">
                      <div className="resumen-kpi-label">PAX</div>
                      <div className="resumen-kpi-val">{snap.pax}</div>
                    </div>
                    <div className="resumen-kpi">
                      <div className="resumen-kpi-label">Prom/PAX</div>
                      <div className="resumen-kpi-val">{fi(snap.promPax)}</div>
                    </div>
                  </div>
                  <div className="resumen-split-bar">
                    <div style={{ fontSize: '0.72rem', color: 'var(--c-gris)', marginBottom: '0.3rem' }}>
                      Salón {fi(snap.salon)} · Delivery {fi(snap.delivery)}
                    </div>
                    {snap.ventaNeta > 0 && (
                      <div style={{ height: 4, background: 'var(--c-panel)', borderRadius: 2, overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: `${snap.salon/snap.ventaNeta*100}%`, background: 'var(--c-teal)' }} />
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="resumen-empty-hint">{snap.ventasError ? 'No se pudieron leer las ventas del PoS' : 'El PoS no tiene ventas de este día'}</div>
              )}
            </div>

            {/* ── CAJA ── */}
            {isOwner && <TarjetaCaja snap={snap} esHoy={date === today} onIr={() => navigate('/caja')} />}

            {/* ── PROPINAS ── */}
            {isOwner && (
              <div className={`resumen-card ${snap.hasTips ? '' : 'empty'}`} onClick={() => navigate('/propinas')}>
                <div className="resumen-card-header">
                  <span className="resumen-card-kanji">心</span>
                  <div>
                    <div className="resumen-card-title">Propinas</div>
                    <div className="resumen-card-sub">{snap.tipTurnos > 1 ? `Pool del día · ${snap.tipTurnos} turnos` : 'Pool del turno'}</div>
                  </div>
                  {snap.hasTips ? (
                    <span className={`resumen-status ${snap.tipsStatus === 'closed' ? 'ok' : 'open'}`}>
                      {snap.tipsStatus === 'closed' ? '✓ Cerrado' : '● Abierto'}
                    </span>
                  ) : <span className="resumen-status pending">{snap.tipsError ? 'Sin comprobar' : 'Sin turno'}</span>}
                </div>
                {snap.hasTips ? (
                  <div className="resumen-card-body">
                    <div className="resumen-kpi-row">
                      <div className="resumen-kpi">
                        <div className="resumen-kpi-label">Pool total</div>
                        <div className="resumen-kpi-val gold">{fi(snap.tipPool)}</div>
                      </div>
                      <div className="resumen-kpi">
                        <div className="resumen-kpi-label">Distribuido</div>
                        <div className="resumen-kpi-val" style={{ color: 'var(--c-musgo)' }}>{fi(snap.tipPayout)}</div>
                      </div>
                      <div className="resumen-kpi">
                        <div className="resumen-kpi-label">Empleados</div>
                        <div className="resumen-kpi-val">{snap.tipWorkers}</div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="resumen-empty-hint">{snap.tipsError ? 'No se pudieron leer las propinas' : 'Cerrá el turno de propinas'}</div>
                )}
              </div>
            )}

          </div>

          {/* 24-dic (dueño): se fue «Diferencia ventas vs caja» (comparaba la venta con tarjeta contra el efectivo: nunca cuadraba). */}
          {isOwner && (snap.cierre === 'fallo' || hayCaja(snap)) && (
            <div className="resumen-reconcile">
              <div className="resumen-reconcile-title">Cuadre del día</div>
              <div className="resumen-reconcile-row" data-testid="cierre-cuadro" style={{ gap: '0.75rem', borderBottom: 'none' }}>
                <span>Cierre de caja</span>
                <strong style={{ textAlign: 'right', color: cerrado(snap.cierre) && snap.cierre.tono ? COLOR_TONO[snap.cierre.tono] : 'var(--c-gris)' }}>
                  {textoCierre(snap.cierre)}
                </strong>
              </div>
              {(snap.hasVentas || snap.hasTips || snap.caja !== 'fallo') && (
                <div className="resumen-reconcile-title" style={{ margin: '0.875rem 0 0.25rem' }}>Otros números del día (no son una resta)</div>
              )}
              {snap.hasVentas && (
                <div className="resumen-reconcile-row">
                  <span>Venta neta (POS)</span>
                  <strong>{fi(snap.ventaNeta)}</strong>
                </div>
              )}
              {snap.caja !== 'fallo' && (
                <div className="resumen-reconcile-row">
                  <span>Ingresos de Caja (sin tarjeta)</span>
                  <strong>{fi(snap.caja.cuenta.ingresos.crc)}</strong>
                </div>
              )}
              {snap.hasTips && (
                <div className="resumen-reconcile-row">
                  <span>Propinas distribuidas</span>
                  <strong>{fi(snap.tipPayout)}</strong>
                </div>
              )}
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}

/** Los dólares van aparte, sin convertir, como en Caja → Resumen. */
const Kpi = ({ nombre, crc, usd, color }: { nombre: string; crc: number; usd: number; color: string }) => (
  <div className="resumen-kpi">
    <div className="resumen-kpi-label">{nombre}</div>
    <div className="resumen-kpi-val" style={{ color }}>{fi(crc)}</div>
    {usd !== 0 && <div style={{ fontSize: '0.72rem', color: 'var(--c-azul)', fontVariantNumeric: 'tabular-nums' }}>{fd(usd)} aparte</div>}
  </div>
)

function TarjetaCaja({ snap, esHoy, onIr }: { snap: DaySnapshot; esHoy: boolean; onIr: () => void }) {
  const { caja } = snap, hay = hayCaja(snap), turno = turnoDe(snap)
  return (
    <div className={`resumen-card ${hay && caja !== 'fallo' ? '' : 'empty'}`} data-testid="tarjeta-caja" onClick={onIr}>
      <div className="resumen-card-header">
        <span className="resumen-card-kanji">金</span>
        <div>
          <div className="resumen-card-title">Caja</div>
          <div className="resumen-card-sub">{turno?.cajero_name || 'Movimientos del día'}</div>
        </div>
        {turno
          ? <span className={`resumen-status ${turno.status === 'closed' ? 'ok' : 'open'}`}>{turno.status === 'closed' ? '✓ Cerrado' : '● Abierto'}</span>
          : <span className="resumen-status pending">{caja === 'fallo' ? 'Sin comprobar' : 'Sin turno'}</span>}
      </div>
      {caja === 'fallo' ? (
        <div className="resumen-empty-hint">No se pudo leer la Caja de este día</div>
      ) : hay ? (
        <div className="resumen-card-body">
          <div className="resumen-kpi-row">
            <Kpi nombre="Ingresos" {...caja.cuenta.ingresos} color="var(--c-musgo)" />
            <Kpi nombre="Egresos" {...caja.cuenta.egresos} color="var(--c-laca)" />
            <Kpi nombre="Saldo" {...caja.cuenta.resultado} color={caja.cuenta.resultado.crc >= 0 ? 'var(--c-musgo)' : 'var(--c-laca)'} />
          </div>
          {['Efectivo y banco, con lo pendiente ya restado y sin las ventas con tarjeta. Igual que en Movimientos.', ...notasCaja(snap)].map(n => (
            <p key={n} style={{ fontSize: '0.72rem', color: 'var(--c-gris)', lineHeight: 1.45, margin: '0.6rem 0 0' }}>{n}</p>
          ))}
        </div>
      ) : (
        <div className="resumen-empty-hint">{esHoy ? 'Abrí el turno de caja' : 'Sin turno ni movimientos de Caja este día'}</div>
      )}
    </div>
  )
}
