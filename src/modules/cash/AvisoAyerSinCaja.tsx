// Aviso fijo en la Caja Diaria de hoy cuando ayer quedó sin caja (ronda 2 del #730): dice cómo salir. Vacía → descartarla
// y abrir la de ayer. Con movimientos → gerencia, y NO cerrarla para esto (cerrada no se reabre). Solo presentación.
import { diaConNombre } from '../../shared/utils/jornada'
import { fechaCorta } from './fechaPendiente'

export type EstadoCajaHoy = 'revisando' | 'vacia' | 'con_movimientos' | 'sin_saber'
interface Props {
  ayer: string
  estado: EstadoCajaHoy
  ocupado: boolean
  onDescartar: () => void
  onRevisar: () => void
}

export default function AvisoAyerSinCaja({ ayer, estado, ocupado, onDescartar, onRevisar }: Props) {
  const a = fechaCorta(ayer)
  return (
    <div className="cd-warn" role="alert" data-testid="ayer-sin-caja" style={{ margin: '0.75rem 0' }}>
      ⚠ El <strong>{diaConNombre(ayer)}</strong> quedó sin Caja Diaria, y no se puede abrir mientras la de hoy esté abierta.
      {' '}Si ayer no se trabajó, seguí normal. Si se trabajó:
      <div style={{ marginTop: '0.4rem' }}>
        {estado === 'revisando' && 'Revisando si la caja de hoy tiene movimientos…'}
        {estado === 'vacia' && (
          <>
            La de hoy está vacía: descartala, abrí la del {a} y después volvé a abrir la de hoy.
            <button type="button" className="cash-back-btn" style={{ display: 'block', marginTop: '0.5rem' }} disabled={ocupado} onClick={onDescartar}>
              {ocupado ? 'Descartando…' : `↩ Descartar turno y abrir la del ${a}`}
            </button>
          </>
        )}
        {estado === 'con_movimientos' && <>La de hoy ya tiene movimientos: avisale a la gerencia. <strong>No cierres ni descartes la de hoy</strong> para abrir la del {a}.</>}
        {estado === 'sin_saber' && (
          <>
            No se pudo comprobar si la de hoy tiene movimientos. <strong>No la cierres ni la descartes</strong>: revisá la conexión y reintentá, o avisale a la gerencia.
            <button type="button" className="cash-back-btn" style={{ display: 'block', marginTop: '0.5rem' }} onClick={onRevisar}>Reintentar</button>
          </>
        )}
      </div>
    </div>
  )
}
