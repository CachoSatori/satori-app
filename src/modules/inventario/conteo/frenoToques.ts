// Conteo · freno de toques: lo que cambia bajo el dedo no se contesta ni se abre con un toque que era para otra cosa.
// No hay cola ni espera fija para quien mira y toca. Se tragan solo:
//   1. los toques en el teclado mientras se revisa el número (y el que empezó ahí y se soltó después);
//   2. los que caen apenas cambia lo que hay en pantalla (abrir el lugar, aparece o se va una pregunta o el teclado);
//   3. el segundo toque de un doble toque, si entre uno y otro ya se pasó de producto («Listo», «No hay (0)»);
//   4. el segundo toque del mismo gesto aunque se corra hasta 60 px a OTRO botón, si el primero ya pasó de producto o ya se fue de
//      la pantalla (una respuesta que cerró su pregunta, «Guardar» que cambió de lugar);
//   5. el toque que se apoyó con un producto y se levantó con otro: valía para el que se veía;
//   6. el resto de la ráfaga después de uno tragado, hasta una pausa: si se perdió el «1» de «12», no puede entrar «2».
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'

/** ms. `asentar`: menos de lo que se tarda en leer lo que apareció. Las pruebas que tocan sin pausa los ponen en 0. */
export const FRENO = { asentar: 400, doble: 350, pausa: 600, gesto: 750, cero: 480 }
/** Cuánto se corre el dedo entre los dos toques de un mismo gesto: 60 px y el redondeo. */
const CORRIDO = 64

export function useFrenoToques({ revisando, forma, producto }: {
  revisando: boolean
  /** Qué hay en pantalla (teclado, cuál pregunta, buscador): cuando cambia, se asienta. Lo que sale de «cargando…» no se
   *  asienta (no lo trajo un toque: llegó la lista). */
  forma: string
  producto: string | null
}) {
  const hasta = useRef(-Infinity)
  /** Cada dedo apoyado (con dos a la vez, cada uno vale por lo suyo): qué producto se veía, sobre qué botón y si ya estaba frenado. */
  const apoyados = useRef(new Map<number, { producto: string | null; en: Element | null; frenado: boolean }>())
  const ultimo = useRef<{ boton: Element | null; producto: string | null; en: number; x: number; y: number }>({ boton: null, producto: null, en: -Infinity, x: 0, y: 0 })
  const reloj = useRef<number | undefined>(undefined)
  /** Se tragó un toque y la ráfaga sigue: la pantalla lo dice. */
  const [apurado, setApurado] = useState(false)

  const previa = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (!(previa.current ?? forma).startsWith('cargando')) hasta.current = Math.max(hasta.current, performance.now() + FRENO.asentar)
    previa.current = forma
  }, [forma])
  useEffect(() => () => window.clearTimeout(reloj.current), [])

  const frenado = (t: EventTarget) => performance.now() < hasta.current
    || (revisando && t instanceof Element && t.closest('.cnt-teclado-caja') !== null)

  const onPointerDownCapture = (e: PointerEvent) => {
    if (e.isPrimary) apoyados.current.clear()
    apoyados.current.set(e.pointerId ?? 0, { producto, en: e.target instanceof Element ? e.target : null, frenado: frenado(e.target) })
  }
  const onPointerCancelCapture = (e: PointerEvent) => { apoyados.current.delete(e.pointerId ?? 0) }
  const onClickCapture = (e: MouseEvent) => {
    const en = performance.now()
    const boton = e.target instanceof Element ? e.target.closest('button') : null
    const u = ultimo.current
    const repetido = boton !== null && boton === u.boton && en - u.en < FRENO.doble
    const paso = producto !== u.producto
    const dedo = (e.nativeEvent as globalThis.PointerEvent).pointerId ?? [...apoyados.current.keys()].at(-1) ?? 0
    const apoyo = apoyados.current.get(dedo)
    // un click sin coordenadas (teclado, lector de pantalla) no es un dedo que se corrió
    const cerca = (e.clientX !== 0 || e.clientY !== 0) && Math.hypot(e.clientX - u.x, e.clientY - u.y) <= CORRIDO && en - u.en < FRENO.gesto
    const corrido = cerca && boton !== u.boton && u.boton !== null && (!u.boton.isConnected || (paso && u.boton.closest('.cnt-hoja') !== null))
    // «No hay (0)» contesta con un solo toque: el mismo botón, apenas pasó de producto, no contesta el que
    // sigue. Desde medio segundo es a propósito: así se pasa un estante vacío, y el producto nuevo ya se veía
    const ceroDeMas = boton !== null && boton === u.boton && paso && boton.hasAttribute('data-contesta') && en - u.en < FRENO.cero
    const deOtro = FRENO.gesto > 0 && apoyo !== undefined && (apoyo.producto !== producto || apoyo.en?.isConnected === false)
    const tragar = apoyo?.frenado || frenado(e.target) || (repetido && paso) || corrido || ceroDeMas || deOtro
    apoyados.current.delete(dedo)
    if (!tragar) { ultimo.current = { boton, producto, en, x: e.clientX, y: e.clientY }; return }
    e.preventDefault()
    e.stopPropagation()
    if (repetido) { u.en = en; return }          // doble toque: no se perdió nada, no hace falta frenar lo que sigue
    if (!ceroDeMas) hasta.current = Math.max(hasta.current, en + FRENO.pausa)
    setApurado(FRENO.pausa > 0)
    window.clearTimeout(reloj.current)
    reloj.current = window.setTimeout(() => setApurado(false), Math.max(FRENO.pausa, hasta.current - en))
  }
  return { apurado, toques: { onPointerDownCapture, onPointerCancelCapture, onClickCapture } }
}
