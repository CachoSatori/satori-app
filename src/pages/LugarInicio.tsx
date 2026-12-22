/**
 * El lugar de «Para hacer hoy». Mientras el Inicio se lee, reserva los renglones de la última vez en este aparato
 * (`renglonesInicio.ts`), así lo de abajo no se corre; cuando terminó de leerse se ajusta UNA vez a lo que hay. Con más de 4,
 * quedan 4 a la vista (lo rojo va primero) y «Ver todo (N)» lo abre.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { MAX_RENGLONES } from './renglonesInicio'

export function LugarInicio({ titulo, cuantos, reserva, listo, children }: {
  titulo: string; cuantos: number
  /** Renglones de la última vez. */
  reserva: number
  /** El Inicio terminó de leerse. */
  listo: boolean
  children: ReactNode
}) {
  const caja = useRef<HTMLDivElement>(null)
  const contenido = useRef<HTMLDivElement>(null)
  const [sobra, setSobra] = useState(false)
  const [abierto, setAbierto] = useState(false)
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined' || !caja.current || !contenido.current) return
    const c = caja.current, d = contenido.current
    const o = new ResizeObserver(() => { if (!c.dataset.abierto) setSobra(d.scrollHeight > c.clientHeight + 1) })
    o.observe(d); o.observe(c)
    return () => o.disconnect()
  }, [])
  const ver = abierto ? 'Ver menos' : `Ver todo (${cuantos})`
  const justo = listo && cuantos <= MAX_RENGLONES   // entra entero: mide lo que mide
  const renglones = listo ? MAX_RENGLONES : Math.min(reserva, MAX_RENGLONES)
  return (
    <div ref={caja} className="inicio-lugar-hoy" data-abierto={abierto ? 'si' : undefined} data-justo={justo ? 'si' : undefined}
      data-renglones={renglones} style={{ '--renglones': renglones } as CSSProperties}>
      <div ref={contenido}>{children}</div>
      {sobra && !justo && (
        <button type="button" className="inicio-lugar-ver" aria-expanded={abierto} aria-label={`${ver}: ${titulo}`}
          onClick={() => setAbierto(a => !a)}>{ver}</button>
      )}
    </div>
  )
}
