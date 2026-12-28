import { Aviso } from '../../shared/ui/estandar'
import { colones, compararMinimo, fechaTxt } from './logica'
import type { Minimo } from './tipos'

/** El mínimo del puesto con los tres divisores. Avisa, no bloquea. */
export default function ComparaMinimo({ minimo, porHora, fijo, alCargar }: { minimo: Minimo | null; porHora: number | null; fijo: number | null; alCargar?: boolean }) {
  if (!minimo) return <p className="est-nota">Todavía no está cargado el salario mínimo de este puesto: no se puede comparar.</p>
  const c = compararMinimo(minimo, porHora, fijo), debajo = c.filas.filter(f => f.debajo)
  return (
    <div className="per-minimo">
      {debajo.length > 0 && <Aviso tipo="atencion" titulo="Queda por debajo del mínimo:">{debajo.map(f => f.txt).join('; ')}.{alCargar && ' Se puede guardar igual.'}</Aviso>}
      <span className="est-etq">Mínimo del puesto</span>
      <ul>{c.filas.map(f => <li key={f.txt} data-debajo={f.debajo || undefined}><span>{f.txt}</span><b>{colones(f.minimo)}</b></li>)}</ul>
      <p className="est-nota">{minimo.decreto}, desde el {fechaTxt(minimo.desde)}. {c.nota}</p>
    </div>
  )
}
