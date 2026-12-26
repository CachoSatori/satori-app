// Ventas · Equipo · «Cajas y canales»: venta por caja y turno. El período, la comparación y el local son los de arriba de la
// pestaña (rediseño de usabilidad, dic-2026, PR 8); la cuenta es la de siempre (`aggCajero`).
import { useState, useMemo, useCallback } from 'react'
import { Aviso } from '../../shared/ui/estandar'
import type { DiasMap } from '../../shared/types/ventas'
import {
  aggCajero, diasConCajasDeTurno, esEntradaCajero,
  fi, fmtDate, datesInRange, allDates, dowLabel, dayOfWeek,
} from './ventasUtils'
import { CLAVES_CAJERO_TURNO, CLAVE_CAJERO_SALON, CLAVE_SISTEMA_OTROS } from './baldesNoMesero'
import { claseCambio, fmtCambio } from './columnasEquipo'
import { cargarLineasPeriodo } from './lineasPeriodo'
import { AvisoRecortado, Contra, Encabezado, enVezDe } from './PeriodoDeArriba'
import type { BaseId, PeriodoV2, Rango } from './periodos'
import { cambioPct } from './resumenV2'
import { useLeido, usePeriodoDeArriba } from './usePeriodoDeArriba'
import { BloquesLentes } from './VentasSaloneroLineas'
import { getLentesDesdePos, type LentesConNombres } from './saloneroLentesDatos'

/** Las tres cifras de arriba, de un rango cualquiera: el período y cada base pasan por la misma cuenta. */
function totalesDe(diasEntrada: DiasMap, r: Rango) {
  const dias = diasConCajasDeTurno(diasEntrada)
  const range = datesInRange(allDates(dias), r.desde, r.hasta)
  const cajas = (CLAVES_CAJERO_TURNO as readonly string[]).map(n => aggCajero(n, range, dias))
  const total = cajas.reduce((s, c) => s + c.total, 0)
  const ordenes = cajas.reduce((s, c) => s + c.ordenes, 0)
  return { total, delivery: cajas.reduce((s, c) => s + c.delivery, 0), ticket: ordenes > 0 ? total / ordenes : 0 }
}
type Totales = ReturnType<typeof totalesDe>

export default function VentasCajeros() {
  const de = usePeriodoDeArriba()
  const { periodo, local, bases } = de
  const clave = `${local}|${periodo.desde}|${periodo.hasta}`
  const leer = useCallback(() => cargarLineasPeriodo(local, periodo), [local, periodo])
  const leido = useLeido(clave, periodo.tipo === 'hoy' ? null : leer)
  const leerBases = useCallback(async () => {
    const out: Partial<Record<BaseId, Totales>> = {}
    await Promise.all(bases.map(async id => {
      const b = periodo.bases[id]
      if (b) out[id] = totalesDe((await cargarLineasPeriodo(local, b)).dias, b)
    }))
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `bases` es una lista nueva en cada pintada: manda su contenido
  }, [local, periodo, bases.join()])
  const contra = useLeido(`${clave}|${bases.join()}`, leido.d ? leerBases : null)
  const espera = enVezDe(de, leido)
  return (
    <div className="vt-section">
      <Encabezado de={de} />
      {espera ?? <Contenido key={clave} dias={leido.d!.dias} periodo={periodo} bases={bases} local={local}
        deBase={contra.d ?? (contra.error !== null ? {} : null)} />}
    </div>
  )
}

function Contenido({ dias: diasEntrada, periodo, bases, local, deBase }: {
  dias: DiasMap; periodo: PeriodoV2; bases: BaseId[]; local: string
  /** `null` = todavía se lee. */
  deBase: Partial<Record<BaseId, Totales>> | null
}) {
  const { desde: from, hasta: to } = periodo
  // Las cajas de turno con su clave canónica: si hay más de un nombre para el mismo turno en un día, se suman.
  // Ver `diaConCajasDeTurno`.
  const dias = useMemo(() => diasConCajasDeTurno(diasEntrada), [diasEntrada])
  const dates = useMemo(() => allDates(dias), [dias])
  const range = useMemo(() => datesInRange(dates, from, to), [dates, from, to])

  // ── QUÉ ES UN CAJERO ACÁ (regla firmada 2026-09-08) ────────────────────────────────────
  // `registrado_por = 'cajero'` Y `canal <> 'salon'`, partido por la CAJA QUE COBRÓ:
  // 111 → Mañana, 222 → Tarde (etiqueta «Tarde», nunca «noche»). El balde lo arma
  // `claveNoMesero()` en `ventasEnVivoDatos`, así que acá las claves son FIJAS y conocidas —
  // ya no se descubren por login, que era lo que abría tarjetas `Caja · 388` sin sentido.
  //
  // El TOTAL CAJEROS es la suma de esas dos y NADA más. Los otros tres baldes que arma el
  // mapeo se muestran o se derivan aparte, a propósito:
  //   · `Cajero-salón` (caja timbrando en el SALÓN, sin mesero en la factura) se muestra
  //     abajo como tarjeta propia, fuera del total: no es delivery/llevar y no es un mesero.
  //     Quién comandó cada línea se lee en la lente por línea, también abajo.
  //   · `Salón sin mesero` vive en la pestaña Saloneros, no acá.
  //   · `Sistema y otros` se muestra abajo, fuera del total.
  const cajeroNames = CLAVES_CAJERO_TURNO as readonly string[]

  const cajAggs = useMemo(() =>
    cajeroNames.map(n => aggCajero(n, range, dias)),
  [cajeroNames, range, dias])

  /** Fuera del Total Cajeros, pero su plata tiene que verse. */
  const otrosAgg = useMemo(() => aggCajero(CLAVE_SISTEMA_OTROS, range, dias), [range, dias])
  /** Idem: la venta de salón que timbró la caja. Fuera del total, en su propia tarjeta. */
  const cajeroSalonAgg = useMemo(() => aggCajero(CLAVE_CAJERO_SALON, range, dias), [range, dias])

  // ── La lente por LÍNEA, expuesta acá (SPEC atribución, lectura mínima) ─────────────────
  // El balde por FACTURA no sabe quién comandó; la lente por línea sí (`usuario_registra`).
  // Se lee a pedido, con el mismo rango de arriba, y se pinta con el mismo componente de
  // Saloneros por línea: es la MISMA lente, no otra cuenta. Las lentes no se suman con los
  // baldes de esta pantalla (regla firmada). Solo lectura.
  const [lente, setLente]               = useState<LentesConNombres | null>(null)
  const [lenteCargando, setLenteCargando] = useState(false)
  const [lenteError, setLenteError]     = useState<string | null>(null)
  const leerLente = useCallback(async () => {
    setLenteCargando(true)
    setLenteError(null)
    try {
      setLente(await getLentesDesdePos({ desde: from, hasta: to }, local))
    } catch (e) {
      setLenteError(e instanceof Error ? e.message : String(e))
    } finally {
      setLenteCargando(false)
    }
  }, [from, to, local])

  const totTotal    = cajAggs.reduce((s, c) => s + c.total, 0)
  const totSalon    = cajAggs.reduce((s, c) => s + c.salon, 0)
  const totDelivery = cajAggs.reduce((s, c) => s + c.delivery, 0)
  const totOrdenes  = cajAggs.reduce((s, c) => s + c.ordenes, 0)

  /** ¿Hay algún día del período con movimiento en cualquiera de los baldes de no-mesero? */
  const hayDatosEnRango = useMemo(() =>
    range.some(d => Object.values(dias[d]?.saloneros ?? {}).some(esEntradaCajero)),
  [range, dias])
  // Day-of-week averages
  const dowData = useMemo(() => {
    const acc: Record<number, { sum: number; cnt: number }> = {}
    for (const date of range) {
      if (!dias[date]) continue
      const dow  = dayOfWeek(date)
      // Mismo universo que el «Total Cajeros» de arriba: solo los dos turnos.
      const cajTotal = cajeroNames.reduce((s, n) => {
        const e = dias[date]?.saloneros[n]
        return s + (esEntradaCajero(e) ? e.total : 0)
      }, 0)
      if (!acc[dow]) acc[dow] = { sum: 0, cnt: 0 }
      acc[dow].sum += cajTotal; acc[dow].cnt++
    }
    return acc
  }, [range, dias, cajeroNames])

  const contra = (cual: keyof Totales, ahora: number) => (
    <Contra periodo={periodo} bases={bases} valor={id => {
      if (deBase === null) return undefined
      const b = deBase[id]?.[cual]
      const x = cambioPct(ahora, b)
      return x === null || b === undefined ? null : { cambio: fmtCambio(x), clase: claseCambio(x), base: fi(b) }
    }} />
  )

  if (!hayDatosEnRango) {
    return (
      <Aviso titulo="Sin ventas de caja en el período.">
        No hay movimiento de caja {from === to ? `el ${fmtDate(from)}` : `entre ${fmtDate(from)} y ${fmtDate(to)}`}. Elegí otro período.
      </Aviso>
    )
  }

  return (
    <>
      <AvisoRecortado periodo={periodo} />
      <p className="vt2-nota">{range.length} días</p>
      {/* KPIs — el total son los DOS turnos y nada más */}
      <div className="vt-kpi-grid">
        <div className="vt-kpi red" title="Suma de Cajero turno mañana + Cajero turno tarde. No incluye «Cajero-salón» (venta de salón timbrada por la caja, abajo), «Salón sin mesero» (en la pestaña Saloneros) ni «Sistema y otros».">
          <div className="vt-kpi-label">Total cajeros</div>
          <div className="vt-kpi-val">{fi(totTotal)}</div>
          <div className="vt-kpi-sub">mañana + tarde</div>
          {contra('total', totTotal)}
        </div>
        <div className="vt-kpi blue">
          <div className="vt-kpi-label">Delivery</div>
          <div className="vt-kpi-val">{fi(totDelivery)}</div>
          <div className="vt-kpi-sub">{totTotal > 0 ? (totDelivery/totTotal*100).toFixed(1) : 0}%</div>
          {contra('delivery', totDelivery)}
        </div>
        {/* La venta de SALÓN de la caja no vive acá: por definición se fue a «Salón sin mesero».
            Lo que queda es barra / para llevar / otro, que casi nunca hay — se pinta solo
            cuando existe, para no esconder plata ni mostrar un cero permanente. */}
        {totSalon !== 0 && (
          <div className="vt-kpi" title="Canales que no son delivery ni salón: barra, para llevar, otro.">
            <div className="vt-kpi-label">Otros canales</div>
            <div className="vt-kpi-val">{fi(totSalon)}</div>
            <div className="vt-kpi-sub">{totTotal > 0 ? (totSalon/totTotal*100).toFixed(1) : 0}%</div>
          </div>
        )}
        <div className="vt-kpi">
          <div className="vt-kpi-label">Ticket prom.</div>
          <div className="vt-kpi-val">{fi(totOrdenes > 0 ? totTotal / totOrdenes : 0)}</div>
          <div className="vt-kpi-sub">{totOrdenes} órdenes</div>
          {contra('ticket', totOrdenes > 0 ? totTotal / totOrdenes : 0)}
        </div>
      </div>

      {/* Per-cajero cards */}
      <div className="vt-sl">Por cajero</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '0.875rem', marginBottom: '1.5rem' }}>
        {cajAggs.filter(c => c.total > 0).map(c => (
          <div key={c.nombre} style={{ background: 'var(--vt-paper)', border: '1px solid var(--vt-border)', borderRadius: 3, overflow: 'hidden' }}>
            <div style={{ background: 'var(--c-panel)', padding: '0.75rem 1rem', borderBottom: '2px solid var(--vt-gold)' }}>
              <div style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontWeight: 800, color: 'var(--c-oro-texto)', fontSize: '0.95rem' }}>
                {c.nombre}
              </div>
              <div style={{ fontSize: '0.62rem', color: 'var(--c-gris)', marginTop: '0.15rem' }}>
                {c.days} días · {c.ordenes} órdenes
              </div>
            </div>
            <div style={{ padding: '0.875rem 1rem' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.5rem', marginBottom: '0.75rem' }}>
                {[
                  { label: 'Total', val: fi(c.total), color: 'var(--c-oro-texto)' },
                  { label: 'Delivery', val: fi(c.delivery), color: 'var(--c-azul-delivery)' },
                  { label: 'Órdenes', val: String(c.ordenes), color: 'var(--vt-ink)' },
                ].map(kpi => (
                  <div key={kpi.label} style={{ textAlign: 'center' }}>
                    <div style={{ fontSize: '0.6rem', color: 'var(--c-gris)', marginBottom: '0.2rem' }}>{kpi.label}</div>
                    <div style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontSize: '0.82rem', fontWeight: 700, color: kpi.color }}>{kpi.val}</div>
                  </div>
                ))}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', padding: '0.4rem 0', borderTop: '1px solid var(--vt-border)' }}>
                <span style={{ color: 'var(--c-gris)' }}>Ticket promedio</span>
                <strong>{fi(c.ticketProm)}</strong>
              </div>
              {/* Delivery % bar. La venta de salón de la caja se fue a «Salón sin mesero», así que
                  esto normalmente es 100% delivery; el resto es barra / llevar / otro. */}
              {c.total > 0 && (
                <div style={{ marginTop: '0.5rem' }}>
                  <div style={{ fontSize: '0.6rem', color: 'var(--c-gris)', marginBottom: '0.2rem' }}>
                    Delivery {(c.delivery/c.total*100).toFixed(1)}%
                    {c.salon !== 0 && ` · Otros canales ${(c.salon/c.total*100).toFixed(1)}%`}
                  </div>
                  <div className="vt-progress-track">
                    <div className="vt-progress-fill" style={{ width: `${c.delivery/c.total*100}%`, background: 'var(--c-azul-delivery)' }} />
                  </div>
                </div>
              )}
              {/* Top 3 products */}
              {Object.entries(c.prods).sort((a,b) => b[1].m - a[1].m).slice(0,3).map(([name, v]) => (
                <div key={name} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', padding: '0.2rem 0', color: 'var(--c-gris)' }}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '65%' }}>{name}</span>
                  <span style={{ fontWeight: 600, flexShrink: 0 }}>{fi(v.m)}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* «Cajero-salón»: la caja timbrando en el SALÓN. Tarjeta propia, fuera del Total Cajeros
          (no es delivery/llevar) y fuera del ranking (no es una persona). El nombre de quien
          comandó no está en la factura: se lee en la lente por línea, más abajo. */}
      {cajeroSalonAgg.total !== 0 && (
        <div style={{ background: 'var(--vt-paper)', border: '1px dashed var(--vt-border)', borderRadius: 3, padding: '0.75rem 1rem', marginBottom: '1rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '1rem', flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontWeight: 700, fontSize: '0.85rem' }}>
                {CLAVE_CAJERO_SALON}
              </div>
              <div style={{ fontSize: '0.62rem', color: 'var(--c-gris)', marginTop: '0.15rem' }}>
                Venta de salón timbrada por la caja, sin mesero en la factura · quién comandó
                se lee en la lente por línea · <strong>no suma al Total Cajeros</strong>
              </div>
            </div>
            <div style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontWeight: 700, fontSize: '0.9rem' }}>
              {fi(cajeroSalonAgg.total)}
              <span style={{ fontSize: '0.62rem', color: 'var(--c-gris)', fontWeight: 400 }}> · {cajeroSalonAgg.ordenes} órdenes</span>
            </div>
          </div>
        </div>
      )}

      {/* Fuera del Total Cajeros, pero a la vista: si esta plata existe, tiene que verse. */}
      {otrosAgg.total !== 0 && (
        <div style={{ background: 'var(--vt-paper)', border: '1px dashed var(--vt-border)', borderRadius: 3, padding: '0.75rem 1rem', marginBottom: '1.5rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '1rem', flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontWeight: 700, fontSize: '0.85rem' }}>
                {CLAVE_SISTEMA_OTROS}
              </div>
              <div style={{ fontSize: '0.62rem', color: 'var(--c-gris)', marginTop: '0.15rem' }}>
                Facturas del PoS sin cajero ni mesero · <strong>no suma al Total Cajeros</strong>
              </div>
            </div>
            <div style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontWeight: 700, fontSize: '0.9rem' }}>
              {fi(otrosAgg.total)}
              <span style={{ fontSize: '0.62rem', color: 'var(--c-gris)', fontWeight: 400 }}> · {otrosAgg.ordenes} órdenes</span>
            </div>
          </div>
        </div>
      )}

      {/* ── La lente por línea: quién comandó lo que la caja timbró ───────────────────── */}
      <div className="vt-sl">Atribución por línea</div>
      <div style={{ background: 'var(--vt-paper)', border: '1px solid var(--vt-border)', borderRadius: 3, padding: '0.75rem 1rem', marginBottom: '1.5rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
          <div style={{ fontSize: '0.72rem', color: 'var(--c-gris)', maxWidth: '48rem' }}>
            Las tarjetas de arriba van por <strong>factura</strong>: la caja timbró, y la factura no
            dice quién comandó. La lente por <strong>línea</strong> sí lo sabe
            (<code>UsuarioRegistra</code>): con ella lo que timbró la caja en el salón se lee
            por persona. Es la misma lente de Saloneros por línea, para el mismo período.{' '}
            <strong>No se suma</strong> con las tarjetas.
          </div>
          <button type="button" className="vt-range-btn" disabled={lenteCargando} onClick={leerLente}>
            {lenteCargando ? 'Leyendo…' : lente ? 'Volver a leer' : 'Leer lente por línea'}
          </button>
        </div>
        {lenteError && (
          <div style={{ fontSize: '0.72rem', color: 'var(--c-laca)', marginTop: '0.5rem' }}>
            <strong>No se pudo leer:</strong> {lenteError}
          </div>
        )}
        {lente && (
          <div className="apos" style={{ marginTop: '0.75rem' }}>
            <BloquesLentes lentes={lente.lentes} nombres={lente.nombres} />
          </div>
        )}
      </div>

      {/* Day-of-week averages */}
      <div className="vt-sl">Promedio por día de semana</div>
      <div className="vt-dow-grid">
        {[1,2,3,4,5,6,0].map(d => {
          const v   = dowData[d]
          const avg = v ? Math.round(v.sum / v.cnt) : 0
          const all = [1,2,3,4,5,6,0].map(dd => dowData[dd] ? dowData[dd].sum/dowData[dd].cnt : 0)
          const max = Math.max(...all), min = Math.min(...all.filter(x => x > 0))
          return (
            <div key={d} className={`vt-dow-card ${avg === max && avg > 0 ? 'best' : avg === min && min !== max && avg > 0 ? 'worst' : ''}`}>
              <div className="vt-dow-label">{dowLabel(d)}</div>
              <div className="vt-dow-val">{avg > 0 ? fi(avg) : '—'}</div>
              {v && <div className="vt-dow-sub">{v.cnt} días</div>}
            </div>
          )
        })}
      </div>

      {/* Detail table */}
      <div className="vt-sl">Detalle diario</div>
      <div className="vt-tbl-wrap">
        <table className="vt-tbl">
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Día</th>
              {cajeroNames.map(n => (
                <th key={n} className="r">{n.replace(/cajero turno /i,'')}</th>
              ))}
              <th className="r">Total</th>
            </tr>
          </thead>
          <tbody>
            {range.filter(d => dias[d]).map(date => {
              // El guard `esEntradaCajero` es el mismo con el que se armó `cajeroNames`: la
              // fila nunca puede sumar una clave que ese día no sea un bucket de caja.
              const cajDelDia = (n: string) => {
                const e = dias[date]?.saloneros[n]
                return esEntradaCajero(e) ? e : undefined
              }
              const rowTotal = cajeroNames.reduce((s, n) => s + (cajDelDia(n)?.total ?? 0), 0)
              if (rowTotal === 0) return null
              return (
                <tr key={date}>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(date)}</td>
                  <td className="vt-muted">{dowLabel(dayOfWeek(date))}</td>
                  {cajeroNames.map(n => {
                    const e = cajDelDia(n)
                    return (
                      <td key={n} className="r">
                        {e?.total ? fi(e.total) : '—'}
                      </td>
                    )
                  })}
                  <td className="r vt-bold">{fi(rowTotal)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}
