// Editar un proveedor que ya existe (Proveedores PR 5). Es el MISMO formulario que tenía Caja → Proveedores (✏): se movió
// acá para que lo usen Caja y el módulo /proveedores sin duplicarlo. El alta NO va por acá: va por <AltaProveedor>
// (proveedor_alta, mig 245). Los datos de pago los cambian owner y contador (D-3; la base lo hace cumplir, 245); para el
// resto se ven de solo lectura y no se mandan (paramsSegunRol).
import { useState } from 'react'
import type { Supplier } from '../../shared/types/database'
import { updateSupplier } from '../../shared/api/cash'
import { METODOS_PAGO_PROVEEDOR, CATEGORIAS_PROV } from '../cash/cashUtils'
import { formDe, type FormProveedor } from './formProveedor'
import { AVISO_SOLO_DUENO, campoProveedorEditable, paramsSegunRol, puedeCambiarDatosPago } from '../../shared/utils/proveedorDatosPago'

export default function EditarProveedor({ proveedor, rol, onCerrar, onGuardado, sinDatosPago = false }: {
  proveedor: Supplier
  rol: string | null | undefined
  /** D-7 (a): al cajero el módulo no le trae la cuenta ni el correo: los campos de destino no se dibujan (tampoco se mandan). */
  sinDatosPago?: boolean
  onCerrar: () => void
  onGuardado: () => void
}) {
  const [form, setForm] = useState<FormProveedor>(() => formDe(proveedor))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const esDueno = puedeCambiarDatosPago(rol)

  const up = (field: keyof FormProveedor, val: string) => setForm(prev => ({ ...prev, [field]: val }))
  const editable = (campo: keyof FormProveedor) => campoProveedorEditable(campo, rol, !form.id)

  const handleSave = async () => {
    if (!form.name.trim()) { setError('El nombre es obligatorio'); return }
    if (!form.id) return
    setSaving(true); setError(null)
    // Notificar=Email SOLO si hay email cargado (null-safe; nunca 'email' sin destinatario).
    const notificar_pago = form.email.trim() && form.notificar_pago === 'email' ? 'email' : 'no'
    try { await updateSupplier({ ...paramsSegunRol({ ...form, notificar_pago }, rol), id: form.id }); onGuardado() }
    catch (e) { setError(e instanceof Error ? e.message : 'Error') }
    finally { setSaving(false) }
  }

  return (
    <div className="cd-modal-overlay" onClick={onCerrar}>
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
          {!sinDatosPago && <div className="tips-field">
            <div className="tips-field-label">IBAN / Cuenta (opcional)</div>
            <input className="tips-input-dark" disabled={!editable('cuenta_iban')} value={form.cuenta_iban} onChange={e => up('cuenta_iban', e.target.value)} placeholder="CR00..." />
          </div>}
          <div className="tips-field cash-form-desc">
            <div className="tips-field-label">Contacto / Notas (opcional)</div>
            <input className="tips-input-dark" value={form.contact} onChange={e => up('contact', e.target.value)} placeholder="Teléfono, observaciones..." />
          </div>
          {/* mig 047 — notificación de pago al proveedor */}
          {!sinDatosPago && <>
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
          </>}
        </div>
        <div className="cd-modal-actions">
          <button className="tips-btn-ghost" onClick={onCerrar}>Cancelar</button>
          <button className="tips-btn-teal" onClick={handleSave} disabled={saving}>
            {saving ? 'Guardando…' : 'Guardar proveedor'}
          </button>
        </div>
      </div>
    </div>
  )
}
