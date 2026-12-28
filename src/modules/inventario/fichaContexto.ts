// Abrir la ficha del producto desde cualquier pantalla de compras y stock: quien la puede dibujar pone la función (ConFicha); el
// resto solo muestra el nombre. Sin función (otra pantalla, otro rol), el nombre es texto.
import { createContext } from 'react'
export const AbrirFicha = createContext<((id: string) => void) | null>(null)
