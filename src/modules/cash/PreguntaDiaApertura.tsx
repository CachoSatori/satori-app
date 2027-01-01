// «¿De qué día es la caja?» (incidente del 31-dic). Sale cuando ayer quedó sin Caja Diaria. Solo presentación: el orden
// y qué días se pueden abrir vienen de diaApertura.ts.
import { diaConNombre, type RelojCaja } from '../../shared/utils/jornada'
import { fechaCorta } from './fechaPendiente'
import type { DiasApertura } from './diaApertura'

interface Props {
  reloj: RelojCaja
  dias: DiasApertura
  /** No se pudo leer si ayer tiene el cierre completo: se dice, y lo decide la base al abrir. */
  cierresSinLeer: boolean
  onElegir: (fecha: string) => void
}

export default function PreguntaDiaApertura({ reloj, dias, cierresSinLeer, onElegir }: Props) {
  return (
    <div role="group" aria-labelledby="pregunta-dia-titulo" data-testid="pregunta-dia-apertura">
      <div id="pregunta-dia-titulo" style={{ fontFamily: 'var(--font-serif)', fontSize: '1.2rem', fontWeight: 700, lineHeight: 1.35, color: 'var(--c-laca)' }}>
        El {diaConNombre(reloj.ayer)} quedó sin Caja Diaria. ¿Cuál vas a abrir?
      </div>
      <div style={{ fontSize: '0.86rem', margin: '0.4rem 0 0.9rem', lineHeight: 1.45 }}>
        {reloj.madrugada
          ? 'Ya pasó la medianoche: si todavía estás cerrando la noche, es la de ayer.'
          : `Si ayer se trabajó, abrí primero la del ${fechaCorta(reloj.ayer)}: sin ella no se puede hacer ese Cierre del día.`}
      </div>
      <div style={{ display: 'grid', gap: '0.75rem' }}>
        {dias.abribles.map(f => (
          <button key={f} type="button" onClick={() => onElegir(f)}
            style={{ minHeight: 76, width: '100%', padding: '0.9rem 1rem', textAlign: 'left', cursor: 'pointer', borderRadius: 6, border: '2px solid var(--c-tinta)', background: 'var(--c-panel)', color: 'var(--c-tinta)', font: 'inherit', fontSize: '1.15rem', fontWeight: 700, lineHeight: 1.3 }}>
            {f === reloj.ayer ? `La del ${diaConNombre(f)}` : `La de hoy, ${diaConNombre(f)}`}
            <span style={{ display: 'block', fontSize: '0.8rem', fontWeight: 400, marginTop: 2 }}>
              {f === reloj.ayer ? 'Ayer: lo que cargues cuenta para ese día' : 'Para empezar el día de hoy'}
            </span>
          </button>
        ))}
      </div>
      {dias.cajaDeHoy && (
        <div style={{ fontSize: '0.8rem', marginTop: '0.75rem', color: 'var(--c-gris)' }}>La de hoy, {diaConNombre(reloj.hoy)}, ya se abrió y está cerrada.</div>
      )}
      {cierresSinLeer && (
        <div style={{ fontSize: '0.8rem', marginTop: '0.75rem', color: 'var(--c-gris)' }}>No se pudo leer si ayer ya tiene el cierre completo: se revisa al confirmar.</div>
      )}
    </div>
  )
}
