import { useState, useMemo, useEffect } from 'react'
import type { CashMovement, CashSession, CashCierreDia, CreditApplication } from '../../shared/types/database'
import type { MovementType } from '../../shared/types/database'
import { MOVEMENT_LABELS, EGRESO_TYPES, isEgreso, fi, fd, formatDate } from './cashUtils'
import { getCierresDia } from '../../shared/api/cash'
import { computeOverShort } from './cuadro'
import { COLOR_TONO } from './textoDiferencia'
import { sumaEnEgresos } from './egresoPeriodo'
import { filasDelLocal, LOCAL_CAJA } from './fechaPendiente'
import { agrupar, cierresSelladosEnOtroMes, conVentasSinPropinas, cuentaPeriodo, noSuman, pendientesDe, sumaEnIngresos, type Monto } from './periodoCaja'
import { diaDelMovimiento } from './supplierCredits'

interface Props {
  movements: CashMovement[]
  sessions:  CashSession[]
  applications?: CreditApplication[]
}

const MN = ['','Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic']
function fmtMonth(ym: string) {
  const [y, m] = ym.split('-')
  return `${MN[Number(m)]} ${y}`
}
const categoria = (m: CashMovement) => m.subcategory?.trim() || `${MOVEMENT_LABELS[m.movement_type as MovementType] ?? m.movement_type} · sin categoría`

/** Los dólares van aparte, sin convertir: nunca entran en la cuenta de ₡. */
const Dolares = ({ usd, signo = '' }: { usd: number; signo?: string }) => usd === 0 ? null : (
  <div style={{ fontSize: '0.8rem', color: 'var(--c-azul)', fontVariantNumeric: 'tabular-nums', marginTop: 4 }}>{signo}{fd(usd)} aparte</div>
)
const montoTexto = ({ crc, usd }: Monto) => [crc !== 0 || usd === 0 ? fi(crc) : '', usd !== 0 ? fd(usd) : ''].filter(Boolean).join(' · ')

const nota = { fontSize: '0.78rem', color: 'var(--c-gris)', lineHeight: 1.45, margin: '0 0 0.75rem' } as const

function Categorias({ items, total, color }: { items: (Monto & { nombre: string })[]; total: number; color: string }) {
  if (items.length === 0) return null
  return (
    <div style={{ marginTop:'0.5rem' }}>
      <div style={{ fontSize:'0.62rem', letterSpacing:'0.12em', color:'var(--c-gris)', marginBottom:'0.3rem', paddingLeft:'0.5rem' }}>Por categoría</div>
      {items.map(x => {
        const pct = total > 0 ? x.crc / total * 100 : 0
        return (
          <div key={x.nombre} style={{ padding:'0.3rem 0.5rem', display:'flex', justifyContent:'space-between', alignItems:'center', borderBottom:'1px solid var(--c-linea)' }}>
            <span style={{ fontSize:'0.78rem', color:'var(--c-tinta)' }}>{x.nombre}</span>
            <div style={{ display:'flex', alignItems:'center', gap:'0.75rem' }}>
              {/* Mini bar */}
              <div style={{ width:60, height:4, flexShrink:0, background:'var(--c-linea)', borderRadius:2, overflow:'hidden' }}>
                <div style={{ height:'100%', width:`${Math.max(0, Math.min(pct,100))}%`, background:color, borderRadius:2 }}/>
              </div>
              <span style={{ fontSize:'0.75rem', color, fontWeight:600, minWidth:45, textAlign:'right' }}>{montoTexto(x)}</span>
              <span style={{ fontSize:'0.65rem', color:'var(--c-gris)', minWidth:32, textAlign:'right' }}>{pct.toFixed(1)}%</span>
            </div>
          </div>
        )
      })}
    </div>
  )
}

export default function CashResumen({ movements, sessions, applications = [] }: Props) {
  const [selMonth, setSelMonth] = useState<string>('all')

  // ── Por FECHA, igual que Movimientos (decisión del dueño, 24-dic) ──────────
  // Antes se filtraba por los turnos del mes y quedaba afuera todo lo que se guarda sin turno (las ventas del Cierre del día).
  // El día y la cuenta salen de las mismas funciones que Movimientos (diaDelMovimiento + periodoCaja.ts).
  const filas = useMemo(() => {
    const turnos = new Map(sessions.map(s => [s.id, s]))
    return movements.map(m => ({ m, mes: diaDelMovimiento(m, turnos).slice(0, 7) }))
  }, [movements, sessions])
  const porMes = useMemo(() => {
    const r = new Map<string, CashMovement[]>()
    for (const { m, mes } of filas) { const g = r.get(mes); if (g) g.push(m); else r.set(mes, [m]) }
    return r
  }, [filas])
  const availableMonths = useMemo(() => {
    const months = new Set(porMes.keys())
    sessions.forEach(s => { if (s.session_date) months.add(s.session_date.slice(0, 7)) })
    return [...months].filter(Boolean).sort().reverse()
  }, [porMes, sessions])
  const delPeriodo = useMemo(() => selMonth === 'all' ? movements : porMes.get(selMonth) ?? [], [selMonth, movements, porMes])

  const { ingresos, egresos, resultado } = useMemo(() => cuentaPeriodo(delPeriodo), [delPeriodo])
  const pendiente = useMemo(() => pendientesDe(delPeriodo), [delPeriodo])
  const totalIngresos = ingresos.crc, totalEgresos = egresos.crc

  // Desgloses: suman exactamente su total.
  const { ingresosPorCategoria, ingresosByMethod, egresosPorTipo, egresosBySubcat, afuera, ventasSinPropinas } = useMemo(() => {
    const ing = delPeriodo.filter(sumaEnIngresos), egr = delPeriodo.filter(sumaEnEgresos)
    return {
      ingresosPorCategoria: agrupar(ing, categoria),
      ingresosByMethod: agrupar(ing, m => m.method?.trim() || 'Efectivo'),
      egresosPorTipo: agrupar(egr, m => m.movement_type),
      egresosBySubcat: agrupar(egr, categoria),
      afuera: noSuman(delPeriodo),
      ventasSinPropinas: conVentasSinPropinas(delPeriodo),
    }
  }, [delPeriodo])

  // Saldo a favor: la factura queda por su total y el crédito le baja lo que se transfiere. Movimientos suma el total; acá se dice cuánto.
  const conSaldoAFavor = useMemo(() => {
    const aplicado = new Map<string, number>()
    for (const a of applications) if (!a.reversed && a.applied_to_movement_id)
      aplicado.set(a.applied_to_movement_id, (aplicado.get(a.applied_to_movement_id) ?? 0) + (a.amount_applied || 0))
    return delPeriodo.filter(sumaEnEgresos).reduce((s, m) => s + (aplicado.get(m.id) ?? 0), 0)
  }, [applications, delPeriodo])

  // Cierres sellados en otro mes: se avisa en los dos meses (en el que quedaron sus ventas y en el que faltan).
  const cierresCorridos = useMemo(() => {
    if (selMonth === 'all') return []
    const r = new Map<string, string[]>()
    for (const { dia, mes } of cierresSelladosEnOtroMes(filas))
      if (mes === selMonth || dia.startsWith(selMonth)) r.set(mes, [...(r.get(mes) ?? []), formatDate(dia)])
    return [...r]
  }, [filas, selMonth])

  const monthlyTrend = useMemo(() => availableMonths.slice(0, 6).map(ym => {
    const c = cuentaPeriodo(porMes.get(ym) ?? [])
    return { ym, ing: c.ingresos.crc, egr: c.egresos.crc, neto: c.resultado.crc }
  }), [availableMonths, porMes])

  // ── Por TURNO: sobrantes/faltantes y turnos cerrados (no cambian) ──────────
  // C2 — Historial de sobrantes/faltantes del cierre. Lee lo YA guardado en
  // cash_cierres_dia (no recalcula). Fetch propio, como CashMovimientos.
  const [cierres, setCierres] = useState<CashCierreDia[]>([])
  const [cierresError, setCierresError] = useState(false)
  useEffect(() => { getCierresDia().then(c => setCierres(filasDelLocal(c, LOCAL_CAJA))).catch(() => setCierresError(true)) }, [])
  const overShort = useMemo(() => computeOverShort(cierres, movements, selMonth), [cierres, movements, selMonth])
  const closed = useMemo(() => sessions.filter(s => s.status === 'closed' && (selMonth === 'all' || s.session_date?.startsWith(selMonth))), [sessions, selMonth])
  const movsPorTurno = useMemo(() => {
    const r = new Map<string, CashMovement[]>()
    for (const m of movements) if (m.session_id && m.status !== 'rechazado') { const g = r.get(m.session_id); if (g) g.push(m); else r.set(m.session_id, [m]) }
    return r
  }, [movements])

  return (
    <div className="cd-resumen">

      {/* Month filter — desplegable estilo Propinas */}
      {availableMonths.length > 1 && (
        <div style={{ display:'flex', gap:'0.5rem', flexWrap:'wrap', marginBottom:'1.25rem', alignItems:'center' }}>
          <span style={{ fontSize:'0.68rem', color:'var(--c-gris)', letterSpacing:'0.1em' }}>Período:</span>
          <select
            className={`date-filter ${selMonth !== 'all' ? 'active' : ''}`}
            value={selMonth}
            onChange={e => setSelMonth(e.target.value)}>
            <option value="all">Todos los meses</option>
            {availableMonths.map(ym => (
              <option key={ym} value={ym}>{fmtMonth(ym)}</option>
            ))}
          </select>
        </div>
      )}

      {/* Summary bar */}
      <div className="cd-saldos-bar" style={{ marginBottom: '0.6rem' }}>
        <div className="cd-saldo-card" style={{ borderLeftColor: 'var(--c-musgo)' }}>
          <div className="cd-saldo-label">Total Ingresos</div>
          <div className="cd-saldo-val" style={{ color: 'var(--c-musgo)' }}>{fi(totalIngresos)}</div>
          <Dolares usd={ingresos.usd} />
        </div>
        <div className="cd-saldo-card" style={{ borderLeftColor: 'var(--c-laca)' }}>
          <div className="cd-saldo-label">Total Egresos</div>
          <div className="cd-saldo-val" style={{ color: 'var(--c-laca)' }}>{fi(totalEgresos)}</div>
          <Dolares usd={egresos.usd} />
        </div>
        <div className="cd-saldo-card" style={{ borderLeftColor: resultado.crc >= 0 ? 'var(--c-musgo)' : 'var(--c-laca)' }}>
          <div className="cd-saldo-label">Resultado</div>
          <div className="cd-saldo-val" style={{ color: resultado.crc >= 0 ? 'var(--c-musgo)' : 'var(--c-laca)' }}>
            {resultado.crc >= 0 ? '+' : ''}{fi(resultado.crc)}
          </div>
          <Dolares usd={resultado.usd} signo={resultado.usd > 0 ? '+' : ''} />
        </div>
        <div className="cd-saldo-card" style={{ borderLeftColor: pendiente.cantidad > 0 ? 'var(--c-oro-texto)' : 'var(--c-gris)' }}>
          <div className="cd-saldo-label">Pendientes</div>
          <div className="cd-saldo-val" style={{ color: pendiente.cantidad > 0 ? 'var(--c-oro-texto)' : 'var(--c-gris)', fontSize: pendiente.cantidad > 0 ? '17px' : '13px' }}>
            {pendiente.cantidad > 0 ? fi(pendiente.crc) : 'Sin pendientes'}
          </div>
          <Dolares usd={pendiente.usd} />
          {pendiente.cantidad > 0 && (
            <div style={{ fontSize: '0.72rem', color: 'var(--c-gris)', marginTop: 3 }}>
              {pendiente.cantidad} pago{pendiente.cantidad !== 1 ? 's' : ''}, ya sumado{pendiente.cantidad !== 1 ? 's' : ''} en los totales
            </div>
          )}
        </div>
      </div>
      <p data-testid="que-es-resultado" style={nota}>
        «Resultado» es el efectivo y el banco de Caja, con los pagos pendientes ya restados y sin las ventas con tarjeta: no es la utilidad del negocio
        (esa está en Finanzas).
      </p>
      {cierresCorridos.map(([mes, dias]) => (
        <p key={mes} data-testid="cierre-corrido" style={nota}>
          {dias.length === 1 ? `El cierre del ${dias[0]} se selló` : `Los cierres del ${dias.join(', ')} se sellaron`} en {fmtMonth(mes)}: sus
          ventas cuentan en ese mes, igual que en Movimientos.
        </p>
      ))}

      {ventasSinPropinas && (
        <p data-testid="ventas-sin-propinas" style={nota}>
          Del 28/06 al 21/07/2026 las ventas del cierre se guardaron ya sin las propinas pagadas, y esas propinas también están en
          los egresos: en esos días se restan dos veces.
        </p>
      )}

      {/* Ingresos */}
      <div className="cd-resumen-section">
        <div className="cd-resumen-section-hdr">INGRESOS</div>
        <Categorias items={ingresosPorCategoria} total={totalIngresos} color="var(--c-musgo)" />
        {/* Breakdown by method */}
        {ingresosByMethod.length > 1 && (
          <div style={{ marginTop:'0.4rem', paddingLeft:'0.75rem' }}>
            {ingresosByMethod.map(x => (
              <div key={x.nombre} style={{ display:'flex', justifyContent:'space-between', fontSize:'0.75rem', color:'var(--c-gris)', padding:'2px 0', borderBottom:'1px solid var(--c-linea)' }}>
                <span>{x.nombre}</span>
                <span>{montoTexto(x)} · {totalIngresos > 0 ? (x.crc/totalIngresos*100).toFixed(1) : 0}%</span>
              </div>
            ))}
          </div>
        )}
        <div className="cd-resumen-row total">
          <span>TOTAL INGRESOS</span>
          <span className="cd-resumen-val">{montoTexto(ingresos)}</span>
        </div>
      </div>

      {/* Egresos — with subcategory breakdown */}
      <div className="cd-resumen-section" style={{ marginTop: '1rem' }}>
        <div className="cd-resumen-section-hdr">EGRESOS</div>
        {EGRESO_TYPES.map(t => {
          const d = egresosPorTipo.find(x => x.nombre === t)
          if (!d) return null
          return (
            <div key={t} className="cd-resumen-row">
              <span>{MOVEMENT_LABELS[t]}</span>
              <span className="cd-resumen-val neg">{montoTexto(d)}</span>
            </div>
          )
        })}
        <Categorias items={egresosBySubcat} total={totalEgresos} color="var(--c-laca)" />
        <div className="cd-resumen-row total">
          <span>TOTAL EGRESOS</span>
          <span className="cd-resumen-val neg">{montoTexto(egresos)}</span>
        </div>
        {conSaldoAFavor > 0 && (
          <p data-testid="con-saldo-a-favor" style={{ ...nota, margin: '0.4rem 0.875rem 0' }}>
            De ese total, {fi(conSaldoAFavor)} se cubrió con saldo a favor de proveedores: no se transfirió.
          </p>
        )}
      </div>

      {/* Resultado */}
      <div className={`cd-resumen-resultado ${resultado.crc >= 0 ? 'pos' : 'neg'}`}>
        <span>RESULTADO NETO</span>
        <span>{resultado.crc >= 0 ? '+' : ''}{fi(resultado.crc)}{resultado.usd !== 0 && ` · ${resultado.usd > 0 ? '+' : ''}${fd(resultado.usd)}`}</span>
      </div>

      {/* Lo que está en Movimientos y no es ingreso ni egreso: a la vista, para que nadie lo busque en los totales. */}
      {afuera.length > 0 && (
        <div data-testid="no-suman" style={{ marginTop: '1rem' }}>
          <div className="cd-resumen-section-hdr">NO SUMAN (TAMPOCO EN MOVIMIENTOS)</div>
          {afuera.map(x => (
            <div key={x.nombre} className="cd-resumen-row" style={{ color: 'var(--c-gris)', gap: '0.75rem' }}>
              <span>{x.nombre} ({x.cantidad})</span>
              <span style={{ textAlign: 'right' }}>{montoTexto(x)}</span>
            </div>
          ))}
        </div>
      )}

      {/* Monthly trend table */}
      {monthlyTrend.length > 1 && (
        <div style={{ marginTop:'1.5rem' }}>
          <div className="cd-resumen-section-hdr" style={{ marginBottom:'0.5rem' }}>TENDENCIA MENSUAL (₡, SIN LOS DÓLARES)</div>
          <table style={{ width:'100%', borderCollapse:'collapse', fontSize:'0.8rem' }}>
            <thead>
              <tr style={{ borderBottom:'1px solid var(--c-linea)' }}>
                <th style={{ textAlign:'left', padding:'0.4rem 0.5rem', fontSize:'0.65rem', color:'var(--c-gris)', fontWeight:400, letterSpacing:'0.1em' }}>Mes</th>
                <th style={{ textAlign:'right', padding:'0.4rem 0.5rem', fontSize:'0.65rem', color:'var(--c-musgo)', fontWeight:400 }}>Ingresos</th>
                <th style={{ textAlign:'right', padding:'0.4rem 0.5rem', fontSize:'0.65rem', color:'var(--c-laca)', fontWeight:400 }}>Egresos</th>
                <th style={{ textAlign:'right', padding:'0.4rem 0.5rem', fontSize:'0.65rem', color:'var(--c-gris)', fontWeight:400 }}>Neto</th>
              </tr>
            </thead>
            <tbody>
              {monthlyTrend.map(m => (
                <tr key={m.ym} style={{ borderBottom:'1px solid var(--c-linea)', background: m.ym === selMonth ? 'var(--c-oro-fondo)' : undefined }}>
                  <td style={{ padding:'0.4rem 0.5rem', color: m.ym === selMonth ? 'var(--c-oro-texto)' : 'var(--c-gris)', fontWeight: m.ym === selMonth ? 700 : 400 }}>{fmtMonth(m.ym)}</td>
                  <td style={{ padding:'0.4rem 0.5rem', textAlign:'right', color:'var(--c-musgo)' }}>{fi(m.ing)}</td>
                  <td style={{ padding:'0.4rem 0.5rem', textAlign:'right', color:'var(--c-laca)' }}>{fi(m.egr)}</td>
                  <td style={{ padding:'0.4rem 0.5rem', textAlign:'right', color: m.neto >= 0 ? 'var(--c-musgo)' : 'var(--c-laca)', fontWeight:700 }}>
                    {m.neto >= 0 ? '+' : ''}{fi(m.neto)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* C2 — Sobrantes / faltantes del cierre (patrón over/short). Display de lo
          ya sellado en cash_cierres_dia; sirve para ver tendencia, no es contabilidad. */}
      {cierresError && (
        <p style={{ ...nota, marginTop: '1.5rem' }}>No se pudieron leer los cierres del día: los sobrantes y faltantes no se muestran. Volvé a entrar con señal.</p>
      )}
      {overShort.total > 0 && (
        <div style={{ marginTop: '1.5rem' }}>
          <div className="cd-resumen-section-hdr" style={{ marginBottom: '0.5rem' }}>
            SOBRANTES / FALTANTES DEL CIERRE ({overShort.total})
          </div>
          {/* Agregados del período */}
          <div style={{ display:'flex', gap:'1rem', flexWrap:'wrap', marginBottom:'0.75rem', fontSize:'0.75rem' }}>
            <span style={{ color:'var(--c-musgo)' }}>✓ Cuadraron: <strong>{overShort.nCuadraron}</strong></span>
            <span style={{ color: overShort.nDescuadraron > 0 ? 'var(--c-laca)' : 'var(--c-gris)' }}>
              Con diferencia: <strong>{overShort.nDescuadraron}</strong>
            </span>
            {overShort.nSinDato > 0 && <span style={{ color:'var(--c-gris)' }}>Sin dato: <strong>{overShort.nSinDato}</strong></span>}
            <span style={{ color:'var(--c-gris)' }}>
              Neto: <strong style={{ color: overShort.sumaNeta >= 0 ? 'var(--c-musgo)' : 'var(--c-laca)' }}>
                {overShort.sumaNeta >= 0 ? '+' : ''}{fi(overShort.sumaNeta)}
              </strong>
            </span>
            <span style={{ color:'var(--c-gris)' }}>Absoluto: <strong>{fi(overShort.sumaAbs)}</strong></span>
          </div>
          <table style={{ width:'100%', borderCollapse:'collapse', fontSize:'0.8rem' }}>
            <thead>
              <tr style={{ borderBottom:'1px solid var(--c-linea)' }}>
                <th style={{ textAlign:'left',  padding:'0.4rem 0.5rem', fontSize:'0.65rem', color:'var(--c-gris)', fontWeight:400, letterSpacing:'0.1em' }}>Fecha</th>
                <th style={{ textAlign:'right', padding:'0.4rem 0.5rem', fontSize:'0.65rem', color:'var(--c-gris)', fontWeight:400 }}>Diferencia</th>
                <th style={{ textAlign:'left',  padding:'0.4rem 0.5rem', fontSize:'0.65rem', color:'var(--c-gris)', fontWeight:400 }}>Ajuste</th>
              </tr>
            </thead>
            <tbody>
              {overShort.items.map(it => {
                // La misma regla y el mismo texto que el Inicio (cuadro.ts), con los dólares.
                const color = it.tono ? COLOR_TONO[it.tono] : 'var(--c-gris)'
                const conAjuste = it.estado === 'faltante' || it.estado === 'sobrante'
                return (
                  <tr key={it.fecha} data-testid={`cierre-${it.fecha}`} style={{ borderBottom:'1px solid var(--c-linea)' }}>
                    <td style={{ padding:'0.4rem 0.5rem', color:'var(--c-gris)' }}>{it.fecha}</td>
                    <td style={{ padding:'0.4rem 0.5rem', textAlign:'right', color, fontWeight:700, fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums' }}>
                      {it.estado === 'cuadro' ? '✓ ' : ''}{it.titular}
                      {it.detalle && <div style={{ fontSize:'0.72rem', fontWeight:400, color:'var(--c-gris)' }}>{it.detalle}</div>}
                    </td>
                    <td style={{ padding:'0.4rem 0.5rem', color:'var(--c-gris-claro)', fontSize:'0.72rem' }}>
                      {!conAjuste
                        ? <span style={{ color:'var(--c-gris)' }}>—</span>
                        : <span><span style={{ color, fontWeight:600 }}>{it.ajuste_tipo || (it.estado === 'faltante' ? 'Faltante' : 'Sobrante')}</span>{it.ajuste_motivo ? ` · ${it.ajuste_motivo}` : ''}</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Turnos table */}
      {closed.length > 0 && (
        <div style={{ marginTop: '1.5rem' }}>
          <div className="cd-resumen-section-hdr" style={{ marginBottom: '0.5rem' }}>TURNOS CERRADOS ({closed.length})</div>
          <p style={nota}>Solo lo cargado dentro de cada turno: las ventas del Cierre del día no van acá.</p>
          {closed.map(s => {
            const movs = movsPorTurno.get(s.id) ?? []
            const ing  = movs.filter(m => m.movement_type === 'ingreso').reduce((a, m) => a + m.amount_crc, 0)
            const egr  = movs.filter(m => isEgreso(m.movement_type as MovementType)).reduce((a, m) => a + m.amount_crc, 0)
            const hasFinal = s.final_cash_crc != null || s.final_safe_crc != null || s.final_bank_crc != null
            return (
              <div key={s.id} style={{ borderBottom: '1px solid var(--c-linea)', paddingBottom: '0.75rem', marginBottom: '0.75rem' }}>
                <div className="cd-resumen-row" style={{ marginBottom: hasFinal ? '0.4rem' : 0 }}>
                  <div>
                    <span style={{ fontWeight: 600 }}>{s.session_date}</span>
                    <span style={{ color: 'var(--c-gris)', marginLeft: '0.5rem', fontSize: '0.8rem' }}>
                      {s.shift_type} · {s.cajero_name}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: '1rem', justifyContent: 'flex-end' }}>
                    <span style={{ color: 'var(--c-musgo)', fontSize: '0.85rem' }}>+{fi(ing)}</span>
                    <span style={{ color: 'var(--c-laca)', fontSize: '0.85rem' }}>-{fi(egr)}</span>
                  </div>
                </div>
                {hasFinal && (
                  <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', paddingLeft: '0.5rem', fontSize: '0.72rem' }}>
                    {[
                      { label: 'Caja inicial', val: s.initial_cash_crc, color: 'var(--c-tinta)' },
                      { label: 'Final registradora', val: s.final_cash_crc, color: 'var(--c-tinta)' },
                      { label: 'Caja fuerte', val: s.final_safe_crc, color: 'var(--c-teal)' },
                      { label: 'Depósito banco', val: s.final_bank_crc, color: 'var(--c-teal)' },
                    ].filter(k => k.val != null && k.val > 0).map(k => (
                      <span key={k.label} style={{ color: k.color }}>
                        {k.label}: <strong>{fi(k.val!)}</strong>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
