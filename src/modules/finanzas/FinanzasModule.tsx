/**
 * FinanzasModule — Estado de Resultados (P&L) estilo QuickBooks
 * Plan de cuentas jerárquico + Presupuesto (proyección) vs Real, por mes.
 * Requiere migration 006_finance.sql aplicada.
 */
import { useState, useEffect, useMemo, useCallback, type CSSProperties } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../shared/hooks/useAuth'
import {
  getFinanceAccounts, getFinanceBudget, getFinanceActuals, getLiveActuals,
  type FinanceAccount, type FinanceCell,
} from '../../shared/api/finance'
import { getAllCashMovements } from '../../shared/api/cash'
import { listLinkedDocs, type DocumentRow } from '../../shared/api/documents'
import FacturaVerify from '../../shared/FacturaVerify'
import DatafonosControl from './DatafonosControl'
import type { CashMovement } from '../../shared/types/database'
import { todayCR } from '../../shared/utils'
import {
  aniosDisponibles, colorVariacion, gastosSinReal, GRIS, mesesEmpezados, MESES, periodoEnCurso, periodoTexto, ROJO, rotuloPresupuesto,
  rotuloReal, totalSeccion, valorConHijas, VERDE,
} from './finanzasLogica'

const MN = ['Total año', ...MESES]
const MUTED = '#5a5040', BORDER = 'var(--t-border,#d4cfc4)', INK = 'var(--t-ink,#0d0d0d)'
const AVISO: CSSProperties = { background: '#fdf6e3', border: '1px solid #e0c98a', borderRadius: 4, color: INK, fontSize: '0.8rem', lineHeight: 1.5, padding: '0.6rem 0.8rem', marginBottom: '0.8rem' }
function fi(n: number) { return '₡ ' + Math.round(n).toLocaleString('es-CR') }

/** Un número de la tarjeta: monto, o el texto que dice por qué no hay monto. */
interface Dato { texto: string; color?: string; esAviso?: boolean }
function Kpi({ label, periodo, rotulo, rotuloPpto, real, presupuesto }: { label: string; periodo: string; rotulo: string; rotuloPpto: string; real: Dato; presupuesto: Dato }) {
  const chico = { fontSize: '0.62rem', color: '#a89f8c' }
  return (
    <div role="group" aria-label={label} style={{ background: INK, borderRadius: 3, padding: '0.7rem 0.95rem', minWidth: 150, flex: '1 1 150px' }}>
      <div style={{ fontSize: '0.58rem', textTransform: 'uppercase', letterSpacing: '0.1em', color: '#a89f8c', marginBottom: '0.15rem' }}>{label}</div>
      <div style={{ ...chico, marginBottom: '0.3rem' }}>{periodo}</div>
      <div style={chico}>{rotulo}</div>
      <div style={{ fontSize: real.esAviso ? '0.82rem' : '1.05rem', fontWeight: 700, color: real.color ?? '#f0ece4', fontFamily: 'var(--font-serif)' }}>{real.texto}</div>
      <div style={{ ...chico, marginTop: '0.35rem' }}>{rotuloPpto}</div>
      <div style={{ fontSize: '0.82rem', color: '#d8d0c0', fontFamily: 'var(--font-serif)' }}>{presupuesto.texto}</div>
    </div>
  )
}

const CUENTAS_VENTAS = ['ventas_salon', 'ventas_delivery']   // las que llena `getLiveActuals` desde el PoS
const SIN_VENTAS = 'Sin ventas registradas'

export default function FinanzasModule() {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const [accounts, setAccounts] = useState<FinanceAccount[]>([])
  const [budget, setBudget]     = useState<FinanceCell[]>([])
  const [actuals, setActuals]   = useState<FinanceCell[]>([])
  const [year, setYear]         = useState(() => aniosDisponibles(todayCR())[0])
  const [month, setMonth]       = useState(0)      // 0 = total año
  const [loading, setLoading]   = useState(true)
  const [needsMigration, setNeedsMigration] = useState(false)
  const [error, setError]       = useState<string | null>(null)
  const [vista, setVista]       = useState<'resultados' | 'datafonos'>('resultados')
  const veDatafonos = profile?.role === 'owner' || profile?.role === 'contador'
  /** Falló la lectura de ventas o de Caja: el real no se sabe (no es cero). */
  const [realCaido, setRealCaido] = useState(false)
  // Gastos con factura enlazada → verificado de factura (feat/bandeja-fusion)
  const [gastos, setGastos]     = useState<CashMovement[]>([])
  const [gastoDocs, setGastoDocs] = useState<Record<string, DocumentRow>>({})

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const [acc, bud, act, live] = await Promise.all([
        getFinanceAccounts(), getFinanceBudget(year), getFinanceActuals(year),
        getLiveActuals(year).catch(() => null),
      ])
      // Merge "Real" manual + automático (datos vivos de la app) por cuenta/mes
      const merged: Record<string, FinanceCell> = {}
      for (const c of [...act, ...(live ?? [])]) {
        const k = `${c.account_id}|${c.month}`
        if (!merged[k]) merged[k] = { account_id: c.account_id, year, month: c.month, amount: 0 }
        merged[k].amount += Number(c.amount) || 0
      }
      setAccounts(acc); setBudget(bud); setActuals(Object.values(merged)); setNeedsMigration(false); setRealCaido(live === null)
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Error'
      if (/relation|does not exist|finance_/i.test(msg)) setNeedsMigration(true)
      else setError(msg)
    } finally { setLoading(false) }
  }, [year])
  useEffect(() => { load() }, [load])

  // Gastos con factura cargada (linked_movement_id) → para que el contador/owner
  // verifique la factura desde Finanzas. Una sola consulta de movimientos + docs.
  useEffect(() => {
    let on = true
    Promise.all([getAllCashMovements(), listLinkedDocs()]).then(([movs, docs]) => {
      if (!on) return
      const m: Record<string, DocumentRow> = {}
      for (const d of docs) if (d.linked_movement_id) m[d.linked_movement_id] = d
      setGastoDocs(m)
      setGastos(movs.filter(mv => m[mv.id]).sort((a, b) => b.created_at.localeCompare(a.created_at)))
    }).catch(() => {})
    return () => { on = false }
  }, [])

  // amount por cuenta hoja para el período elegido
  const amount = useMemo(() => {
    const build = (cells: FinanceCell[]) => {
      const m: Record<string, number> = {}
      for (const c of cells) {
        if (month !== 0 && c.month !== month) continue
        m[c.account_id] = (m[c.account_id] ?? 0) + Number(c.amount || 0)
      }
      return m
    }
    return { bud: build(budget), act: build(actuals) }
  }, [budget, actuals, month])

  // árbol: hijos por parent
  const childrenOf = useMemo(() => {
    const m: Record<string, FinanceAccount[]> = {}
    for (const a of accounts) { const p = a.parent_id ?? '__root'; (m[p] ??= []).push(a) }
    return m
  }, [accounts])

  const depthOf = useMemo(() => {
    const byId = new Map(accounts.map(a => [a.id, a]))
    const d: Record<string, number> = {}
    const calc = (id: string): number => {
      if (d[id] != null) return d[id]
      const a = byId.get(id); const p = a?.parent_id
      d[id] = p ? calc(p) + 1 : 0
      return d[id]
    }
    accounts.forEach(a => calc(a.id))
    return d
  }, [accounts])

  // totales por sección
  const totals = useMemo(() => {
    const t = (src: Record<string, number>) => {
      const income = totalSeccion(accounts, 'income', src), cogs = totalSeccion(accounts, 'cogs', src), exp = totalSeccion(accounts, 'expenses', src)
      return { income, cogs, gross: income - cogs, exp, net: income - cogs - exp }
    }
    return { bud: t(amount.bud), act: t(amount.act) }
  }, [accounts, amount])

  // orden de render (sort), saltando totales calculados
  const ordered = useMemo(() => [...accounts].sort((a, b) => a.sort - b.sort), [accounts])

  const hoy = todayCR()
  const periodo = periodoTexto(year, month), enCurso = periodoEnCurso(year, month, hoy)
  const meses = mesesEmpezados(year, month, hoy)
  const sinReal = gastosSinReal(accounts, budget, actuals, meses)

  if (loading) return <div className="tips-module"><div className="module-loading"><span className="loading-mark">財</span></div></div>

  const hayPresupuesto = Object.values(amount.bud).some(Boolean)
  const hayReal = Object.values(amount.act).some(Boolean)
  /** Cuentas a las que les falta un mes ya terminado (las demás, solo el mes en curso). */
  const atrasados = sinReal.filter(f => !periodoEnCurso(year, f.desde, hoy)).length
  const idsSinReal = new Set(sinReal.map(f => f.cuenta.id))
  /** ¿Le falta real a esta cuenta o a alguna de las que suma? */
  const incompleta = (id: string): boolean => idsSinReal.has(id) || (childrenOf[id] ?? []).some(c => incompleta(c.id))

  // Por qué no hay un número real que mostrar (null = sí lo hay)
  const motivoSinReal = realCaido ? 'No se pudo leer' : meses.length === 0 ? 'Todavía no empezó' : !hayReal ? 'Sin datos cargados' : null
  // El PoS no tiene ventas en el período: «₡ 0» parecería que no se vendió
  const sinVentas = !motivoSinReal && !CUENTAS_VENTAS.some(id => amount.act[id])
  // La utilidad, además, necesita todos los gastos. Sin presupuesto no hay contra qué comprobarlo.
  const motivoSinUtilidad = (secciones: string[]) => motivoSinReal
    ?? (sinVentas ? SIN_VENTAS : !hayPresupuesto ? 'Sin comprobar' : sinReal.some(f => secciones.includes(f.cuenta.section ?? '')) ? 'Faltan gastos' : null)
  const sinBruta = motivoSinUtilidad(['cogs']), sinNeta = motivoSinUtilidad(['cogs', 'expenses'])
  // un costo o gasto en cero no quiere decir que no hubo: nadie lo cargó
  const motivoGasto = (n: number) => motivoSinReal ?? (n === 0 ? 'Sin cargar' : null)
  const aviso = (texto: string): Dato => ({ texto, color: '#e0b860', esAviso: true })
  const real = (n: number, motivo: string | null, color?: string): Dato => (motivo ? aviso(motivo) : { texto: fi(n), color })
  const ppto = (n: number): Dato => ({ texto: hayPresupuesto ? fi(n) : 'Sin cargar' })
  const signo = (n: number) => (n >= 0 ? '#7ec8a0' : '#f08070')
  const rotulo = rotuloReal(year, month, hoy), rotuloPpto = rotuloPresupuesto(year, month, hoy)
  const tarjetas: { label: string; real: Dato; presupuesto: Dato }[] = [
    { label: 'Ingresos', real: real(totals.act.income, motivoSinReal ?? (sinVentas ? SIN_VENTAS : null)), presupuesto: ppto(totals.bud.income) },
    { label: 'Costo de ventas', real: real(totals.act.cogs, motivoGasto(totals.act.cogs), '#c89a9a'), presupuesto: ppto(totals.bud.cogs) },
    { label: 'Utilidad bruta', real: real(totals.act.gross, sinBruta, signo(totals.act.gross)), presupuesto: ppto(totals.bud.gross) },
    { label: 'Gastos', real: real(totals.act.exp, motivoGasto(totals.act.exp), '#c89a9a'), presupuesto: ppto(totals.bud.exp) },
    { label: 'Utilidad neta', real: real(totals.act.net, sinNeta, signo(totals.act.net)), presupuesto: ppto(totals.bud.net) },
  ]
  const filaUtilidad = (nombre: string, bud: number, act: number, motivo: string | null, style: CSSProperties) => (
    <tr style={{ fontWeight: 800, ...style }}>
      <td>{nombre}</td>
      <td className="r" style={{ color: bud >= 0 ? VERDE : ROJO }}>{hayPresupuesto ? fi(bud) : '—'}</td>
      <td className="r" style={{ color: motivo ? GRIS : act >= 0 ? VERDE : ROJO }}>{motivo ?? fi(act)}</td>
      <td></td>
    </tr>
  )

  return (
    <div className="tips-module">
      {/* Header */}
      <div className="tips-header">
        <div className="tips-header-left">
          <span className="tips-kanji">財</span>
          <div>
            <h2 className="tips-title">Finanzas</h2>
            <p className="tips-subtitle">Estado de Resultados · P&amp;L</p>
          </div>
          {profile?.role && <span className="role-badge">{profile.role}</span>}
        </div>
        <button className="cash-back-btn" style={{ borderColor: '#333', color: '#888', whiteSpace: 'nowrap' }}
          onClick={() => navigate('/')}>← Inicio</button>
      </div>

      {veDatafonos && (
        <div style={{ display: 'flex', gap: '0.5rem', padding: '0.75rem 1rem 0' }}>
          {([['resultados', 'Resultados'], ['datafonos', '💳 Datáfonos']] as const).map(([v, t]) => (
            <button key={v} className={`date-filter ${vista === v ? 'active' : ''}`} aria-pressed={vista === v} onClick={() => setVista(v)}>{t}</button>
          ))}
        </div>
      )}

      {vista === 'datafonos' && veDatafonos ? <div className="tips-body"><DatafonosControl esOwner={profile?.role === 'owner'} /></div> : <>
      {error && <div className="tips-error" role="alert"><span>No se pudo leer Finanzas {year}: {error}</span><button onClick={() => void load()}>Reintentar</button></div>}

      {needsMigration ? (
        <div style={{ padding: '2rem', maxWidth: 620, margin: '2rem auto', textAlign: 'center', color: MUTED }}>
          <div style={{ fontSize: '2rem', marginBottom: '0.5rem' }}>🗄</div>
          <div style={{ fontWeight: 700, color: INK, marginBottom: '0.5rem' }}>Falta aplicar la migración de Finanzas</div>
          <div style={{ fontSize: '0.85rem', lineHeight: 1.5 }}>
            Aplicá <code>supabase/migrations/006_finance.sql</code> en Supabase (carga el plan de cuentas + budget 2026)
            y recargá esta pantalla.
          </div>
        </div>
      ) : (
        <div className="tips-body">
          {/* Controles */}
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
            <select className="date-filter active" value={year} onChange={e => setYear(Number(e.target.value))}>
              {aniosDisponibles(hoy).map(y => <option key={y} value={y}>{y}</option>)}
            </select>
            <select className={`date-filter ${month !== 0 ? 'active' : ''}`} value={month} onChange={e => setMonth(Number(e.target.value))}>
              {MN.map((m, i) => <option key={i} value={i}>{m}</option>)}
            </select>
            <span style={{ fontSize: '0.7rem', color: MUTED, marginLeft: 'auto' }}>
              Presupuesto vs Real · {periodo}
            </span>
          </div>

          {/* Sin lectura no hay números: ni tarjetas ni tabla en cero */}
          {!error && <>
          {realCaido && (
            <div className="tips-error" role="alert">
              <span>No se pudo leer el real de {year} (ventas o Caja). No quiere decir que no hubo: reintentá.</span>
              <button onClick={() => void load()}>Reintentar</button>
            </div>
          )}
          {!hayPresupuesto && (
            <div role="status" style={AVISO}><strong>Sin presupuesto cargado para {budget.length === 0 ? year : periodo}.</strong> No hay contra qué comparar el real, ni cómo saber si faltan gastos por cargar.</div>
          )}
          {!motivoSinReal && sinReal.length > 0 && (
            <div role="status" style={AVISO}>
              <strong>Faltan gastos.</strong> {sinReal.length === 1 ? 'Una cuenta' : `${sinReal.length} cuentas`} con presupuesto y sin gasto real en {month === 0 ? `algún mes de ${year}` : periodo}
              {': '}{sinReal.slice(0, 3).map(f => (month === 0 ? `${f.cuenta.name} (desde ${MESES[f.desde - 1].toLowerCase()})` : f.cuenta.name)).join(', ')}{sinReal.length > 3 ? ` y ${sinReal.length - 3} más` : ''}.
              {' '}{atrasados === 0 ? 'Son del mes en curso: puede que todavía no se hayan registrado. Los de hoy van en Caja, como siempre.'
                : `${atrasados === sinReal.length ? 'Son gastos' : 'Hay gastos'} de meses anteriores sin registrar. No los cargues en Caja con fecha vieja: cambiarías cierres ya hechos. Todavía no hay una pantalla para cargarlos.`}
              {' '}Hasta entonces no se muestra la utilidad real.
            </div>
          )}

          {/* KPIs */}
          <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', marginBottom: '1.25rem' }}>
            {tarjetas.map(t => <Kpi key={t.label} {...t} periodo={periodo} rotulo={rotulo} rotuloPpto={rotuloPpto} />)}
          </div>

          {/* P&L detallado: Presupuesto | Real | Var */}
          <div className="vt-tbl-wrap">
            <table className="vt-tbl">
              <thead>
                <tr>
                  <th>Cuenta</th>
                  <th className="r">{rotuloPpto}</th>
                  <th className="r">Real</th>
                  <th className="r">Variación</th>
                </tr>
              </thead>
              <tbody>
                {ordered.map(a => {
                  const bud = valorConHijas(a.id, childrenOf, amount.bud)
                  const act = valorConHijas(a.id, childrenOf, amount.act)
                  const isSection = !a.parent_id
                  const falta = !motivoSinReal && (incompleta(a.id) || (sinVentas && a.section === 'income' && bud !== 0))
                  // sin real o sin presupuesto no hay variación; con gastos por cargar o el período en curso, va en gris: todavía no dice nada
                  const variance = motivoSinReal || !hayPresupuesto || (falta && act === 0) ? 0 : act - bud
                  const d = Math.min(depthOf[a.id] ?? 0, 4)
                  if (bud === 0 && act === 0 && a.is_leaf) return null
                  return (
                    <tr key={a.id} style={{ background: isSection ? 'rgba(0,0,0,0.04)' : undefined }}>
                      <td style={{ paddingLeft: `${0.5 + d * 1.1}rem`, fontWeight: a.is_leaf ? 400 : 700, fontSize: '0.82rem', color: isSection ? INK : undefined }}>
                        {a.name}
                      </td>
                      <td className="r" style={{ fontWeight: a.is_leaf ? 400 : 700 }}>{bud ? fi(bud) : '—'}</td>
                      <td className="r" style={{ color: act && !realCaido ? '#2a7a6a' : GRIS }}>{realCaido ? 'No se leyó' : act ? fi(act) : falta ? 'Sin cargar' : '—'}</td>
                      <td className="r" style={{ color: falta || enCurso ? GRIS : colorVariacion(a.section, variance), fontSize: '0.78rem' }}>
                        {variance !== 0 ? (variance > 0 ? '+' : '') + fi(variance) : '—'}
                      </td>
                    </tr>
                  )
                })}
                {/* Líneas calculadas */}
                {filaUtilidad('Utilidad Bruta', totals.bud.gross, totals.act.gross, sinBruta, { borderTop: `2px solid ${BORDER}` })}
                {filaUtilidad('Utilidad Neta', totals.bud.net, totals.act.net, sinNeta, { background: 'rgba(74,124,89,0.08)' })}
              </tbody>
            </table>
          </div>
          </>}

          <div style={{ fontSize: '0.7rem', color: MUTED, marginTop: '0.75rem', lineHeight: 1.5 }}>
            Presupuesto 2026 importado de QuickBooks. El <strong>Real</strong> se calcula automáticamente:
            <strong> Ventas Salón/Delivery</strong> desde ventas, y los <strong>egresos de Caja</strong> mapeados
            a su cuenta por <strong>subcategoría</strong> (Gas→7780, Agua→7760, Luz→7770, Músicos→7500,
            Seguridad→7200, Mantenimiento→Repairs, Mercadería→Food 5200, Salarios→6200…). Las
            <strong> propinas por tarjeta se excluyen</strong> (son pass-through, no gasto). Lo ambiguo cae en el
            catch-all del tipo. También suma cargas manuales en finance_actuals.
          </div>

          {/* Verificado de factura — el contador/owner abre la foto y la marca verificada */}
          {gastos.length > 0 && (
            <div style={{ marginTop: '1.5rem' }}>
              <div style={{ fontSize: '0.72rem', letterSpacing: '0.12em', textTransform: 'uppercase', color: MUTED, marginBottom: '0.6rem' }}>
                🧾 Facturas para verificar ({gastos.length})
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                {gastos.map(g => (
                  <div key={g.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', padding: '0.55rem 0.8rem', background: '#fff', border: `1px solid ${BORDER}`, borderRadius: 4 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.85rem', color: INK }}>{g.supplier_name || g.description || 'Gasto'}</div>
                      <div style={{ fontSize: '0.7rem', color: MUTED }}>
                        {g.created_at.slice(0, 10)} · {fi(g.amount_crc)} · {g.method} · {g.status === 'pendiente' ? 'Pendiente' : 'Pagado'}
                      </div>
                    </div>
                    <FacturaVerify movement={g} doc={gastoDocs[g.id] ?? null} />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      </>}
    </div>
  )
}
