// Después de poner un 0 se vuelve a la lista, y donde estaba «No hay (0)» queda otro botón (en el celular, «Cerrar a medias»). Quien siga
// tocando en ese punto no contesta ni cierra nada: esos toques no cuentan hasta tocar en otro lado o parar un momento.
import { useCallback, useEffect, useRef } from 'react'

/** ms sin tocar ahí para que el punto vuelva a valer. Cada toque que no cuenta vuelve a empezar la espera. */
export const PAUSA_PUNTO = 1500
const CERCA = 64

export function useMismoPunto(): () => void {
  const ultimo = useRef({ x: 0, y: 0 })
  const quieto = useRef<{ x: number; y: number; en: number } | null>(null)
  useEffect(() => {
    const alTocar = (e: MouseEvent) => {
      if (e.clientX === 0 && e.clientY === 0) return      // teclado o lector de pantalla: no hay un punto
      const q = quieto.current, en = performance.now()
      if (q && en - q.en < PAUSA_PUNTO && Math.hypot(e.clientX - q.x, e.clientY - q.y) <= CERCA) { q.en = en; e.preventDefault(); e.stopPropagation(); return }
      quieto.current = null
      ultimo.current = { x: e.clientX, y: e.clientY }
    }
    window.addEventListener('click', alTocar, true)
    return () => window.removeEventListener('click', alTocar, true)
  }, [])
  /** El toque que se acaba de dar puso un 0. */
  return useCallback(() => { if (ultimo.current.x || ultimo.current.y) quieto.current = { ...ultimo.current, en: performance.now() } }, [])
}
