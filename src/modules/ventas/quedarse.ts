// Cambiar el período desde una sección (rediseño de usabilidad, dic-2026, PR 8): la pantalla de arriba se vacía mientras lee y la
// página saltaría al inicio. Se vuelve a poner la sección a la vista en cada cambio de alto, hasta que la persona toca algo.
const DE_LA_PERSONA = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
/** Tope: después de esto la página no se mueve más sola. */
const TOPE_MS = 60_000

export function quedarseEn(desde: Element): void {
  const seccion = desde.closest('.vt-seccion'), contenido = desde.closest('.vt-content')
  if (!seccion || !contenido) return
  const cabecera = seccion.querySelector('.vt-seccion-cab button')
  let primera = true
  const ojo = new ResizeObserver(() => {
    // La primera llamada es la de empezar a mirar: todavía no cambió nada.
    if (primera) { primera = false; return }
    cabecera?.scrollIntoView({ block: 'start' })
  })
  const soltar = () => {
    ojo.disconnect()
    clearTimeout(reloj)
    for (const t of DE_LA_PERSONA) window.removeEventListener(t, alTocar)
  }
  // Lo que se toca adentro del cajón es, justamente, elegir el período.
  const alTocar = (e: Event) => { if (!(e.target instanceof Element && e.target.closest('.vt-velo'))) soltar() }
  const reloj = setTimeout(soltar, TOPE_MS)
  ojo.observe(contenido)
  for (const t of DE_LA_PERSONA) window.addEventListener(t, alTocar, { passive: true })
}
