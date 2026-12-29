/**
 * useAlLado — tablet horizontal: la lista del lugar a la izquierda y el teclado a la derecha (como «Anotar merma»). Solo en el
 * aparato del local: con sesión, el menú lateral se come el ancho. El alto mínimo deja afuera a un celular acostado.
 */
import { useEffect, useState } from 'react'

export const CONSULTA_AL_LADO = '(orientation: landscape) and (min-width: 900px) and (min-height: 560px)'

export function useAlLado(esAparato: boolean): boolean {
  const [entra, setEntra] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(CONSULTA_AL_LADO).matches)
  useEffect(() => {
    const m = window.matchMedia?.(CONSULTA_AL_LADO)
    if (!m?.addEventListener) return
    const f = () => setEntra(m.matches)
    m.addEventListener('change', f)
    return () => m.removeEventListener('change', f)
  }, [])
  return esAparato && entra
}
