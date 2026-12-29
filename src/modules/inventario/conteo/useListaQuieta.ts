// La lista que se está contestando no se corre bajo el dedo cuando cambia lo de arriba (vuelve la señal y se va un aviso, llega otro).
//   · lo de arriba se achica: el lugar que ocupaba queda reservado en un hueco justo antes de la lista;
//   · lo de arriba crece: primero usa ese hueco y, si no alcanza, la página baja lo mismo (como el #647);
//   · si la página no puede bajar, se avisa (`onCorrida`) y los toques esperan a que la lista se asiente.
// Se mide después de cada cambio y antes de pintar. Un cambio de ancho (girar la tablet) vuelve a empezar.
import { useEffect, useLayoutEffect, useRef } from 'react'

export function useListaQuieta(onCorrida: () => void) {
  const lista = useRef<HTMLUListElement>(null)
  const hueco = useRef<HTMLDivElement>(null)
  const quieta = useRef<{ el: Element; ancho: number; y: number; bajado: number } | null>(null)
  const avisar = useRef(onCorrida)
  const mira = useRef<ResizeObserver | null>(null)
  const acomodar = useRef(() => {
    const l = lista.current, h = hueco.current
    if (!l || !h) { quieta.current = null; return }
    const y = () => l.getBoundingClientRect().top + window.scrollY      // en la página: desplazar no es correrse
    const q = quieta.current
    if (!q || q.el !== l || q.ancho !== window.innerWidth) {
      h.style.height = '0px'; quieta.current = { el: l, ancho: window.innerWidth, y: y(), bajado: window.scrollY }
      // lo que cambia arriba sin que esta pantalla se vuelva a dibujar (un botón que aparece, la letra que termina de cargar). Todos los de
      // afuera: el `body` mide siempre la pantalla y no se entera
      if (typeof ResizeObserver !== 'undefined') {
        mira.current?.disconnect(); mira.current = new ResizeObserver(() => acomodar.current())
        for (let p = l.parentElement; p; p = p.parentElement) mira.current.observe(p)
      }
      return
    }
    const dif = y() - q.y
    if (Math.abs(dif) < 0.5) { q.bajado = window.scrollY; return }
    const bajado = q.bajado
    h.style.height = `${Math.max(0, (parseFloat(h.style.height) || 0) - dif)}px`
    const resto = y() - q.y
    // estaba al fondo: la página quedó más corta un instante y el navegador recortó lo bajado, antes de que entrara el hueco
    if (dif < 0 && window.scrollY < bajado) window.scrollBy({ top: bajado - window.scrollY, behavior: 'instant' })
    q.bajado = window.scrollY
    if (resto < 0.5) return
    const antes = window.scrollY
    window.scrollBy({ top: resto, behavior: 'instant' })
    q.y += resto; q.bajado = window.scrollY
    if (window.scrollY - antes < resto - 1) avisar.current()
  })
  useLayoutEffect(() => { avisar.current = onCorrida; acomodar.current() })
  useEffect(() => {
    // el navegador también sabe compensar, y las dos cuentas juntas correrían la lista
    const raiz = document.documentElement, antes = raiz.style.overflowAnchor
    raiz.style.overflowAnchor = 'none'
    const bajo = () => { if (quieta.current) quieta.current.bajado = window.scrollY }
    window.addEventListener('scroll', bajo, { passive: true })
    return () => { window.removeEventListener('scroll', bajo); raiz.style.overflowAnchor = antes; mira.current?.disconnect() }
  }, [])
  return { lista, hueco }
}
