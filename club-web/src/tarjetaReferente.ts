/**
 * IDEA A-008 (18-dic, el dueño) · Tarjeta QR del referente, para imprimir (PDF A5) y para WhatsApp (PNG vertical 1080×1920).
 *
 * El diseño es el APROBADO por el dueño (fondo casi negro, marco dorado fino, logo SATORI en caja dorada, daruma, koi de
 * línea en dos esquinas, «Recommended by · Recomendado por», el nombre en serif blanca, el QR sobre placa crema, el código
 * en versalitas espaciadas y el pie). Las piezas (logo, koi y foto del daruma) salen de ese diseño con
 * `scripts/club/tarjeta_assets.py` y se sirven desde `/tarjeta/`; las letras, de `/fonts/` (Cormorant Garamond y DM Sans).
 *
 * El QR es EXACTAMENTE el mismo de la app: quien llama pasa `url` = `urlReferente(codigo)` de su `qrFormato.ts`
 * (`<club_url>/r/<codigo>`). Nada de canje ni de base cambia: la tarjeta solo dibuja ese link.
 *
 * Una plantilla, dos salidas: `dibujarTarjeta` pinta en un canvas con la medida de cada formato; el PNG sale del canvas y
 * el PDF A5 es un PDF mínimo con esa misma imagen (JPEG a 300 ppp) a 148 × 210 mm, armado acá sin librerías.
 *
 * ⚠️ Copia IDÉNTICA en `src/modules/club/tarjetaReferente.ts` y `club-web/src/tarjetaReferente.ts` (la app no importa
 * club-web): `src/modules/club/tarjetaReferente.test.ts` exige que sean iguales byte a byte.
 */
import QRCode from 'qrcode'

export type FormatoTarjeta = 'a5' | 'vertical'

/**
 * Textos fijos de la tarjeta (bilingüe, siempre igual). Los lee el CLIENTE: «usted» (lo cuidan las pruebas de «usted»).
 * El diseño aprobado traía «Mostrá este código…»; va en «usted» por la regla de textos para clientes.
 */
export const TEXTOS_TARJETA = {
  recomendado: 'Recommended by · Recomendado por',
  mostrar_en: 'Show this code before you ask for the check.',
  mostrar_es: 'Muestre este código en Satori antes de pedir la cuenta.',
  marca: 'SATORI SUSHI BAR',
} as const

/** Pie: la marca y, si hay un solo local encendido, su nombre (LC-ML: ningún local escrito en el código). */
export function pieTarjeta(lugar: string | null | undefined): string {
  const l = (lugar ?? '').trim()
  return l ? `${TEXTOS_TARJETA.marca} · ${l.toUpperCase()}` : TEXTOS_TARJETA.marca
}

export interface DatosTarjeta {
  /** El nombre que va grande («Recomendado por …»): el negocio del referente o, si no tiene, su nombre. */
  negocio: string
  /** club_miembros.codigo (8 caracteres) */
  codigo: string
  /** El link que codifica el QR: `urlReferente(codigo)`, el mismo QR de siempre. */
  url: string
  /** El local que nombra el pie (solo con un local encendido); null → solo la marca. */
  lugar: string | null
}

/** Medidas en píxeles del canvas de cada formato. A5 = 148 × 210 mm a 300 ppp. */
export const MEDIDAS: Record<FormatoTarjeta, { ancho: number; alto: number }> = {
  vertical: { ancho: 1080, alto: 1920 },
  a5: { ancho: 1748, alto: 2480 },
}
export const A5_MM = { ancho: 148, alto: 210 } as const

interface Caja { x: number; y: number; w: number; h: number }
interface Texto { y: number; size: number }
interface Plano {
  /** unidades del plano → píxeles del canvas */
  escala: number
  marco: { inset: number; grosor: number }
  logo: Caja
  daruma: { cx: number; cy: number; w: number }
  koi: Array<{ n: 1 | 2; x: number; y: number; w: number }>
  recomendado: Texto
  nombre: Texto & { maxW: number }
  placa: { x: number; y: number; lado: number; radio: number; margen: number }
  codigo: Texto & { esp: number }
  en: Texto
  es: Texto
  pie: Texto & { esp: number }
}

/** El plano de cada formato, medido sobre el diseño aprobado (vertical: px de 1080×1920; A5: px a 150 ppp, ×2 al dibujar). */
export const PLANOS: Record<FormatoTarjeta, Plano> = {
  vertical: {
    escala: 1,
    marco: { inset: 32, grosor: 2 },
    logo: { x: 342, y: 166, w: 396, h: 166 },
    daruma: { cx: 540, cy: 538, w: 415 },
    koi: [{ n: 1, x: -58, y: 18, w: 300 }, { n: 2, x: 862, y: 1478, w: 300 }],
    recomendado: { y: 826, size: 58 },
    nombre: { y: 938, size: 97, maxW: 900 },
    placa: { x: 297, y: 994, lado: 486, radio: 16, margen: 40 },
    codigo: { y: 1539, size: 34, esp: 0.32 },
    en: { y: 1624, size: 38 },
    es: { y: 1690, size: 34 },
    pie: { y: 1848, size: 30, esp: 0.16 },
  },
  a5: {
    escala: MEDIDAS.a5.ancho / 875,
    marco: { inset: 22, grosor: 2 },
    logo: { x: 303, y: 85, w: 268, h: 112 },
    daruma: { cx: 437, cy: 334, w: 279 },
    koi: [{ n: 1, x: -42, y: 8, w: 204 }, { n: 2, x: 714, y: 930, w: 204 }],
    recomendado: { y: 529, size: 39 },
    nombre: { y: 606, size: 65, maxW: 640 },
    placa: { x: 274, y: 643, lado: 327, radio: 11, margen: 27 },
    codigo: { y: 1004, size: 23, esp: 0.32 },
    en: { y: 1066, size: 25.5 },
    es: { y: 1111, size: 23 },
    pie: { y: 1192, size: 20, esp: 0.16 },
  },
}

export const COLORES = {
  fondo: '#141514', marco: '#6c5735', oro: '#c9a25e', blanco: '#f3eee4', gris: '#b8b2a7', crema: '#efe9dc', tinta: '#111111',
} as const

/** Familias propias de la tarjeta (no pisan las del sitio). */
export const FUENTES = {
  serifItalica: 'SatoriTarjetaSerifItalica',
  serif: 'SatoriTarjetaSerif',
  sans: 'SatoriTarjetaSans',
} as const

/** La matriz del QR: la misma opción de corrección (M) que los QR de la app. */
export function matrizQR(url: string): { lado: number; oscuro: (fila: number, col: number) => boolean } {
  const q = QRCode.create(url, { errorCorrectionLevel: 'M' })
  const m = q.modules
  return { lado: m.size, oscuro: (f, c) => !!m.get(f, c) }
}

/**
 * Tamaño de letra para que `texto` entre en `maxW`: el del diseño si entra; si no, achica hasta la mitad; si ni así entra,
 * corta con «…». `medir(texto, size)` = ancho en píxeles.
 */
export function ajustarTexto(texto: string, size: number, maxW: number, medir: (t: string, s: number) => number): { texto: string; size: number } {
  const t = texto.trim().replace(/\s+/g, ' ')
  const w = medir(t, size)
  if (w <= maxW) return { texto: t, size }
  const min = size * 0.5
  const s = Math.max(min, size * maxW / w)
  if (medir(t, s) <= maxW) return { texto: t, size: s }
  let corto = t
  while (corto.length > 1 && medir(`${corto}…`, min) > maxW) corto = corto.slice(0, -1).trimEnd()
  return { texto: `${corto}…`, size: min }
}

/**
 * El nombre grande: una línea al tamaño del diseño si entra; si no, una línea achicada (hasta 62 %); si así no entra y
 * tiene espacios, dos líneas (cortadas donde quedan más parejas, hasta 60 % del tamaño y no menos de 40 %); si nada de
 * eso alcanza, una línea con «…» (`ajustarTexto`).
 */
export function ajustarNombre(texto: string, size: number, maxW: number, medir: (t: string, s: number) => number): { lineas: string[]; size: number } {
  const t = texto.trim().replace(/\s+/g, ' ')
  const w = medir(t, size)
  if (w <= maxW) return { lineas: [t], size }
  const s1 = size * maxW / w
  if (s1 >= size * 0.62) return { lineas: [t], size: s1 }
  const palabras = t.split(' ')
  if (palabras.length > 1) {
    let mejor: [string, string] = [t, '']
    let ancho = Infinity
    for (let i = 1; i < palabras.length; i++) {
      const par: [string, string] = [palabras.slice(0, i).join(' '), palabras.slice(i).join(' ')]
      const m = Math.max(medir(par[0], size), medir(par[1], size))
      if (m < ancho) { ancho = m; mejor = par }
    }
    const s2 = Math.min(size * 0.6, size * maxW / ancho)
    if (s2 >= size * 0.4) return { lineas: mejor, size: s2 }
  }
  const a = ajustarTexto(t, size, maxW, medir)
  return { lineas: [a.texto], size: a.size }
}

export interface RecursosTarjeta {
  logo: CanvasImageSource; koi1: CanvasImageSource; koi2: CanvasImageSource; daruma: CanvasImageSource
}

type Ctx = Pick<CanvasRenderingContext2D,
  'save' | 'restore' | 'scale' | 'fillRect' | 'strokeRect' | 'drawImage' | 'fillText' | 'measureText' | 'beginPath' | 'moveTo' |
  'arcTo' | 'closePath' | 'fill' | 'createRadialGradient'> & {
  fillStyle: string | CanvasGradient | CanvasPattern; strokeStyle: string | CanvasGradient | CanvasPattern
  lineWidth: number; font: string; textAlign: CanvasTextAlign; textBaseline: CanvasTextBaseline; globalAlpha: number
}

const alto = (img: CanvasImageSource, w: number) => {
  const i = img as { width: number; height: number }
  return i.width ? w * i.height / i.width : w
}

/** Texto centrado en `cx` con espaciado entre letras (`esp` en em), letra por letra (no todos los navegadores tienen letterSpacing). */
function textoEspaciado(ctx: Ctx, texto: string, cx: number, y: number, size: number, esp: number) {
  const letras = [...texto]
  const anchos = letras.map(l => ctx.measureText(l).width)
  const total = anchos.reduce((a, b) => a + b, 0) + esp * size * (letras.length - 1)
  let x = cx - total / 2
  ctx.textAlign = 'left'
  letras.forEach((l, i) => { ctx.fillText(l, x, y); x += anchos[i] + esp * size })
  ctx.textAlign = 'center'
}

/** Pinta la tarjeta entera en `ctx` (canvas del tamaño de `MEDIDAS[formato]`). */
export function dibujarTarjeta(ctx: Ctx, formato: FormatoTarjeta, d: DatosTarjeta, r: RecursosTarjeta): void {
  const p = PLANOS[formato]
  const { ancho, alto: altoPx } = MEDIDAS[formato]
  const W = ancho / p.escala, H = altoPx / p.escala, cx = W / 2
  ctx.save()
  ctx.scale(p.escala, p.escala)
  ctx.fillStyle = COLORES.fondo
  ctx.fillRect(0, 0, W, H)

  // koi de línea en las esquinas, tenues
  ctx.globalAlpha = 0.24
  for (const k of p.koi) {
    const img = k.n === 1 ? r.koi1 : r.koi2
    ctx.drawImage(img, k.x, k.y, k.w, alto(img, k.w))
  }
  ctx.globalAlpha = 1

  // marco dorado fino
  ctx.strokeStyle = COLORES.marco
  ctx.lineWidth = p.marco.grosor
  ctx.strokeRect(p.marco.inset + p.marco.grosor / 2, p.marco.inset + p.marco.grosor / 2,
    W - 2 * p.marco.inset - p.marco.grosor, H - 2 * p.marco.inset - p.marco.grosor)

  // logo SATORI en su caja dorada
  ctx.drawImage(r.logo, p.logo.x, p.logo.y, p.logo.w, p.logo.h)

  // daruma: la foto con el borde fundido en el fondo
  const dw = p.daruma.w, dh = alto(r.daruma, dw)
  const dx = p.daruma.cx - dw / 2, dy = p.daruma.cy - dh / 2
  ctx.drawImage(r.daruma, dx, dy, dw, dh)
  const g = ctx.createRadialGradient(p.daruma.cx, p.daruma.cy, dw * 0.34, p.daruma.cx, p.daruma.cy, dw * 0.52)
  g.addColorStop(0, 'rgba(20,21,20,0)')
  g.addColorStop(1, COLORES.fondo)
  ctx.fillStyle = g
  ctx.fillRect(dx - 1, dy - 1, dw + 2, dh + 2)

  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'

  // «Recommended by · Recomendado por»
  ctx.fillStyle = COLORES.oro
  ctx.font = `italic 500 ${p.recomendado.size}px "${FUENTES.serifItalica}"`
  ctx.fillText(TEXTOS_TARJETA.recomendado, cx, p.recomendado.y)

  // el negocio, grande (se achica si es largo)
  const fuenteNombre = (s: number) => `600 ${s}px "${FUENTES.serif}"`
  const n = ajustarNombre(d.negocio, p.nombre.size, p.nombre.maxW, (t, s) => { ctx.font = fuenteNombre(s); return ctx.measureText(t).width })
  ctx.fillStyle = COLORES.blanco
  ctx.font = fuenteNombre(n.size)
  // dos líneas: centradas sobre la misma altura que la línea única
  n.lineas.forEach((l, i) => ctx.fillText(l, cx, p.nombre.y + (n.lineas.length === 1 ? 0 : (i === 0 ? -0.56 : 0.56) * n.size)))

  // placa crema y el QR (módulo por módulo: nítido a cualquier tamaño)
  const pl = p.placa
  ctx.fillStyle = COLORES.crema
  ctx.beginPath()
  ctx.moveTo(pl.x + pl.radio, pl.y)
  ctx.arcTo(pl.x + pl.lado, pl.y, pl.x + pl.lado, pl.y + pl.lado, pl.radio)
  ctx.arcTo(pl.x + pl.lado, pl.y + pl.lado, pl.x, pl.y + pl.lado, pl.radio)
  ctx.arcTo(pl.x, pl.y + pl.lado, pl.x, pl.y, pl.radio)
  ctx.arcTo(pl.x, pl.y, pl.x + pl.lado, pl.y, pl.radio)
  ctx.closePath()
  ctx.fill()
  const q = matrizQR(d.url)
  const mod = (pl.lado - 2 * pl.margen) / q.lado
  ctx.fillStyle = COLORES.tinta
  for (let f = 0; f < q.lado; f++) {
    for (let c = 0; c < q.lado; c++) {
      // + un pelo de solape para que no queden líneas claras entre módulos al escalar
      if (q.oscuro(f, c)) ctx.fillRect(pl.x + pl.margen + c * mod, pl.y + pl.margen + f * mod, mod + 0.4, mod + 0.4)
    }
  }

  // el código, en versalitas espaciadas
  ctx.fillStyle = COLORES.oro
  ctx.font = `500 ${p.codigo.size}px "${FUENTES.sans}"`
  textoEspaciado(ctx, d.codigo.toUpperCase(), cx, p.codigo.y, p.codigo.size, p.codigo.esp)

  ctx.fillStyle = COLORES.blanco
  ctx.font = `500 ${p.en.size}px "${FUENTES.sans}"`
  ctx.fillText(TEXTOS_TARJETA.mostrar_en, cx, p.en.y)
  ctx.fillStyle = COLORES.gris
  ctx.font = `400 ${p.es.size}px "${FUENTES.sans}"`
  ctx.fillText(TEXTOS_TARJETA.mostrar_es, cx, p.es.y)

  ctx.fillStyle = COLORES.oro
  ctx.font = `500 ${p.pie.size}px "${FUENTES.sans}"`
  const pie = ajustarTexto(pieTarjeta(d.lugar), p.pie.size, W - 2 * p.marco.inset - 80, (t, s) => {
    ctx.font = `500 ${s}px "${FUENTES.sans}"`
    return ctx.measureText(t).width * (1 + p.pie.esp)
  })
  ctx.font = `500 ${pie.size}px "${FUENTES.sans}"`
  textoEspaciado(ctx, pie.texto, cx, p.pie.y, pie.size, p.pie.esp)
  ctx.restore()
}

// ── PDF mínimo: una página A5 con la tarjeta como imagen JPEG ────────────────────────────────────────────────────
const MM_A_PT = 72 / 25.4

/**
 * Un PDF 1.4 de una página de `mm` (A5 por defecto) con `jpeg` a página completa. Sin librerías: catálogo, páginas, página,
 * contenido e imagen (DCTDecode), con su tabla xref.
 */
export function pdfConJpeg(jpeg: Uint8Array, anchoPx: number, altoPx: number, mm: { ancho: number; alto: number } = A5_MM): Uint8Array {
  const w = +(mm.ancho * MM_A_PT).toFixed(2), h = +(mm.alto * MM_A_PT).toFixed(2)
  const enc = new TextEncoder()
  const partes: Uint8Array[] = []
  const offsets: number[] = []
  let largo = 0
  const poner = (b: Uint8Array) => { partes.push(b); largo += b.length }
  const txt = (s: string) => poner(enc.encode(s))
  const contenido = `q\n${w} 0 0 ${h} 0 0 cm\n/Im0 Do\nQ\n`
  txt('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n')
  const obj = (n: number, cuerpo: () => void) => { offsets[n] = largo; txt(`${n} 0 obj\n`); cuerpo(); txt('\nendobj\n') }
  obj(1, () => txt('<< /Type /Catalog /Pages 2 0 R >>'))
  obj(2, () => txt('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'))
  obj(3, () => txt(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>`))
  obj(4, () => txt(`<< /Length ${enc.encode(contenido).length} >>\nstream\n${contenido}endstream`))
  obj(5, () => {
    txt(`<< /Type /XObject /Subtype /Image /Width ${anchoPx} /Height ${altoPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`)
    poner(jpeg)
    txt('\nendstream')
  })
  const xref = largo
  txt(`xref\n0 6\n${'0'.repeat(10)} 65535 f \n`)
  for (let i = 1; i <= 5; i++) txt(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`)
  txt(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  const out = new Uint8Array(largo)
  let o = 0
  for (const b of partes) { out.set(b, o); o += b.length }
  return out
}

// ── Navegador: cargar letras e imágenes, y sacar el PNG o el PDF ─────────────────────────────────────────────────
const FUENTES_ARCHIVOS: Array<{ familia: string; archivo: string; style: string; weight: string }> = [
  { familia: FUENTES.serifItalica, archivo: 'cormorant-garamond-latin-500-italic', style: 'italic', weight: '500' },
  { familia: FUENTES.serifItalica, archivo: 'cormorant-garamond-latin-ext-500-italic', style: 'italic', weight: '500' },
  { familia: FUENTES.serif, archivo: 'cormorant-garamond-latin-600-normal', style: 'normal', weight: '600' },
  { familia: FUENTES.serif, archivo: 'cormorant-garamond-latin-ext-600-normal', style: 'normal', weight: '600' },
  { familia: FUENTES.sans, archivo: 'dm-sans-latin-400-normal', style: 'normal', weight: '400' },
  { familia: FUENTES.sans, archivo: 'dm-sans-latin-ext-400-normal', style: 'normal', weight: '400' },
  { familia: FUENTES.sans, archivo: 'dm-sans-latin-500-normal', style: 'normal', weight: '500' },
  { familia: FUENTES.sans, archivo: 'dm-sans-latin-ext-500-normal', style: 'normal', weight: '500' },
]
const RANGO_LATIN = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'
const RANGO_EXT = 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF'

function imagen(src: string): Promise<HTMLImageElement> {
  return new Promise((ok, mal) => {
    const i = new Image()
    i.onload = () => ok(i)
    i.onerror = () => mal(new Error(`No se pudo cargar ${src}`))
    i.src = src
  })
}

let recursos: Promise<RecursosTarjeta> | null = null
/** Letras (FontFace) e imágenes de `/tarjeta/`, una vez por página. `base` = raíz del sitio, con barra final. */
export function cargarRecursosTarjeta(base = '/'): Promise<RecursosTarjeta> {
  if (recursos) return recursos
  recursos = (async () => {
    await Promise.all(FUENTES_ARCHIVOS.map(async f => {
      const ff = new FontFace(f.familia, `url(${base}fonts/${f.archivo}.woff2) format("woff2")`,
        { style: f.style, weight: f.weight, unicodeRange: f.archivo.includes('-ext-') ? RANGO_EXT : RANGO_LATIN })
      document.fonts.add(await ff.load())
    }))
    const [logo, koi1, koi2, daruma] = await Promise.all(
      ['logo.png', 'koi-1.png', 'koi-2.png', 'daruma.jpg'].map(n => imagen(`${base}tarjeta/${n}`)))
    return { logo, koi1, koi2, daruma }
  })()
  recursos.catch(() => { recursos = null })   // si falló (sin señal), el próximo toque reintenta
  return recursos
}

function lienzo(formato: FormatoTarjeta, d: DatosTarjeta, r: RecursosTarjeta): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = MEDIDAS[formato].ancho; c.height = MEDIDAS[formato].alto
  const ctx = c.getContext('2d')
  if (!ctx) throw new Error('Este navegador no puede dibujar la tarjeta.')
  dibujarTarjeta(ctx, formato, d, r)
  return c
}
const aBlob = (c: HTMLCanvasElement, tipo: string, calidad?: number) => new Promise<Blob>((ok, mal) =>
  c.toBlob(b => (b ? ok(b) : mal(new Error('No se pudo generar la imagen.'))), tipo, calidad))

/** Nombre del archivo: `satori-tarjeta-<CODIGO>.<ext>`. */
export const archivoTarjeta = (codigo: string, ext: 'png' | 'pdf') => `satori-tarjeta-${codigo.toUpperCase()}.${ext}`

/** La imagen vertical 1080×1920 para WhatsApp. */
export async function tarjetaPng(d: DatosTarjeta, base = '/'): Promise<Blob> {
  return aBlob(lienzo('vertical', d, await cargarRecursosTarjeta(base)), 'image/png')
}

/** El PDF A5 para imprimir (la tarjeta a 300 ppp, página completa). */
export async function tarjetaPdf(d: DatosTarjeta, base = '/'): Promise<Blob> {
  const c = lienzo('a5', d, await cargarRecursosTarjeta(base))
  const jpg = new Uint8Array(await (await aBlob(c, 'image/jpeg', 0.95)).arrayBuffer())
  return new Blob([pdfConJpeg(jpg, c.width, c.height) as BlobPart], { type: 'application/pdf' })
}

/** Baja un archivo generado (link temporal a un blob). */
export function bajarArchivo(b: Blob, nombre: string): void {
  const url = URL.createObjectURL(b)
  const a = document.createElement('a')
  a.href = url; a.download = nombre; a.rel = 'noopener'
  document.body.append(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
