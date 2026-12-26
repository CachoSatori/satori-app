/**
 * VentasICP — Índice de Conversión de Propina
 * Ported from SATORI PROPINAS standalone app (renderPropinasGerencial)
 *
 * ICP = (propina electrónica declarada por el salonero / ventas netas del salonero) × 100
 *
 * Numerador: la propina ELECTRÓNICA que el cliente deja voluntariamente (tarjeta/SINPE),
 * `tip_amount_crc + tip_amount_usd × TC` — la MISMA función que Mi Rendimiento
 * (`sumElectronicTips`). El 10 % de servicio es un impuesto aparte: no está en el numerador
 * ni en el denominador. Lo cobrado del reparto del pool (`payout_crc`) se muestra en su propia
 * columna y NO entra al ICP.
 *
 * «ICP restaurante» = Σ propina electrónica del período / Σ ventas de los saloneros
 * (`icpEquipoDelMes`, el mismo benchmark de Mi Rendimiento).
 *
 * Barra (barman/barback): no tiene mesas propias, así que el ICP no aplica.
 *
 * Thresholds (from standalone app):
 *   ≥ 13%  → excellent (green)
 *   10-13% → good (gold)
 *   < 10%  → needs improvement (red)
 *
 * El período, la comparación y el local son los de arriba de la pestaña (rediseño dic-2026, PR 8). Las ventas salen del lector
 * de siempre (`cargarLineasPeriodo`: el PoS); las propinas, de `tip_entries` del local (`getPropinasRango`, solo lectura),
 * vinculadas por `clavesPropinaDeEmpleado`. La tendencia es siempre de los últimos seis meses.
 */
import { useCallback, useMemo, type ReactNode } from 'react'
import type { Employee } from '../../shared/types/database'
import { getAllEmployees } from '../../shared/api/admin'
import type { AttendanceRow } from '../../shared/api/tips'
import { clavesPropinaDeEmpleado, nombresDeEmpleados } from '../../shared/ndf/personasNdf'
import { baseConFechas, fechasDelPeriodo } from './barraVentasV2'
import { claseCambio } from './columnasEquipo'
import { getPropinasRango } from './equipoPropinas'
import { cargarLineasPeriodo, fechasDe, type LineasPeriodo } from './lineasPeriodo'
import { computeICP, electronicTipCrc, icpEquipoDelMes } from './miRendimientoUtils'
import { AvisoRecortado, AvisoSuelto, Contra, Encabezado, FalloComparacion, Lectura } from './PeriodoDeArriba'
import type { BaseId, PeriodoV2, Rango } from './periodos'
import { partirTramo, trasElResumen, type ModoLectura } from './resumenV2Datos'
import { useLeido, usePeriodoDeArriba, type Leido } from './usePeriodoDeArriba'
import { aggSalonero, allDates, allSaloneros, availableMonths, fi, fmtMonthLabel } from './ventasUtils'

// Local normName since ventasUtils doesn't export it — keeps ICP self-contained
function normName(s: string): string {
  return s.toLowerCase()
    .replace(/[áàâä]/g, 'a').replace(/[éèêë]/g, 'e')
    .replace(/[íìîï]/g, 'i').replace(/[óòôö]/g, 'o')
    .replace(/[úùûü]/g, 'u').replace(/[ñ]/g, 'n')
    .replace(/[^a-z0-9]/g, '')
}

/** Roles de barra: sin mesas propias, el ICP no aplica. */
const ROLES_BARRA = new Set(['barman', 'barback'])

// ── ICP color thresholds ───────────────────────────────────────
function icpColor(icp: number): string {
  if (icp >= 13) return 'var(--vt-green)'
  if (icp >= 10) return 'var(--c-oro-texto)'
  return 'var(--vt-red)'
}
function icpLabel(icp: number): string {
  if (icp >= 13) return 'Excelente'
  if (icp >= 10) return 'Bueno'
  return 'A mejorar'
}

/** Los turnos de propina cerrados de un rango, del local. Por tramos de un año: la lectura tiene tope de filas. */
const propinasDe = async (local: string, r: Rango): Promise<AttendanceRow[]> =>
  (await Promise.all(partirTramo(r).map(t => getPropinasRango(t.desde, t.hasta, local)))).flat()

/** En cuántos días con ventas no hay un turno de propinas cerrado: ahí el ICP sale más bajo que el real. */
function diasSinTurnoDe(fechas: readonly string[], propinas: readonly AttendanceRow[]): number {
  const conTurno = new Set(propinas.map(t => t.session_date))
  return fechas.filter(f => !conTurno.has(f)).length
}

/** El ICP de cada base (`icp` null = sin turnos de propina) y a cuántos de sus días les falta el turno. */
type IcpDeBases = Partial<Record<BaseId, { icp: ReturnType<typeof icpEquipoDelMes> | null; dias: number; sinTurno: number }>>

interface Datos { lineas: LineasPeriodo; propinas: AttendanceRow[] }
const cargar = async (local: string, r: Rango): Promise<Datos> => {
  const [lineas, propinas] = await Promise.all([cargarLineasPeriodo(local, r), propinasDe(local, r)])
  return { lineas, propinas }
}

/** Desde el 1.º de hace seis meses: alcanza para los últimos seis con ventas aunque el mes en curso todavía no tenga. */
function rangoTendencia(hoy: string): Rango {
  const [a, m] = hoy.split('-').map(Number)
  return { desde: new Date(Date.UTC(a, m - 7, 1)).toISOString().slice(0, 10), hasta: hoy }
}

/** El alto que le queda a una barra, arriba del mes: su porcentaje se cuenta sobre esto (sin él, todas salían planas). */
const Barra = ({ children }: { children: ReactNode }) => <div style={{ flex: 1, minHeight: 0, width: '100%', display: 'flex', alignItems: 'flex-end' }}>{children}</div>

export default function VentasICP() {
  const de = usePeriodoDeArriba()
  const { periodo, local, hoy, bases } = de
  const clave = `${local}|${periodo.desde}|${periodo.hasta}`
  const leer = useCallback(async (modo: ModoLectura) => {
    const [d, empleados] = await Promise.all([trasElResumen(local, periodo, () => cargar(local, periodo), modo), getAllEmployees()])
    return { ...d, empleados }
  }, [local, periodo])
  const leido = useLeido(clave, periodo.tipo === 'hoy' ? null : leer)
  // La tendencia no depende del período: son siempre los últimos seis meses.
  const leerTendencia = useCallback(() => cargar(local, rangoTendencia(hoy)), [local, hoy])
  const tendencia = useLeido(`${local}|${hoy}`, leido.d ? leerTendencia : null)
  const leerBases = useCallback(async () => {
    const out: IcpDeBases = {}
    await Promise.all(bases.map(async id => {
      const b = periodo.bases[id]
      if (!b) return
      const { lineas, propinas } = await cargar(local, b)
      const fechas = fechasDe(lineas.dias, b)
      out[id] = { icp: propinas.length > 0 ? icpEquipoDelMes(propinas, fechas, lineas.dias, lineas.pm) : null, dias: fechas.length, sinTurno: diasSinTurnoDe(fechas, propinas) }
    }))
    return out
  }, [local, periodo, bases])
  const contra = useLeido(`${clave}|${bases.join()}`, leido.d ? leerBases : null)

  return (
    <div className="vt-section">
      <Encabezado de={de} />
      <Lectura de={de} leido={leido}>
        {d => <Contenido periodo={periodo} bases={bases} {...d} tendencia={tendencia.d} falloTendencia={tendencia.error !== null}
          contra={contra} />}
      </Lectura>
    </div>
  )
}

/** Un mes se llama por su nombre; el resto, por sus fechas. */
const nombrePeriodo = (p: PeriodoV2) => (p.tipo === 'mes' || p.tipo === 'mesALaFecha' ? fmtMonthLabel(p.desde.slice(0, 7)) : fechasDelPeriodo(p))
const puntos = (x: number) => (Math.abs(x) < 0.05 ? '0,0 pts' : `${x > 0 ? '▲ +' : '▼ −'}${Math.abs(x).toFixed(1).replace('.', ',')} pts`)

function Contenido({ periodo, bases, lineas, propinas: tipData, empleados: employees, tendencia, falloTendencia, contra }: Datos & {
  periodo: PeriodoV2
  bases: BaseId[]
  empleados: Employee[]
  tendencia: Datos | null
  falloTendencia: boolean
  contra: Leido<IcpDeBases>
}) {
  const { dias, pm } = lineas
  const fechas = useMemo(() => fechasDe(dias, periodo), [dias, periodo])
  const sals = useMemo(() => allSaloneros(dias), [dias])
  // `pos_login → full_name` de los empleados: el mismo mapa que usa el ranking para nombrar.
  const nombres = useMemo(() => nombresDeEmpleados(employees), [employees])

  // Bajo qué claves van las propinas de un empleado: `pos_login` si matchea; si no, `pos_name` +
  // `full_name` como siempre. La regla vive en `personasNdf` (`clavesPropinaDeEmpleado`).
  const clavesDeEmpleado = useCallback(
    (emp: Employee, entre: string[]): string[] => clavesPropinaDeEmpleado(emp, nombres, entre, normName),
    [nombres],
  )

  // Tip data indexed by normalized name — prefers pos_login, then pos_name (exact POS match)
  const empTipMap = useMemo(() => {
    const m: Record<string, { propina: number; payout: number; hours: number; shifts: number; roles: Set<string> }> = {}
    const add = (key: string, propina: number, payout: number, hours: number, role: string) => {
      if (!m[key]) m[key] = { propina: 0, payout: 0, hours: 0, shifts: 0, roles: new Set() }
      m[key].propina += propina
      m[key].payout  += payout
      m[key].hours   += hours
      m[key].shifts++
      m[key].roles.add(role)
    }
    for (const r of tipData) {
      const emp = employees.find(e => e.id === r.employee_id)
      if (!emp) continue
      const propina = electronicTipCrc(r)
      const payout  = r.payout_crc ?? 0
      const hours   = r.hours_worked ?? 0
      for (const k of clavesDeEmpleado(emp, sals)) add(k, propina, payout, hours, emp.role)
    }
    return m
  }, [tipData, employees, sals, clavesDeEmpleado])

  // Build ICP per salonero
  const icpData = useMemo(() => {
    return sals.map(name => {
      const agg  = aggSalonero(name, fechas, dias, pm)
      const key  = normName(name)
      const tips = empTipMap[key]
      const propina = tips?.propina ?? 0
      const payout  = tips?.payout ?? 0
      const shifts  = tips?.shifts ?? 0
      const hours   = tips?.hours  ?? 0
      // Barra: los turnos del período que matchean esta clave son TODOS de barman/barback.
      const barra   = !!tips && tips.roles.size > 0 && [...tips.roles].every(r => ROLES_BARRA.has(r))
      const icp     = barra ? 0 : computeICP(propina, agg.total)
      const propTurno = shifts > 0 ? payout / shifts : 0
      const propHora  = hours  > 0 ? payout / hours  : 0
      return {
        name,
        ventas:    agg.total,
        pax:       agg.pax,
        promPax:   agg.promPax,
        days:      agg.days,
        propina,
        payout,
        barra,
        shifts,
        hours,
        icp,
        propTurno,
        propHora,
        matched:   !!tips,
      }
    })
    .filter(d => d.days > 0)
    // Barra al final: no compite en el ranking del ICP.
    .sort((a, b) => Number(a.barra) - Number(b.barra) || b.icp - a.icp)
  }, [sals, fechas, dias, pm, empTipMap])

  // ICP restaurante: el MISMO benchmark de Mi Rendimiento (Σ propina electrónica /
  // Σ ventas de saloneros). Lo cobrado del reparto se muestra aparte.
  const rest = useMemo(
    () => icpEquipoDelMes(tipData, fechas, dias, pm),
    [tipData, fechas, dias, pm],
  )
  const restVentas  = rest.ventas
  const restPropina = rest.gen
  const restICP     = rest.icp
  const restPayout  = icpData.reduce((s, d) => s + d.payout, 0)

  // La tendencia: misma fórmula, mes por mes, en los últimos seis meses con ventas (el mes en curso, hasta hoy).
  const meses = useMemo(() => (tendencia ? availableMonths(tendencia.lineas.dias, {}).slice(0, 6) : []), [tendencia])
  const monthlyICP = useMemo(() => {
    if (!tendencia) return []
    const { lineas: l, propinas: p } = tendencia
    return meses.map(ym => {
      const mDates = allDates(l.dias).filter(d => d.startsWith(ym))
      const r = icpEquipoDelMes(p.filter(t => t.session_date.startsWith(ym)), mDates, l.dias, l.pm)
      return { ym, ventas: r.ventas, propina: r.gen, icp: r.icp }
    }).reverse()
  }, [meses, tendencia])
  const salsTendencia = useMemo(() => (tendencia ? allSaloneros(tendencia.lineas.dias) : []), [tendencia])

  // Sin turnos de propina cerrados no hay ICP: decir 0 % sería falso.
  const sinPropinas = tipData.length === 0
  const diasSinTurno = useMemo(() => diasSinTurnoDe(fechas, tipData), [fechas, tipData])

  const basesIncompletas = bases.flatMap(id => {
    const b = contra.d?.[id]
    return b && b.sinTurno > 0 ? [{ id, ...b }] : []
  })

  if (icpData.length === 0) {
    return (
      <AvisoSuelto titulo="No hay ventas de saloneros en el período.">Sin ventas no se puede calcular el ICP. Elegí otro período.</AvisoSuelto>
    )
  }

  return (
    <>
      <AvisoRecortado periodo={periodo} />
      {sinPropinas ? (
        <AvisoSuelto tipo="atencion" titulo="No hay turnos de propina cerrados en el período.">El ICP no se puede calcular; las ventas sí se ven.</AvisoSuelto>
      ) : diasSinTurno > 0 && (
        <AvisoSuelto tipo="atencion" titulo="Faltan propinas.">
          En {diasSinTurno} de {fechas.length} días con ventas no hay un turno de propinas cerrado: el ICP sale más bajo que el real.
        </AvisoSuelto>
      )}
      {!sinPropinas && <FalloComparacion leido={contra} />}
      {!sinPropinas && basesIncompletas.length > 0 && (
        <AvisoSuelto tipo="atencion" titulo="Faltan propinas en la comparación.">
          {basesIncompletas.map(({ id, icp, dias: n, sinTurno }) => icp === null
            ? `En ${baseConFechas(periodo, id)} no hay turnos de propinas cerrados: no se puede comparar.`
            : `En ${sinTurno} de ${n} días con ventas de ${baseConFechas(periodo, id)} no hay un turno de propinas cerrado: ese ICP sale más bajo que el real.`).join(' ')}
        </AvisoSuelto>
      )}
      <div className="vt-sl" style={{ marginBottom: '0.4rem' }}>Índice de Conversión de Propina</div>
      <div style={{ fontSize: 13, color: 'var(--vt-muted)', marginBottom: '1.25rem' }}>
        ICP = propina electrónica declarada (tarjeta/SINPE) / ventas netas × 100 · No incluye el 10 % de servicio ni lo cobrado del reparto · ≥13% excelente · 10-13% bueno · &lt;10% a mejorar · Barra: no aplica
      </div>

      {/* Restaurant ICP + historical trend */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
        {/* Restaurant-level KPI */}
        <div className="vt-kpi" style={{ borderLeftColor: sinPropinas ? 'var(--c-linea)' : icpColor(restICP) }}>
          <div className="vt-kpi-label">ICP Restaurante — {nombrePeriodo(periodo)}</div>
          <div className="vt-kpi-val" style={{ fontSize: '2rem', color: sinPropinas ? 'var(--c-gris)' : icpColor(restICP) }}>
            {sinPropinas ? '—' : `${restICP.toFixed(1)}%`}
          </div>
          {!sinPropinas && <div className="vt-kpi-sub" style={{ color: icpColor(restICP) }}>
            {icpLabel(restICP)}
          </div>}
          <div style={{ marginTop: '0.5rem', fontSize: 13, color: 'var(--c-tinta)' }}>
            {sinPropinas ? 'sin datos de' : fi(restPropina)} propina electrónica / {fi(restVentas)} vendido por saloneros
          </div>
          {!sinPropinas && (
            <Contra periodo={periodo} bases={bases} fallo={contra.error !== null} valor={id => {
              if (contra.d === null) return undefined
              const b = contra.d[id]?.icp
              if (!b || b.ventas <= 0) return null
              const x = restICP - b.icp
              return { cambio: puntos(x), clase: claseCambio(x), base: `${b.icp.toFixed(1).replace('.', ',')} %` }
            }} />
          )}
        </div>

        {/* Monthly trend */}
        <div className="vt-kpi">
          <div className="vt-kpi-label" style={{ marginBottom: '0.25rem' }}>Tendencia mensual</div>
          <div style={{ fontSize: 13, color: 'var(--c-gris)', marginBottom: '0.75rem' }}>
            {tendencia ? 'Los últimos seis meses, el actual hasta hoy. No cambia con el período de arriba.'
              : falloTendencia ? 'No se pudo leer la tendencia.' : 'Leyendo los últimos seis meses…'}
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: '0.5rem', height: 96 }} data-barras="restaurante">
            {monthlyICP.map(d => {
              const maxICP = Math.max(...monthlyICP.map(x => x.icp), 1)
              const h = Math.round((d.icp / maxICP) * 100)
              const [, mm] = d.ym.split('-')
              const MNAMES: Record<string, string> = { '01':'Ene','02':'Feb','03':'Mar','04':'Abr','05':'May','06':'Jun','07':'Jul','08':'Ago','09':'Sep','10':'Oct','11':'Nov','12':'Dic' }
              return (
                <div key={d.ym} style={{ flex: 1, height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                  <div style={{ fontSize: 13, color: icpColor(d.icp), fontWeight: 700 }}>
                    {d.icp > 0 ? d.icp.toFixed(1) + '%' : '—'}
                  </div>
                  <Barra><div style={{ width: '100%', height: `${h}%`, minHeight: 2, background: icpColor(d.icp), borderRadius: 2, transition: 'height 0.3s' }} /></Barra>
                  <div style={{ fontSize: 13, color: 'var(--c-gris)' }}>{MNAMES[mm] ?? mm}</div>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* Per-salonero ICP table */}
      <div className="vt-sl">Por salonero — {nombrePeriodo(periodo)}</div>
      <div className="vt-tbl-wrap">
        <table className="vt-tbl">
          <thead>
            <tr>
              <th>#</th>
              <th>Salonero</th>
              <th className="r">Ventas</th>
              <th className="r">Propina electrónica</th>
              <th className="r">ICP</th>
              <th className="r">Nivel</th>
              <th className="r">Turnos</th>
              <th className="r">Horas</th>
              <th className="r">Cobrado del reparto</th>
              <th className="r">Cobrado/turno</th>
              <th className="r">Cobrado/hora</th>
              <th className="r">Prom/PAX</th>
            </tr>
          </thead>
          <tbody>
            {icpData.map((d, i) => (
              <tr key={d.name} className={i === 0 && !d.barra ? 'tr-best' : ''}>
                <td className="vt-muted" style={{ fontWeight: 700 }}>{i + 1}</td>
                <td style={{ fontWeight: 600 }}>
                  {d.name}
                  {!d.matched && (
                    <span style={{ fontSize: 13, color: 'var(--c-gris)', marginLeft: '0.4rem' }}
                      title="No se encontró este salonero en los registros de propinas">⚠</span>
                  )}
                </td>
                <td className="r">{fi(d.ventas)}</td>
                <td className="r" style={{ fontWeight: 600, color: d.propina > 0 ? 'var(--vt-green)' : 'var(--c-gris)' }}>
                  {d.propina > 0 ? fi(d.propina) : '—'}
                </td>
                <td className="r">
                  {d.barra ? (
                    <span className="vt-muted" style={{ fontSize: 13 }}
                      title="Barra no tiene mesas propias: el ICP no aplica">no aplica a barra</span>
                  ) : (
                  <span style={{
                    fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums',
                    fontSize: '1rem',
                    fontWeight: 800,
                    color: d.icp > 0 ? icpColor(d.icp) : 'var(--c-gris)',
                  }}>
                    {d.icp > 0 ? d.icp.toFixed(1) + '%' : '—'}
                  </span>
                  )}
                </td>
                <td className="r">
                  {!d.barra && d.icp > 0 && (
                    <span style={{
                      fontSize: 13,
                      fontWeight: 700,
                      padding: '0.15rem 0.5rem', whiteSpace: 'nowrap',
                      borderRadius: 99,
                      background: `color-mix(in srgb, ${icpColor(d.icp)} 13%, transparent)`,
                      color: icpColor(d.icp),
                    }}>
                      {icpLabel(d.icp)}
                    </span>
                  )}
                </td>
                <td className="r vt-muted">{d.shifts > 0 ? d.shifts : '—'}</td>
                <td className="r vt-muted">{d.hours > 0 ? d.hours.toFixed(0) + 'h' : '—'}</td>
                <td className="r vt-muted">{d.payout > 0 ? fi(d.payout) : '—'}</td>
                <td className="r" style={{ fontSize:'0.8rem', color: d.propTurno > 0 ? 'var(--c-musgo)' : 'var(--c-gris)' }}>
                  {d.propTurno > 0 ? fi(d.propTurno) : '—'}
                </td>
                <td className="r" style={{ fontSize:'0.8rem', color: d.propHora > 0 ? 'var(--c-oro-texto)' : 'var(--c-gris)' }}>
                  {d.propHora > 0 ? fi(d.propHora) : '—'}
                </td>
                <td className="r">{fi(d.promPax)}</td>
              </tr>
            ))}
          </tbody>
          {icpData.length > 0 && (
            <tfoot>
              <tr className="vt-tbl-footer">
                <td colSpan={2}>RESTAURANTE</td>
                <td className="r">{fi(restVentas)}</td>
                <td className="r">{sinPropinas ? '—' : fi(restPropina)}</td>
                <td className="r" style={{ color: sinPropinas ? 'var(--c-gris)' : icpColor(restICP), fontWeight: 800 }}>
                  {sinPropinas ? '—' : `${restICP.toFixed(1)}%`}
                </td>
                <td colSpan={3}></td>
                <td className="r">{sinPropinas ? '—' : fi(restPayout)}</td>
                <td colSpan={3}></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {/* Per-salonero monthly ICP sparklines */}
      {icpData.filter(d => d.days > 0 && d.icp > 0 && !d.barra).length > 0 && tendencia && meses.length > 1 && (
        <>
          <div className="vt-sl" style={{ marginTop: '1.5rem' }}>Tendencia ICP por salonero</div>
          <p className="vt2-nota">Las barras son los últimos seis meses; el porcentaje de abajo es el del período de arriba.</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '0.75rem', marginBottom: '1rem' }}>
            {icpData.filter(d => d.icp > 0 && !d.barra).map(d => {
              const { dias: dMes, pm: pmMes } = tendencia.lineas
              const sparkData = meses.map(ym => {
                const mDates = allDates(dMes).filter(date => date.startsWith(ym))
                const mAgg   = aggSalonero(d.name, mDates, dMes, pmMes)
                const mPay   = (() => {
                  const m: Record<string, number> = {}
                  tendencia.propinas.filter(r => r.session_date.startsWith(ym)).forEach(r => {
                    const emp = employees.find(e => e.id === r.employee_id)
                    if (!emp) return
                    clavesDeEmpleado(emp, salsTendencia).forEach(k => { m[k] = (m[k] ?? 0) + electronicTipCrc(r) })
                  })
                  return m[normName(d.name)] ?? 0
                })()
                return { ym, icp: computeICP(mPay, mAgg.total) }
              }).reverse()
              const hasData = sparkData.some(s => s.icp > 0)
              if (!hasData) return null
              const MNAMES: Record<string, string> = { '01':'E','02':'F','03':'M','04':'A','05':'M','06':'J','07':'J','08':'A','09':'S','10':'O','11':'N','12':'D' }
              return (
                <div key={d.name} style={{ background: 'var(--c-panel)', borderRadius: 2, padding: '0.75rem 0.875rem' }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--c-tinta)', marginBottom: '0.5rem' }}>
                    {d.name}
                  </div>
                  <div style={{ display: 'flex', gap: '0.3rem', alignItems: 'flex-end', height: 56 }} data-barras="salonero">
                    {sparkData.map(s => {
                      const h = s.icp > 0 ? Math.min(100, (s.icp / 20) * 100) : 0
                      const [, mm] = s.ym.split('-')
                      return (
                        <div key={s.ym} style={{ flex: 1, height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
                          <Barra><div style={{ width: '100%', height: `${h}%`, minHeight: s.icp > 0 ? 2 : 0, background: icpColor(s.icp), borderRadius: 1, transition: 'height 0.3s' }} /></Barra>
                          <div style={{ fontSize: 13, color: 'var(--c-gris)' }}>{MNAMES[mm] ?? mm}</div>
                        </div>
                      )
                    })}
                  </div>
                  <div style={{ fontSize: 13, color: icpColor(d.icp), fontWeight: 700, marginTop: '0.3rem' }}>
                    {d.icp.toFixed(1)}% — {icpLabel(d.icp)}
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}

      {/* Info note about matching */}
      {icpData.some(d => !d.matched) && (
        <div style={{ marginTop: '0.75rem', fontSize: 13, color: 'var(--c-gris)', display: 'flex', gap: '0.4rem' }}>
          <span>⚠</span>
          <span>
            Algunos saloneros no matchearon con el sistema de propinas.
            Configurá el campo <strong>Nombre en POS</strong> en Admin → Empleados
            con el nombre exacto que tiene en el PoS (ej: "JOTA" si ahí aparece así).
          </span>
        </div>
      )}
    </>
  )
}
