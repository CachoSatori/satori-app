// Cajón de Ventas: desde abajo en el celular, en el centro en la compu. Va al final del documento (portal) para quedar
// por encima de la barra inferior. Mismo manejo de teclado que la hoja «Más» de AppShell: el foco entra y no sale,
// Escape cierra y al cerrar vuelve a donde estaba.
import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Boton } from '../../shared/ui/estandar'

export default function HojaVentas({ titulo, ancha = false, onCerrar, children }: {
  titulo: string
  /** En la compu, más ancha: para fichas con tablas. */
  ancha?: boolean
  onCerrar: () => void
  children: ReactNode
}) {
  const hoja = useRef<HTMLDivElement>(null)
  const cerrar = useRef(onCerrar)
  useEffect(() => { cerrar.current = onCerrar }, [onCerrar])
  useEffect(() => {
    const antes = document.activeElement
    hoja.current?.focus()
    const alTeclear = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { cerrar.current(); return }
      if (e.key !== 'Tab' || !hoja.current) return
      const enfocables = [...hoja.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled])')]
      if (enfocables.length === 0) return
      const primero = enfocables[0], ultimo = enfocables[enfocables.length - 1], actual = document.activeElement
      const adentro = enfocables.includes(actual as HTMLElement)
      if (e.shiftKey ? actual === primero || !adentro : actual === ultimo) {
        e.preventDefault()
        ;(e.shiftKey ? ultimo : primero).focus()
      }
    }
    document.addEventListener('keydown', alTeclear)
    return () => {
      document.removeEventListener('keydown', alTeclear)
      if (antes instanceof HTMLElement) antes.focus()
    }
  }, [])
  return createPortal(
    <div className="est vt-velo" onClick={e => { if (e.target === e.currentTarget) onCerrar() }}>
      <div ref={hoja} className={`vt-hoja${ancha ? ' ancha' : ''}`} role="dialog" aria-modal="true" aria-label={titulo} tabIndex={-1}>
        <h2 className="est-titulo-bloque">{titulo}</h2>
        {children}
        <div className="vt-hoja-pie"><Boton variante="primario" ancho onClick={onCerrar}>Listo</Boton></div>
      </div>
    </div>,
    document.body,
  )
}
