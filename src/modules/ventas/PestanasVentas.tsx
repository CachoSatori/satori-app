// La fila de pestañas de Ventas (rediseño de usabilidad, dic-2026, PR 3): una sola, que se desliza. La activa queda siempre
// a la vista y una flecha con desvanecido avisa que hay más de ese lado. Con el menú lateral a la vista (compu) no se
// muestra: ahí las pestañas están en el menú (`.shell-contenido .vt-pestanas-caja`, ventasNav.css).
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { idEntrada, ladosConMas, PANEL_ID } from './pestanas'
import type { Entrada, EntradaId } from './ventasTabs'

/**
 * Flechas izquierda/derecha (e Inicio/Fin) dentro de un `role="tablist"`: mueven el foco a la
 * pestaña vecina y la activan, como un clic. Solo teclado; no cambia qué abre cada pestaña.
 */
function moverConFlechas(e: KeyboardEvent<HTMLDivElement>) {
  const teclas = ['ArrowLeft', 'ArrowRight', 'Home', 'End']
  if (!teclas.includes(e.key)) return
  const tabs = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
  const actual = tabs.indexOf(document.activeElement as HTMLButtonElement)
  if (actual < 0 || tabs.length === 0) return
  e.preventDefault()
  const n = tabs.length
  const destino = e.key === 'Home' ? 0
    : e.key === 'End' ? n - 1
    : e.key === 'ArrowRight' ? (actual + 1) % n
    : (actual - 1 + n) % n
  tabs[destino].focus()
  tabs[destino].click()
}

export default function PestanasVentas({ entradas, activa, onElegir }: {
  entradas: Entrada[]; activa: EntradaId | undefined; onElegir: (e: Entrada) => void
}) {
  const fila = useRef<HTMLDivElement>(null)
  const [mas, setMas] = useState({ izq: false, der: false })
  const medir = useCallback(() => {
    if (!fila.current) return
    const m = ladosConMas(fila.current)
    setMas(a => (a.izq === m.izq && a.der === m.der ? a : m))
  }, [])

  // La activa, al medio. Se mueve solo la fila (no `scrollIntoView`, que también movería la página). Otra vez cuando
  // llegan las letras (cambian el ancho de los botones) y al girar el celular.
  useEffect(() => {
    let vivo = true
    const centrar = () => {
      const f = fila.current
      const b = f?.querySelector<HTMLElement>('[aria-selected="true"]')
      if (!vivo || !f) return
      if (b) f.scrollLeft = b.offsetLeft - (f.clientWidth - b.offsetWidth) / 2
      medir()
    }
    centrar()
    document.fonts?.ready.then(centrar, () => {})
    window.addEventListener('resize', centrar)
    return () => { vivo = false; window.removeEventListener('resize', centrar) }
  }, [activa, entradas.length, medir])

  return (
    <div className="vt-pestanas-caja">
      <div ref={fila} className="vt-pestanas" role="tablist" aria-label="Vistas de Ventas" onKeyDown={moverConFlechas} onScroll={medir}>
        {entradas.map(e => {
          const es = e.id === activa
          return (
            <button
              type="button"
              role="tab"
              aria-selected={es}
              aria-controls={PANEL_ID}
              id={idEntrada(e.id)}
              tabIndex={es ? 0 : -1}
              key={e.id}
              className="vt-pestana"
              onClick={() => { if (!es) onElegir(e) }}
            >
              {e.label}
            </button>
          )
        })}
      </div>
      {mas.izq && <span className="vt-pestanas-mas izq" data-mas="izq" aria-hidden="true">‹</span>}
      {mas.der && <span className="vt-pestanas-mas der" data-mas="der" aria-hidden="true">›</span>}
    </div>
  )
}
