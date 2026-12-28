// Abrir la ficha del producto desde cualquier pantalla de compras y stock: quien la puede dibujar pone la función (ConFicha); el
// resto solo muestra el nombre. Sin función (otra pantalla, otro rol), el nombre es texto.
import { createContext } from 'react'
import type { Compartido } from '../../shared/api/fichaProducto'
export const AbrirFicha = createContext<((id: string) => void) | null>(null)
/** Lecturas que comparten las fichas abiertas desde la misma pantalla. */
export const LecturasFicha = createContext<Compartido | null>(null)
