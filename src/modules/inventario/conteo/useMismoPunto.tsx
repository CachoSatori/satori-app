// Lo que aparece debajo del dedo no se contesta ni se confirma con toques que eran para otra cosa. Dos casos:
//   · después de poner un 0 se vuelve a la lista, y donde estaba «No hay (0)» queda otro botón (en el celular, «Cerrar a medias»);
//   · al abrirse la confirmación, «Sí, cerrar» queda donde estaba «Cerrar».
// Los toques en ese punto no cuentan hasta tocar en otro lado o parar un momento, y la pantalla lo dice. Tras un 0 hay además un tope: el
// botón de abajo solo abre la confirmación, así que no hace falta frenar a quien lo quiere tocar. La confirmación no tiene tope: ahí se cierra.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'

/** ms sin tocar ahí para que el punto vuelva a valer. Cada toque que no cuenta vuelve a empezar la espera… */
export const PAUSA_PUNTO = 1500
/** …pero, tras un 0, nunca más que esto desde el 0. */
export const TOPE_PUNTO = 3000
const CERCA = 64

export interface MismoPunto {
  /** El toque que se acaba de dar puso un 0. */
  trasCero: () => void
  /** Se abrió la confirmación: donde se tocó recién no se confirma sin una pausa. */
  alConfirmar: () => void
}

export function useMismoPunto(): MismoPunto & { espera: ReactNode } {
  const ultimo = useRef({ x: 0, y: 0 })
  const quieto = useRef<{ x: number; y: number; en: number; hasta: number } | null>(null)
  const [donde, setDonde] = useState<{ x: number; y: number } | null>(null)
  useEffect(() => {
    let reloj = 0
    const alTocar = (e: MouseEvent) => {
      if (e.clientX === 0 && e.clientY === 0) return      // teclado o lector de pantalla: no hay un punto
      const q = quieto.current, en = performance.now()
      ultimo.current = { x: e.clientX, y: e.clientY }
      window.clearTimeout(reloj)
      if (q && en < Math.min(q.en + PAUSA_PUNTO, q.hasta) && Math.hypot(e.clientX - q.x, e.clientY - q.y) <= CERCA) {
        q.en = en
        e.preventDefault(); e.stopPropagation()
        setDonde({ x: q.x, y: q.y })
        reloj = window.setTimeout(() => setDonde(null), Math.min(PAUSA_PUNTO, q.hasta - en))      // se va cuando el punto vuelve a valer
        return
      }
      quieto.current = null
      setDonde(null)
    }
    window.addEventListener('click', alTocar, true)
    return () => { window.removeEventListener('click', alTocar, true); window.clearTimeout(reloj) }
  }, [])
  const frenar = useCallback((tope: number) => {
    const en = performance.now()
    if (ultimo.current.x || ultimo.current.y) quieto.current = { ...ultimo.current, en, hasta: en + tope }
  }, [])
  const trasCero = useCallback(() => frenar(TOPE_PUNTO), [frenar])
  const alConfirmar = useCallback(() => frenar(Infinity), [frenar])
  // siempre puesto (el lector de pantalla anuncia lo que cambia adentro) y fuera del flujo: no mueve nada ni recibe toques
  const espera = <div role="status" className="cnt-espera" data-testid="espera-punto" style={donde ? { left: `clamp(6.25rem, ${donde.x}px, calc(100vw - 6.25rem))`, top: Math.max(8, donde.y - 84) } : undefined}>{donde ? 'Esperá un momento' : ''}</div>
  return { trasCero, alConfirmar, espera }
}
