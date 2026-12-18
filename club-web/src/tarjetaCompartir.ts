/**
 * IDEA A-008 (18-dic) · «Compartir por WhatsApp» de la tarjeta en el portal del anfitrión: qué hace el botón.
 *
 *  · El navegador comparte archivos (Web Share con `files`, casi todo celular): el menú de compartir con la imagen
 *    vertical (1080×1920) y el mensaje de siempre; el anfitrión elige WhatsApp y el chat. Se llama DENTRO del toque
 *    (sin esperar nada antes), si no el navegador lo bloquea: por eso la imagen se prepara apenas se abre la sección y,
 *    si todavía no está, se espera y se pide tocar otra vez.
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
