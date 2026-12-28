/**
 * Reportes (owner, manager): reporte mensual del Club por mes y local.
 * «Exportar PDF» abre el HTML A4 del estándar (fuentes incrustadas) y lanza la impresión
 * del navegador → «Guardar como PDF». «Exportar CSV» baja el anexo con todas las filas.
 */
import { useEffect, useState } from 'react'
import { getReporteMes, getLocalesClubParaRol, localActual, type LocalClub, cerrarMes, aClubError, fmtCreditos, getReporteAltas, type ReporteMes, type FilaReporte, type AltasPorCajero, getReporteVisitas, type VisitasPorUsuario, exportarReporte, exportarContactosOfertas, getInvitacionesMes } from '../../shared/api/club'
import { InvitacionesMesTarjeta } from './InvitacionesMes'
import { localPorDefecto } from '../../shared/utils/ordenLocales'
import { useAuth } from '../../shared/hooks/useAuth'
import Comparacion from './Comparacion'
import Vencimiento from './Vencimiento'
import RankingEquipo from './RankingEquipo'
import RankingNegocios from './RankingNegocios'
import Top3Negocios from './Top3Negocios'
import { notaEquipoMes } from './equipo'
import { Aviso, Btn, Card } from './ui'
import { C, inputStyle, labelStyle, fmtFecha, mesActualCR } from './estilos'
import { esParcial } from './reporteSaldo'
import { todayCR } from '../../shared/utils'
import { horaCR } from './resultadosFormato'
import type { MemoriaClub } from './resultadosMemoria'

const n0 = (n: number) => Number(n ?? 0).toLocaleString('de-DE', { maximumFractionDigits: 0 })
const crc = (n: number) => `₡${n0(n)}`

/** `memoria` y `mesInicial` (24-dic): desde Resultados abre en el mismo mes con la lectura ya hecha (una sola fila de rastro). */
export default function Reportes({ mesInicial, memoria }: { mesInicial?: string; memoria?: MemoriaClub } = {}) {
  // 10-nov: abre en el mes EN CURSO (antes, en el anterior: el 09-nov abría «octubre»). El mes en curso se ve parcial y
  // no se puede cerrar (el servidor solo cierra meses terminados); para cerrar, se elige el mes anterior.
  const [mes, setMes] = useState(mesInicial ?? mesActualCR())
  const [local, setLocal] = useState<string | null>(localActual())
  const [locales, setLocales] = useState<LocalClub[]>([])
  const [rep, setRep] = useState<ReporteMes | null>(null)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [motivo, setMotivo] = useState('')
  const [cerrando, setCerrando] = useState(false)
  const [pedido, setPedido] = useState(0)   // +1 = «Actualizar»
  // D7 (#2, mig 157): pestaña «Equipo» con el ranking del equipo (owner y manager, como todo Reportes)
  // Mig 279 (D3, 18-dic): pestaña «Negocios» con las personas traídas por el equipo de cada negocio en el mes
  const [pestana, setPestana] = useState<'mes' | 'equipo' | 'negocios'>('mes')
  const { profile } = useAuth()
  const esOwner = profile?.role === 'owner'

  const rol = profile?.role
  useEffect(() => {
    // 170: el manager solo ve sus locales; si el recordado no es suyo, arranca en uno que sí
    getLocalesClubParaRol(rol).then(l => {
      setLocales(l)
      setLocal(act => localPorDefecto(l, act))
    }).catch(() => {})
  }, [rol])
  useEffect(() => {
    if (memoria && !local) return   // sin local elegido no se lee: serían dos lecturas (y dos filas de rastro)
    let vivo = true
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCargando(true); setError(null)
    ;(memoria && local ? memoria.reporte(mes, local) : getReporteMes(`${mes}-01`, local))
      .then(r => { if (vivo) setRep(r) })
      .catch(e => { if (vivo) { setRep(null); setError(aClubError(e).message) } })
      .finally(() => { if (vivo) setCargando(false) })
    return () => { vivo = false }
  }, [mes, local, memoria, pedido])

  // CLUB-AUD-04: cerrar el mes congela el reporte (sha256). Recerrar crea una versión nueva con motivo.
  async function cerrar() {
    if (!rep) return
    if (!window.confirm(rep.cerrado ? `¿Recerrar ${rep.mes}? Queda como versión ${(rep.version ?? 1) + 1}.` : `¿Cerrar ${rep.mes}? El reporte queda congelado.`)) return
    setCerrando(true); setError(null)
    try {
      const r = await cerrarMes(`${mes}-01`, motivo, local)
      setRep(r); setMotivo('')
      if (local) memoria?.ponerReporte(mes, local, r)
    }
    catch (e) { setError(aClubError(e).message) }
    finally { setCerrando(false) }
  }

  // LC-PRIV (Grok 41, 08-nov noche): el exporte lo entrega la base (audita y devuelve el reporte); la app solo le da formato
  async function exportarPdf() {
    if (!rep) return
    let datos: ReporteMes
    try { datos = await exportarReporte('html', `${mes}-01`, local) } catch (e) { setError(aClubError(e).message); return }
    const inv = await getInvitacionesMes(`${mes}-01`, local).catch(() => null)   // mig 290; sin la 290, sin esa sección
    const { reporteHtml } = await import('./reporteHtml')
    const url = URL.createObjectURL(new Blob([reporteHtml(datos, inv)], { type: 'text/html' }))
    const w = window.open(url, '_blank')
    if (w) w.addEventListener('load', () => setTimeout(() => w.print(), 400))
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
  async function exportarCsv() {
    if (!rep) return
    let datos: ReporteMes
    try { datos = await exportarReporte('csv', `${mes}-01`, local) } catch (e) { setError(aClubError(e).message); return }
    const inv = await getInvitacionesMes(`${mes}-01`, local).catch(() => null)
    const { reporteCsv } = await import('./reporteHtml')
    descargarCsv(reporteCsv(datos, inv), `club-satori-${datos.local}-${datos.mes}.csv`)
  }
  // Contactos de turistas para ofertas (solo owner): solo los que aceptaron, cada uno con su link de baja
  async function exportarContactos() {
    let filas
    try { filas = await exportarContactosOfertas(local) } catch (e) { setError(aClubError(e).message); return }
    const { contactosCsv } = await import('./reporteHtml')
    descargarCsv(contactosCsv(filas), `club-satori-contactos-ofertas-${local ?? 'todos'}-${todayCR()}.csv`)
  }
  function descargarCsv(txt: string, nombre: string) {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' }))
    a.download = nombre
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
  }

  const k = rep?.kpis
  return (
    <div className="tips-body" style={{ maxWidth: 760, display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
      <Card style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, alignItems: 'end' }}>
        <label><span style={labelStyle}>Mes</span><input type="month" value={mes} onChange={e => e.target.value && setMes(e.target.value)} style={inputStyle} /></label>
        <label><span style={labelStyle}>Local</span>
          <select value={local ?? ''} onChange={e => setLocal(e.target.value)} style={inputStyle}>
            {locales.map(l => <option key={l.id} value={l.id}>{l.nombre}{l.activo ? '' : ' (Club apagado)'}</option>)}
          </select>
        </label>
        <Btn onClick={exportarPdf} disabled={!rep}>Exportar PDF</Btn>
        <Btn variant="secondary" onClick={exportarCsv} disabled={!rep}>Exportar CSV</Btn>
        {esOwner && <Btn variant="secondary" onClick={exportarContactos}>Contactos para ofertas (CSV)</Btn>}
      </Card>
      <div style={{ display: 'flex', gap: 6 }}>
        <Btn variant={pestana === 'mes' ? 'primary' : 'secondary'} onClick={() => setPestana('mes')} style={{ flex: 1 }}>Mes</Btn>
        <Btn variant={pestana === 'equipo' ? 'primary' : 'secondary'} onClick={() => setPestana('equipo')} style={{ flex: 1 }}>Equipo</Btn>
        <Btn variant={pestana === 'negocios' ? 'primary' : 'secondary'} onClick={() => setPestana('negocios')} style={{ flex: 1 }}>Negocios</Btn>
      </div>
      {pestana === 'negocios' ? <>{esOwner && <Top3Negocios mes={mes} local={local} />}<RankingNegocios mes={mes} local={local} /></> : pestana === 'equipo' ? <RankingEquipo mes={mes} local={local} /> : (<>
      {error && <Aviso tono="error" onClose={() => setError(null)}>{error}</Aviso>}
      {esOwner && <Vencimiento />}
      <Comparacion />
      {rep && !cargando && rep.cerrado && (
        <Aviso tono="info">
          Mes cerrado (versión {rep.version}) el {fmtFecha(rep.cerrado_en ?? '')}: el reporte no cambia aunque después se paguen
          cargos o se resuelvan excepciones. Huella {rep.sha256?.slice(0, 12)}…{rep.motivo ? ` · Motivo: ${rep.motivo}` : ''}
        </Aviso>
      )}
      {rep && !cargando && esOwner && !esParcial(rep) && (
        <Card style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <label style={{ flex: 1, minWidth: 200 }}><span style={labelStyle}>{rep.cerrado ? 'Motivo del recierre (obligatorio)' : 'Cerrar el mes (opcional: motivo)'}</span>
            <input value={motivo} onChange={e => setMotivo(e.target.value)} maxLength={500} style={inputStyle} />
          </label>
          <Btn variant="secondary" onClick={cerrar} disabled={cerrando || (rep.cerrado && !motivo.trim())}>
            {cerrando ? 'Cerrando…' : rep.cerrado ? 'Recerrar el mes' : 'Cerrar el mes'}
          </Btn>
        </Card>
      )}
      {memoria && local && rep && !cargando && !rep.cerrado && (
        <div style={{ fontSize: '0.85rem', color: C.muted }}>
          Leído a las {horaCR(rep.generado_en)}.{' '}
          <button type="button" onClick={() => { memoria.olvidar(mes, local); setPedido(n => n + 1) }}
            style={{ minHeight: 44, border: 0, background: 'none', color: C.ink, fontWeight: 600, textDecoration: 'underline', cursor: 'pointer' }}>Actualizar</button>
        </div>
      )}
      {cargando && <div style={{ textAlign: 'center', color: C.muted, padding: '2rem' }}>Armando el reporte…</div>}
      {rep && k && !cargando && (
        <>
          <Card>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 }}>
              <Kpi v={n0(k.personas)} e="personas referidas" a={`mes anterior: ${n0(k.anterior.personas)}`} />
              <Kpi v={fmtCreditos(k.creditos_canjeados)} e="créditos canjeados" a={crc(k.valor_canjeado_crc)} />
              <Kpi v={fmtCreditos(k.saldo_creditos_al_cierre)} e={esParcial(rep) ? `créditos en saldo hoy (mes en curso)` : `créditos en saldo al cierre del mes`} a={`${n0(k.cuentas_con_saldo)} cuentas`} />
              <Kpi v={n0(k.cupones_usados)} e="cupones usados" a={`de ${n0(k.cupones_generados)} generados`} />
            </div>
          </Card>
          <Seccion t="Ranking del mes" filas={rep.ranking} col={f => `${n0(f.personas ?? 0)} p. · prom. ${fmtCreditos(f.prom_3m ?? 0)}`} vacio="Ningún referente mandó gente este mes." />
          <Seccion t="Vienen subiendo" filas={rep.subiendo} col={f => f.nuevo_ritmo ? 'nuevo ritmo' : `${n0(f.personas ?? 0)} vs. ${fmtCreditos(f.prom_3m ?? 0)}`} vacio="Nadie subió este mes." />
          <Seccion t="Vienen bajando" filas={rep.bajando} col={f => `${n0(f.personas ?? 0)} vs. ${fmtCreditos(f.prom_3m ?? 0)}`} vacio="Nadie bajó este mes." />
          <Seccion t="A contactar (vencen en 30 días)" filas={rep.a_contactar} col={f => `${fmtCreditos(f.creditos ?? 0)} cr. · vence ${fmtFecha(f.vence_en)}`} vacio="Nadie vence en los próximos 30 días." />
          <Seccion t={`Dormidos: ${n0(rep.dormidos.cuentas)} cuentas, ${fmtCreditos(rep.dormidos.creditos)} créditos`} filas={rep.dormidos.lista.slice(0, 10)} col={f => `${fmtCreditos(f.creditos ?? 0)} cr. · ${fmtFecha(f.ultima_actividad)}`} vacio="No hay cuentas dormidas." />
          <Seccion t={`Nuevos: ${n0(rep.nuevos.cuentas)}`} filas={rep.nuevos.lista} col={f => `${n0(f.personas ?? 0)} p.`} vacio="Ningún referente nuevo." />
          {/* D7 A (mig 157): el equipo suma personas; su saldo de antes quedó congelado, fuera del pasivo (línea aparte) */}
          <Seccion t="Equipo Satori" nota={notaEquipoMes(rep.equipo)} filas={rep.equipo.lista}
            col={f => rep.equipo.congelado_creditos === undefined ? `${fmtCreditos(f.creditos ?? 0)} cr.` : `${n0(f.personas ?? 0)} p.`} vacio="Sin movimientos del equipo." />
          <Card>
            <h3 style={{ margin: '0 0 8px', fontSize: '1rem' }}>Saldos por antigüedad</h3>
            {rep.antiguedad.map(b => (
              <div key={b.tramo} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '4px 0', borderBottom: `1px solid ${C.panel}` }}>
                <span>{b.tramo}</span><span>{n0(b.cuentas)} cuentas · {fmtCreditos(b.creditos)} cr. · {crc(b.valor_crc)}</span>
              </div>
            ))}
          </Card>
          <Card>
            <h3 style={{ margin: '0 0 8px', fontSize: '1rem' }}>Concierges PM</h3>
            <div>Pendiente {crc(rep.pm.pendiente_crc)} · cargado en el mes {crc(rep.pm.cargos_mes_crc)} · pagado {crc(rep.pm.pagos_mes_crc)}</div>
            {rep.pm.nota && <div style={{ color: C.muted, fontSize: '0.85rem', marginTop: 4 }}>{rep.pm.nota}</div>}
          </Card>
          {/* mig 290: invitación grupal del mes (mig 283), línea propia; en el PDF y el CSV también */}
          <InvitacionesMesTarjeta mes={mes} local={local} leer={memoria?.invitaciones} />
          {rep.socios && (
            <Card>
              <h3 style={{ margin: '0 0 8px', fontSize: '1rem' }}>Socios del Local Club en este local</h3>
              <div>{n0(rep.socios.visitas)} visitas de {n0(rep.socios.socios)} socios ({n0(rep.socios.con_beneficio)} con beneficio) · {n0(rep.socios.altas)} altas hechas acá.</div>
              <div style={{ color: C.muted, fontSize: '0.85rem', marginTop: 4 }}>
                Visitas de socios de otro local: {n0(rep.socios.de_otro_local)} ({n0(rep.socios.socios_de_otro_local)} socios). El socio vale en todos los locales encendidos.
              </div>
            </Card>
          )}
          <AltasSocios mes={mes} local={local} />
          <VisitasSocios mes={mes} local={local} />
          <Card>
            <h3 style={{ margin: '0 0 8px', fontSize: '1rem' }}>Calidad de datos</h3>
            <div>{n0(rep.calidad.abiertas)} excepciones abiertas y {n0(rep.calidad.resueltas)} resueltas en el mes.{(rep.calidad.revisadas_por_app ?? 0) > 0 && ` Además, ${n0(rep.calidad.revisadas_por_app ?? 0)} tarjetas viejas que la app dio por buenas sola.`}</div>
          </Card>
        </>
      )}
      </>)}
    </div>
  )
}

function Kpi({ v, e, a }: { v: string; e: string; a: string }) {
  return (
    <div>
      <div style={{ fontSize: '1.9rem', fontWeight: 800, fontFamily: 'var(--font-serif)' }}>{v}</div>
      <div style={{ color: C.muted, fontSize: '0.8rem' }}>{e}</div>
      <div style={{ fontSize: '0.8rem' }}>{a}</div>
    </div>
  )
}

function Seccion({ t, nota, filas, col, vacio }: { t: string; nota?: string; filas: FilaReporte[]; col: (f: FilaReporte) => string; vacio: string }) {
  return (
    <Card>
      <h3 style={{ margin: '0 0 8px', fontSize: '1rem' }}>{t}</h3>
      {nota && <div style={{ fontSize: '0.85rem', color: C.muted, marginBottom: 6 }}>{nota}</div>}
      {filas.length === 0 ? <div style={{ color: C.muted }}>{vacio}</div> : filas.map((f, i) => (
        <div key={`${f.nombre}-${i}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '4px 0', borderBottom: `1px solid ${C.panel}` }}>
          <span><strong>{f.nombre}</strong>{f.negocio ? <span style={{ color: C.muted }}> · {f.negocio}</span> : null}</span>
          <span style={{ whiteSpace: 'nowrap' }}>{col(f)}</span>
        </div>
      ))}
    </Card>
  )
}

/** LC-A5: altas de socios del mes por usuario (sale de la auditoría). */
function AltasSocios({ mes, local }: { mes: string; local: string | null }) {
  const [filas, setFilas] = useState<AltasPorCajero[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    const [a, m] = mes.split('-').map(Number)
    const fin = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10)
    getReporteAltas(`${mes}-01`, fin, local)
      .then(f => { if (vivo) { setFilas(f); setError(null) } })
      .catch(e => { if (vivo) setError(aClubError(e).message) })
    return () => { vivo = false }
  }, [mes, local])
  return (
    <Card>
      <h3 style={{ margin: '0 0 8px', fontSize: '1rem' }}>Altas de socios por usuario</h3>
      {error && <Aviso tono="error">{error}</Aviso>}
      {filas === null ? <div style={{ color: C.muted }}>Cargando…</div> : filas.length === 0 ? <div style={{ color: C.muted }}>Sin altas en el mes.</div> : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
            <thead><tr style={{ textAlign: 'left', color: C.muted }}>
              <th>Usuario</th><th>Altas en caja</th><th>Validadas (hasta dic. 2026)</th>
            </tr></thead>
            <tbody>
              {filas.map(f => (
                <tr key={f.usuario} style={{ borderTop: `1px solid ${C.panel}` }}>
                  <td>{f.usuario}</td><td>{n0(f.altas_caja)}</td><td>{n0(f.validaciones)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

/** LC-A6: visitas de socio por usuario que las registró. «Sin factura» y un mismo socio muchas veces son lo que hay que mirar. */
function VisitasSocios({ mes, local }: { mes: string; local: string | null }) {
  const [filas, setFilas] = useState<VisitasPorUsuario[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    const [a, m] = mes.split('-').map(Number)
    const fin = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10)
    getReporteVisitas(`${mes}-01`, fin, local)
      .then(f => { if (vivo) { setFilas(f); setError(null) } })
      .catch(e => { if (vivo) setError(aClubError(e).message) })
    return () => { vivo = false }
  }, [mes, local])
  return (
    <Card>
      <h3 style={{ margin: '0 0 8px', fontSize: '1rem' }}>Visitas de socios por usuario</h3>
      <div style={{ fontSize: '0.8rem', color: C.muted, marginBottom: 6 }}>
        Quién registró cada visita de socio en la app. Mirá «Sin factura» (la visita no cruzó con ninguna factura del PoS) y
        «Máx. un socio» (el mismo socio registrado muchas veces por la misma persona).
      </div>
      {error && <Aviso tono="error">{error}</Aviso>}
      {filas === null ? <div style={{ color: C.muted }}>Cargando…</div> : filas.length === 0 ? <div style={{ color: C.muted }}>Sin visitas de socios en el mes.</div> : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
            <thead><tr style={{ textAlign: 'left', color: C.muted }}>
              <th>Usuario</th><th>Visitas</th><th>Socios</th><th>Con beneficio</th><th>Como invitado</th><th>Con créditos</th><th>Sin factura</th><th>Máx. un socio</th>
            </tr></thead>
            <tbody>
              {filas.map(f => (
                <tr key={f.usuario} style={{ borderTop: `1px solid ${C.panel}` }}>
                  <td>{f.usuario}</td><td>{n0(f.visitas)}</td><td>{n0(f.socios)}</td><td>{n0(f.con_beneficio)}</td><td>{n0(f.como_invitado)}</td>
                  <td>{n0(f.con_creditos)}</td><td style={{ color: f.sin_factura > 0 ? C.red : undefined }}>{n0(f.sin_factura)}</td><td>{n0(f.max_mismo_socio)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
