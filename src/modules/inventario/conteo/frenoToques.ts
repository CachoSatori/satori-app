// Conteo · freno de toques: lo que cambia bajo el dedo no se contesta ni se abre con un toque que era para otra cosa.
// No hay cola ni espera fija para quien mira y toca. Se tragan solo:
//   1. los toques en el teclado mientras se revisa el número (y el que empezó ahí y se soltó después);
//   2. los que caen apenas cambia lo que hay en pantalla (abrir el lugar, aparece o se va una pregunta o el teclado);
//   3. el segundo toque de un doble toque, si entre uno y otro ya se pasó de producto («Listo», «No hay (0)»);
//   4. el resto de la ráfaga después de uno tragado, hasta una pausa: si se perdió el «1» de «12», no puede entrar «2».
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'

/** ms. `asentar`: menos de lo que se tarda en leer lo que apareció. Las pruebas que tocan sin pausa los ponen en 0. */
export const FRENO = { asentar: 400, doble: 350, pausa: 600 }

export function useFrenoToques({ revisando, forma, producto, alAbrir = true }: {
  revisando: boolean
  /** Qué hay en pantalla (teclado, cuál pregunta, buscador): cuando cambia, se asienta. Lo que sale de «cargando…» no se
   *  asienta (no lo trajo un toque: llegó la lista). */
  forma: string
  producto: string | null
  /** `false`: al montarse no se asienta, solo cuando cambia `forma` (Recetas por revisar: «Quitar»). */
  alAbrir?: boolean
}) {
  const hasta = useRef(-Infinity)
  const nacioFrenado = useRef(false)
  const ultimo = useRef<{ boton: Element | null; producto: string | null; en: number }>({ boton: null, producto: null, en: -Infinity })
  const reloj = useRef<number | undefined>(undefined)
  /** Se tragó un toque y la ráfaga sigue: la pantalla lo dice. */
  const [apurado, setApurado] = useState(false)

  const previa = useRef<string | null>(null)
  useLayoutEffect(() => {
    if ((alAbrir || previa.current !== null) && !(previa.current ?? forma).startsWith('cargando')) hasta.current = Math.max(hasta.current, performance.now() + FRENO.asentar)
    previa.current = forma
  }, [forma, alAbrir])
  useEffect(() => () => window.clearTimeout(reloj.current), [])

  const frenado = (t: EventTarget) => performance.now() < hasta.current
    || (revisando && t instanceof Element && t.closest('.cnt-teclado-caja') !== null)

  const onPointerDownCapture = (e: PointerEvent) => { nacioFrenado.current = frenado(e.target) }
  const onPointerCancelCapture = () => { nacioFrenado.current = false }
  const onClickCapture = (e: MouseEvent) => {
    const en = performance.now()
    const boton = e.target instanceof Element ? e.target.closest('button') : null
    const u = ultimo.current
    const repetido = boton !== null && boton === u.boton && en - u.en < FRENO.doble
    const tragar = nacioFrenado.current || frenado(e.target) || (repetido && producto !== u.producto)
    nacioFrenado.current = false
    if (!tragar) { ultimo.current = { boton, producto, en }; return }
    e.preventDefault()
    e.stopPropagation()
    if (repetido) { u.en = en; return }          // doble toque: no se perdió nada, no hace falta frenar lo que sigue
    hasta.current = Math.max(hasta.current, en + FRENO.pausa)
    setApurado(FRENO.pausa > 0)
    window.clearTimeout(reloj.current)
    reloj.current = window.setTimeout(() => setApurado(false), hasta.current - en)
  }
  return { apurado, toques: { onPointerDownCapture, onPointerCancelCapture, onClickCapture } }
}
