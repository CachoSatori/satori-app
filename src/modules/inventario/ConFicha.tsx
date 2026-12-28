// Una pantalla con ficha de producto encima. La pantalla no se desmonta: queda escondida, con lo que se había filtrado, abierto o
// elegido, y al volver el foco cae donde estaba.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Compartido } from '../../shared/api/fichaProducto'
import { AbrirFicha, LecturasFicha } from './fichaContexto'

export default function ConFicha({ ficha, children }: { ficha: (id: string, volver: () => void) => ReactNode; children: ReactNode }) {
  const [id, setId] = useState<string | null>(null)
  const [compartido] = useState<Compartido>(() => new Map())
  const origen = useRef<HTMLElement | null>(null)
  const abrir = (x: string) => { origen.current = document.activeElement as HTMLElement | null; setId(x) }
  useEffect(() => {
    if (id !== null || !origen.current) return
    const o = origen.current
    origen.current = null
    if (!o.isConnected) return
    o.focus({ preventScroll: true })
    o.scrollIntoView?.({ block: 'center' })
  }, [id])
  return (
    <LecturasFicha.Provider value={compartido}><AbrirFicha.Provider value={abrir}>
      <div hidden={id !== null}>{children}</div>
      {id !== null && ficha(id, () => setId(null))}
    </AbrirFicha.Provider></LecturasFicha.Provider>
  )
}
