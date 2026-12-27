// Hoja que sube desde abajo en el teléfono y se abre al costado en la compu. Escape o tocar afuera la cierra.
import { useEffect, useRef, type ReactNode } from 'react'

export default function Hoja({ titulo, onCerrar, children, pie }: { titulo: string; onCerrar: () => void; children: ReactNode; pie?: ReactNode }) {
  const caja = useRef<HTMLDivElement>(null)
  const cerrar = useRef(onCerrar)
  useEffect(() => { cerrar.current = onCerrar })
  useEffect(() => {
    const antes = document.activeElement as HTMLElement | null
    caja.current?.focus()
    const f = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrar.current() }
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
