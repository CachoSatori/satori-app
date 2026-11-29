/**
 * InvCruceFe — Compras F2 (mig 207): cruce factura electrónica ↔ Bandeja ↔ pago. Owner, contador y manager (su local).
 *
 * Lo calcula la base (`fe_conciliacion`); acá se muestra y se deciden SOLO los casos dudosos:
 *  · «Para revisar» (varias recepciones posibles, refacturación, lectura dudosa): «Es esta recepción» o «Descartar…»
 *    con nota. Owner, contador y manager de su local. La base lo valida y guarda quién y cuándo; nunca elige sola.
 *  · Reclasificar (owner y contador, pedido del contador): «Otro local», «Otra empresa», «Personal» (sale del P&L, no
 *    se borra) o «De este local» (vuelve).
 *  · Ficha de proveedor (automática): el owner vincula el emisor con el proveedor de la Bandeja y corrige «no emite FE»,
 *    ventana y margen (listas fijas: sin cuadros numéricos, R35).
 *  · Avisos («FE sin recepción», «falta FE» vencida, NC después de pagar): al manager solo si el owner los encendió
 *    para su local (§12.1: arrancan apagados).
 * Nada de esta pantalla mueve plata ni marca pagado: eso sigue en Caja → Pendientes. Spec: SPEC-compras-stock-costos §5.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  deshacerCruce, getAvisosLocales, getConciliacion, getConfigCompras, getVinculosEmisor, guardarConfigCompras, reclasificar,
  resolverCruce, setAvisosManager, vincularEmisor, type AvisosLocal, type ConfigCompras, type VinculoEmisor,
} from '../../shared/api/feCruce'
import { getSuppliers } from '../../shared/api/cash'
import { getLocalesCorreo } from '../../shared/api/locales'
import {
  avisosCompras, CLASES, ESTADOS, fichasProveedor, monto, type ClaseComprobante, type ComprobanteCruce, type Conciliacion,
  type EstadoRecepcion, type FichaProveedor, type RecepcionCruce,
} from '../../shared/fe/cruce'
import type { Supplier } from '../../shared/types/database'

const RECLASIFICAN = ['owner', 'contador']
const FACTURAS = ['factura', 'tiquete', 'factura_compra']
const VENTANAS_ANTES = [0, 3, 7, 15, 30, 45, 60]
const VENTANAS_DESPUES = [7, 15, 30, 45, 60, 90]
const MARGENES = [0.5, 1, 2, 3, 5]
const ENVUELVE = { minWidth: 0, overflowWrap: 'anywhere' as const }

const COLOR: Record<string, string> = { ok: 'var(--c-teal)', alerta: 'var(--c-laca)', info: 'var(--c-azul)', neutro: 'var(--c-gris)' }

export function Estado({ e }: { e: EstadoRecepcion }) {
  const i = ESTADOS[e]
  return <span data-estado={e} style={{ color: COLOR[i.tono], fontWeight: 600, whiteSpace: 'nowrap' }}>{i.texto}</span>
}

const nombreFe = (c: ComprobanteCruce) =>
  `${c.emisor_nombre ?? 'Emisor sin nombre'}${c.consecutivo ? ` · fact ${c.consecutivo.replace(/^0+(?=.)/, '')}` : ''}`

export default function InvCruceFe({ rol = '' }: { rol?: string }) {
  const [conc, setConc] = useState<Conciliacion | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [filtro, setFiltro] = useState<string>('')
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [locales, setLocales] = useState<{ id: string; name: string }[]>([])
  const [config, setConfig] = useState<ConfigCompras[]>([])
  const [vinculos, setVinculos] = useState<VinculoEmisor[]>([])
  const [avisosLoc, setAvisosLoc] = useState<AvisosLocal[]>([])
  const esOwner = rol === 'owner'
  const reclasifica = RECLASIFICAN.includes(rol)

  const leerTodo = useCallback(async () => {
    const [c, s, l, k, v, a] = await Promise.all([
      getConciliacion(null, 120), getSuppliers().catch(() => [] as Supplier[]), getLocalesCorreo().catch(() => []),
      getConfigCompras(), getVinculosEmisor(), getAvisosLocales(),
    ])
    return { c, s, l, k, v, a }
  }, [])
  const aplicar = useCallback((r: Awaited<ReturnType<typeof leerTodo>>) => {
    if (!r.c.ok) { setError(r.c.error); return }
    setError(null); setConc(r.c.data); setSuppliers(r.s); setLocales(r.l.map(x => ({ id: x.id, name: x.name })))
    if (r.k.ok) setConfig(r.k.data)
    if (r.v.ok) setVinculos(r.v.data)
    if (r.a.ok) setAvisosLoc(r.a.data)
  }, [])
  const cargar = useCallback(() => { void leerTodo().then(aplicar) }, [leerTodo, aplicar])
  useEffect(() => {
    let vivo = true
    void leerTodo().then(r => { if (vivo) aplicar(r) })
    return () => { vivo = false }
  }, [leerTodo, aplicar])

  const supNombre = useMemo(() => new Map(suppliers.map(s => [s.id, s.name])), [suppliers])
  const locNombre = useMemo(() => new Map(locales.map(l => [l.id, l.name])), [locales])
  const facturas = useMemo(() => (conc?.comprobantes ?? []).filter(c => FACTURAS.includes(c.tipo)), [conc])
  const avisos = useMemo(() => avisosCompras(conc), [conc])
  const fichas = useMemo(() => fichasProveedor(conc), [conc])

  async function correr(clave: string, accion: () => Promise<{ ok: boolean; error?: string }>, listo: string) {
    setOcupado(clave); setAviso(null)
    const r = await accion()
    setOcupado(null)
    setAviso(r.ok ? listo : (r as { error: string }).error)
    if (r.ok) cargar()
  }
  const elegir = (c: ComprobanteCruce, documentId: string, indice: number) => {
    if (!window.confirm(`¿La recepción elegida es la de ${nombreFe(c)}?\n\nQueda con tu nombre y la hora. No cambia la Caja ni la Bandeja.`)) return
    void correr(c.id, () => resolverCruce(c.id, 'elegir', documentId, indice), 'Listo: quedó cruzada a mano.')
  }
  const descartar = (c: ComprobanteCruce) => {
    const nota = window.prompt(`¿Por qué ${nombreFe(c)} no tiene recepción? (obligatorio; p. ej. «servicio sin entrega física»)`)
    if (nota === null) return
    if (!nota.trim()) { setAviso('Para descartar hace falta una nota.'); return }
    void correr(c.id, () => resolverCruce(c.id, 'descartar', null, 0, nota.trim()), 'Listo: quedó descartada, con la nota.')
  }
  const deshacer = (c: ComprobanteCruce) => {
    if (!window.confirm('¿Deshacer la decisión a mano? Vuelve al cruce automático (la decisión vieja queda registrada).')) return
    void correr(c.id, () => deshacerCruce(c.id), 'Listo: volvió al cruce automático.')
  }
  const reclasificarA = (c: ComprobanteCruce, valor: string) => {
    if (!valor) return
    const [clase, destino] = valor.split('|') as [ClaseComprobante, string | undefined]
    const que = clase === 'otro_local' ? `al local ${locNombre.get(destino ?? '') ?? destino}` : `como «${CLASES[clase]}»`
    const fuera = clase === 'otra_empresa' || clase === 'personal'
    if (!window.confirm(`¿Reclasificar ${nombreFe(c)} ${que}?${fuera ? '\n\nSale del P&L y del cruce. No se borra: queda con tu nombre y la hora, y se puede volver.' : ''}`)) return
    void correr(c.id, () => reclasificar(c.id, clase, destino ?? null), 'Listo: reclasificada.')
  }

  if (!conc && !error) return <div style={{ padding: '2rem', textAlign: 'center', opacity: 0.5 }}>Cargando…</div>
  if (error) return <div className="tips-error" style={{ margin: '0.75rem 0' }}><span>{error}</span></div>
  if (!conc) return null

  const cuenta = (e: string) => facturas.filter(c => c.estado === e).length
  const paraRevisar = facturas.filter(c => c.estado === 'para_revisar')
  const sinRecepcion = facturas.filter(c => c.estado === 'fe_sin_recepcion')
  const distintos = facturas.filter(c => c.estado === 'montos_distintos')
  const recepcionesLibres = (c: ComprobanteCruce) => conc.recepciones.filter(r => !r.comprobante_id
    && (r.estado === 'falta_fe' || r.estado === 'falta_fe_vencida') && (r.location_id === null || r.location_id === c.location_id))
  const visibles = (conc.comprobantes).filter(c => !filtro || c.estado === filtro)
  const multilocal = new Set(conc.comprobantes.map(c => c.location_id)).size > 1

  return (
    <div className="vt-section">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
        <div className="vt-sl" style={{ margin: 0 }}>🔗 Cruce de compras · factura electrónica ↔ Bandeja ↔ pago</div>
        <button className="vt-range-btn" onClick={cargar} disabled={!!ocupado}>Actualizar</button>
      </div>
      <p style={{ fontSize: '0.78rem', color: 'var(--c-gris)', margin: '0.4rem 0 0' }}>
        Últimos 120 días. Se cruza solo; acá se deciden los casos dudosos. Nada de esta pantalla paga ni cambia la Caja.
      </p>
      {aviso && <div className="tips-error" role="status" style={{ margin: '0.75rem 0' }}><span>{aviso}</span></div>}

      <div className="vt-kpi-grid" style={{ margin: '1rem 0' }}>
        <div className="vt-kpi"><div className="vt-kpi-label">Conciliadas</div><div className="vt-kpi-val">{cuenta('conciliada')}</div></div>
        <div className={`vt-kpi${paraRevisar.length ? ' red' : ''}`}><div className="vt-kpi-label">Para revisar</div><div className="vt-kpi-val">{paraRevisar.length}</div></div>
        <div className={`vt-kpi${sinRecepcion.length ? ' red' : ''}`}><div className="vt-kpi-label">FE sin recepción</div><div className="vt-kpi-val">{sinRecepcion.length}</div></div>
        <div className={`vt-kpi${distintos.length ? ' red' : ''}`}><div className="vt-kpi-label">Montos distintos</div><div className="vt-kpi-val">{distintos.length}</div></div>
      </div>

      {/* ── Avisos ── */}
      {avisos.activos ? (
        (avisos.feSinRecepcion.length + avisos.faltaFeVencida.length + avisos.ncPosterior.length) > 0 && (
          <div data-bloque="avisos" style={{ border: '1px solid var(--c-laca-borde)', borderRadius: 8, padding: '0.75rem 1rem', margin: '0 0 1rem' }}>
            <div className="vt-sl" style={{ marginTop: 0 }}>Avisos</div>
            {avisos.feSinRecepcion.map(c => (
              <div key={`s${c.id}`} style={ENVUELVE}>⚠ <strong>FE sin recepción</strong>: {nombreFe(c)} · {monto(c.total, c.moneda)} · emitida {c.fecha_emision} — ¿llegó el producto?</div>
            ))}
            {avisos.faltaFeVencida.map(r => (
              <div key={`f${r.document_id}|${r.indice}`} style={ENVUELVE}>⚠ <strong>Falta la FE</strong>: {r.proveedor ?? 'Proveedor sin nombre'} · {monto(r.total, r.moneda)} · recibida {r.fecha} (día {r.dias} de {r.dias_limite}) — pedírsela al proveedor</div>
            ))}
            {avisos.ncPosterior.map(c => (
              <div key={`n${c.id}`} style={ENVUELVE}>ⓘ <strong>Pagada con NC posterior</strong>: {nombreFe(c)} · se pagó y después llegó una nota de crédito (total ahora {monto(c.esperado, c.moneda)}) — para el contador</div>
            ))}
          </div>
        )
      ) : (
        <p data-bloque="avisos-apagados" style={{ fontSize: '0.8rem', color: 'var(--c-gris)' }}>
          Los avisos de compras están apagados para el manager de tu local (los enciende el owner). La lista de abajo igual se ve.
        </p>
      )}

      {/* ── Para revisar ── */}
      {(paraRevisar.length > 0 || sinRecepcion.length > 0) && <div className="vt-sl">Para decidir</div>}
      {[...paraRevisar, ...sinRecepcion].map(c => (
        <div key={c.id} data-comprobante={c.id} className="cd-prov-card" style={{ padding: '0.75rem 1rem', marginBottom: '0.75rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
            <strong style={ENVUELVE}>{nombreFe(c)}</strong>
            <span>{monto(c.esperado ?? c.total, c.moneda)} · {c.fecha_emision}{multilocal && c.location_id ? ` · ${locNombre.get(c.location_id) ?? c.location_id}` : ''}</span>
          </div>
          <div style={{ fontSize: '0.8rem', margin: '0.25rem 0' }}><Estado e={c.estado} />{c.motivo ? <> · <span style={ENVUELVE}>{c.motivo}</span></> : null}</div>
          {c.candidatos.map(k => (
            <div key={`${k.document_id}|${k.indice}`} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', fontSize: '0.8rem', flexWrap: 'wrap' }}>
              <span>Recepción del {k.fecha ?? '—'} · {monto(k.total, c.moneda)}{k.diferencia ? ` (dif. ${monto(k.diferencia, c.moneda)})` : ''}</span>
              <button className="tips-btn-ghost" disabled={!!ocupado} onClick={() => elegir(c, k.document_id, k.indice)}>Es esta recepción</button>
            </div>
          ))}
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.4rem' }}>
            {c.candidatos.length === 0 && recepcionesLibres(c).length > 0 && (
              <select aria-label={`Elegir recepción para ${nombreFe(c)}`} defaultValue="" disabled={!!ocupado}
                onChange={e => { const [d, i] = e.target.value.split('|'); if (d) elegir(c, d, Number(i)) }}>
                <option value="">Elegir una recepción sin FE…</option>
                {recepcionesLibres(c).map(r => (
                  <option key={`${r.document_id}|${r.indice}`} value={`${r.document_id}|${r.indice}`}>
                    {r.fecha} · {r.proveedor ?? 'sin nombre'} · {monto(r.total, r.moneda)}
                  </option>
                ))}
              </select>
            )}
            <button className="tips-btn-ghost" disabled={!!ocupado} onClick={() => descartar(c)}>Descartar…</button>
          </div>
        </div>
      ))}

      {distintos.length > 0 && (
        <>
          <div className="vt-sl">Montos distintos (revisar antes de pagar)</div>
          <div className="vt-tbl-wrap"><table className="vt-tbl">
            <thead><tr><th>Factura</th><th className="r">FE</th><th className="r">Foto</th><th className="r">Diferencia</th><th>Pago</th></tr></thead>
            <tbody>{distintos.map(c => (
              <tr key={c.id}><td style={ENVUELVE}>{nombreFe(c)}</td><td className="r">{monto(c.esperado, c.moneda)}</td>
                <td className="r">{monto(c.total_recepcion, c.moneda)}</td><td className="r">{monto(c.diferencia, c.moneda)}</td>
                <td>{c.pago_estado ?? '—'}</td></tr>
            ))}</tbody>
          </table></div>
        </>
      )}

      {/* ── Todas ── */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
        <div className="vt-sl">Facturas electrónicas</div>
        <select aria-label="Filtrar por estado" value={filtro} onChange={e => setFiltro(e.target.value)}>
          <option value="">Todos los estados</option>
          {(Object.keys(ESTADOS) as EstadoRecepcion[]).filter(e => !['falta_fe', 'falta_fe_vencida', 'recibo_sin_fe'].includes(e))
            .map(e => <option key={e} value={e}>{ESTADOS[e].texto}</option>)}
        </select>
      </div>
      {visibles.length === 0 ? <p style={{ opacity: 0.7 }}>No hay facturas electrónicas en este período.</p> : (
        <div className="vt-tbl-wrap"><table className="vt-tbl">
          <thead><tr><th>Emisión</th><th>Factura</th>{multilocal && <th>Local</th>}<th className="r">Total</th><th>Estado</th><th>Pago</th><th>Acción</th></tr></thead>
          <tbody>{visibles.map(c => (
            <tr key={c.id} data-comprobante={c.id}>
              <td>{c.fecha_emision ?? '—'}</td>
              <td style={ENVUELVE}>{nombreFe(c)}{c.tipo !== 'factura' ? ` (${c.tipo.replace('_', ' ')})` : ''}{c.clase !== 'normal' ? ` · ${CLASES[c.clase]}` : ''}</td>
              {multilocal && <td>{c.location_id ? (locNombre.get(c.location_id) ?? c.location_id) : 'Sin local'}</td>}
              <td className="r">{monto(c.esperado ?? c.total, c.moneda)}</td>
              <td><Estado e={c.estado} />{c.metodo === 'manual' ? ' · a mano' : ''}</td>
              <td>{c.pago_via === 'grupo' ? `en grupo (${c.pago_estado ?? '—'})` : (c.pago_estado ?? '—')}</td>
              <td>
                <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
                  {(c.metodo === 'manual' || c.estado === 'descartada') && (
                    <button className="tips-btn-ghost" disabled={!!ocupado} onClick={() => deshacer(c)}>Deshacer</button>
                  )}
                  {reclasifica && (
                    <select aria-label={`Reclasificar ${nombreFe(c)}`} value="" disabled={!!ocupado} onChange={e => reclasificarA(c, e.target.value)}>
                      <option value="">Reclasificar…</option>
                      {locales.filter(l => l.id !== c.location_id).map(l => <option key={l.id} value={`otro_local|${l.id}`}>Otro local: {l.name}</option>)}
                      {c.clase !== 'otra_empresa' && <option value="otra_empresa">Otra empresa (sale del P&L)</option>}
                      {c.clase !== 'personal' && <option value="personal">Personal (sale del P&L)</option>}
                      {c.clase !== 'normal' && <option value="normal">Volver: de su local</option>}
                    </select>
                  )}
                </div>
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      )}

      <RecepcionesSinFe recepciones={conc.recepciones} />
      <Fichas fichas={fichas} esOwner={esOwner} suppliers={suppliers} supNombre={supNombre} vinculos={vinculos}
        config={config} locales={locales} ocupado={!!ocupado} correr={correr} />
      {esOwner && (
        <>
          <div className="vt-sl">Avisos al manager</div>
          <p style={{ fontSize: '0.78rem', color: 'var(--c-gris)' }}>Arrancan apagados: hasta que los enciendas, solo el contador y vos ven los avisos.</p>
          {locales.map(l => {
            const on = avisosLoc.find(a => a.location_id === l.id)?.avisos_manager ?? false
            return (
              <label key={l.id} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', fontSize: '0.85rem' }}>
                <input type="checkbox" checked={on} disabled={!!ocupado}
                  onChange={e => void correr(`av${l.id}`, () => setAvisosManager(l.id, e.target.checked), e.target.checked ? `Avisos encendidos para el manager de ${l.name}.` : `Avisos apagados para el manager de ${l.name}.`)} />
                {l.name}
              </label>
            )
          })}
        </>
      )}
    </div>
  )
}

function RecepcionesSinFe({ recepciones }: { recepciones: RecepcionCruce[] }) {
  const sin = recepciones.filter(r => r.estado === 'falta_fe' || r.estado === 'falta_fe_vencida' || r.estado === 'recibo_sin_fe')
  if (!sin.length) return null
  return (
    <>
      <div className="vt-sl">Recepciones de la Bandeja sin factura electrónica</div>
      <div className="vt-tbl-wrap"><table className="vt-tbl">
        <thead><tr><th>Recibida</th><th>Proveedor</th><th className="r">Total</th><th>Estado</th></tr></thead>
        <tbody>{sin.map(r => (
          <tr key={`${r.document_id}|${r.indice}`}>
            <td>{r.fecha ?? '—'}</td><td style={ENVUELVE}>{r.proveedor ?? '—'}</td><td className="r">{monto(r.total, r.moneda)}</td>
            <td><Estado e={r.estado} />{r.estado !== 'recibo_sin_fe' && r.dias !== null ? ` (día ${r.dias} de ${r.dias_limite})` : ''}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </>
  )
}

interface PropsFichas {
  fichas: FichaProveedor[]
  esOwner: boolean
  suppliers: Supplier[]
  supNombre: Map<string, string>
  vinculos: VinculoEmisor[]
  config: ConfigCompras[]
  locales: { id: string; name: string }[]
  ocupado: boolean
  correr: (clave: string, accion: () => Promise<{ ok: boolean; error?: string }>, listo: string) => Promise<void>
}

const CUANDO: Record<string, string> = { antes: 'antes de entregar', despues: 'después de entregar', mismo_dia: 'el mismo día' }

function Fichas({ fichas, esOwner, suppliers, supNombre, vinculos, config, locales, ocupado, correr }: PropsFichas) {
  const [local, setLocal] = useState<string>('')
  const loc = local || locales[0]?.id || ''
  if (!fichas.length) return null
  const cfgDe = (sup: string | null) => (sup ? config.find(c => c.supplier_id === sup && c.location_id === loc) : undefined)
  const guardar = (sup: string, cambio: Partial<ConfigCompras>) => {
    const prev = cfgDe(sup)
    const fila: ConfigCompras = {
      supplier_id: sup, location_id: loc, emite_fe: prev?.emite_fe ?? null, ventana_antes: prev?.ventana_antes ?? null,
      ventana_despues: prev?.ventana_despues ?? null, margen_pct: prev?.margen_pct ?? null, margen_min: prev?.margen_min ?? null, ...cambio,
    }
    void correr(`cfg${sup}`, () => guardarConfigCompras(fila), 'Listo: ficha guardada.')
  }
  const opciones = (valores: number[], actual: number | null | undefined, sufijo: string, porDefecto: number) => (
    <>
      <option value="">Lo de siempre ({porDefecto}{sufijo})</option>
      {valores.map(v => <option key={v} value={v}>{String(v).replace('.', ',')}{sufijo}</option>)}
      {actual != null && !valores.includes(actual) && <option value={actual}>{actual}{sufijo}</option>}
    </>
  )
  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
        <div className="vt-sl">Ficha de proveedores (automática{esOwner ? ': la corregís vos' : ''})</div>
        {esOwner && locales.length > 1 && (
          <select aria-label="Local de la ficha" value={loc} onChange={e => setLocal(e.target.value)}>
            {locales.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        )}
      </div>
      <div className="vt-tbl-wrap"><table className="vt-tbl">
        <thead><tr><th>Emisor / proveedor</th><th>Proveedor de la Bandeja</th><th className="r">FE/mes</th><th className="r">Montos distintos</th>
          <th>Factura</th>{esOwner && <><th>Emite FE</th><th>Ventana</th><th>Margen</th></>}</tr></thead>
        <tbody>{fichas.map(f => {
          const vinc = f.cedula ? vinculos.find(v => v.cedula === f.cedula && v.activo) : undefined
          const sup = f.supplier_id ?? vinc?.supplier_id ?? null
          const cfg = cfgDe(sup)
          return (
            <tr key={JSON.stringify([f.cedula, f.supplier_id])}>
              <td style={ENVUELVE}>{f.nombre ?? '—'}{f.cedula ? <div style={{ fontSize: '0.7rem', color: 'var(--c-gris)' }}>cédula {f.cedula}</div> : null}</td>
              <td>
                {esOwner && f.cedula ? (
                  <select aria-label={`Proveedor de ${f.nombre ?? f.cedula}`} value={sup ?? ''} disabled={ocupado}
                    onChange={e => { if (e.target.value) void correr(`v${f.cedula}`, () => vincularEmisor(f.cedula as string, e.target.value), 'Listo: emisor vinculado.') }}>
                    <option value="">{f.sugerido_supplier_id ? `Sugerido: ${supNombre.get(f.sugerido_supplier_id) ?? '—'}` : 'Sin vincular…'}</option>
                    {f.sugerido_supplier_id && !sup && <option value={f.sugerido_supplier_id}>✓ {supNombre.get(f.sugerido_supplier_id) ?? f.sugerido_supplier_id} (sugerido)</option>}
                    {suppliers.filter(s => s.is_active !== false).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                ) : (sup ? (supNombre.get(sup) ?? '—') : (f.sugerido_supplier_id ? `Sugerido: ${supNombre.get(f.sugerido_supplier_id) ?? '—'}` : 'Sin vincular'))}
              </td>
              <td className="r">{f.n_fe ? String(f.fe_por_mes).replace('.', ',') : '—'}</td>
              <td className="r">{f.pct_montos_distintos === null ? '—' : `${f.pct_montos_distintos} %`}</td>
              <td>{f.cuando ? `${CUANDO[f.cuando]}${f.dias_mediana ? ` (~${String(f.dias_mediana).replace('.', ',')} d)` : ''}` : (f.emite_fe_calc === false ? 'no parece emitir FE' : '—')}</td>
              {esOwner && (sup ? (
                <>
                  <td><select aria-label={`Emite FE ${f.nombre ?? ''}`} disabled={ocupado} value={cfg?.emite_fe === false ? 'no' : cfg?.emite_fe === true ? 'si' : ''}
                    onChange={e => guardar(sup, { emite_fe: e.target.value === '' ? null : e.target.value === 'si' })}>
                    <option value="">Automático</option><option value="si">Sí</option><option value="no">No emite FE</option>
                  </select></td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <select aria-label={`Días antes ${f.nombre ?? ''}`} disabled={ocupado} value={cfg?.ventana_antes ?? ''}
                      onChange={e => guardar(sup, { ventana_antes: e.target.value === '' ? null : Number(e.target.value) })}>
                      {opciones(VENTANAS_ANTES, cfg?.ventana_antes, ' d antes', 15)}
                    </select>{' '}
                    <select aria-label={`Días después ${f.nombre ?? ''}`} disabled={ocupado} value={cfg?.ventana_despues ?? ''}
                      onChange={e => guardar(sup, { ventana_despues: e.target.value === '' ? null : Number(e.target.value) })}>
                      {opciones(VENTANAS_DESPUES, cfg?.ventana_despues, ' d después', 30)}
                    </select>
                  </td>
                  <td><select aria-label={`Margen ${f.nombre ?? ''}`} disabled={ocupado} value={cfg?.margen_pct ?? ''}
                    onChange={e => guardar(sup, { margen_pct: e.target.value === '' ? null : Number(e.target.value) })}>
                    {opciones(MARGENES, cfg?.margen_pct, ' %', 1)}
                  </select></td>
                </>
              ) : <td colSpan={3} style={{ fontSize: '0.75rem', color: 'var(--c-gris)' }}>Vinculalo primero</td>)}
            </tr>
          )
        })}</tbody>
      </table></div>
    </>
  )
}
