import { renglones, type ItemAlergenos } from './alergenosLogica'

/** Los alérgenos conocidos, con el aviso de siempre. La única forma de mostrarlos: ninguna pantalla arma su propio texto. */
export default function LoQueLleva({ x }: { x: Pick<ItemAlergenos, 'lleva' | 'nombran'> | null | undefined }) {
  return <div data-testid="alergenos" style={{ fontSize: '0.82rem', lineHeight: 1.45 }}>{renglones(x).map(t => <div key={t}>{t}</div>)}</div>
}
