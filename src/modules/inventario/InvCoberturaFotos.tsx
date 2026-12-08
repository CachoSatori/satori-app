/**
 * InvCoberturaFotos — medidor «Cobertura de fotos» (mig 239, fotos sin confirmar, pieza 1). SOLO owner y SOLO lectura:
 * no cambia nada en Caja, la Bandeja, el cruce ni el inventario. Va arriba de «🔗 Cruce de compras» solo si el owner
 * prendió «Cobertura de fotos» en Admin → Locales (shared/pantallasPausa.ts, novedad `cobertura239`); sin pestaña nueva.
 *
 * Por semana CR: cuántas fotos (factura o proforma) ya tienen su factura electrónica (A), cuántas tienen una FE
 * candidata sin unir (B) y cuántas son solo foto (C), con sus ítems y la lectura de la IA.
 */
import { useCallback, useEffect, useState } from 'react'
import { getCoberturaFotos } from '../../shared/api/feCobertura'
import { getLocalesCorreo } from '../../shared/api/locales'
import type { LocalCorreo } from '../admin/aliasCorreo'
import {
  pct, totalCobertura, ultimoDia, validarVentana, ventanaPorDefecto, type SemanaCobertura,
} from '../../shared/fe/cobertura'
import { todayCR } from '../../shared/utils'

const th: React.CSSProperties = { textAlign: 'right', padding: '0.35rem 0.5rem', fontWeight: 600, whiteSpace: 'nowrap' }
const td: React.CSSProperties = { textAlign: 'right', padding: '0.35rem 0.5rem', whiteSpace: 'nowrap' }

const semanaTxt = (s: string) => (s === 'total' ? 'Total' : `Sem. del ${s.slice(8, 10)}/${s.slice(5, 7)}`)
const balde = (docs: number, items: number, total: number) => `${docs} · ${items} ít. (${pct(docs, total)})`

export default function InvCoberturaFotos() {
  const ini = ventanaPorDefecto(todayCR())
  const [desde, setDesde] = useState(ini.desde)
  const [hastaIncl, setHastaIncl] = useState(ultimoDia(ini.hasta))
  const [local, setLocal] = useState<string>('')
  const [locales, setLocales] = useState<LocalCorreo[]>([])
  const [semanas, setSemanas] = useState<SemanaCobertura[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cargando, setCargando] = useState(false)

  useEffect(() => {
    let vivo = true
    getLocalesCorreo().then(ls => { if (vivo) setLocales(ls) }).catch(() => { /* sin lista: queda «Todos» */ })
    return () => { vivo = false }
  }, [])

  const leer = useCallback(async (d: string, hIncl: string, loc: string) => {
    const hasta = hIncl ? new Date(Date.parse(`${hIncl}T00:00:00Z`) + 86400000).toISOString().slice(0, 10) : ''
    const motivo = validarVentana(d, hasta)
    if (motivo) { setError(motivo); return }
    setCargando(true)
    const r = await getCoberturaFotos(d, hasta, loc || null)
    setCargando(false)
    if (r.ok) { setSemanas(r.semanas); setError(null) } else setError(r.error)
  }, [])

  useEffect(() => {
    let vivo = true
    const hasta = ventanaPorDefecto(todayCR()).hasta
    void getCoberturaFotos(ventanaPorDefecto(todayCR()).desde, hasta, null).then(r => {
      if (!vivo) return
      if (r.ok) setSemanas(r.semanas); else setError(r.error)
    })
    return () => { vivo = false }
  }, [])

  const filas = semanas ?? []
  const tot = totalCobertura(filas)

  return (
    <div data-testid="cobertura-fotos" style={{ padding: '1rem 0', maxWidth: 1100, borderBottom: '1px solid var(--c-linea)', marginBottom: '1rem' }}>
      <div style={{ fontFamily: 'var(--font-serif)', fontSize: '1.05rem', color: 'var(--c-oro-texto)', marginBottom: '0.35rem' }}>
        📷 Cobertura de fotos
      </div>
      <p style={{ fontSize: '0.75rem', color: 'var(--c-gris)', lineHeight: 1.5, marginBottom: '0.75rem' }}>
        Fotos de la Bandeja (factura o proforma, con o sin pago) por semana. <strong>A</strong>: ya cruzada con su factura
        electrónica. <strong>B</strong>: hay una factura electrónica que podría ser la suya y todavía no está unida.{' '}
        <strong>C</strong>: solo foto, sin factura electrónica que calce. Solo lectura: no cambia nada. Las fotos sin pago
        no tienen local: se ven solo con «Todos los locales».
      </p>

      <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: '0.75rem' }}>
        <label style={{ fontSize: '0.75rem' }}>Desde<br />
          <input type="date" value={desde} onChange={e => setDesde(e.target.value)} aria-label="Desde" />
        </label>
        <label style={{ fontSize: '0.75rem' }}>Hasta (incluido)<br />
          <input type="date" value={hastaIncl} onChange={e => setHastaIncl(e.target.value)} aria-label="Hasta" />
        </label>
        <label style={{ fontSize: '0.75rem' }}>Local<br />
          <select value={local} onChange={e => setLocal(e.target.value)} aria-label="Local">
            <option value="">Todos los locales</option>
            {locales.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        <button className="btn-secondary" style={{ minHeight: 44 }} disabled={cargando}
          onClick={() => void leer(desde, hastaIncl, local)}>{cargando ? 'Leyendo…' : 'Ver'}</button>
      </div>

      {error && <div className="tips-error" role="alert" style={{ margin: '0.5rem 0' }}><span>{error}</span></div>}
      {semanas === null && !error && <div style={{ padding: '1.5rem', opacity: 0.5 }}>Cargando…</div>}
      {semanas !== null && filas.length === 0 && !error && (
        <p style={{ fontSize: '0.85rem', color: 'var(--c-gris)' }}>No hay fotos de factura o proforma en esa ventana.</p>
      )}

      {filas.length > 0 && (
        <>
          <div style={{ overflowX: 'auto' }}>
            <table className="admin-table" data-testid="tabla-cobertura" style={{ fontSize: '0.78rem' }}>
              <thead>
                <tr>
                  <th style={{ ...th, textAlign: 'left' }}>Semana</th>
                  <th style={th}>Fotos · ítems</th>
                  <th style={th}>A · cruzadas</th>
                  <th style={th}>B · FE sin unir</th>
                  <th style={th}>C · solo foto</th>
                  <th style={th} title="Ítems con cantidad y precio numéricos">IA: ítems legibles</th>
                  <th style={th} title="Fotos que la IA marcó «requiere revisión»">IA: a revisar</th>
                  <th style={th} title="Confianza menor a 50 % (o sin confianza)">IA: confianza baja</th>
                </tr>
              </thead>
              <tbody>
                {[...filas, tot].map(s => (
                  <tr key={s.semana} style={s.semana === 'total' ? { fontWeight: 600, borderTop: '2px solid var(--c-linea)' } : undefined}>
                    <td style={{ ...td, textAlign: 'left' }}>{semanaTxt(s.semana)}</td>
                    <td style={td}>{s.docs} · {s.items}</td>
                    <td style={td}>{balde(s.a_docs, s.a_items, s.docs)}</td>
                    <td style={td}>{balde(s.b_docs, s.b_items, s.docs)}</td>
                    <td style={td}>{balde(s.c_docs, s.c_items, s.docs)}</td>
                    <td style={td}>{pct(s.items_numericos, s.items)}</td>
                    <td style={td}>{pct(s.docs_requiere_revision, s.docs)}</td>
                    <td style={td}>{pct(s.docs_confianza_baja, s.docs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ fontSize: '0.8rem', fontWeight: 600, margin: '1rem 0 0.35rem' }}>Detalle de B y C (fotos)</div>
          <div style={{ overflowX: 'auto' }}>
            <table className="admin-table" data-testid="tabla-sub-baldes" style={{ fontSize: '0.78rem' }}>
              <thead>
                <tr>
                  <th style={{ ...th, textAlign: 'left' }}>Semana</th>
                  <th style={th} title="Proforma con una FE que calza">B proforma</th>
                  <th style={th} title="Factura sin pago enlazado con una FE que calza">B sin pago</th>
                  <th style={th} title="El cruce la tiene «para revisar» o «exacta por confirmar»">B por revisar</th>
                  <th style={th} title="FE del mismo emisor fuera de la ventana o del margen del cruce">B mismo emisor</th>
                  <th style={th} title="La FE que calza es de otra cédula (la de la foto no es la del emisor)">B otra cédula</th>
                  <th style={th} title="Sin pago enlazado">C sin pago</th>
                  <th style={th} title="El emisor manda FE, pero ninguna calza">C emite FE</th>
                  <th style={th} title="El emisor nunca mandó FE (o la foto no trae cédula)">C nunca FE</th>
                </tr>
              </thead>
              <tbody>
                {[...filas, tot].map(s => (
                  <tr key={s.semana} style={s.semana === 'total' ? { fontWeight: 600, borderTop: '2px solid var(--c-linea)' } : undefined}>
                    <td style={{ ...td, textAlign: 'left' }}>{semanaTxt(s.semana)}</td>
                    <td style={td}>{s.b_proforma}</td>
                    <td style={td}>{s.b_sin_pago}</td>
                    <td style={td}>{s.b_por_revisar}</td>
                    <td style={td}>{s.b_mismo_emisor}</td>
                    <td style={td}>{s.b_otra_cedula}</td>
                    <td style={td}>{s.c_sin_pago}</td>
                    <td style={td}>{s.c_emite_fe}</td>
                    <td style={td}>{s.c_nunca_fe}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
