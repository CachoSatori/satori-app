// Aviso fijo en la Caja Diaria de hoy cuando ayer quedó sin caja (#730): NO cerrarla para esto (cerrada no se reabre) y
// avisar a la gerencia. No ofrece descartarla: entre mirar y borrar puede entrar un pago de otro aparato. Solo presentación.
import { diaConNombre } from '../../shared/utils/jornada'

export type EstadoCajaHoy = 'revisando' | 'vacia' | 'con_movimientos' | 'sin_saber'
interface Props {
  ayer: string
  estado: EstadoCajaHoy
  onRevisar: () => void
}

export default function AvisoAyerSinCaja({ ayer, estado, onRevisar }: Props) {
  return (
    <div className="cd-warn" role="alert" data-testid="ayer-sin-caja" style={{ margin: '0.75rem 0' }}>
      ⚠ El <strong>{diaConNombre(ayer)}</strong> quedó sin Caja Diaria, y no se puede abrir mientras la de hoy esté abierta.
      {' '}Si ayer no se trabajó, seguí normal. Si se trabajó: <strong>No cierres la caja de hoy para esto. Avisale a la gerencia.</strong>
      {estado === 'revisando' && <div style={{ marginTop: '0.4rem' }}>Revisando si la caja de hoy tiene movimientos…</div>}
      {estado === 'vacia' && (
        <div style={{ marginTop: '0.4rem' }}>
          La de hoy está vacía en este aparato y en el sistema. La gerencia puede usar «Descartar turno», después de confirmar que nadie cargó nada en otro aparato.
        </div>
      )}
      {estado === 'con_movimientos' && <div style={{ marginTop: '0.4rem' }}>La de hoy ya tiene movimientos: no la descartes.</div>}
      {estado === 'sin_saber' && (
        <div style={{ marginTop: '0.4rem' }}>
          No se pudo comprobar si la de hoy tiene movimientos: no la descartes. Revisá la conexión.
          <button type="button" className="cash-back-btn" style={{ display: 'block', marginTop: '0.5rem' }} onClick={onRevisar}>Reintentar</button>
        </div>
      )}
    </div>
  )
}
