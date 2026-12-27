/**
 * ReporteMensual (unificado) — consolida Ventas + Propinas + Caja de un mes
 * Ruta: /reporte-mensual  ·  lazy-loaded en App.tsx
 *
 * - Selector de mes/año (default: mes actual)
 * - Ventas: total neto, PAX, Prom/PAX, mejor/peor día, % contra los mismos días del mes anterior (`mismosDias`)
 * - Propinas: pool total, desglose Q1/Q2, top 3 earners, cantidad de turnos
 * - Caja: ingresos, egresos y resultado del mes, iguales a Movimientos y Caja → Resumen (`cajaDelMes.ts`), con sus avisos
 * - Compartir (navigator.share → WhatsApp, fallback clipboard) + Imprimir
 *
 * Datos de ventas: del PoS (16-nov, nunca más el xls), solo el mes elegido y el anterior
 * (`ventasDelRango`); antes del corte del PoS (2024-01-05), `ventas_hist` (`cargarHistEager`).
 * Para propinas consulta el rango del mes vía supabase.
 */
import { ventaPorPersonaDeTotales } from '../ventas/indicadores'
import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { COLUMNAS_POZO, leerPozos } from '../../shared/api/pozoPropinas'
import type { TurnoPozo } from '../../shared/utils/pozoPropinas'
import { supabase } from '../../shared/api/supabase'
import { cargarHistEager, ventasDelRango } from '../../modules/ventas/ventasFuente'
import { getActiveEmployees } from '../../shared/api/tips'
import { monthRangeBounds } from '../../shared/utils/dateRange'
import type { DiasMap, HistMap } from '../../shared/types/ventas'
import type { Employee } from '../../shared/types/database'
import {
  getContabilidadDays, fi, fmtDate, fmtMonthLabel, daysInMonth, todayISO,
} from '../../modules/ventas/ventasUtils'
import { mesAnteriorDe, mismosDias, netaEnRango, textoMismosDias } from '../../modules/ventas/mismosDias'
import { fd } from '../../shared/utils'
import type { Monto } from '../../modules/cash/periodoCaja'
import { leerCajaDelMes, type CajaMes } from './cajaDelMes'
import { ErrorLectura } from '../../shared/ui/estandar'

// ── Types for the assembled report ──────────────────────────────
interface VentasBlock {
  totVN: number; pax: number; promPax: number; days: number
  maxDay: { fecha: string; ventaNeta: number } | null
  minDay: { fecha: string; ventaNeta: number } | null
  prevVN: number; varPct: number | null
  /** «1 al 22 de diciembre contra 1 al 22 de noviembre»; `null` si el mes todavía no tiene ventas. */
  comparado: string | null
}
interface PropinasBlock {
  pool: number; q1: number; q2: number; turnos: number
  top: Array<{ name: string; payout: number }>
}

// ── Data assembly ───────────────────────────────────────────────
function computeVentas(ym: string, dias: DiasMap, hist: HistMap): VentasBlock {
  const [y, m] = ym.split('-').map(Number)
  const days = getContabilidadDays(y, m, dias, hist)
  const totVN = days.reduce((s, d) => s + d.ventaNeta, 0)
  const pax   = days.reduce((s, d) => s + d.pax, 0)
  const salon = days.reduce((s, d) => s + d.salon, 0)
  const maxDay = days.length ? days.reduce((a, b) => (a.ventaNeta > b.ventaNeta ? a : b)) : null
  const minDay = days.length ? days.reduce((a, b) => (a.ventaNeta < b.ventaNeta ? a : b)) : null

  const prevYM = mesAnteriorDe(ym)
  const [py, pmn] = prevYM.split('-').map(Number)
  const comp = mismosDias(ym, prevYM, days)
  const prevVN = netaEnRango(getContabilidadDays(py, pmn, dias, hist), comp?.base)

  return {
    totVN, pax,
    promPax: ventaPorPersonaDeTotales(salon, pax) ?? 0,
    days: days.length,
    maxDay: maxDay ? { fecha: maxDay.fecha, ventaNeta: maxDay.ventaNeta } : null,
    minDay: minDay ? { fecha: minDay.fecha, ventaNeta: minDay.ventaNeta } : null,
    prevVN,
    varPct: prevVN > 0 ? ((totVN - prevVN) / prevVN) * 100 : null,
    comparado: comp && textoMismosDias(comp),
  }
}

async function fetchPropinas(ym: string, emps: Employee[]): Promise<PropinasBlock> {
  const empName = new Map(emps.map(e => [e.id, e.full_name]))

  const { data: sessions, error } = await supabase
    .from('tip_sessions')
    .select(`session_date,${COLUMNAS_POZO}`)
    .eq('status', 'closed')
    // Límite superior EXCLUSIVO = 1° del mes siguiente (no `${ym}-31`, fecha inválida → 400).
    .gte('session_date', monthRangeBounds(ym).start)
    .lt('session_date', monthRangeBounds(ym).endExclusive)
  if (error) throw new Error(error.message)

  const rows = (sessions ?? []) as unknown as Array<TurnoPozo & { session_date: string }>
  // El total guardado al cerrar cada turno, con la propina electrónica de cada salonero
  const pozos = await leerPozos(rows)

  let pool = 0, q1 = 0, q2 = 0
  for (const s of rows) {
    const p = pozos.get(s.id) ?? 0
    pool += p
    if (Number(s.session_date.slice(8, 10)) <= 15) q1 += p
    else q2 += p
  }

  // Top earners from entries
  const ids = rows.map(r => r.id)
  const top: Array<{ name: string; payout: number }> = []
  if (ids.length) {
    const { data: entries, error: errorPagos } = await supabase
      .from('tip_entries')
      .select('employee_id, payout_crc')
      .in('session_id', ids)
    if (errorPagos) throw new Error(errorPagos.message)
    const byEmp: Record<string, number> = {}
    for (const e of (entries ?? []) as Array<{ employee_id: string; payout_crc: number | null }>) {
      byEmp[e.employee_id] = (byEmp[e.employee_id] ?? 0) + (e.payout_crc ?? 0)
    }
    Object.entries(byEmp)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .forEach(([id, payout]) => top.push({ name: empName.get(id) ?? '—', payout }))
  }

  return { pool, q1, q2, turnos: rows.length, top }
}

// ── Caja: los ₡ y, aparte y sin convertir, los dólares ─────────
const conSigno = (n: number, f: (n: number) => string) => `${n > 0 ? '+' : ''}${f(n)}`
const montoTexto = ({ crc, usd }: Monto) => [crc !== 0 || usd === 0 ? fi(crc) : '', usd !== 0 ? fd(usd) : ''].filter(Boolean).join(' · ')
const aparte = (usd: number, texto = fd(usd)) => usd !== 0 ? `${texto} aparte` : undefined
/** Lo que hay que saber para leer los tres totales; igual en pantalla y al compartir. */
function notasCaja(c: CajaMes): string[] {
  const n = c.pendientes.cantidad
  return [
    ...c.avisos,   // primero qué es «Resultado»
    ...(n > 0 ? [`Pagos pendientes, ya contados en los totales: ${montoTexto(c.pendientes)} (${n}).`] : []),
    ...(c.saldoAFavor > 0 ? [`De los egresos, ${fi(c.saldoAFavor)} se cubrió con saldo a favor de proveedores: no se transfirió.`] : []),
    ...(c.noSuman.length > 0 ? [`No suman (tampoco en Movimientos): ${c.noSuman.map(x => `${x.nombre} ${montoTexto(x)}`).join(', ')}.`] : []),
  ]
}

// ── Share text ──────────────────────────────────────────────────
function buildShareText(ym: string, v: VentasBlock, p: PropinasBlock, c: CajaMes): string {
  const L: string[] = []
  L.push(`里 SATORI — Reporte ${fmtMonthLabel(ym)}`)
  L.push('')
  L.push('📈 VENTAS')
  L.push(`  Venta neta: ${fi(v.totVN)}`)
  L.push(`  PAX: ${v.pax.toLocaleString('es-CR')}  ·  Prom/PAX: ${fi(v.promPax)}`)
  if (v.maxDay) L.push(`  Mejor día: ${fmtDate(v.maxDay.fecha)} (${fi(v.maxDay.ventaNeta)})`)
  if (v.varPct !== null) L.push(`  ${v.comparado}: ${v.varPct >= 0 ? '+' : ''}${v.varPct.toFixed(1)}%`)
  L.push('')
  L.push('💰 PROPINAS')
  L.push(`  Pool total: ${fi(p.pool)}  ·  ${p.turnos} turnos`)
  L.push(`  Q1: ${fi(p.q1)}  ·  Q2: ${fi(p.q2)}`)
  p.top.forEach((t, i) => L.push(`  ${i + 1}. ${t.name}: ${fi(t.payout)}`))
  L.push('')
  L.push('金 CAJA')
  const { ingresos, egresos, resultado } = c.cuenta
  L.push(`  Ingresos: ${fi(ingresos.crc)}`)
  L.push(`  Egresos: ${fi(egresos.crc)}`)
  L.push(`  Resultado: ${conSigno(resultado.crc, fi)}`)
  if (ingresos.usd !== 0 || egresos.usd !== 0) L.push(`  Dólares aparte: +${fd(ingresos.usd)} / -${fd(egresos.usd)}`)
  c.egresos.slice(0, 3).forEach(e => L.push(`    · ${e.nombre}: ${montoTexto(e)}`))
  notasCaja(c).forEach(n => L.push(`  _${n}_`))
  return L.join('\n')
}

async function shareReport(text: string, setCopied: (v: boolean) => void) {
  if (navigator.share) {
    try { await navigator.share({ text }); return } catch { /* fallback */ }
  }
  try {
    await navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2500)
  } catch {
    window.prompt('Copiá el texto:', text)
  }
}

// ── Component ───────────────────────────────────────────────────
export default function ReporteMensual() {
  const navigate = useNavigate()
  const now = todayISO()
  const [ym, setYm] = useState(now.slice(0, 7))
  const [loading, setLoading] = useState(true)
  const [copied, setCopied] = useState(false)

  // Ventas: `hist` (anterior al corte) una vez; los días del PoS por mes elegido.
  const [dias, setDias] = useState<DiasMap>({})
  const [hist, setHist] = useState<HistMap>({})

  const [ventas, setVentas] = useState<VentasBlock | null>(null)
  const [propinas, setPropinas] = useState<PropinasBlock | null>(null)
  const [caja, setCaja] = useState<CajaMes | null>(null)

  // Lo que no cambia con el mes (histórico viejo y empleados) se lee una vez; si falló, se vuelve a pedir.
  const base = useRef<{ hist?: HistMap; emps?: Employee[] }>({})

  // Available months from ventas + a 24-month fallback window
  const availableMonths = useMemo(() => {
    const set = new Set<string>()
    for (const k of [...Object.keys(dias), ...Object.keys(hist)]) set.add(k.slice(0, 7))
    // ensure current + recent months are present even before data loads
    const [cy, cmRaw] = now.slice(0, 7).split('-').map(Number)
    for (let i = 0; i < 18; i++) {
      const dt = new Date(cy, cmRaw - 1 - i, 1)
      set.add(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`)
    }
    return [...set].sort().reverse()
  }, [dias, hist, now])

  // Cada parte se lee por separado: la que falla queda en `null` y su sección lo dice (nunca en cero, ni con los números
  // del mes anterior). `vuelta`: la lectura de un mes que termina tarde no pisa la del mes elegido después.
  const vuelta = useRef(0)
  const reload = useCallback(async () => {
    const mia = ++vuelta.current
    setLoading(true)
    const leerVentas = async () => {
      // El PoS del mes anterior (para comparar) hasta el último día del mes elegido.
      const fin = `${ym}-${String(daysInMonth(ym)).padStart(2, '0')}`
      const [h, { dias: delPos }] = await Promise.all([
        base.current.hist ?? cargarHistEager(), ventasDelRango(`${mesAnteriorDe(ym)}-01`, fin),
      ])
      base.current.hist = h
      return { h, delPos, bloque: computeVentas(ym, delPos, h) }
    }
    const leerPropinas = async () => fetchPropinas(ym, base.current.emps ??= await getActiveEmployees())
    const [v, p, c] = await Promise.allSettled([leerVentas(), leerPropinas(), leerCajaDelMes(ym)])
    for (const r of [v, p, c]) if (r.status === 'rejected') console.error(r.reason)
    if (mia !== vuelta.current) return
    if (v.status === 'fulfilled') { setHist(v.value.h); setDias(v.value.delPos) }
    setVentas(v.status === 'fulfilled' ? v.value.bloque : null)
    setPropinas(p.status === 'fulfilled' ? p.value : null)
    setCaja(c.status === 'fulfilled' ? c.value : null)
    setLoading(false)
  }, [ym])

  useEffect(() => { reload() }, [reload])

  /** Las tres partes leídas, y del mes elegido. Sin eso no se comparte ni se imprime. */
  const completo = !loading && !!ventas && !!propinas && !!caja
  const sinLeer = (que: string) => (
    <ErrorLectura titulo={`No se pudieron leer ${que}.`} onReintentar={reload}>
      No quiere decir que no hubo. Hasta leerlo no se puede compartir ni imprimir el reporte.
    </ErrorLectura>
  )

  const shareText = useMemo(
    () => (completo && ventas && propinas && caja ? buildShareText(ym, ventas, propinas, caja) : ''),
    [completo, ym, ventas, propinas, caja],
  )

  return (
    <div className="rm-page" style={{ minHeight: '100vh', background: 'var(--c-fondo)', color: 'var(--c-tinta)', fontFamily: 'var(--font-sans)' }}>
      {/* Header / controls — hidden on print */}
      <div className="no-print" style={{ position: 'sticky', top: 0, zIndex: 10, background: 'var(--c-panel)', borderBottom: '1px solid var(--c-linea)', padding: '0.875rem 1.25rem', display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
          {/* A11 · Daruma solo en la barra no-print: no sale al imprimir. 22×24 y 1rem hasta el kanji */}
          <img src={`${import.meta.env.BASE_URL}marca/daruma.png`} alt="" width={22} height={24} style={{ display: 'block', flex: '0 0 auto', objectFit: 'contain', marginRight: '0.4rem' }} />
          <span style={{ fontFamily: 'var(--font-serif)', fontSize: '1.2rem', color: 'var(--c-oro-texto)', fontWeight: 700 }}>里</span>
          <div>
            <div style={{ fontSize: '0.95rem', fontWeight: 700 }}>Reporte mensual</div>
            <div style={{ fontSize: '0.68rem', color: 'var(--c-gris)', letterSpacing: '0.06em' }}>Ventas · Propinas · Caja</div>
          </div>
        </div>

        <select
          value={ym}
          onChange={e => setYm(e.target.value)}
          style={{ background: 'var(--c-panel)', border: '1px solid var(--c-linea)', color: 'var(--c-oro-texto)', padding: '6px 12px', borderRadius: 2, fontSize: '0.85rem', fontWeight: 600 }}>
          {availableMonths.map(mo => (
            <option key={mo} value={mo}>{fmtMonthLabel(mo)}</option>
          ))}
        </select>

        <div style={{ marginLeft: 'auto', display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          {copied && <span style={{ fontSize: '0.72rem', color: 'var(--c-teal)' }}>✓ Copiado</span>}
          <button onClick={() => shareReport(shareText, setCopied)} disabled={!completo}
            style={{ opacity: completo ? 1 : 0.45, fontSize: '0.8rem', padding: '6px 14px', border: '1px solid var(--c-azul)', background: 'transparent', color: 'var(--c-azul)', borderRadius: 2, cursor: 'pointer' }}>
            ↗ Compartir
          </button>
          <button onClick={() => window.print()} disabled={!completo}
            style={{ opacity: completo ? 1 : 0.45, fontSize: '0.8rem', padding: '6px 14px', border: '1px solid var(--c-teal)', background: 'transparent', color: 'var(--c-teal)', borderRadius: 2, cursor: 'pointer' }}>
            🖨 Imprimir
          </button>
          <button onClick={() => navigate('/')}
            style={{ fontSize: '0.8rem', padding: '6px 14px', border: '1px solid var(--c-linea)', background: 'transparent', color: 'var(--c-gris)', borderRadius: 2, cursor: 'pointer' }}>
            ← Inicio
          </button>
        </div>
      </div>

      {/* Report body */}
      <div className="rm-body" style={{ maxWidth: 880, margin: '0 auto', padding: '1.5rem 1.25rem 4rem' }}>
        <div style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
          <div style={{ fontSize: '1.4rem', fontWeight: 700, color: 'var(--c-oro-texto)' }}>{fmtMonthLabel(ym)}</div>
          <div style={{ fontSize: '0.72rem', color: 'var(--c-gris)' }}>Satori Sushi Bar · Santa Teresa, CR</div>
        </div>

        {loading ? (
          <div style={{ textAlign: 'center', padding: '4rem', color: 'var(--c-gris)' }}>Cargando datos del mes…</div>
        ) : (
          <>
            {/* ── VENTAS ── */}
            <Section title="📈 Ventas" color="var(--c-azul)">
              {!ventas ? sinLeer('las ventas') : (
                <>
                  <KpiGrid items={[
                    { label: 'Venta neta', val: fi(ventas.totVN), bold: true },
                    { label: 'PAX', val: ventas.pax.toLocaleString('es-CR') },
                    { label: 'Prom / PAX', val: fi(ventas.promPax) },
                    { label: 'Días trabajados', val: `${ventas.days} de ${daysInMonth(ym)}` },
                  ]} />
                  <div style={{ marginTop: '0.75rem', display: 'flex', gap: '1.5rem', flexWrap: 'wrap', fontSize: '0.82rem' }}>
                    {ventas.maxDay && <span>Mejor día: <strong style={{ color: 'var(--c-teal)' }}>{fmtDate(ventas.maxDay.fecha)}</strong> · {fi(ventas.maxDay.ventaNeta)}</span>}
                    {ventas.minDay && <span>Peor día: <strong style={{ color: 'var(--c-laca)' }}>{fmtDate(ventas.minDay.fecha)}</strong> · {fi(ventas.minDay.ventaNeta)}</span>}
                  </div>
                  <div style={{ marginTop: '0.5rem', fontSize: '0.82rem', color: 'var(--c-gris)' }}>
                    {ventas.comparado ?? 'Contra el mes anterior'}:{' '}
                    {ventas.varPct !== null ? (
                      <strong style={{ color: ventas.varPct >= 0 ? 'var(--c-teal)' : 'var(--c-laca)' }}>
                        {ventas.varPct >= 0 ? '▲ +' : '▼ '}{ventas.varPct.toFixed(1)}%
                      </strong>
                    ) : <span style={{ color: 'var(--c-gris)' }}>{ventas.comparado ? '— sin datos previos' : 'todavía no hay ventas este mes'}</span>}
                    {ventas.comparado && <>{' '}({fi(ventas.prevVN)})</>}
                  </div>
                </>
              )}
            </Section>

            {/* ── PROPINAS ── */}
            <Section title="💰 Propinas" color="var(--c-teal)">
              {!propinas ? sinLeer('las propinas') : (
                <>
                  <KpiGrid items={[
                    { label: 'Pool total', val: fi(propinas.pool), bold: true },
                    { label: 'Turnos', val: String(propinas.turnos) },
                    { label: 'Q1 (1–15)', val: fi(propinas.q1) },
                    { label: 'Q2 (16–fin)', val: fi(propinas.q2) },
                  ]} />
                  {propinas.top.length > 0 && (
                    <div style={{ marginTop: '0.75rem' }}>
                      <div style={{ fontSize: '0.65rem', color: 'var(--c-gris)', marginBottom: '0.4rem' }}>Top earners</div>
                      {propinas.top.map((t, i) => (
                        <div key={t.name} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px solid var(--c-linea)', fontSize: '0.85rem' }}>
                          <span><span style={{ color: 'var(--c-gris)', marginRight: '0.5rem' }}>{i + 1}</span>{t.name}</span>
                          <strong style={{ color: 'var(--c-oro-texto)' }}>{fi(t.payout)}</strong>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </Section>

            {/* ── CAJA ── */}
            <Section title="金 Caja" color="var(--c-oro-texto)">
              {!caja ? sinLeer('los movimientos de caja') : (
                <>
                  <KpiGrid items={[
                    { label: 'Ingresos', val: fi(caja.cuenta.ingresos.crc), sub: aparte(caja.cuenta.ingresos.usd) },
                    { label: 'Egresos', val: fi(caja.cuenta.egresos.crc), sub: aparte(caja.cuenta.egresos.usd) },
                    { label: 'Resultado', val: conSigno(caja.cuenta.resultado.crc, fi), sub: aparte(caja.cuenta.resultado.usd, conSigno(caja.cuenta.resultado.usd, fd)), bold: true },
                  ]} />
                  {caja.egresos.length > 0 && (
                    <div style={{ marginTop: '0.75rem' }}>
                      <div style={{ fontSize: '0.65rem', color: 'var(--c-gris)', marginBottom: '0.4rem' }}>Top egresos por categoría</div>
                      {caja.egresos.slice(0, 3).map(e => (
                        <div key={e.nombre} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px solid var(--c-linea)', fontSize: '0.85rem' }}>
                          <span>{e.nombre}</span>
                          <strong style={{ color: 'var(--c-laca)' }}>{montoTexto(e)}</strong>
                        </div>
                      ))}
                    </div>
                  )}
                  <div data-testid="notas-caja" style={{ marginTop: '0.75rem', fontSize: '0.78rem', color: 'var(--c-gris)', lineHeight: 1.45 }}>
                    {notasCaja(caja).map(n => <p key={n} style={{ margin: '0 0 0.4rem' }}>{n}</p>)}
                  </div>
                </>
              )}
            </Section>

            <div style={{ textAlign: 'center', fontSize: '0.68rem', color: 'var(--c-gris)', marginTop: '2rem' }}>
              Satori App · {fmtMonthLabel(ym)} · Generado el {fmtDate(now)}
            </div>
          </>
        )}
      </div>

      <style>{`
        @media print {
          .no-print { display: none !important; }
          .rm-page { background: #fff !important; color: #111 !important; }
          .rm-section { break-inside: avoid; }
          @page { margin: 1.5cm; size: A4 portrait; }
        }
      `}</style>
    </div>
  )
}

// ── Small presentational helpers ────────────────────────────────
function Section({ title, color, children }: { title: string; color: string; children: React.ReactNode }) {
  return (
    <div className="rm-section" style={{ marginBottom: '1.5rem', background: 'var(--c-fondo)', border: '1px solid var(--c-linea)', borderRadius: 4, padding: '1.1rem 1.25rem' }}>
      <div style={{ fontSize: '1rem', fontWeight: 700, color, borderBottom: `2px solid ${color}`, paddingBottom: '0.5rem', marginBottom: '0.875rem' }}>
        {title}
      </div>
      {children}
    </div>
  )
}

function KpiGrid({ items }: { items: Array<{ label: string; val: string; sub?: string; bold?: boolean }> }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '0.75rem' }}>
      {items.map(k => (
        <div key={k.label} style={{ background: 'var(--c-panel)', border: '1px solid var(--c-linea)', borderRadius: 3, padding: '0.6rem 0.75rem' }}>
          <div style={{ fontSize: '0.62rem', color: 'var(--c-gris)', marginBottom: '0.25rem' }}>{k.label}</div>
          <div style={{ fontSize: k.bold ? '1.05rem' : '0.92rem', fontWeight: k.bold ? 700 : 500, color: k.bold ? 'var(--c-tinta)' : 'var(--c-gris)', fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums' }}>{k.val}</div>
          {k.sub && <div style={{ fontSize: '0.75rem', color: 'var(--c-azul)', fontVariantNumeric: 'tabular-nums', marginTop: 2 }}>{k.sub}</div>}
        </div>
      ))}
    </div>
  )
}
