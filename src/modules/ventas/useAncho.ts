// ¿La pantalla es de compu? El mismo corte (900px) que el filtro de período y las cifras (ventasNav.css).
import { useSyncExternalStore } from 'react'

const CORTE = '(min-width: 900px)'

export function useAncho(): boolean {
  return useSyncExternalStore(
    avisar => {
      const m = window.matchMedia(CORTE)
      m.addEventListener('change', avisar)
      return () => m.removeEventListener('change', avisar)
    },
    () => window.matchMedia(CORTE).matches,
  )
}
