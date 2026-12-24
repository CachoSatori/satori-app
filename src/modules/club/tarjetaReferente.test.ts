// IDEA A-008 (18-dic) · Tarjeta QR del referente: el QR de la tarjeta es EXACTAMENTE el de la app (`urlReferente`), los
// textos fijos van en «usted», el nombre largo entra, el PDF A5 está bien armado y la copia de club-web es idéntica.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import jsQR from 'jsqr'
import {
  A5_MM, COLORES, MEDIDAS, PLANOS, TEXTOS_TARJETA, ajustarNombre, ajustarTexto, archivoTarjeta, dibujarTarjeta, matrizQR, pdfConJpeg, pieTarjeta,
  type FormatoTarjeta, type RecursosTarjeta,
} from './tarjetaReferente'
import { configurarClubUrl, urlReferente } from './qrFormato'

const raiz = new URL('../../../', import.meta.url)
const leer = (r: string) => readFileSync(new URL(r, raiz))
const CODIGO = 'ABCD2345'   // ficticio, con el alfabeto del Club

/** Pinta una matriz de QR (con margen blanco) en RGBA y la lee con jsQR, como lo haría un teléfono. */
function leerMatriz(lado: number, oscuro: (f: number, c: number) => boolean): string | null {
  const px = 6, borde = 4, n = (lado + 2 * borde) * px
  const rgba = new Uint8ClampedArray(n * n * 4).fill(255)
  for (let f = 0; f < lado; f++) for (let c = 0; c < lado; c++) {
    if (!oscuro(f, c)) continue
    for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
      const i = (((f + borde) * px + y) * n + (c + borde) * px + x) * 4
      rgba[i] = rgba[i + 1] = rgba[i + 2] = 0
    }
  }
  return jsQR(rgba, n, n)?.data ?? null
}

/** Un contexto 2D falso que anota lo que se pinta (ancho de letra = 0,5 × tamaño por carácter). */
function ctxFalso() {
  const rects: Array<{ x: number; y: number; w: number; h: number; color: unknown }> = []
  const textos: Array<{ t: string; x: number; y: number; font: string; color: unknown }> = []
  const ctx = {
    fillStyle: '' as unknown, strokeStyle: '' as unknown, lineWidth: 1, font: '10px x', textAlign: 'left', textBaseline: 'alphabetic',
    globalAlpha: 1,
    save() {}, restore() {}, scale() {}, strokeRect() {}, drawImage() {}, beginPath() {}, moveTo() {}, arcTo() {}, closePath() {}, fill() {},
    createRadialGradient: () => ({ addColorStop() {} }),
    fillRect(x: number, y: number, w: number, h: number) { rects.push({ x, y, w, h, color: ctx.fillStyle }) },
    fillText(t: string, x: number, y: number) { textos.push({ t, x, y, font: ctx.font, color: ctx.fillStyle }) },
    measureText(t: string) { const s = Number(/(\d+(?:\.\d+)?)px/.exec(ctx.font)?.[1] ?? 10); return { width: t.length * s * 0.5 } },
  }
  return { ctx, rects, textos }
}
const img = { width: 100, height: 100 } as unknown as CanvasImageSource
const REC: RecursosTarjeta = { logo: img, koi1: img, koi2: img, daruma: img }

describe('el QR de la tarjeta es el mismo de la app', () => {
  it.each<FormatoTarjeta>(['vertical', 'a5'])('%s: lo que se pinta en la placa se lee como urlReferente(codigo), sin una letra de más', formato => {
    configurarClubUrl('https://club.ejemplo.test')
    const url = urlReferente(CODIGO)
    expect(url).toBe(`https://club.ejemplo.test/r/${CODIGO}`)
    const { ctx, rects } = ctxFalso()
    dibujarTarjeta(ctx as never, formato, { negocio: 'Negocio Ficticio', codigo: CODIGO, url, lugar: null }, REC)
    // los módulos oscuros que se pintaron, de vuelta a una grilla
    const pl = PLANOS[formato].placa
    const q = matrizQR(url)
    const mod = (pl.lado - 2 * pl.margen) / q.lado
    const pintados = new Set(rects.filter(r => r.color === COLORES.tinta)
      .map(r => `${Math.round((r.y - pl.y - pl.margen) / mod)},${Math.round((r.x - pl.x - pl.margen) / mod)}`))
    expect(pintados.size).toBeGreaterThan(100)
    expect(leerMatriz(q.lado, (f, c) => pintados.has(`${f},${c}`))).toBe(url)
    // y todos caen dentro de la placa crema
    for (const r of rects.filter(r => r.color === COLORES.tinta)) {
      expect(r.x).toBeGreaterThanOrEqual(pl.x); expect(r.x + r.w).toBeLessThanOrEqual(pl.x + pl.lado)
    }
  })

  it('mutación: con otro link (p. ej. el del portal) la lectura ya no coincide', () => {
    configurarClubUrl('https://club.ejemplo.test')
    const q = matrizQR(`https://club.ejemplo.test/p/${'ab'.repeat(32)}`)
    expect(leerMatriz(q.lado, q.oscuro)).not.toBe(urlReferente(CODIGO))
  })
})

describe('textos de la tarjeta', () => {
  // Las mismas palabras que src/shared/wallet/usted.test.ts (tuteo y voseo).
  const TUTEO_VOSEO = /(^|[^\p{L}])(tu|tus|te|ti|vos|sos|tenés|podés|mostrá|mostralo|guardá|guardalo|abrí|usá)(?=$|[^\p{L}])/iu
  it('los fijos son los del diseño aprobado, con el español en «usted» («Muestre», no «Mostrá»)', () => {
    expect(TEXTOS_TARJETA.recomendado).toBe('Recommended by · Recomendado por')
    expect(TEXTOS_TARJETA.mostrar_en).toBe('Show this code before you ask for the check.')
    expect(TEXTOS_TARJETA.mostrar_es).toBe('Muestre este código en Satori antes de pedir la cuenta.')
    for (const t of Object.values(TEXTOS_TARJETA)) expect(TUTEO_VOSEO.test(t), t).toBe(false)
  })
  // Con la letra real (DM Sans, medida en Chrome el 24-dic) cada carácter ocupa menos de 0,5 × el tamaño; acá se exige con ese margen.
  it.each<FormatoTarjeta>(['vertical', 'a5'])('%s: los dos textos entran en una línea dentro del marco', formato => {
    const { ctx, textos } = ctxFalso()
    configurarClubUrl('https://club.ejemplo.test')
    dibujarTarjeta(ctx as never, formato, { negocio: 'Negocio Ficticio', codigo: CODIGO, url: urlReferente(CODIGO), lugar: null }, REC)
    const dentro = 2 * (PLANOS[formato].placa.x + PLANOS[formato].placa.lado / 2) - 2 * PLANOS[formato].marco.inset
    for (const t of [TEXTOS_TARJETA.mostrar_en, TEXTOS_TARJETA.mostrar_es]) {
      const p = textos.find(x => x.t === t)!
      expect(t.length * Number(/([\d.]+)px/.exec(p.font)![1]) * 0.5, t).toBeLessThan(dentro)
    }
  })
  it('pie: la marca y el local solo si hay uno (LC-ML)', () => {
    expect(pieTarjeta('Local Uno')).toBe('SATORI SUSHI BAR · LOCAL UNO')
    expect(pieTarjeta(null)).toBe('SATORI SUSHI BAR')
    expect(pieTarjeta('  ')).toBe('SATORI SUSHI BAR')
  })
  it('se pintan el negocio, el código letra por letra, los dos textos y el pie', () => {
    configurarClubUrl('https://club.ejemplo.test')
    const { ctx, textos } = ctxFalso()
    dibujarTarjeta(ctx as never, 'vertical', { negocio: 'Negocio Ficticio', codigo: CODIGO, url: urlReferente(CODIGO), lugar: 'Local Uno' }, REC)
    const ts = textos.map(t => t.t)
    for (const t of [TEXTOS_TARJETA.recomendado, 'Negocio Ficticio', TEXTOS_TARJETA.mostrar_en, TEXTOS_TARJETA.mostrar_es]) expect(ts).toContain(t)
    expect(ts.filter(t => t.length === 1).join('')).toContain(CODIGO)
    expect(ts.filter(t => t.length === 1).join('')).toContain('SATORI SUSHI BAR · LOCAL UNO')
  })
  it('nombre largo: se achica hasta entrar; larguísimo: corta con «…» y entra igual', () => {
    const medir = (t: string, s: number) => t.length * s * 0.5
    expect(ajustarTexto('Corto', 100, 900, medir)).toEqual({ texto: 'Corto', size: 100 })
    const a = ajustarTexto('Un negocio de nombre bastante largo', 100, 900, medir)
    expect(a.size).toBeLessThan(100); expect(medir(a.texto, a.size)).toBeLessThanOrEqual(900)
    const b = ajustarTexto('x'.repeat(80), 100, 900, medir)
    expect(b.texto.endsWith('…')).toBe(true); expect(b.size).toBe(50); expect(medir(b.texto, b.size)).toBeLessThanOrEqual(900)
  })
  it('nombre grande: entra en una línea; más largo, dos líneas parejas; una palabra larguísima, «…»', () => {
    const medir = (t: string, s: number) => t.length * s * 0.5
    expect(ajustarNombre('Negocio Ficticio', 97, 900, medir)).toEqual({ lineas: ['Negocio Ficticio'], size: 97 })
    const uno = ajustarNombre('Un negocio algo largo', 97, 900, medir)   // 21 letras: achica, una línea
    expect(uno.lineas).toHaveLength(1); expect(uno.size).toBeLessThan(97); expect(uno.size).toBeGreaterThanOrEqual(97 * 0.62)
    const dos = ajustarNombre('Hotel y Restaurante de Nombre Muy Largo Ficticio', 97, 900, medir)
    expect(dos.lineas).toHaveLength(2)
    expect(dos.lineas.join(' ')).toBe('Hotel y Restaurante de Nombre Muy Largo Ficticio')
    for (const l of dos.lineas) expect(medir(l, dos.size)).toBeLessThanOrEqual(900)
    expect(dos.size).toBeLessThanOrEqual(97 * 0.6)
    const corto = ajustarNombre('X'.repeat(120), 97, 900, medir)
    expect(corto.lineas).toHaveLength(1); expect(corto.lineas[0].endsWith('…')).toBe(true)
  })
  it('nombre del archivo', () => {
    expect(archivoTarjeta('abcd2345', 'pdf')).toBe('satori-tarjeta-ABCD2345.pdf')
    expect(archivoTarjeta(CODIGO, 'png')).toBe('satori-tarjeta-ABCD2345.png')
  })
})

describe('salidas', () => {
  it('medidas: vertical 1080×1920 y A5 a 300 ppp', () => {
    expect(MEDIDAS.vertical).toEqual({ ancho: 1080, alto: 1920 })
    expect(MEDIDAS.a5).toEqual({ ancho: Math.round(148 / 25.4 * 300), alto: Math.round(210 / 25.4 * 300) })
    expect(A5_MM).toEqual({ ancho: 148, alto: 210 })
  })
  it('PDF: una página A5 con la imagen JPEG intacta y la xref apuntando a cada objeto', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 1, 2, 3, 4, 5, 0xff, 0xd9])
    const pdf = pdfConJpeg(jpeg, 1748, 2480)
    const txt = new TextDecoder('latin1').decode(pdf)
    expect(txt.startsWith('%PDF-1.4\n')).toBe(true)
    expect(txt).toContain('/MediaBox [0 0 419.53 595.28]')
    expect(txt).toContain('/Width 1748 /Height 2480')
    expect(txt).toContain('/Filter /DCTDecode /Length 9')
    expect(txt.trimEnd().endsWith('%%EOF')).toBe(true)
    // la imagen va tal cual
    const i = pdf.findIndex((b, k) => b === 0xff && pdf[k + 1] === 0xd8)
    expect([...pdf.subarray(i, i + jpeg.length)]).toEqual([...jpeg])
    // cada offset de la xref cae en «N 0 obj» y startxref en «xref»
    const offs = [...txt.matchAll(/^(\d{10}) 00000 n $/gm)].map(m => Number(m[1]))
    expect(offs).toHaveLength(5)
    offs.forEach((o, k) => expect(txt.slice(o, o + 8)).toBe(`${k + 1} 0 obj\n`))
    const sx = Number(/startxref\n(\d+)/.exec(txt)![1])
    expect(txt.slice(sx, sx + 4)).toBe('xref')
  })
})

describe('copias y piezas', () => {
  it('la copia de club-web es idéntica byte a byte (la app no importa club-web)', () => {
    expect(leer('club-web/src/tarjetaReferente.ts').equals(leer('src/modules/club/tarjetaReferente.ts'))).toBe(true)
  })
  it('las piezas del diseño están en los dos sitios (/tarjeta/) y son las mismas', () => {
    const app = readdirSync(new URL('public/tarjeta/', raiz)).sort()
    expect(app).toEqual(['daruma.jpg', 'koi-1.png', 'koi-2.png', 'logo.png'])
    for (const f of app) expect(leer(`public/tarjeta/${f}`).equals(leer(`club-web/public/tarjeta/${f}`)), f).toBe(true)
  })
  it('las letras que carga la tarjeta existen en los dos /fonts/', () => {
    const src = leer('src/modules/club/tarjetaReferente.ts').toString('utf8')
    const archivos = [...src.matchAll(/archivo: '([a-z0-9-]+)'/g)].map(m => m[1])
    expect(archivos.length).toBe(8)
    for (const a of archivos) for (const d of ['public/fonts', 'club-web/public/fonts']) {
      expect(leer(`${d}/${a}.woff2`).length, `${d}/${a}`).toBeGreaterThan(1000)
    }
  })
})
