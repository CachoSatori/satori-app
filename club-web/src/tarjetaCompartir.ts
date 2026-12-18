/**
 * IDEA A-008 (18-dic) · «Compartir por WhatsApp» de la tarjeta en el portal del anfitrión: qué hace el botón.
 *
 *  · El navegador comparte archivos (Web Share con `files`, casi todo celular): el menú de compartir con la imagen
 *    vertical (1080×1920) y el mensaje de siempre; el anfitrión elige WhatsApp y el chat. Se llama DENTRO del toque
 *    (sin esperar nada antes), si no el navegador lo bloquea: en iOS Safari `navigator.share` exige el gesto del usuario
 *    y generar la imagen (fuentes, fotos, QR y PNG de 1080×1920) puede tardar más de lo que dura ese gesto. Por eso la
 *    imagen NO se arma al abrir el portal (antes sí, aunque nadie la usara): se prepara a pedido (`prepararAlVer`)
 *    recién cuando la sección aparece en pantalla, en un momento libre del navegador, o al apoyar el dedo en el botón;
 *    si al tocar todavía no está, «Preparando la tarjeta…» y se pide tocar otra vez.
 *  · No comparte archivos (computadora, navegador viejo): WhatsApp (`wa.me`) con el mensaje y el link de la tarjeta
 *    (`/r/<código>`, lo mismo que codifica el QR), nunca el link del portal.
 */
import { urlWhatsapp } from './compartir'

export interface NavegadorCompartir {
  canShare?: (d: ShareData) => boolean
  share?: (d: ShareData) => Promise<void>
}

export type AccionCompartir =
  | { tipo: 'archivo'; datos: ShareData }
  | { tipo: 'esperar' }
  | { tipo: 'whatsapp'; url: string }

/** ¿Este navegador comparte una imagen PNG? (se pregunta con un archivo vacío: `canShare` no lo lee) */
export function comparteImagenes(nav: NavegadorCompartir): boolean {
  if (typeof nav.share !== 'function' || typeof nav.canShare !== 'function') return false
  try { return nav.canShare({ files: [new File([], 'tarjeta.png', { type: 'image/png' })] }) } catch { return false }
}

/** Qué hacer al tocar «Compartir por WhatsApp». `imagen` null = todavía se está preparando. */
export function accionCompartirTarjeta(nav: NavegadorCompartir, imagen: File | null, texto: string): AccionCompartir {
  if (!comparteImagenes(nav)) return { tipo: 'whatsapp', url: urlWhatsapp(texto) }
  if (!imagen) return { tipo: 'esperar' }
  return { tipo: 'archivo', datos: { files: [imagen], text: texto } }
}

/** El nombre grande de la tarjeta: el negocio del anfitrión (mig 278, el mismo de la ficha del manager); sin negocio, o
 *  con un club-web que habla con una base sin la 278 (la clave no viene), el nombre de la persona, como antes. */
export function nombreTarjeta(p: { nombre: string; negocio?: string | null }): string {
  return (p.negocio ?? '').trim() || p.nombre
}

/** Lo que `prepararAlVer` usa del navegador (para probarlo sin DOM). */
export interface EntornoDiferido {
  IntersectionObserver?: new (cb: (e: Array<{ isIntersecting: boolean }>) => void, o?: { rootMargin?: string }) =>
    { observe: (el: Element) => void; disconnect: () => void }
  requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => unknown
  setTimeout: (cb: () => void, ms: number) => unknown
}

/**
 * Prepara la imagen a pedido: cuando `el` se acerca a la pantalla (200 px antes) y el navegador está libre
 * (`requestIdleCallback`, que iOS Safari no tiene: ahí un `setTimeout` corto). Sin IntersectionObserver, a los 1,5 s
 * del primer dibujo. Una sola vez; devuelve con qué cancelarlo.
 */
export function prepararAlVer(el: Element, preparar: () => void, ent: EntornoDiferido): () => void {
  let hecho = false
  const correr = () => { if (!hecho) { hecho = true; preparar() } }
  const libre = () => (ent.requestIdleCallback ? ent.requestIdleCallback(correr, { timeout: 2000 }) : ent.setTimeout(correr, 50))
  if (!ent.IntersectionObserver) { ent.setTimeout(libre, 1500); return () => { hecho = true } }
  const io = new ent.IntersectionObserver(e => { if (e.some(x => x.isIntersecting)) { io.disconnect(); libre() } }, { rootMargin: '200px' })
  io.observe(el)
  return () => { hecho = true; io.disconnect() }
}
