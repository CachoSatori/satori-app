/**
 * useAngosto — pantalla de celular (≤ 760 px, el mismo corte que Caja → Movimientos). Lo usan «Por factura» y el catálogo
 * de «Líneas y costos» para dibujar UNA sola vista (tarjetas o tabla), no las dos escondidas por CSS: así cada cuadro y
 * cada botón existe una sola vez y las pruebas pueden fijar el ancho con `window.matchMedia`.
 */
import { useEffect, useState } from 'react'

export const CONSULTA_ANGOSTO = '(max-width: 760px)'

export function useAngosto(): boolean {
  const [angosto, setAngosto] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(CONSULTA_ANGOSTO).matches)
  useEffect(() => {
    const m = window.matchMedia?.(CONSULTA_ANGOSTO)
    if (!m?.addEventListener) return
    const f = () => setAngosto(m.matches)
    m.addEventListener('change', f)
    return () => m.removeEventListener('change', f)
  }, [])
  return angosto
}
