// Una tabla de productos o tipos, en el celular (rediseño de usabilidad, dic-2026, PR 6): un renglón por fila, con el nombre y
// la cifra principal. Al tocarlo se ven las demás, cada una con el rótulo que tiene en la tabla de la compu.
import { useState, type ReactNode } from 'react'

export interface Dato { rotulo: string; valor: ReactNode }

export function ListaDatos({ etiqueta, columna, children }: {
  etiqueta: string
  /** Cómo se llama la columna del nombre en la tabla de la compu (no se ve; la usa «cifras en pantalla»). */
  columna?: string
  children: ReactNode
}) {
  return <ul className="vt-lista" aria-label={etiqueta} data-columna={columna}>{children}</ul>
}

export function FilaDatos({ puesto, nombre, sub, corto, valor, pie, rotulo, cambio, barra, datos = [], total = false, children, ...marcas }: {
  /** El lugar en un ranking. */
  puesto?: number
  nombre: ReactNode
  /** Lo que acompaña al nombre (lo mismo que en la primera celda de la tabla). */
  sub?: ReactNode
  /** Un adelanto de `datos`, para no tener que abrir: siempre repite cifras que están adentro con su rótulo entero. */
  corto?: ReactNode
  /** La cifra principal, lo que la acompaña en su celda, y su rótulo (sin rótulo si la tabla no lleva encabezado). */
  valor: ReactNode
  pie?: ReactNode
  rotulo?: string
  /** Otra cifra a la vista que en la tabla va en su propia columna, sin encabezado («Suben y bajan»). */
  cambio?: ReactNode
  /** Parte del total, de 0 a 1. */
  barra?: number
  datos?: Dato[]
  total?: boolean
  /** Más renglones adentro (familias, productos). */
  children?: ReactNode
} & { [k: `data-${string}`]: string | undefined }) {
  const [abierta, setAbierta] = useState(false)
  const hayMas = datos.length > 0 || !!children
  const cara = (
    <>
      {puesto !== undefined && <span className="n">{puesto}</span>}
      <span className="t">
        <b>{nombre}</b>
        {sub && <small className="sub">{sub}</small>}
        {cambio && <small className="cambio">{cambio}</small>}
        {corto && <small className="corto">{corto}</small>}
        {barra !== undefined && <i className="vt-barrita" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.max(0, barra * 100))}%` }} /></i>}
      </span>
      <span className="v">
        <b>{valor}</b>
        {pie && <small className="pie">{pie}</small>}
        {rotulo && <small className="rotulo">{rotulo}</small>}
      </span>
    </>
  )
  return (
    <li className={total ? 'total' : undefined} {...marcas}>
      {hayMas
        ? <button type="button" aria-expanded={abierta} onClick={() => setAbierta(a => !a)}>{cara}<i className="vt-seccion-flecha" aria-hidden="true" /></button>
        : <div className="quieto">{cara}</div>}
      {hayMas && abierta && (
        <div className="vt-lista-mas">
          {datos.length > 0 && <dl>{datos.map(d => <div key={d.rotulo}><dt>{d.rotulo}</dt><dd>{d.valor}</dd></div>)}</dl>}
          {children}
        </div>
      )}
    </li>
  )
}
