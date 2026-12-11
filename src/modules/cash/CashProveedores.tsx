import { useState, useMemo, useCallback, useEffect } from 'react'
import type { Supplier, CashMovement, CashSession, SupplierCredit, CreditApplication } from '../../shared/types/database'
import { updateSupplier, deactivateSupplier, sendPagoProveedorEmail } from '../../shared/api/cash'
import AltaProveedor from '../../shared/AltaProveedor'
import {
  listLinkedDocs, uploadImage, createDocumentRow, extractImageDetalle, sha256File, findDuplicate, findDuplicateClave, findFacturaParecida,
  type DocumentRow, type DocExtract,
} from '../../shared/api/documents'
import { normalizeInvoiceImage } from '../../shared/utils/imageNormalize'
import { avisoClaveFE, msgSinLectura } from '../../shared/utils/lecturaFactura'
import {
  fechaCortaCR, revisarDocumentos, mensajeBloqueo, MSG_PARECIDA, MSG_FOTO_VARIAS_PAGO, elegirParaPago,
} from '../../shared/utils/facturaDuplicada'
import { fi, todayStr, METODOS_PAGO_PROVEEDOR, CATEGORIAS_PROV } from './cashUtils'
import { useManagerOverride } from '../../shared/ManagerOverride'
import { useAuth } from '../../shared/hooks/useAuth'
import { AVISO_SOLO_DUENO, campoProveedorEditable, paramsSegunRol, puedeCambiarDatosPago } from '../../shared/utils/proveedorDatosPago'
import FacturaVerify from '../../shared/FacturaVerify'
import { computeSupplierStatus } from './proveedoresStatus'
import { saldoCredito } from './supplierCredits'
import { dateCR } from '../../shared/utils'
import { descargarComprobantePNG, compartirComprobanteWhatsApp, puedeCompartirArchivos, type ComprobanteData } from './comprobante'
import { comprobanteFacturaPagada, comprobanteReenvioCredito, liquidacionDeCredito } from './comprobanteProveedor'

interface Props {
  suppliers:    Supplier[]
  movements:    CashMovement[]
  credits:      SupplierCredit[]        // mig 053/054 — saldo a favor
  applications: CreditApplication[]     // mig 053 — aplicaciones de crédito a facturas
  sessions?:    CashSession[]           // (19-nov) fecha del turno en el reenvío del comprobante (como en Pendientes)
  onRefresh:    () => void
}

interface FormState {
  id?: string
  name: string; category: string; moneda: string
  ciclo_pago: string; metodo_pago: string; cuenta_iban: string; contact: string
  email: string; whatsapp: string; notificar_pago: string   // mig 047 — notificación de pago
}

const empty: FormState = {
  name: '', category: 'Pescados y Mariscos', moneda: 'CRC',
  ciclo_pago: 'Semanal', metodo_pago: 'Efectivo', cuenta_iban: '', contact: '',
  email: '', whatsapp: '', notificar_pago: 'no',
}

export default function CashProveedores({ suppliers, movements, credits, applications, sessions = [], onRefresh }: Props) {
  const requireManager = useManagerOverride()
  const { profile } = useAuth()
  // Mig 215 (AUD-277): datos de pago, desactivar y borrar, solo el dueño. La base lo hace cumplir; acá se ve de solo lectura.
  const esDueno = puedeCambiarDatosPago(profile?.role)

  // Facturas enlazadas (foto por pago) — una sola consulta por lote, no por fila.
  const [docMap, setDocMap] = useState<Record<string, DocumentRow>>({})
  const reloadDocs = useCallback(() => {
    listLinkedDocs().then(ds => {
      const m: Record<string, DocumentRow> = {}
      for (const d of ds) if (d.linked_movement_id) m[d.linked_movement_id] = d
      setDocMap(m)
    }).catch(() => {})
  }, [])
  useEffect(() => { reloadDocs() }, [reloadDocs])

  const [showModal, setShowModal] = useState(false)
  // (Proveedores PR 3) «+ Nuevo Proveedor» abre el alta compartida (cédula o «no emite FE»), no el formulario suelto.
  const [altaAbierta, setAltaAbierta] = useState(false)
  const [avisoAlta, setAvisoAlta] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(empty)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const activos = suppliers.filter(s => s.is_active)
  const today   = todayStr()

  // Estado por proveedor para su tarjeta (deuda, ciclo, último/próximo pago). Lógica pura
  // → proveedoresStatus.ts. La pestaña es SOLO la lista: los indicadores de agenda y de
  // pendientes del header se retiraron (decisión del dueño 2026-07-16) — los pendientes
  // los notifica la pestaña Pendientes, que tiene su propio badge.
  const supplierStatus = useMemo(
    () => activos.map(s => computeSupplierStatus(s, movements, today, applications, credits)),
    [activos, movements, today, applications, credits],
  )

  // Buscador en vivo (~57 proveedores). NULL-SAFE desde el día uno (lección del hotfix del
  // buscador de Movimientos): category y contact son NULLABLE en la base (supabase.gen.ts),
  // name es NOT NULL pero se guarda igual — todo campo del filtro va con (campo ?? '').
  const [busq, setBusq] = useState('')
  const visibleStatus = useMemo(() => {
    const q = busq.trim().toLowerCase()
    if (!q) return supplierStatus
    return supplierStatus.filter(({ s }) =>
      (s.name     ?? '').toLowerCase().includes(q) ||
      (s.category ?? '').toLowerCase().includes(q) ||
      (s.contact  ?? '').toLowerCase().includes(q),
    )
  }, [supplierStatus, busq])

  const [expandedProv, setExpandedProv] = useState<string | null>(null)
  const toggleProv = useCallback((id: string) =>
    setExpandedProv(prev => prev === id ? null : id), [])
  const [expandedCred, setExpandedCred] = useState<string | null>(null)   // historial de saldo a favor
  const toggleCred = useCallback((id: string) =>
    setExpandedCred(prev => prev === id ? null : id), [])

  const openEdit = (s: Supplier) => {
    setForm({ id: s.id, name: s.name, category: s.category ?? 'Otros',
      moneda: s.moneda ?? 'CRC', ciclo_pago: s.ciclo_pago ?? 'Semanal',
      metodo_pago: s.metodo_pago ?? 'Efectivo', cuenta_iban: s.cuenta_iban ?? '',
      contact: s.contact ?? '',
      email: s.email ?? '', whatsapp: s.whatsapp ?? '',
      notificar_pago: s.notificar_pago === 'email' ? 'email' : 'no' })
    setShowModal(true)
  }

  const handleSave = async () => {
    if (!form.name.trim()) { setError('El nombre es obligatorio'); return }
    setSaving(true); setError(null)
    // Notificar=Email SOLO si hay email cargado (null-safe; nunca 'email' sin destinatario).
    const notificar_pago = form.email.trim() && form.notificar_pago === 'email' ? 'email' : 'no'
    // (Proveedores PR 3) Este formulario es solo de EDICIÓN: el alta va por <AltaProveedor> (proveedor_alta, mig 245).
    if (!form.id) return
    try { await updateSupplier({ ...paramsSegunRol({ ...form, notificar_pago }, profile?.role), id: form.id }); setShowModal(false); onRefresh() }
    catch (e) { setError(e instanceof Error ? e.message : 'Error') }
    finally { setSaving(false) }
  }

  const handleDelete = async (id: string) => {
    if (!window.confirm('¿Desactivar este proveedor?')) return
    if (!(await requireManager()).ok) return
    try { await deactivateSupplier(id); onRefresh() }
    catch { /* noop */ }
  }

  const up = (field: keyof FormState, val: string) => setForm(prev => ({ ...prev, [field]: val }))
  const editable = (campo: keyof FormState) => campoProveedorEditable(campo, profile?.role, !form.id)

  // ── Reenvío del comprobante al proveedor (19-nov): WhatsApp (imagen por el menú de compartir → wa.me → descarga)
  // o PNG. Solo arma y comparte: no escribe nada ni cambia montos.
  const compartirArchivos = useMemo(() => puedeCompartirArchivos(), [])
  const sesionDate = useMemo(() => new Map(sessions.map(x => [x.id, x.session_date])), [sessions])
  // Fecha de la factura = la del turno (o el día CR del registro), igual que en Pendientes.
  const fechaFactura = (m: CashMovement): string => sesionDate.get(m.session_id ?? '') ?? dateCR(m.created_at)
  const compPago = (s: Supplier, m: CashMovement): ComprobanteData => comprobanteFacturaPagada(m, fechaFactura(m), s.name, applications)
  const compCredito = (s: Supplier, c: SupplierCredit): ComprobanteData | null => {
    const liq = liquidacionDeCredito(c, applications, movements)
    // (Dueño, 19-nov) Solo las facturas que tocó el crédito, sin «Queda por pagar» ni «sin cubrir».
    return liq ? comprobanteReenvioCredito(liq, s.name) : null
  }

  return (
    <div>
      <div className="cd-prov-header">
        <div className="sl-cash">Proveedores ({activos.length})</div>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <button className="tips-btn-teal" onClick={() => { setAvisoAlta(null); setAltaAbierta(true) }}>
            + Nuevo Proveedor
          </button>
        </div>
      </div>

      {avisoAlta && <div role="status" style={{ fontSize: '0.75rem', color: 'var(--c-musgo)', marginBottom: '0.75rem' }}>✓ {avisoAlta}</div>}

      {altaAbierta && (
        <div className="cd-modal-overlay" onClick={() => setAltaAbierta(false)}>
          <div className="cd-modal" onClick={e => e.stopPropagation()}>
            <AltaProveedor rol={profile?.role} conDatosPago
              valoresIniciales={{ categoria: empty.category, metodoPago: empty.metodo_pago, moneda: empty.moneda, cicloPago: empty.ciclo_pago }}
              onCancelar={() => setAltaAbierta(false)}
              onListo={p => { setAltaAbierta(false); setAvisoAlta(p.aviso ?? `Proveedor listo: ${p.nombre}.`); onRefresh() }} />
          </div>
        </div>
      )}

      {activos.length === 0 && (
        <div className="tips-empty-state">
          <div style={{ fontSize: '2rem', marginBottom: '0.75rem' }}>🏪</div>
          <p className="tips-empty-text">Sin proveedores configurados</p>
          <button className="tips-btn-primary" onClick={() => { setAvisoAlta(null); setAltaAbierta(true) }}>
            Agregar primer proveedor
          </button>
        </div>
      )}

      {/* Buscador en vivo — mismo patrón visual que el de Movimientos */}
      {activos.length > 0 && (
        <div style={{ marginBottom: '1rem' }}>
          <input
            className="cd-filter-input"
            style={{ width: '100%', maxWidth: 320 }}
            value={busq}
            placeholder="Buscar proveedor..."
            onChange={e => setBusq(e.target.value)}
          />
        </div>
      )}

      {activos.length > 0 && visibleStatus.length === 0 && (
        <div className="tips-empty-state">
          <p className="tips-empty-text">Sin coincidencias</p>
        </div>
      )}

      <div className="cd-prov-grid">
        {visibleStatus.map(({ s, lastPay, nextDue, daysUntil, isOverdue, isDueSoon, pendingCRC, totalPaid, saldoDisponible }) => (
          <div key={s.id} className="cd-prov-card" style={{
            borderTop: (isOverdue || isDueSoon) ? '2px solid var(--c-oro-texto)' : undefined,
          }}>
            <div className="cd-prov-head">
              <div className="cd-prov-name">{s.name}</div>
              <div style={{ display: 'flex', gap: '0.4rem' }}>
                <button className="tips-btn-ghost" style={{ padding: '0.25rem 0.6rem', fontSize: '0.75rem' }}
                  onClick={() => openEdit(s)}>✏</button>
                {esDueno && (
                  <button className="tips-btn-ghost" style={{ padding: '0.25rem 0.6rem', fontSize: '0.75rem', color: 'var(--c-laca)', borderColor: 'var(--c-laca-borde)' }}
                    aria-label="Desactivar proveedor" onClick={() => handleDelete(s.id)}>×</button>
                )}
              </div>
            </div>
            <div className="cd-prov-body">
              <div className="cd-prov-stat"><span>Categoría</span><span>{s.category ?? '—'}</span></div>
              <div className="cd-prov-stat"><span>Ciclo pago</span><span>{s.ciclo_pago ?? '—'}</span></div>
              <div className="cd-prov-stat"><span>Método</span><span>{s.metodo_pago ?? '—'}</span></div>
              <div className="cd-prov-stat"><span>Moneda</span><span>{s.moneda ?? '—'}</span></div>
              {s.cuenta_iban && (
                <div className="cd-prov-stat">
                  <span>IBAN</span>
                  <span style={{ fontSize: '0.72rem', fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums' }}>{s.cuenta_iban}</span>
                </div>
              )}
              {/* Payment schedule */}
              <div style={{ marginTop: '0.75rem', paddingTop: '0.625rem', borderTop: '1px solid var(--c-linea)' }}>
                <div className="cd-prov-stat">
                  <span>Último pago</span>
                  <span style={{ fontSize: '0.78rem' }}>{lastPay ?? 'Sin registros'}</span>
                </div>
                {nextDue && (
                  <div className="cd-prov-stat">
                    <span>Próximo pago</span>
                    <span style={{
                      fontSize: '0.78rem', fontWeight: 600,
                      color: (isOverdue || isDueSoon) ? 'var(--c-oro-texto)' : 'var(--c-teal)',
                    }}>
                      {nextDue}
                      {isOverdue && ` (hace ${Math.abs(daysUntil!)}d)`}
                      {isDueSoon && !isOverdue && daysUntil === 0 && ' (hoy)'}
                      {isDueSoon && !isOverdue && daysUntil! > 0 && ` (en ${daysUntil}d)`}
                    </span>
                  </div>
                )}
                {totalPaid > 0 && (
                  <div className="cd-prov-stat">
                    <span>Total pagado</span>
                    <span style={{ fontWeight: 600, color: 'var(--c-teal)', fontSize: '0.82rem' }}>{fi(totalPaid)}</span>
                  </div>
                )}
                {pendingCRC > 0 && (
                  <div className="cd-prov-deuda">
                    <div className="cd-prov-deuda-label">Pendiente de cobro</div>
                    <div className="cd-prov-deuda-val">{fi(pendingCRC)}</div>
                  </div>
                )}
                {saldoDisponible > 0 && (
                  <div className="cd-prov-deuda" style={{ borderColor: 'var(--c-teal)' }}>
                    <div className="cd-prov-deuda-label" style={{ color: 'var(--c-teal)' }}>💳 Saldo a favor disponible</div>
                    <div className="cd-prov-deuda-val" style={{ color: 'var(--c-teal)' }}>{fi(saldoDisponible)}</div>
                  </div>
                )}

                {/* Saldo a favor — historial de créditos + aplicaciones (mig 053/054) */}
                {(() => {
                  const misCreds = credits.filter(c => c.supplier_id === s.id)
                    .sort((a, b) => (b.fecha_origen ?? b.created_at.slice(0, 10)).localeCompare(a.fecha_origen ?? a.created_at.slice(0, 10)))
                  if (!misCreds.length) return null
                  return (
                    <div style={{ marginTop: '0.625rem', paddingTop: '0.625rem', borderTop: '1px solid var(--c-linea)' }}>
                      <button
                        onClick={() => toggleCred(s.id)}
                        style={{ fontSize: '0.68rem', letterSpacing: '0.08em', color: 'var(--c-teal)', background: 'none', border: 'none', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: '0.3rem' }}
                      >
                        {expandedCred === s.id ? '▼' : '▶'} Saldo a favor ({misCreds.length})
                      </button>
                      {expandedCred === s.id && (
                        <div style={{ marginTop: '0.5rem', display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                          {misCreds.map(c => {
                            const saldo = saldoCredito(c, applications)
                            const apps  = applications.filter(a => a.credit_id === c.id && !a.reversed)
                            return (
                              <div key={c.id} style={{ padding: '0.3rem 0', borderBottom: '1px solid var(--c-linea)', fontSize: '0.72rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                                  <span style={{ color: 'var(--c-gris)' }}>
                                    {c.fecha_origen ?? dateCR(c.created_at)} · {c.origin === 'nota_credito' ? 'Nota de crédito' : 'Sobrepago'}
                                  </span>
                                  <span style={{ fontWeight: 600, color: saldo > 0 ? 'var(--c-teal)' : 'var(--c-gris)' }} title="saldo / monto original">
                                    {fi(saldo)} / {fi(c.amount_crc)}
                                  </span>
                                </div>
                                {(c.referencia || c.motivo) && (
                                  <div style={{ fontSize: '0.62rem', color: 'var(--c-gris)' }}>
                                    {c.referencia ? `ref: ${c.referencia}` : ''}{c.referencia && c.motivo ? ' · ' : ''}{c.motivo ?? ''}
                                  </div>
                                )}
                                {apps.map(a => (
                                  <div key={a.id} style={{ fontSize: '0.62rem', color: 'var(--c-oro-texto)', marginLeft: '0.5rem' }}>
                                    → aplicado {fi(a.amount_applied)} · {dateCR(a.applied_at)}
                                  </div>
                                ))}
                                {apps.length > 0 && (
                                  <div style={{ marginTop: 3, marginLeft: '0.5rem', fontSize: '0.62rem', display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                                    <span style={{ color: 'var(--c-gris)' }}>Comprobante:</span>
                                    <BotonesReenvio whatsapp={s.whatsapp} puedeCompartir={compartirArchivos} etiqueta="el comprobante del crédito" data={() => compCredito(s, c)} />
                                  </div>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })()}

                {/* Payment history toggle */}
                {(() => {
                  const provPayments = movements
                    .filter(m => m.supplier_id === s.id && m.movement_type === 'egreso_mercaderia')
                    .sort((a, b) => b.created_at.localeCompare(a.created_at))
                    .slice(0, 8)
                  if (!provPayments.length) return null
                  return (
                    <div style={{ marginTop: '0.625rem', paddingTop: '0.625rem', borderTop: '1px solid var(--c-linea)' }}>
                      <button
                        onClick={() => toggleProv(s.id)}
                        style={{ fontSize: '0.68rem', letterSpacing: '0.08em', color: 'var(--c-teal)', background: 'none', border: 'none', cursor: 'pointer', padding: 0, display: 'flex', alignItems: 'center', gap: '0.3rem' }}
                      >
                        {expandedProv === s.id ? '▼' : '▶'} Historial pagos ({provPayments.length})
                      </button>
                      {expandedProv === s.id && (
                        <div style={{ marginTop: '0.5rem', display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                          {provPayments.map(pmt => (
                            <div key={pmt.id} style={{ padding: '0.25rem 0', borderBottom: '1px solid var(--c-linea)' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem' }}>
                                <div>
                                  <span style={{ color: 'var(--c-gris)' }}>{dateCR(pmt.created_at)}</span>
                                  {pmt.method !== 'Efectivo' && <span style={{ marginLeft: '0.4rem', fontSize: '0.62rem', color: pmt.status === 'pendiente' ? 'var(--c-oro-texto)' : 'var(--c-gris)' }}>· {pmt.method}</span>}
                                  <span style={{ marginLeft: '0.4rem', fontSize: '0.62rem', color: pmt.status === 'pendiente' ? 'var(--c-oro-texto)' : 'var(--c-gris)' }}>· {pmt.status === 'pendiente' ? 'Pendiente' : 'Pagado'}</span>
                                </div>
                                <span style={{ fontWeight: 600, color: pmt.status === 'pendiente' ? 'var(--c-oro-texto)' : 'var(--c-teal)' }}>
                                  {fi(pmt.amount_crc)}
                                </span>
                              </div>
                              {/* mig 047 — estado de la notificación + reenviar (solo si el proveedor recibe email) */}
                              {s.notificar_pago === 'email' && pmt.status === 'aprobado' && (
                                <div style={{ marginTop: 3, fontSize: '0.62rem', display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                  {pmt.proveedor_notificado_at
                                    ? <span style={{ color: 'var(--c-teal)' }}>📧 Comprobante enviado · {pmt.proveedor_notificado_at.slice(0, 10)}</span>
                                    : <span style={{ color: 'var(--c-oro-texto)' }}>📧 No enviado</span>}
                                  <button
                                    onClick={async () => { await sendPagoProveedorEmail([pmt.id]); onRefresh() }}
                                    style={{ background: 'none', border: 'none', color: 'var(--c-teal)', cursor: 'pointer', fontSize: '0.62rem', padding: 0, textDecoration: 'underline' }}>
                                    {pmt.proveedor_notificado_at ? 'Reenviar' : 'Enviar comprobante'}
                                  </button>
                                </div>
                              )}
                              {/* (19-nov) Reenviar el comprobante de ESTA factura por WhatsApp o PNG (a todo proveedor, tenga o no correo). */}
                              {pmt.status === 'aprobado' && (
                                <div style={{ marginTop: 3, fontSize: '0.62rem', display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                  <span style={{ color: 'var(--c-gris)' }}>Comprobante:</span>
                                  <BotonesReenvio whatsapp={s.whatsapp} puedeCompartir={compartirArchivos} etiqueta="el comprobante del pago" data={() => compPago(s, pmt)} />
                                </div>
                              )}
                              <div style={{ marginTop: 2 }}>
                                <PagoFoto
                                  movement={pmt}
                                  doc={docMap[pmt.id] ?? null}
                                  createdBy={profile?.id ?? ''}
                                  onAdded={d => { setDocMap(prev => ({ ...prev, [pmt.id]: d })); reloadDocs() }}
                                  onRefresh={onRefresh}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })()}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Modal */}
      {showModal && form.id && (
        <div className="cd-modal-overlay" onClick={() => setShowModal(false)}>
          <div className="cd-modal" onClick={e => e.stopPropagation()}>
            <div className="cd-modal-title">Editar Proveedor</div>
            {error && <div className="tips-error" style={{ marginBottom: '1rem' }}><span>{error}</span><button onClick={() => setError(null)}>✕</button></div>}
            {!esDueno && (
              <div role="note" style={{ fontSize: '0.75rem', color: 'var(--c-gris)', marginBottom: '0.75rem' }}>
                🔒 {AVISO_SOLO_DUENO}.
              </div>
            )}
            <div className="cash-form-grid">
              <div className="tips-field">
                <div className="tips-field-label">Nombre *</div>
                <input className="tips-input-dark" value={form.name} onChange={e => up('name', e.target.value)} placeholder="ej: Pescadería Ejemplo" />
              </div>
              <div className="tips-field">
                <div className="tips-field-label">Categoría</div>
                <select className="tips-input-dark" value={form.category} onChange={e => up('category', e.target.value)}>
                  {CATEGORIAS_PROV.map(c => <option key={c}>{c}</option>)}
                </select>
              </div>
              <div className="tips-field">
                <div className="tips-field-label">Moneda preferida</div>
                <select className="tips-input-dark" disabled={!editable('moneda')} value={form.moneda} onChange={e => up('moneda', e.target.value)}>
                  <option value="CRC">₡ Colones (CRC)</option>
                  <option value="USD">$ Dólares (USD)</option>
                  <option value="Ambas">Ambas</option>
                </select>
              </div>
              <div className="tips-field">
                <div className="tips-field-label">Ciclo de compra</div>
                <select className="tips-input-dark" disabled={!editable('ciclo_pago')} value={form.ciclo_pago} onChange={e => up('ciclo_pago', e.target.value)}>
                  {['Diario','Semanal','Quincenal','Mensual','Puntual'].map(c => <option key={c}>{c}</option>)}
                </select>
                <div style={{ fontSize: '0.68rem', color: 'var(--c-gris)', marginTop: 4 }}>
                  <strong>Puntual</strong> = compra ocasional, sin recompra fija → no aparece en la agenda de ciclo.
                </div>
              </div>
              <div className="tips-field">
                <div className="tips-field-label">Método de pago</div>
                <select className="tips-input-dark" disabled={!editable('metodo_pago')} value={form.metodo_pago} onChange={e => up('metodo_pago', e.target.value)}>
                  {/* Proveedores: solo Efectivo/Transferencia (corrección 06-11). Si el proveedor
                      ya tenía SINPE/Bitcoin guardado, se muestra para no romper el valor actual. */}
                  {[...METODOS_PAGO_PROVEEDOR, 'Ambos', ...(form.metodo_pago && !['Efectivo','Transferencia','Ambos'].includes(form.metodo_pago) ? [form.metodo_pago] : [])].map(m => <option key={m}>{m}</option>)}
                </select>
              </div>
              <div className="tips-field">
                <div className="tips-field-label">IBAN / Cuenta (opcional)</div>
                <input className="tips-input-dark" disabled={!editable('cuenta_iban')} value={form.cuenta_iban} onChange={e => up('cuenta_iban', e.target.value)} placeholder="CR00..." />
              </div>
              <div className="tips-field cash-form-desc">
                <div className="tips-field-label">Contacto / Notas (opcional)</div>
                <input className="tips-input-dark" value={form.contact} onChange={e => up('contact', e.target.value)} placeholder="Teléfono, observaciones..." />
              </div>
              {/* mig 047 — notificación de pago al proveedor */}
              <div className="tips-field">
                <div className="tips-field-label">Email (para comprobante)</div>
                <input className="tips-input-dark" disabled={!editable('email')} type="email" value={form.email} onChange={e => up('email', e.target.value)} placeholder="proveedor@correo.com" />
              </div>
              <div className="tips-field">
                <div className="tips-field-label">WhatsApp (opcional)</div>
                <input className="tips-input-dark" disabled={!editable('whatsapp')} inputMode="tel" value={form.whatsapp} onChange={e => up('whatsapp', e.target.value)} placeholder="8 dígitos (sin 506)" />
              </div>
              <div className="tips-field">
                <div className="tips-field-label">Notificar pagos</div>
                <select className="tips-input-dark" disabled={!editable('notificar_pago')} value={form.notificar_pago} onChange={e => up('notificar_pago', e.target.value)}>
                  <option value="no">No</option>
                  <option value="email" disabled={!form.email.trim()}>Email</option>
                </select>
                {!form.email.trim() && (
                  <div style={{ fontSize: '0.68rem', color: 'var(--c-gris)', marginTop: 4 }}>
                    Cargá un email arriba para poder enviar el comprobante.
                  </div>
                )}
              </div>
            </div>
            <div className="cd-modal-actions">
              <button className="tips-btn-ghost" onClick={() => setShowModal(false)}>Cancelar</button>
              <button className="tips-btn-teal" onClick={handleSave} disabled={saving}>
                {saving ? 'Guardando…' : 'Guardar proveedor'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// (19-nov) Botones para reenviar un comprobante al proveedor: 💬 WhatsApp (si tiene número o el equipo comparte
// archivos) y 📷 PNG. `data` se arma recién al tocar (no en cada render).
function BotonesReenvio({ whatsapp, puedeCompartir, data, etiqueta }: {
  whatsapp: string | null | undefined
  puedeCompartir: boolean
  data: () => ComprobanteData | null
  etiqueta: string
}) {
  const link = { background: 'none', border: 'none', color: 'var(--c-teal)', cursor: 'pointer', fontSize: '0.62rem', padding: 0, textDecoration: 'underline' } as const
  return (
    <span style={{ display: 'inline-flex', gap: '0.6rem', alignItems: 'center' }}>
      {(whatsapp || puedeCompartir) && (
        <button style={link} title={`Reenviar ${etiqueta} por WhatsApp`} aria-label={`Reenviar ${etiqueta} por WhatsApp`}
          onClick={() => { const d = data(); if (d) void compartirComprobanteWhatsApp(d, whatsapp ?? '') }}>💬 WhatsApp</button>
      )}
      <button style={link} title={`Descargar ${etiqueta} (PNG)`} aria-label={`Descargar ${etiqueta} (PNG)`}
        onClick={() => { const d = data(); if (d) descargarComprobantePNG(d) }}>📷 PNG</button>
    </span>
  )
}

// Indicador de FOTO por pago. Con factura → FacturaVerify (📷 ampliable + verificado,
// reusa signedUrl). Sin factura → "⚠ falta factura" + "➕ Agregar foto": sube al bucket
// `documents`, enlaza el doc al movimiento (estado 'procesado') y corre la lectura —
// (7-dic) la Bandeja ya no muestra «Inventario pendiente»: el ingreso a stock vive en Compras e inventario.
// (13-nov, el dueño) Igual que la Bandeja: normaliza la foto; misma foto o misma clave FE → BLOQUEA (no se enlaza);
// (5-dic) si la lectura falla o no ve una factura, NO se crea el documento: se muestra el error y se ofrece «Reintentar»
// (misma foto, sin volver a subirla) o «Cargar a mano» (se enlaza sin lectura y avisa que no pasa sola a Inventario);
// factura parecida (proveedor + número + total) → avisa. (#149) Si la foto trae VARIAS facturas, enlaza solo la que
// corresponde al pago (total más parecido, o la primera) y avisa que las otras se cargan con «➕ Agregar factura».
// Nada va a la Bandeja como «nuevo» desde acá.
export function PagoFoto({ movement, doc, createdBy, onAdded, onRefresh }: {
  movement: CashMovement
  doc: DocumentRow | null
  createdBy: string
  onAdded: (doc: DocumentRow) => void
  onRefresh: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [err, setErr]   = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  // (5-dic) La foto ya subida cuya lectura no dio factura (falló o la IA no vio ninguna). NO se crea el documento solo:
  // se ofrece «Reintentar» (vuelve a leer la misma foto, sin subirla otra vez) o «Cargar a mano» (se enlaza sin lectura).
  const [sinLectura, setSinLectura] = useState<{ path: string; sha: string } | null>(null)

  // Con factura: el verificado ya muestra la foto (📷) y permite ampliarla. Si la carga dejó un aviso, se ve al lado.
  if (doc) return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <FacturaVerify movement={movement} doc={doc} compact onVerified={onRefresh} />
      {aviso && <span role="alert" style={{ color: 'var(--c-oro-texto)', fontSize: '0.66rem' }}>⚠ {aviso}</span>}
    </span>
  )

  // Lee la foto YA subida y, si trajo una factura, la revisa y la enlaza al pago. Sin factura leída → no crea nada.
  const leerYEnlazar = async (path: string, sha: string) => {
    const { documentos, fallo } = await extractImageDetalle(path)   // la IA lee la factura (productos → inventario)
    if (!documentos.length) {
      setSinLectura({ path, sha })
      setErr(msgSinLectura(fallo))
      return
    }
    setSinLectura(null)
    // (#149) Solo la factura del pago se revisa y se enlaza; las demás de la foto no se tocan (ni Bandeja).
    const ex: DocExtract = documentos[elegirParaPago(documentos, movement)]
    const [rev] = await revisarDocumentos([ex], { porClave: findDuplicateClave, parecida: findFacturaParecida })
    if (rev?.claveRepetida) { setErr(mensajeBloqueo('clave', rev.claveRepetida, 'caja')); return }
    const par = rev?.parecida ?? null
    const row = await createDocumentRow(path, sha, ex, createdBy, movement.id, 'procesado')
    const avisos: string[] = []
    if (documentos.length > 1) avisos.push(MSG_FOTO_VARIAS_PAGO(documentos.length))
    if (par) avisos.push(MSG_PARECIDA(fechaCortaCR(par.created_at), String(ex.numero_documento ?? '')).replace(' Si es otra factura, tocá «Es otra».', ' Revisá que no sea la misma.'))
    const clave = avisoClaveFE(ex)   // (5-dic) no bloquea: la foto ya quedó enlazada
    if (clave) avisos.push(clave)
    setAviso(avisos.length ? avisos.join(' ') : null)
    onAdded(row)
  }

  const correr = async (paso: () => Promise<void>) => {
    setBusy(true); setErr(null); setAviso(null)
    try { await paso() }
    catch (e2) { setErr(e2 instanceof Error ? e2.message : 'No se pudo agregar la foto') }
    finally { setBusy(false) }
  }

  const onPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setSinLectura(null)
    await correr(async () => {
      const { blob, filename } = await normalizeInvoiceImage(file)
      const dupFoto = await findDuplicate(await sha256File(blob), null)
      if (dupFoto) { setErr(mensajeBloqueo('foto', dupFoto, 'caja')); return }
      const { path, sha } = await uploadImage(blob, filename)
      await leerYEnlazar(path, sha)
    })
  }

  const reintentar = () => { if (sinLectura && !busy) void correr(() => leerYEnlazar(sinLectura.path, sinLectura.sha)) }

  // «Cargar a mano»: la cajera elige enlazar la foto sin lectura (lo de antes, ahora a propósito y con aviso).
  const cargarAMano = () => {
    if (!sinLectura || busy) return
    const { path, sha } = sinLectura
    void correr(async () => {
      const row = await createDocumentRow(path, sha, null, createdBy, movement.id, 'procesado')
      setSinLectura(null)
      setAviso('La foto quedó guardada sin lectura: los productos no pasan solos a Inventario.')
      onAdded(row)
    })
  }

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: '0.66rem' }}>
      <span style={{ color: 'var(--c-oro-texto)', fontWeight: 700 }}>⚠ falta factura</span>
      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--c-teal)', fontWeight: 700, cursor: busy ? 'wait' : 'pointer', textDecoration: 'underline' }}>
        {busy ? '⏳ subiendo…' : '➕ Agregar foto'}
        <input type="file" accept="image/*" capture="environment" hidden onChange={onPick} disabled={busy} />
      </label>
      {/* (13-nov, caso B) El bloqueo se ve al lado del botón, como alerta en su propia línea (en el celular no se pierde). */}
      {err && <span role="alert" style={{ color: 'var(--c-laca)', fontWeight: 700, flexBasis: '100%' }}><span aria-hidden="true">⚠ </span><span>{err}</span></span>}
      {sinLectura && !busy && (
        <span style={{ display: 'inline-flex', gap: 6, flexBasis: '100%' }}>
          <button type="button" className="tips-btn-ghost" style={{ padding: '1px 8px', fontSize: '0.66rem' }} onClick={reintentar}>Reintentar</button>
          <button type="button" className="tips-btn-ghost" style={{ padding: '1px 8px', fontSize: '0.66rem' }} onClick={cargarAMano}>Cargar a mano</button>
        </span>
      )}
    </span>
  )
}
