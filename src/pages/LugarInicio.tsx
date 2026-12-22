/**
 * E5: el lugar fijo de «Para hacer hoy». Mide lo mismo desde el primer dibujo (index.css: 4 renglones, lo rojo va primero),
 * así lo de abajo no se corre cuando llegan los pendientes. Si hay más, «Ver todo (N)» lo abre.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'

export function LugarInicio({ titulo, cuantos, children }: { titulo: string; cuantos: number; children: ReactNode }) {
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
  return (
    <div ref={caja} className="inicio-lugar-hoy" data-abierto={abierto ? 'si' : undefined}>
      <div ref={contenido}>{children}</div>
      {sobra && (
        <button type="button" className="inicio-lugar-ver" aria-expanded={abierto} aria-label={`${ver}: ${titulo}`}
          onClick={() => setAbierto(a => !a)}>{ver}</button>
      )}
    </div>
  )
}
