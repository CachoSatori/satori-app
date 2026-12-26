// Ventas · En vivo (rediseño de usabilidad, dic-2026, PR 7) · el cambio contra una referencia.
import { variacionPct } from './ventasEnVivoTypes'

/** ▲/▼ + porcentaje. La flecha es la codificación secundaria: el color nunca va solo. */
export default function Delta({ actual, referencia }: { actual: number | null; referencia: number }) {
  // Sin nada propio que comparar no hay delta: un −100 % no dice nada útil.
  if (actual === null) return <span className="apos-delta is-nulo">—</span>
  const pct = variacionPct(actual, referencia)
  if (pct == null) return <span className="apos-delta is-nulo">sin referencia</span>
  return (
    <span className={`apos-delta ${pct >= 0 ? 'is-arriba' : 'is-abajo'}`}>
      {pct >= 0 ? '▲' : '▼'} {Math.abs(pct).toFixed(1)}%
    </span>
  )
}
