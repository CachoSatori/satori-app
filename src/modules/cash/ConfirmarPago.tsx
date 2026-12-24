// (E11) La ÚNICA confirmación antes de marcar pagado: a quién, cuántas facturas y cuánto. Si sale correo, lo dice acá.
import { useEffect, useRef } from 'react'
import { Aviso, Boton } from '../../shared/ui/estandar'
import { fi, fd } from './cashUtils'
import type { EnvioPago } from './envioPagoProveedor'

interface Fila { id: string; fecha: string; ref: string; residual: number; usd: number }

export default function ConfirmarPago({ titulo, esPropinas, filas, envios, ocupado, cambio, quedan, onVerActual, onConfirmar, onCancelar }: {
  titulo: string; esPropinas: boolean; filas: Fila[]; envios: EnvioPago[]
  ocupado: boolean
  cambio: boolean      // lo que se mostró ya no es lo que hay (otro aparato pagó, editó o aplicó crédito)
  quedan: number       // cuántas de estas siguen pendientes
  onVerActual: () => void; onConfirmar: () => void; onCancelar: () => void
}) {
  const crc = filas.reduce((s, f) => s + f.residual, 0)
  const usd = filas.reduce((s, f) => s + f.usd, 0)
  const total = [crc || !usd ? fi(crc) : '', usd ? fd(usd) : ''].filter(Boolean).join(' + ')
  const cosas = esPropinas ? (filas.length === 1 ? 'turno' : 'turnos') : (filas.length === 1 ? 'factura' : 'facturas')
  // El foco arranca en «Cancelar»: un Enter de más no paga.
  const cancelar = useRef<HTMLDivElement>(null)
  useEffect(() => { cancelar.current?.querySelector('button')?.focus() }, [])
  return (
    <div className="cd-modal-overlay">
      <div className="cd-modal est" role="dialog" aria-modal="true" aria-label="Confirmar pago" style={{ maxWidth: 440 }}
        onKeyDown={e => { if (e.key === 'Escape') onCancelar() }}>
        <div className="cd-modal-title">¿Marcar como pagado?</div>
        <div style={{ fontSize: '1.05rem', fontWeight: 600, overflowWrap: 'anywhere' }}>{titulo}</div>
        <div style={{ color: 'var(--c-gris)', fontSize: '0.9rem' }}>{filas.length} {cosas}</div>
        <div style={{ fontSize: '1.7rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums', margin: '0.3rem 0 0.6rem' }}>{total}</div>
        <div style={{ maxHeight: 180, overflowY: 'auto', fontSize: '0.8rem' }}>
          {filas.map(f => (
            <div key={f.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', padding: '0.3rem 0', borderTop: '1px solid var(--c-linea)' }}>
              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{[f.fecha, f.ref].filter(Boolean).join(' · ') || '—'}</span>
              <span style={{ whiteSpace: 'nowrap' }}>{[f.residual || !f.usd ? fi(f.residual) : '', f.usd ? fd(f.usd) : ''].filter(Boolean).join(' + ')}</span>
            </div>
          ))}
        </div>
        {envios.map(e => (
          <p key={e.supplierId} style={{ fontSize: '0.82rem', margin: '0.6rem 0 0', overflowWrap: 'anywhere' }}>
            📧 Se enviará un comprobante a: {e.name} ({e.email}){e.ids.length > 1 ? ` · ${e.ids.length} facturas` : ''}
          </p>
        ))}
        {cambio && (quedan > 0
          ? <Aviso tipo="atencion" titulo="La lista cambió mientras confirmabas.">Mirá lo actual antes de pagar.</Aviso>
          : <Aviso tipo="atencion" titulo="Ya no está pendiente.">Se resolvió mientras confirmabas: no hay nada para pagar.</Aviso>)}
        <div className="cd-modal-actions" style={{ marginTop: '1.25rem', justifyContent: 'space-between' }} ref={cancelar}>
          <Boton onClick={onCancelar}>{cambio && !quedan ? 'Cerrar' : 'Cancelar'}</Boton>
          {!cambio ? <Boton variante="primario" onClick={onConfirmar} disabled={ocupado}>{ocupado ? 'Actualizando…' : 'Sí, marcar pagado'}</Boton>
            : quedan > 0 && <Boton variante="primario" onClick={onVerActual}>Ver lo actual</Boton>}
        </div>
      </div>
    </div>
  )
}
