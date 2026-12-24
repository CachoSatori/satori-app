/**
 * (24-dic) La tablet del local: `/alta?tablet=1`. Se anotan varias personas seguidas en el mismo aparato, así que ahí el alta
 * NO termina en el pase: sigue «¡Listo!» con «Guardar mi QR» y «Anotar a otra persona» (main.ts), y si nadie la toca durante
 * un minuto vuelve sola al formulario. Un formulario a medio llenar se vacía con el mismo reloj. En un teléfono (sin el parámetro) el alta termina en el pase.
 */
export const esTablet = (busqueda: string): boolean => new URLSearchParams(busqueda).get('tablet') === '1'

export const TABLET_BORRAR_MS = 60_000

/**
 * Llama UNA vez a `alVencer` cuando pasa `ms` sin que nadie toque la pantalla. Compara la hora, no cuenta vueltas del reloj:
 * con la tablet dormida los relojes se frenan, y al despertar (o al primer toque) lo vencido se borra, no se renueva.
 */
export function vigilarInactividad(alVencer: () => void, ms = TABLET_BORRAR_MS, ahora: () => number = Date.now): () => void {
  let ultimo = ahora()
  const parar = () => {
    clearInterval(reloj)
    document.removeEventListener('pointerdown', toque, true)
    document.removeEventListener('keydown', toque, true)
    document.removeEventListener('input', toque, true)
    document.removeEventListener('visibilitychange', ver)
  }
  const ver = () => { if (ahora() - ultimo < ms) return false; parar(); alVencer(); return true }
  const toque = (e: Event) => { if (ver()) e.stopPropagation(); else ultimo = ahora() }
  const reloj = setInterval(ver, 1000)
  document.addEventListener('pointerdown', toque, true)
  document.addEventListener('keydown', toque, true)
  document.addEventListener('input', toque, true)   // el dictado y algunos teclados en pantalla no mandan `keydown`
  document.addEventListener('visibilitychange', ver)
  return parar
}
