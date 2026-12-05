// Saldo a favor de proveedores (Fase B2) — modales de REGISTRAR y APLICAR crédito.
// Todos los writes van por RPC SECURITY DEFINER (mig 053/054); el residual/saldo se lee del helper puro
// (supplierCredits.ts) — NUNCA se muta amount_crc. CRC-only en v1 (el campo USD va deshabilitado).
import { useState, useMemo } from 'react'
import type { Supplier, CashMovement, SupplierCredit, CreditApplication } from '../../shared/types/database'
import { createSupplierCredit, applySupplierCredit } from '../../shared/api/cash'
import { fi } from './cashUtils'
import { saldoCredito, saldoResidual, distribuirCreditoFIFO, compararFIFO, creditoDelLocal } from './supplierCredits'
import { localDe } from './fechaPendiente'
import { parseMonto } from './montos'
import { todayCR, dateCR } from '../../shared/utils'
import { descargarComprobantePNG, compartirComprobanteWhatsApp, puedeCompartirArchivos } from './comprobante'
import { armarLiquidacion, comprobanteLiquidacion, etiquetaEstado, montoMixto, type Liquidacion } from './comprobanteProveedor'

const uuid = (): string =>
  (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`

// ── Registrar saldo a favor (sobrepago / nota de crédito). CRC-only en v1. ──
export function RegistrarCreditoModal({ supplier, movements, onDone, onClose }: {
  supplier: Supplier
  movements: CashMovement[]
  onDone: () => void
  onClose: () => void
}) {
  const [origin, setOrigin] = useState('sobrepago')
  const [monto, setMonto] = useState('')
  const [fecha, setFecha] = useState(todayCR())   // hora CR, no UTC
  const [motivo, setMotivo] = useState('')
  const [referencia, setReferencia] = useState('')
  const [source, setSource] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const supMovs = useMemo(() => movements
    .filter(m => m.supplier_id === supplier.id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 20), [movements, supplier.id])

  // (15-nov, hallazgo 225) amount_crc es numeric(12,2): céntimos con UN separador (punto o coma), sin miles.
  const leido = parseMonto(monto)
  const guardar = async () => {
    if (leido.error) { setError(leido.error); return }
    const amount = leido.valor ?? 0
    if (!(amount > 0)) { setError('El monto ₡ debe ser > 0'); return }
    if (!motivo.trim()) { setError('El motivo es obligatorio'); return }
    if (!referencia.trim()) { setError('La referencia (nº de transferencia) es obligatoria'); return }
    setSaving(true); setError(null)
    try {
      await createSupplierCredit({
        supplier_id: supplier.id, origin, amount_crc: amount, currency: 'CRC',
        fecha_origen: fecha, motivo: motivo.trim(), referencia: referencia.trim(),
        source_movement_id: source || null, client_op_id: uuid(),
      })
      onDone(); onClose()
    } catch (e) { setError(e instanceof Error ? e.message : 'Error') }
    finally { setSaving(false) }
  }

  return (
    <div className="cd-modal-overlay" onClick={onClose}>
      <div className="cd-modal" onClick={e => e.stopPropagation()}>
        <div className="cd-modal-title">Registrar saldo a favor · {supplier.name}</div>
        <div style={{ background: 'var(--c-oro-fondo)', border: '1px solid var(--c-oro-texto)', borderRadius: 8, padding: '0.6rem 0.8rem', fontSize: '0.78rem', marginBottom: '1rem' }}>
          ⚠️ Esto <strong>NO mueve plata</strong>: solo reconoce un prepago que YA le hiciste al proveedor.
        </div>
        {error && <div className="tips-error" style={{ marginBottom: '1rem' }}><span>{error}</span><button onClick={() => setError(null)}>✕</button></div>}
        <div className="cash-form-grid">
          <div className="tips-field">
            <div className="tips-field-label">Origen</div>
            <select className="tips-input-dark" value={origin} onChange={e => setOrigin(e.target.value)}>
              <option value="sobrepago">Sobrepago</option>
              <option value="nota_credito">Nota de crédito</option>
            </select>
          </div>
          <div className="tips-field">
            <div className="tips-field-label">Monto ₡ (CRC)</div>
            <input className="tips-input-dark" inputMode="decimal" value={monto} onChange={e => setMonto(e.target.value)} placeholder="0"
              aria-invalid={!!leido.error} style={{ borderColor: leido.error ? 'var(--c-laca)' : undefined }} />
            {leido.error && <div role="alert" style={{ fontSize: '0.7rem', color: 'var(--c-laca)', marginTop: 3 }}>{leido.error}</div>}
          </div>
          <div className="tips-field">
            <div className="tips-field-label">Monto $ (USD)</div>
            <input className="tips-input-dark" value="" disabled placeholder="En v1 solo CRC" />
          </div>
          <div className="tips-field">
            <div className="tips-field-label">Fecha</div>
            <input className="tips-input-dark" type="date" value={fecha} onChange={e => setFecha(e.target.value)} />
          </div>
          <div className="tips-field">
            <div className="tips-field-label">Motivo *</div>
            <input className="tips-input-dark" value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="ej: pagué de más la factura 4056" />
          </div>
          <div className="tips-field">
            <div className="tips-field-label">Referencia * (nº transferencia)</div>
            <input className="tips-input-dark" value={referencia} onChange={e => setReferencia(e.target.value)} placeholder="ej: TRF-889900" />
          </div>
          <div className="tips-field cash-form-desc">
            <div className="tips-field-label">Movimiento origen (opcional)</div>
            <select className="tips-input-dark" value={source} onChange={e => setSource(e.target.value)}>
              <option value="">— ninguno —</option>
              {supMovs.map(m => <option key={m.id} value={m.id}>{dateCR(m.created_at)} · {fi(m.amount_crc)} · {(m.description || m.subcategory || '').slice(0, 30)}</option>)}
            </select>
          </div>
        </div>
        <div className="cd-modal-actions">
          <button className="tips-btn-ghost" onClick={onClose}>Cancelar</button>
          <button className="tips-btn-teal" onClick={guardar} disabled={saving || !!leido.error}>{saving ? 'Guardando…' : 'Registrar saldo a favor'}</button>
        </div>
      </div>
    </div>
  )
}

// ── Aplicar crédito a UNA O VARIAS facturas pendientes (tiempo real, reparto FIFO). ──
export function AplicarCreditoModal({ supplier, credits, applications, pendientes, fechaMovimiento, onDone, onClose, ocupado = false }: {
  supplier: Supplier
  credits: SupplierCredit[]
  applications: CreditApplication[]
  pendientes: CashMovement[]
  /** (20-nov) Día del movimiento (turno, o día CR del registro): fecha del FIFO cuando la factura no trae «· fact». */
  fechaMovimiento: (m: CashMovement) => string
  onDone: () => void
  onClose: () => void
  /** (19-nov) El padre está releyendo en silencio: los residuales en pantalla pueden estar viejos. «Aplicar» espera. */
  ocupado?: boolean
}) {
  const misCreditos = useMemo(
    () => credits.filter(c => c.supplier_id === supplier.id && saldoCredito(c, applications) > 0),
    [credits, applications, supplier.id])
  // FIFO = más viejas primero (20-nov): fecha de factura (sin «· fact», la del movimiento), después created_at, después id.
  const todasOrdenadas = useMemo(
    () => pendientes
      .map(m => ({ m, k: { id: m.id, created_at: m.created_at, description: m.description, fecha_mov: fechaMovimiento(m) } }))
      .sort((a, b) => compararFIFO(a.k, b.k))
      .map(x => x.m),
    [pendientes, fechaMovimiento])
  // Mig 225 (D-B4): un crédito con local solo se reparte entre los pendientes de ese local
  const delCredito = (cId: string): CashMovement[] => {
    const c = misCreditos.find(x => x.id === cId)
    return c ? todasOrdenadas.filter(m => creditoDelLocal(c, localDe(m))) : todasOrdenadas
  }

  // Reparto FIFO puro para un crédito dado → { facturaId: montoStr } (solo montos > 0).
  const buildFIFO = (cId: string): Record<string, string> => {
    const c = misCreditos.find(x => x.id === cId)
    const saldo = c ? saldoCredito(c, applications) : 0
    const lista = delCredito(cId)
    const dist = distribuirCreditoFIFO(saldo, lista.map(m => saldoResidual(m, applications)))
    const next: Record<string, string> = {}
    lista.forEach((m, i) => { if (dist[i] > 0) next[m.id] = String(Math.round(dist[i] * 100) / 100) })
    return next
  }

  const [creditId, setCreditId] = useState(misCreditos[0]?.id ?? '')
  const ordered = delCredito(creditId)
  const [montos, setMontos]     = useState<Record<string, string>>(() => buildFIFO(misCreditos[0]?.id ?? ''))
  const [saving, setSaving]     = useState(false)
  const [error, setError]       = useState<string | null>(null)
  // Vista de comprobante tras aplicar: snapshot de la liquidación (estable ante el refresco del padre). (19-nov) Lista
  // TODAS las pendientes del proveedor (saldada / parcial / sin cubrir) y lo que queda por pagar.
  const [resultado, setResultado] = useState<Liquidacion | null>(null)

  const credito   = misCreditos.find(c => c.id === creditId) ?? null
  const saldoCred = credito ? saldoCredito(credito, applications) : 0
  // (15-nov, hallazgo 226) amount_applied es numeric(12,2): un monto mal escrito NO cuenta como 0 en silencio, bloquea.
  const errorOf     = (id: string): string | null => parseMonto(montos[id]).error
  const montoOf     = (id: string): number => { const n = parseMonto(montos[id]).valor; return n !== null && n > 0 ? n : 0 }
  const residualOf  = (m: CashMovement): number => saldoResidual(m, applications)
  const sumMontos   = ordered.reduce((s, m) => s + montoOf(m.id), 0)
  const credRestante = saldoCred - sumMontos                                    // TIEMPO REAL
  const anyOver     = ordered.some(m => montoOf(m.id) > residualOf(m) + 0.001)  // algún monto > su residual
  const overCredit  = sumMontos > saldoCred + 0.001                             // Σ > crédito disponible
  const errorMonto  = ordered.map(m => errorOf(m.id)).find(Boolean) ?? null   // primer monto mal escrito
  const canApply    = sumMontos > 0 && !anyOver && !overCredit && !errorMonto && !saving && !ocupado

  const cambiarCredito = (id: string) => { setCreditId(id); setMontos(buildFIFO(id)); setError(null) }

  const aplicar = async () => {
    if (ocupado) return   // aunque el botón se habilite por un desfase, no imputa sobre datos que se están releyendo
    const items = ordered.map(m => ({ id: m.id, monto: montoOf(m.id) })).filter(x => x.monto > 0)
    if (errorMonto)    { setError(errorMonto); return }
    if (!items.length) { setError('Ingresá al menos un monto > 0'); return }
    if (overCredit)    { setError(`El total (${fi(sumMontos)}) supera el crédito disponible (${fi(saldoCred)})`); return }
    if (anyOver)       { setError('Algún monto supera el residual de su factura'); return }
    setSaving(true); setError(null)
    // SECUENCIAL a propósito: la RPC apply_supplier_credit lockea y revalida el saldo; en paralelo
    // dos imputaciones podrían leer el mismo saldo y sobre-aplicar. Cada una con su client_op_id.
    const ok: string[] = [], fail: string[] = []
    for (const it of items) {
      try { await applySupplierCredit({ credit_id: creditId, movement_id: it.id, amount: it.monto, client_op_id: uuid() }); ok.push(it.id) }
      catch { fail.push(it.id) }
    }
    onDone()   // refrescar SIEMPRE, aun con fallos parciales
    setSaving(false)
    if (fail.length) {
      // Limpiá los que SÍ entraron: la lista refleja lo que falta y no se re-aplica.
      setMontos(prev => { const n = { ...prev }; ok.forEach(id => delete n[id]); return n })
      setError(`Se aplicaron ${ok.length} de ${items.length} facturas. Fallaron ${fail.length} — revisá y reintentá.`)
    } else {
      // Éxito total → VISTA DE COMPROBANTE (no cierra directo). Snapshot con los residuales PREVIOS:
      // `ordered` y `applications` son los de este render (el refresco del padre por onDone no los cambia acá).
      // Entran TODAS las pendientes del proveedor; las que no recibieron monto quedan «sin cubrir».
      const aplicadoPorFactura: Record<string, number> = {}
      items.forEach(it => { aplicadoPorFactura[it.id] = it.monto })
      setResultado(armarLiquidacion({
        facturas: ordered.map(m => ({
          id: m.id, fecha: dateCR(m.created_at), desc: (m.description || m.subcategory || '').slice(0, 26),
          residualPrevio: residualOf(m), usd: Number(m.amount_usd) || 0,
        })),
        aplicado: aplicadoPorFactura,
        creditoRef: credito?.referencia ?? '',
        saldoCreditoPrevio: saldoCred,
      }))
    }
  }

  // Comprobante de la liquidación (reusa el generador compartido ./comprobante).
  const descargarComp = () => { if (resultado) descargarComprobantePNG(comprobanteLiquidacion(resultado, supplier.name)) }
  // Manda la IMAGEN por el menú de compartir (Web Share); sin soporte cae a wa.me texto / descarga.
  const waComp = () => { if (resultado) void compartirComprobanteWhatsApp(comprobanteLiquidacion(resultado, supplier.name), supplier.whatsapp ?? '') }

  // Tras aplicar con éxito: VISTA DE RESULTADO (comprobante) — descargar PNG / WhatsApp / cerrar.
  if (resultado) {
    const r = resultado
    // Se cierra SOLO con «Cerrar» (un toque afuera no lo pierde).
    return (
      <div className="cd-modal-overlay">
        <div className="cd-modal" onClick={e => e.stopPropagation()}>
          <div className="cd-modal-title">Comprobante · {supplier.name}</div>
          <div style={{ fontSize: '0.78rem', color: 'var(--c-gris)', marginBottom: '0.6rem' }}>
            Saldo a favor aplicado{r.creditoRef ? ` · ${r.creditoRef}` : ''}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem', maxHeight: 260, overflowY: 'auto' }}>
            {r.facturas.map(f => (
              <div key={f.id} data-estado={f.estado} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', fontSize: '0.78rem', padding: '0.3rem 0', borderBottom: '1px solid var(--c-linea)' }}>
                <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {f.fecha} · <span style={{ color: 'var(--c-gris)' }}>{f.desc}</span>
                </span>
                <span style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <strong>{fi(f.aplicado)}</strong>
                  <div style={{ fontSize: '0.66rem', color: f.estado === 'saldada' ? 'var(--c-teal)' : (f.estado === 'parcial' ? 'var(--c-oro-texto)' : 'var(--c-gris)') }}>
                    {etiquetaEstado(f)}
                  </div>
                </span>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: '1.5rem', margin: '0.75rem 0', fontSize: '0.85rem', flexWrap: 'wrap' }}>
            <div>Total aplicado: <strong>{fi(r.totalAplicado)}</strong></div>
            <div>Saldo restante: <strong style={{ color: 'var(--c-teal)' }}>{fi(r.saldoRestante)}</strong></div>
            <div>Queda por pagar: <strong style={{ color: 'var(--c-oro-texto)' }}>{montoMixto(r.porPagarCRC, r.porPagarUSD)}</strong></div>
          </div>
          <div className="cd-modal-actions">
            <button className="tips-btn-ghost" onClick={descargarComp}>Descargar comprobante</button>
            {(supplier.whatsapp || puedeCompartirArchivos()) && <button className="tips-btn-ghost" onClick={waComp}>WhatsApp</button>}
            <button className="tips-btn-teal" onClick={onClose}>Cerrar</button>
          </div>
        </div>
      </div>
    )
  }

  if (!misCreditos.length || !pendientes.length || (!ordered.length && misCreditos.length === 1)) {
    return (
      <div className="cd-modal-overlay" onClick={onClose}><div className="cd-modal" onClick={e => e.stopPropagation()}>
        <div className="cd-modal-title">Aplicar crédito · {supplier.name}</div>
        <p style={{ color: 'var(--c-gris)', fontSize: '0.85rem' }}>
          {!misCreditos.length ? 'Este proveedor no tiene saldo a favor disponible.'
            : !pendientes.length ? 'No hay facturas pendientes para aplicar.'
            : 'Este saldo a favor es de otro local: no hay facturas pendientes de ese local para aplicar.'}
        </p>
        <div className="cd-modal-actions"><button className="tips-btn-ghost" onClick={onClose}>Cerrar</button></div>
      </div></div>
    )
  }

  return (
    // Mientras aplica, un toque afuera no cierra: se perdería el comprobante que llega al terminar.
    <div className="cd-modal-overlay" onClick={() => { if (!saving) onClose() }}>
      <div className="cd-modal" onClick={e => e.stopPropagation()}>
        <div className="cd-modal-title">Aplicar crédito · {supplier.name}</div>
        {error && <div className="tips-error" style={{ marginBottom: '1rem' }}><span>{error}</span><button onClick={() => setError(null)}>✕</button></div>}
        <div className="tips-field">
          <div className="tips-field-label">Crédito</div>
          <select className="tips-input-dark" value={creditId} onChange={e => cambiarCredito(e.target.value)}>
            {misCreditos.map(c => <option key={c.id} value={c.id}>{(c.fecha_origen ?? dateCR(c.created_at))} · saldo {fi(saldoCredito(c, applications))} · {c.fe_nota_id ? 'Nota de crédito electrónica · ' : ''}{c.referencia ?? ''}</option>)}
          </select>
        </div>

        <div className="tips-field" style={{ marginTop: '0.75rem' }}>
          <div className="tips-field-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Repartir entre facturas pendientes (FIFO)</span>
            <button className="tips-btn-ghost" style={{ fontSize: '0.7rem', padding: '0.2rem 0.5rem' }} onClick={() => setMontos(buildFIFO(creditId))}>
              Aplicar el máximo
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', maxHeight: 280, overflowY: 'auto', marginTop: 4 }}>
            {ordered.map(m => {
              const r = residualOf(m)
              const v = montoOf(m.id)
              const resultante = r - v
              const over = v > r + 0.001 || !!errorOf(m.id)
              return (
                <div key={m.id} style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '0.5rem', alignItems: 'center', padding: '0.3rem 0', borderBottom: '1px solid var(--c-linea)' }}>
                  <div style={{ fontSize: '0.75rem', minWidth: 0 }}>
                    <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {dateCR(m.created_at)} · <span style={{ color: 'var(--c-gris)' }}>{(m.description || m.subcategory || '').slice(0, 26)}</span>
                    </div>
                    <div style={{ fontSize: '0.66rem', color: 'var(--c-gris)' }}>
                      residual {fi(r)}
                      {v > 0 && <> → quedará <strong style={{ color: resultante <= 0.001 ? 'var(--c-teal)' : 'var(--c-oro-texto)' }}>{fi(Math.max(0, resultante))}</strong>{resultante <= 0.001 && ' ✓ aprobada'}</>}
                    </div>
                  </div>
                  <input className="tips-input-dark" inputMode="decimal" placeholder="0"
                    style={{ width: 108, textAlign: 'right', borderColor: over ? 'var(--c-laca)' : undefined }}
                    value={montos[m.id] ?? ''} aria-invalid={over}
                    onChange={e => { const val = e.target.value; setMontos(prev => ({ ...prev, [m.id]: val })) }} />
                </div>
              )
            })}
          </div>
        </div>

        <div style={{ display: 'flex', gap: '1.5rem', margin: '1rem 0 0.25rem', fontSize: '0.85rem', flexWrap: 'wrap' }}>
          <div>Crédito: <strong>{fi(saldoCred)}</strong></div>
          <div>Repartido: <strong style={{ color: overCredit ? 'var(--c-laca)' : 'var(--c-tinta)' }}>{fi(sumMontos)}</strong></div>
          <div>Restante: <strong style={{ color: credRestante < -0.001 ? 'var(--c-laca)' : 'var(--c-teal)' }}>{fi(Math.max(0, credRestante))}</strong></div>
        </div>
        {overCredit && <div style={{ fontSize: '0.78rem', color: 'var(--c-laca)', marginBottom: '0.5rem' }}>El total repartido supera el crédito disponible.</div>}
        {errorMonto && <div role="alert" style={{ fontSize: '0.78rem', color: 'var(--c-laca)', marginBottom: '0.5rem' }}>{errorMonto}</div>}
        {anyOver && !overCredit && <div style={{ fontSize: '0.78rem', color: 'var(--c-laca)', marginBottom: '0.5rem' }}>Algún monto supera el residual de su factura.</div>}

        <div className="cd-modal-actions">
          <button className="tips-btn-ghost" onClick={onClose}>Cancelar</button>
          <button className="tips-btn-teal" onClick={aplicar} disabled={!canApply}>{saving ? 'Aplicando…' : `Aplicar (${fi(sumMontos)})`}</button>
        </div>
      </div>
    </div>
  )
}
