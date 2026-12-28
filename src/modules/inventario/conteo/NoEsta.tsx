// «No está en este lugar» saca el producto del lugar al cerrar: se usa poco y cuesta caro. Pide un segundo toque en OTRO punto de la
// pantalla: la pregunta sale en la mitad contraria a la del dedo, con el producto y el lugar escritos. Tocar afuera no contesta nada.
import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { ProductoConteo } from './conteoLogica'

/** Montarlo con `key` del producto: si el producto cambia con la pregunta abierta, la pregunta se va con él. */
export function NoEsta({ p, lugar, puesto, disabled, className, testid, etiqueta, onAbrir, onSi }: {
  p: ProductoConteo; lugar: string; puesto: boolean; disabled?: boolean; className: string; testid: string; etiqueta?: string; onAbrir?: () => void; onSi: () => void
}) {
  const [abierta, setAbierta] = useState<'arriba' | 'abajo' | null>(null)
  return (
    <>
      <button type="button" className={className} aria-pressed={puesto} aria-label={etiqueta} data-testid={testid} disabled={disabled}
        onClick={e => { if (puesto) return; onAbrir?.(); setAbierta(e.clientY > window.innerHeight / 2 ? 'arriba' : 'abajo') }}>No está en este lugar</button>
      {abierta && createPortal(
        <div className={`cnt-sacar-fondo ${abierta} est`}>
          <div className="cnt-sacar" role="dialog" aria-modal="true" aria-label="No está en este lugar" data-testid="confirmar-no-esta">
            <p>¿Sacar <strong>{p.nombre}</strong> de <strong>{lugar}</strong>?</p>
            <div className="cnt-pie">
              <button type="button" className="cnt-accion" onClick={() => setAbierta(null)}>No</button>
              <button type="button" className="cnt-accion peligro" onClick={() => { setAbierta(null); onSi() }}>Sí, no está acá</button>
            </div>
          </div>
        </div>, document.body)}
    </>
  )
}
