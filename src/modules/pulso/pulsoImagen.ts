// ── Pulso · compartir una tarjeta como imagen (SPEC-feed-pulso §5.4) ─────────────────────────────────────────────
//
// COPIA DEL PATRÓN de `src/modules/cash/comprobante.ts` (`comprobantePNGBlob`, `puedeCompartirArchivos`,
// `compartirComprobanteWhatsApp`), sin importar ni tocar Caja: Canvas → PNG → `navigator.share({ files })`.
// Imagen de 1080 × 1350 (4:5, WhatsApp la muestra entera). Lleva local, fecha, cifra, cambio y frase; nada más: sin
// usuario, sin enlaces, sin nombres de personas (§4.4). La app no guarda la imagen ni manda nada sola.
//
// Respaldo, en este orden (§5.4): compartir la FRASE como texto → descargar el PNG → copiar la frase.
// Sin dependencias nuevas (nada de capturar el DOM). El armado de líneas y el ajuste de la cifra son puros (probados).

import { fechaEnPalabras, textoDeTarjeta, type Tarjeta } from './pulso'

export const ANCHO_IMG = 1080
export const ALTO_IMG = 1350
const MARGEN = 96
export const ANCHO_UTIL = ANCHO_IMG - 2 * MARGEN

/** Tamaño de la cifra: arranca en 160 px y baja hasta que entra (nunca se corta). Mínimo 64 px. */
export const CIFRA_MAX_PX = 160
export const CIFRA_MIN_PX = 64

type Medir = (texto: string, px: number) => number

/** El tamaño más grande (de 4 en 4 px) en el que la cifra entra en `ancho`. */
export function tamanoCifra(cifra: string, medir: Medir, ancho = ANCHO_UTIL): number {
  for (let px = CIFRA_MAX_PX; px > CIFRA_MIN_PX; px -= 4) if (medir(cifra, px) <= ancho) return px
  return CIFRA_MIN_PX
}

/**
 * Parte un texto en líneas que entran en `ancho` (por palabras). Una palabra sola que no entra va igual en su línea
 * (no se corta). Sin tope de líneas: el alto de la imagen alcanza para la frase más larga del catálogo.
 */
export function partirEnLineas(texto: string, medir: (t: string) => number, ancho = ANCHO_UTIL): string[] {
  const out: string[] = []
  let linea = ''
  for (const palabra of texto.split(/\s+/).filter(Boolean)) {
    const prueba = linea ? `${linea} ${palabra}` : palabra
    if (linea && medir(prueba) > ancho) { out.push(linea); linea = palabra }
    else linea = prueba
  }
  if (linea) out.push(linea)
  return out
}

const COLOR = { crema: '#faf8f4', tinta: '#1f2120', gris: '#6e706c', oro: '#b48e50', oroTexto: '#8a6a33', laca: '#a3392d', musgo: '#3e6a4c' }
const SANS = "'DM Sans', system-ui, sans-serif"
const SERIF = "'Cormorant Garamond', Georgia, serif"

/** La tarjeta como PNG (Canvas). Requiere DOM. `null` si el canvas no da blob. */
export async function tarjetaPNGBlob(t: Tarjeta, D: string): Promise<Blob | null> {
  try { await (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts?.ready } catch { /* sigue con lo que haya */ }
  const c = document.createElement('canvas')
  c.width = ANCHO_IMG; c.height = ALTO_IMG
  const ctx = c.getContext('2d')
  if (!ctx) return null
  const medirCon = (font: string) => (s: string) => { ctx.font = font; return ctx.measureText(s).width }

  ctx.fillStyle = COLOR.crema; ctx.fillRect(0, 0, ANCHO_IMG, ALTO_IMG)
  // Filete de oro arriba (pieza «Cifra»).
  ctx.fillStyle = COLOR.oro; ctx.fillRect(MARGEN, 120, ANCHO_UTIL, 3)
  ctx.textBaseline = 'alphabetic'

  ctx.fillStyle = COLOR.tinta; ctx.font = `600 52px ${SERIF}`
  ctx.fillText('Satori · Pulso', MARGEN, 96)

  let y = 200
  ctx.fillStyle = COLOR.gris; ctx.font = `500 34px ${SANS}`
  for (const l of partirEnLineas(t.etiqueta, medirCon(`500 34px ${SANS}`))) { ctx.fillText(l, MARGEN, y); y += 46 }
  ctx.font = `400 30px ${SANS}`
  ctx.fillText(fechaEnPalabras(D), MARGEN, y); y += 40

  const px = tamanoCifra(t.cifra, (s, p) => medirCon(`600 ${p}px ${SANS}`)(s))
  y += px
  ctx.fillStyle = COLOR.tinta; ctx.font = `600 ${px}px ${SANS}`
  ctx.fillText(t.cifra, MARGEN, y); y += 30

  if (t.nota) {
    ctx.fillStyle = COLOR.gris; ctx.font = `400 32px ${SANS}`
    for (const l of partirEnLineas(t.nota, medirCon(`400 32px ${SANS}`))) { y += 44; ctx.fillText(l, MARGEN, y) }
  }
  if (t.cambio) {
    y += 70
    ctx.fillStyle = t.cambio.tono === 'sube' ? COLOR.musgo : t.cambio.tono === 'baja' ? COLOR.laca : COLOR.gris
    ctx.font = `500 36px ${SANS}`
    for (const l of partirEnLineas(t.cambio.texto, medirCon(`500 36px ${SANS}`))) { ctx.fillText(l, MARGEN, y); y += 48 }
  }
  if (t.secundario) {
    y += 8
    ctx.fillStyle = COLOR.gris; ctx.font = `400 30px ${SANS}`
    for (const l of partirEnLineas(t.secundario, medirCon(`400 30px ${SANS}`))) { ctx.fillText(l, MARGEN, y); y += 42 }
  }
  y += 50
  ctx.fillStyle = COLOR.tinta; ctx.font = `400 42px ${SANS}`
  for (const l of partirEnLineas(t.frase, medirCon(`400 42px ${SANS}`))) { ctx.fillText(l, MARGEN, y); y += 58 }
  if (t.incompleto) {
    y += 10
    ctx.fillStyle = COLOR.oroTexto; ctx.font = `500 30px ${SANS}`
    ctx.fillText('Dato incompleto: las cifras pueden cambiar.', MARGEN, y)
  }

  ctx.fillStyle = COLOR.gris; ctx.font = `400 26px ${SANS}`
  ctx.fillText('Satori Sushi Bar', MARGEN, ALTO_IMG - 72)

  return new Promise(resolve => c.toBlob(b => resolve(b), 'image/png'))
}

export const nombreArchivo = (t: Tarjeta, D: string) => `pulso_${D}_${t.id}.png`

/** Lo que pasó al tocar «Compartir» (para el aviso «✓ Copiado» y las pruebas). */
export type ResultadoCompartir = 'imagen' | 'texto' | 'descarga' | 'copiado' | 'cancelado' | 'nada'

interface Deps {
  nav?:      Navigator
  crearPNG?: (t: Tarjeta, D: string) => Promise<Blob | null>
  descargar?: (blob: Blob, nombre: string) => void
}

function descargarBlob(blob: Blob, nombre: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = nombre
  a.click(); URL.revokeObjectURL(url)
}

const esCancelar = (e: unknown) => (e as Error)?.name === 'AbortError'

/**
 * Compartir una tarjeta (gesto del usuario). Imagen por el menú del sistema si se puede; si no: la frase como texto →
 * descargar el PNG → copiar la frase. Cancelar el menú (AbortError) no es error: no hace nada más.
 */
export async function compartirTarjeta(t: Tarjeta, D: string, deps: Deps = {}): Promise<ResultadoCompartir> {
  const nav = deps.nav ?? (typeof navigator !== 'undefined' ? navigator : undefined)
  const crear = deps.crearPNG ?? tarjetaPNGBlob
  const texto = textoDeTarjeta(t, D)
  let blob: Blob | null = null
  const obtenerBlob = async () => { if (!blob) { try { blob = await crear(t, D) } catch { blob = null } } return blob }

  if (nav?.canShare && typeof nav.share === 'function' && typeof File !== 'undefined') {
    const b = await obtenerBlob()
    if (b) {
      const f = new File([b], nombreArchivo(t, D), { type: 'image/png' })
      if (nav.canShare({ files: [f] })) {
        try { await nav.share({ files: [f], title: 'Pulso', text: t.frase }); return 'imagen' }
        catch (e) { if (esCancelar(e)) return 'cancelado' }
      }
    }
  }
  if (nav && typeof nav.share === 'function') {
    try { await nav.share({ text: texto }); return 'texto' }
    catch (e) { if (esCancelar(e)) return 'cancelado' }
  }
  const b = await obtenerBlob()
  if (b) { (deps.descargar ?? descargarBlob)(b, nombreArchivo(t, D)); return 'descarga' }
  try { await nav?.clipboard?.writeText(texto); if (nav?.clipboard) return 'copiado' } catch { /* nada más que hacer */ }
  return 'nada'
}
