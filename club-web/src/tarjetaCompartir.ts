/**
 * Compartir archivos con el menú del teléfono (Web Share con `files`) y el nombre de la tarjeta para imprimir (IDEA A-008).
 * (24-dic) La imagen vertical de la tarjeta para WhatsApp salió del portal: «Invitar a un huésped» manda el mensaje con el link, con
 * un solo botón de WhatsApp. Quien la quiera impresa la baja en A5 desde «Otras formas».
 */
export interface NavegadorCompartir {
  canShare?: (d: ShareData) => boolean
  share?: (d: ShareData) => Promise<void>
}

/** ¿Este navegador comparte una imagen PNG? (se pregunta con un archivo vacío: `canShare` no lo lee) */
export function comparteImagenes(nav: NavegadorCompartir): boolean {
  if (typeof nav.share !== 'function' || typeof nav.canShare !== 'function') return false
  try { return nav.canShare({ files: [new File([], 'tarjeta.png', { type: 'image/png' })] }) } catch { return false }
}

/** El nombre grande de la tarjeta: el negocio del anfitrión (mig 278, el mismo de la ficha del manager); sin negocio, o
 *  con un club-web que habla con una base sin la 278 (la clave no viene), el nombre de la persona, como antes. */
export function nombreTarjeta(p: { nombre: string; negocio?: string | null }): string {
  return (p.negocio ?? '').trim() || p.nombre
}
