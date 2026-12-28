/**
 * E8 (22-dic) · «Guardar mi QR» del socio: una imagen con su QR de socio, el código y para qué sirve.
 *
 * El link del portal se borra de la barra (portalToken.ts) y el socio sin Wallet perdía su QR al cerrar la pestaña. La imagen
 * lleva SOLO lo que ya lleva el QR que se muestra en caja (`/s/<código>`, que identifica y nada más): ni nombre, ni teléfono,
 * ni el link privado del portal.
 *
 *  · iPhone/iPad: la descarga no siempre va a Fotos → el menú de compartir con el archivo («Guardar imagen»); si el navegador
 *    no comparte archivos (o falla), la imagen a la vista para mantenerla presionada.
 *  · Lo demás: se descarga y queda a la vista, por si el navegador de otra app (Instagram, Facebook) no descarga.
 *  · Si la imagen no se puede armar, el QR solo para una captura; si tampoco, el código y reintentar (main.ts).
 */
import { comparteImagenes, type NavegadorCompartir } from './tarjetaCompartir'

export interface NavegadorGuardar extends NavegadorCompartir { userAgent: string; maxTouchPoints?: number }

/** iPhone, iPod o iPad (el iPad se presenta como Mac, pero con pantalla táctil). */
export const esIOS = (nav: NavegadorGuardar): boolean =>
  /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && (nav.maxTouchPoints ?? 0) > 1)

/** Solo el iPhone tiene la app Wallet (el iPad no). */
export const esIPhone = (nav: Pick<Navigator, 'userAgent'>): boolean => /iPhone|iPod/.test(nav.userAgent)

export type AccionGuardar = 'compartir' | 'mostrar' | 'descargar'
export function accionGuardar(nav: NavegadorGuardar): AccionGuardar {
  if (!esIOS(nav)) return 'descargar'
  return comparteImagenes(nav) ? 'compartir' : 'mostrar'
}

export const archivoQrSocio = (codigo: string) => `satori-local-club-${codigo.toUpperCase()}.png`

/** `margen`: módulos blancos alrededor del QR (4, lo que pide la norma para que cualquier lector lo encuentre). */
export const IMAGEN = { ancho: 1080, alto: 1440, qr: 780, margen: 4 } as const
export interface TextosImagen { titulo: string; uso: string }

/** Parte el texto en renglones que entran en `max`. */
export function renglones(texto: string, max: number, medir: (s: string) => number): string[] {
  const out: string[] = []
  for (const p of texto.split(' ')) {
    const ult = out[out.length - 1]
    if (ult !== undefined && medir(`${ult} ${p}`) <= max) out[out.length - 1] = `${ult} ${p}`
    else out.push(p)
  }
  return out
}

/** Dibuja la imagen (colores y letras del sitio). `qr` = canvas del QR de socio, de IMAGEN.qr de lado y con IMAGEN.margen. */
export async function imagenQrSocio(qr: HTMLCanvasElement, codigo: string, x: TextosImagen): Promise<HTMLCanvasElement> {
  const serif = "'Cormorant Garamond', Georgia, serif", sans = "'DM Sans', system-ui, sans-serif"
  // si las letras no cargan, salen las del sistema: el QR es lo que importa
  try { await Promise.all([`600 100px ${serif}`, `600 60px ${sans}`, `400 40px ${sans}`].map(f => document.fonts.load(f))) } catch { /* nada */ }
  const c = document.createElement('canvas')
  c.width = IMAGEN.ancho; c.height = IMAGEN.alto
  const ctx = c.getContext('2d')
  if (!ctx) throw new Error('sin canvas')
  const cx = IMAGEN.ancho / 2
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height)
  ctx.strokeStyle = '#b48e50'; ctx.lineWidth = 4; ctx.strokeRect(36, 36, c.width - 72, c.height - 72)
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#1f2120'; ctx.font = `600 110px ${serif}`; ctx.fillText('Satori', cx, 162)
  ctx.fillStyle = '#8a6a33'; ctx.font = `600 58px ${serif}`; ctx.fillText(x.titulo, cx, 240)
  ctx.drawImage(qr, cx - IMAGEN.qr / 2, 270, IMAGEN.qr, IMAGEN.qr)
  ctx.fillStyle = '#1f2120'; ctx.font = `600 64px ${sans}`; ctx.fillText(codigo.split('').join('\u2009'), cx, 1130)
  ctx.font = `400 40px ${sans}`
  renglones(x.uso, IMAGEN.ancho - 200, s => ctx.measureText(s).width).forEach((r, i) => ctx.fillText(r, cx, 1220 + i * 56))
  return c
}
