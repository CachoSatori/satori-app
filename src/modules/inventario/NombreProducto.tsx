// El nombre de un producto: se toca y abre su ficha. Donde no hay ficha para abrir, es texto.
import { useContext } from 'react'
import { AbrirFicha } from './fichaContexto'
import './ficha.css'

export default function NombreProducto({ id, nombre }: { id: string | null | undefined; nombre: string }) {
  const abrir = useContext(AbrirFicha)
  if (!abrir || !id) return <>{nombre}</>
  // el renglón de atrás puede tener su propio toque (la línea de una factura): este no lo dispara
  return <button type="button" className="ficha-enlace" title="Ver la ficha del producto" onClick={e => { e.stopPropagation(); abrir(id) }}>{nombre}</button>
}
