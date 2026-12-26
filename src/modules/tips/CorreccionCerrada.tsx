// Historial → «✏ Editar» de un turno cuyo día de caja ya cerró: cuánto se pagó, cuánto corresponde, motivo y qué pasó con la plata.
import { formatCRC } from '../../shared/utils/tipCalculations'
import type { Eleccion } from '../../shared/api/propinaCorreccion'
import type { Revision } from './correccionTurno'

const GOLD = 'var(--c-oro-texto)', BORDER = 'var(--c-linea)'

export default function CorreccionCerrada({ r, motivo, onMotivo, onElegir, confirmado, onConfirmar, deshabilitado }: {
  r: Revision
  motivo: string
  onMotivo: (t: string) => void
  onElegir: (e: Eleccion) => void
  confirmado: boolean
  onConfirmar: (si: boolean) => void
  deshabilitado: boolean
}) {
  if (!r.cerrado) return r.enCaja ? <p data-testid="correccion-en-caja" style={{ margin: '0.75rem 0 0', fontSize: '0.8rem' }}>{r.enCaja}</p> : null
  return (
    <section aria-label="La caja de ese día ya cerró" data-testid="correccion-cerrada"
      style={{ marginTop: '0.9rem', padding: '0.75rem', borderLeft: `3px solid ${GOLD}`, background: 'var(--c-oro-fondo)', fontSize: '0.84rem', lineHeight: 1.45 }}>
      <p style={{ margin: 0 }}>
        <strong>La caja de ese día ya cerró.</strong>{' '}
        {r.porResolver !== 0
          ? <>Se pagó {formatCRC(r.pagado - r.porResolver)} y hay un ajuste de {formatCRC(Math.abs(r.porResolver))} pendiente en Caja.</>
          : r.yaDistinto
          ? <>Se pagó {formatCRC(r.pagado)} y corresponde {formatCRC(r.corresponde)}; esta corrección no lo cambia.</>
          : r.diferencia === 0
          ? <>Se pagó {formatCRC(r.pagado)}. No hay diferencia de plata.</>
          : <>Se pagó {formatCRC(r.pagado)}; con este cambio corresponde {formatCRC(r.corresponde)}. Diferencia: <strong>{r.diferencia > 0 ? '+' : '−'}{formatCRC(Math.abs(r.diferencia))}</strong>.</>}
      </p>
      {r.opciones.length > 0 && (
        <fieldset disabled={deshabilitado} style={{ border: 'none', margin: '0.6rem 0 0', padding: 0 }}>
          <legend style={{ fontWeight: 700, padding: 0 }}>{r.diferencia > 0 ? '¿Cómo recibe el equipo la diferencia?' : '¿Qué pasó con lo que se pagó de más?'}</legend>
          {r.opciones.map(o => (
            <label key={o.id} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', minHeight: 40, cursor: 'pointer' }}>
              <input type="radio" name="correccion-plata" checked={r.eleccion === o.id} onChange={() => onElegir(o.id)} style={{ width: 18, height: 18, flexShrink: 0 }} />
              {o.texto}
            </label>
          ))}
        </fieldset>
      )}
      {r.pideMonto && (
        <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', minHeight: 40, cursor: 'pointer' }}>
          <input type="checkbox" checked={confirmado} disabled={deshabilitado} onChange={e => onConfirmar(e.target.checked)} style={{ width: 18, height: 18, flexShrink: 0 }} />
          <span>Sí, el electrónico correcto es <strong>{formatCRC(r.corresponde)}</strong></span>
        </label>
      )}
      <label style={{ display: 'block', marginTop: '0.5rem' }}>
        <span style={{ fontWeight: 700 }}>Motivo</span>
        <textarea value={motivo} maxLength={500} rows={2} disabled={deshabilitado} onChange={e => onMotivo(e.target.value)} placeholder="Por ejemplo: faltó cargar una propina de tarjeta"
          style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 4, padding: '0.5rem', font: 'inherit', color: 'inherit', background: 'var(--c-fondo)', border: `1px solid ${BORDER}`, borderRadius: 3 }} />
      </label>
      {r.enCaja && <p data-testid="correccion-en-caja" style={{ margin: '0.6rem 0 0', fontWeight: 700 }}>{r.enCaja}</p>}
    </section>
  )
}
