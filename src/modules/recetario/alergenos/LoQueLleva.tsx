import { renglones, type Conocidos } from './alergenosLogica'

/** Los alérgenos conocidos, con el aviso de siempre. La única forma de mostrarlos: ninguna pantalla arma su propio texto. */
export default function LoQueLleva({ x, pie }: { x: Conocidos | null | undefined; pie?: string }) {
  return <div data-testid="alergenos" style={{ fontSize: '0.82rem', lineHeight: 1.45 }}>{renglones(x, pie).map(t => <div key={t}>{t}</div>)}</div>
}
