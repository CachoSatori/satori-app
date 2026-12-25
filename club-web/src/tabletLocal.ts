/**
 * (24-dic) La tablet del local: `/alta?tablet=1`. Se anotan varias personas seguidas en el mismo aparato, así que ahí el alta
 * NO termina en el pase: sigue «¡Listo!» con «Guardar mi QR» y «Anotar a otra persona» (main.ts), y si nadie la toca durante
 * un minuto vuelve sola al formulario. En un teléfono (sin el parámetro) el alta termina en el pase.
 */
export const esTablet = (busqueda: string): boolean => new URLSearchParams(busqueda).get('tablet') === '1'

/** La pantalla final, con el QR de la persona. */
export const TABLET_BORRAR_MS = 60_000
/** El formulario a medio llenar: a los 2 minutos sin tocar pregunta; a los 3 se vacía. Leer el aviso entero lleva menos de 2. */
export const FORM_AVISAR_MS = 120_000
export const FORM_BORRAR_MS = 180_000

/** Que hay alguien: tocar, escribir y lo que manda un lector de pantalla (clic sin toque, mover el foco). */
const SENALES = ['pointerdown', 'keydown', 'input', 'click', 'focusin']

export interface Vigilancia {
  ms?: number
  ahora?: () => number
  /** Mientras sea falso, el reloj queda en cero (formulario vacío o enviándose). */
  corre?: () => boolean
  /** Antes de vencer, `mostrar` una sola vez por pausa; `el` se saca al tocar fuera de él (sus botones se manejan solos). */
  antes?: { ms: number; mostrar: () => void; el: HTMLElement }
}

/**
 * Llama UNA vez a `alVencer` cuando pasa `ms` sin que nadie toque la pantalla. Compara la hora, no cuenta vueltas del reloj:
 * con la tablet dormida los relojes se frenan, y al despertar (o al primer toque) lo vencido se borra, no se renueva.
 */
export function vigilarInactividad(alVencer: () => void, { ms = TABLET_BORRAR_MS, ahora = Date.now, corre = () => true, antes }: Vigilancia = {}): () => void {
  let ultimo = ahora()
  const parar = () => {
    clearInterval(reloj)
    for (const k of SENALES) document.removeEventListener(k, toque, true)
    document.removeEventListener('visibilitychange', ver)
    antes?.el.remove()
  }
  const ver = () => {
    if (!corre()) { ultimo = ahora(); antes?.el.remove(); return false }
    const quieta = ahora() - ultimo
    if (quieta >= ms) { parar(); alVencer(); return true }
    if (antes && quieta >= antes.ms && !antes.el.isConnected) antes.mostrar()
    return false
  }
  const toque = (e: Event) => {
    if (ver()) { e.stopPropagation(); return }
    ultimo = ahora()
    if (antes && !antes.el.contains(e.target as Node)) antes.el.remove()
  }
  const reloj = setInterval(ver, 1000)
  for (const k of SENALES) document.addEventListener(k, toque, true)
  document.addEventListener('visibilitychange', ver)
  return parar
}
