// Una tabla de productos o tipos, en el celular (rediseño de usabilidad, dic-2026, PR 6): un renglón por fila, con el nombre y
// la cifra principal. Al tocarlo se ven las demás, cada una con el rótulo que tiene en la tabla de la compu.
import { useState, type ReactNode } from 'react'

export interface Dato { rotulo: string; valor: ReactNode }

export function ListaDatos({ etiqueta, children }: { etiqueta: string; children: ReactNode }) {
  return <ul className="vt-lista" aria-label={etiqueta}>{children}</ul>
}

export function FilaDatos({ nombre, sub, valor, rotulo, bajo, barra, datos = [], total = false, children, ...marcas }: {
  nombre: ReactNode
  sub?: ReactNode
  /** La cifra principal y su rótulo; `bajo` lo reemplaza a la vista (el rótulo queda para el lector de pantalla). */
  valor: ReactNode
  rotulo: string
  bajo?: ReactNode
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
      <span className="t">
        <b>{nombre}</b>
        {sub && <small>{sub}</small>}
        {barra !== undefined && <i className="vt-barrita" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.max(0, barra * 100))}%` }} /></i>}
      </span>
      <span className="v">
        {bajo && <span className="vt-solo-lector">{rotulo}</span>}
        <b>{valor}</b>
        <small>{bajo ?? rotulo}</small>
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
