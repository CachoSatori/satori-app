// Pintar un dato nuevo sin que se corra lo que la persona está leyendo (rediseño de usabilidad, dic-2026, PR 7). «En vivo» se
// refresca sola: si arriba de lo que se mira aparece un aviso o se cierra una mesa, el resto subiría o bajaría. Safari no lo
// corrige solo, así que se mide antes y después. La caja lleva `overflow-anchor: none` para que Chrome no lo corrija dos veces.
import { flushSync } from 'react-dom'

/** Debajo de la cabecera y la barra del día, que quedan fijas. */
const ARRIBA = 130

export function sinCorrer(caja: HTMLElement | null, pintar: () => void): void {
  const alto = (e: Element) => e.getBoundingClientRect().top
  // Lo que se ve, de arriba hacia abajo. Si lo primero ya no está después (una mesa que se cobró), sirve lo que sigue.
  const anclas = caja && window.scrollY > 0
    ? [...caja.querySelectorAll('[data-seccion], tr, li, p, h3, .est-cifra')].map(e => ({ e, y: alto(e) }))
      .filter(a => a.y >= ARRIBA && a.y < window.innerHeight)
    : []
  flushSync(pintar)
  const queda = anclas.find(a => a.e.isConnected)
  const corrido = queda ? alto(queda.e) - queda.y : 0
  if (Math.abs(corrido) >= 1) window.scrollBy({ top: corrido, behavior: 'instant' })
}
