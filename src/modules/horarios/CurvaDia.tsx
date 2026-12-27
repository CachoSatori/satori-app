// La venta por hora de ese día de la semana, como apoyo: barras y el pico en PORCENTAJE (la base nunca manda colones).
import { picoDe } from './logica'

const HORAS = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]
export default function CurvaDia({ horas, corta }: { horas?: Record<string, number>; corta?: boolean }) {
  const pico = picoDe(horas)
  if (!horas || !pico) return null
  const max = Math.max(...Object.values(horas), 1)
  const texto = `${pico.desde}–${pico.desde + 3} h: ${pico.pct} %`
  return (
    <span className="hor-curva" role="img" aria-label={`Venta por hora, últimas 8 semanas. Pico de ${pico.desde} a ${pico.desde + 3} h: ${pico.pct} % de la venta del día`}>
      <svg viewBox={`0 0 ${HORAS.length * 6} 20`} width={HORAS.length * 6} height="20" aria-hidden>
        {HORAS.map((h, i) => { const a = Math.max(1, (18 * (horas[h] ?? 0)) / max); return <rect key={h} x={i * 6} y={20 - a} width="4.5" height={a} className={h >= pico.desde && h < pico.desde + 3 ? 'pico' : ''} /> })}
      </svg>
      <span className="hor-curva-txt">{corta ? `${pico.pct} %` : `venta ${texto}`}</span>
    </span>
  )
}
