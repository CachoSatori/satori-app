// (E11) La ÚNICA confirmación antes de marcar pagado: a quién, cuántas facturas y cuánto. Si sale correo, lo dice acá.
// (r2) Queda a la vista mientras se marca, y si la base tenía otra cosa vuelve a preguntar con lo de ahora (se monta de nuevo).
import { useEffect, useRef, useState } from 'react'
import { Aviso, Boton } from '../../shared/ui/estandar'
import { fi, fd } from './cashUtils'
import type { EnvioPago } from './envioPagoProveedor'
import { ASENTAR, type PorPagar } from './resultadoPago'

interface Fila { id: string; fecha: string; ref: string; residual: number; usd: number }

export default function ConfirmarPago({ titulo, esPropinas, filas, envios, trabajando, ocupado, aviso, onConfirmar, onCancelar }: {
  titulo: string; esPropinas: boolean; filas: Fila[]; envios: EnvioPago[]
  trabajando: boolean   // se está marcando: no se cierra ni se vuelve a tocar
  ocupado: boolean      // la lista se está releyendo
  aviso: PorPagar['aviso']
  onConfirmar: () => void; onCancelar: () => void
}) {
  const crc = filas.reduce((s, f) => s + f.residual, 0)
  const usd = filas.reduce((s, f) => s + f.usd, 0)
  const total = [crc || !usd ? fi(crc) : '', usd ? fd(usd) : ''].filter(Boolean).join(' + ')
  const cosas = esPropinas ? (filas.length === 1 ? 'turno' : 'turnos') : (filas.length === 1 ? 'factura' : 'facturas')
  // El foco arranca en «Cancelar»: un Enter de más no paga. Y los botones tardan un instante en contestar: el segundo toque de un
  // doble toque era para lo que había antes ahí (R54). Mientras se marca, nada cambia de lugar.
  const cancelar = useRef<HTMLDivElement>(null)
  const [asentado, setAsentado] = useState(ASENTAR.ms === 0)
  useEffect(() => {
    cancelar.current?.querySelector('button')?.focus()
    const t = setTimeout(() => setAsentado(true), ASENTAR.ms)
    return () => clearTimeout(t)
  }, [])
  return (
    <div className="cd-modal-overlay">
      <div className="cd-modal est" role="dialog" aria-modal="true" aria-label="Confirmar pago" aria-busy={trabajando} style={{ maxWidth: 440 }}
        onKeyDown={e => { if (e.key === 'Escape' && !trabajando) onCancelar() }}>
        <div className="cd-modal-title">¿Marcar como pagado?</div>
        {aviso === 'cambio' && (
          <Aviso tipo="atencion" titulo="Cambió mientras confirmabas: no se pagó nada.">Esto es lo que hay ahora. Revisalo antes de pagar.</Aviso>
        )}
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
        {aviso === 'sin_leer' && !trabajando && (
          <Aviso tipo="error" titulo="No se pagó nada.">No hay señal o la base no contesta. Tampoco quedó guardado para después: volvé a intentarlo cuando vuelva.</Aviso>
        )}
        <p role="status" style={{ fontSize: '0.82rem', margin: '0.6rem 0 0', minHeight: '2.8em' }}>
          {trabajando ? 'Marcando el pago. Con mala señal puede tardar hasta un minuto.' : ''}
        </p>
        <div className="cd-modal-actions" style={{ marginTop: '0.75rem', justifyContent: 'space-between' }} ref={cancelar}>
          <Boton onClick={() => { if (asentado) onCancelar() }} disabled={trabajando}>Cancelar</Boton>
          <Boton variante="primario" onClick={onConfirmar} disabled={ocupado || !asentado} style={{ minWidth: '11rem' }}>
            {trabajando ? 'Marcando…' : ocupado ? 'Actualizando…' : 'Sí, marcar pagado'}
          </Boton>
        </div>
      </div>
    </div>
  )
}
