// Hoja que sube desde abajo en el teléfono y se abre al costado en la compu. Escape o tocar afuera la cierra.
import { useEffect, useRef, type ReactNode } from 'react'

export default function Hoja({ titulo, onCerrar, children, pie }: { titulo: string; onCerrar: () => void; children: ReactNode; pie?: ReactNode }) {
  const caja = useRef<HTMLDivElement>(null)
  const cerrar = useRef(onCerrar)
  useEffect(() => { cerrar.current = onCerrar })
  useEffect(() => {
    const antes = document.activeElement as HTMLElement | null
    caja.current?.focus()
    const f = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { cerrar.current(); return }
      if (e.key !== 'Tab' || !caja.current) return
      // El foco no sale de la hoja: del último pasa al primero, y al revés
      const xs = [...caja.current.querySelectorAll<HTMLElement>('button, input, select, a[href]')].filter(x => !(x as HTMLButtonElement).disabled)
      const act = document.activeElement as HTMLElement, adentro = xs.includes(act), borde = e.shiftKey ? xs[0] : xs[xs.length - 1]
      if (xs.length > 0 && (!adentro || act === borde)) { e.preventDefault(); (e.shiftKey ? xs[xs.length - 1] : xs[0]).focus() }
    }
    window.addEventListener('keydown', f)
    return () => { window.removeEventListener('keydown', f); antes?.focus?.({ preventScroll: true }) }
  }, [])
  return (
    <div className="hor-fondo" onClick={e => { if (e.target === e.currentTarget) onCerrar() }}>
      <div className="hor-hoja" role="dialog" aria-modal="true" aria-label={titulo} tabIndex={-1} ref={caja}>
        <div className="hor-hoja-cab"><h2 className="est-titulo-bloque">{titulo}</h2><button type="button" className="hor-x" aria-label="Cerrar" onClick={onCerrar}>✕</button></div>
        <div className="hor-hoja-cuerpo">{children}</div>
        {pie && <div className="hor-hoja-pie">{pie}</div>}
      </div>
    </div>
  )
}
