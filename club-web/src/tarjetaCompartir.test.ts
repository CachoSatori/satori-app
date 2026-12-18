// IDEA A-008 (18-dic) · «Compartir por WhatsApp» de la tarjeta en el portal: con Web Share de archivos, el PNG; sin eso,
// wa.me con el mensaje de siempre y el link de la tarjeta (`/r/<código>`), nunca el del portal.
import { describe, it, expect } from 'vitest'
import { accionCompartirTarjeta, comparteImagenes } from './tarjetaCompartir'
import { linkAnfitrion, mensajeWhatsapp } from './compartir'
import { TEXTOS_TARJETA, pieTarjeta } from './tarjetaReferente'
import { TEXTOS } from './i18n'

const LINK = linkAnfitrion('https://club.ejemplo.test', 'ABCD2345')!
const TEXTO = mensajeWhatsapp('es', 'Satori Sushi Bar', null, LINK)
const png = new File([new Uint8Array([137, 80, 78, 71])], 'satori-tarjeta-ABCD2345.png', { type: 'image/png' })

describe('accionCompartirTarjeta', () => {
  it('sin Web Share (computadora o navegador viejo): abre wa.me con el texto y el link /r/', () => {
    const a = accionCompartirTarjeta({}, png, TEXTO)
    expect(a.tipo).toBe('whatsapp')
    const url = (a as { url: string }).url
    expect(url.startsWith('https://wa.me/?text=')).toBe(true)
    const texto = decodeURIComponent(url.split('?text=')[1])
    expect(texto).toBe(TEXTO)
    expect(texto).toContain('https://club.ejemplo.test/r/ABCD2345')
    expect(texto).not.toContain('/p/')
  })
  it('con share pero sin archivos (canShare dice que no): wa.me igual', () => {
    const nav = { share: async () => {}, canShare: () => false }
    expect(comparteImagenes(nav)).toBe(false)
    expect(accionCompartirTarjeta(nav, png, TEXTO).tipo).toBe('whatsapp')
  })
  it('canShare que tira error: se trata como «no comparte»', () => {
    const nav = { share: async () => {}, canShare: () => { throw new Error('x') } }
    expect(accionCompartirTarjeta(nav, png, TEXTO).tipo).toBe('whatsapp')
  })
  it('comparte archivos y la imagen está lista: el menú de compartir con el PNG y el mensaje', () => {
    const nav = { share: async () => {}, canShare: (d: ShareData) => (d.files ?? []).every(f => f.type === 'image/png') }
    const a = accionCompartirTarjeta(nav, png, TEXTO)
    expect(a).toEqual({ tipo: 'archivo', datos: { files: [png], text: TEXTO } })
  })
  it('comparte archivos pero la imagen todavía no está: esperar (no se abre nada fuera del toque)', () => {
    const nav = { share: async () => {}, canShare: () => true }
    expect(accionCompartirTarjeta(nav, null, TEXTO)).toEqual({ tipo: 'esperar' })
  })
})

describe('textos de la tarjeta y del portal en «usted»', () => {
  // Mismas palabras que usted.test.ts.
  const TUTEO_VOSEO = /(^|[^\p{L}])(tu|tus|te|ti|vos|sos|tenés|podés|mostrá|mostralo|guardá|guardalo|abrí|usá|tocá|descargá|compartí)(?=$|[^\p{L}])/iu
  it('los textos fijos de la tarjeta (los ve el huésped) y el pie', () => {
    for (const t of [...Object.values(TEXTOS_TARJETA), pieTarjeta('Local Uno')]) expect(TUTEO_VOSEO.test(t), t).toBe(false)
  })
  it('los botones del portal, en los dos idiomas', () => {
    for (const k of ['tarjeta_titulo', 'tarjeta_txt', 'tarjeta_imprimir', 'tarjeta_compartir', 'tarjeta_otra_vez', 'tarjeta_error'] as const) {
      expect(TEXTOS.es[k]).toBeTruthy(); expect(TEXTOS.en[k]).toBeTruthy()
      expect(TUTEO_VOSEO.test(TEXTOS.es[k]), k).toBe(false)
    }
    expect(TEXTOS.es.tarjeta_imprimir).toBe('Descargar para imprimir')
    expect(TEXTOS.es.tarjeta_compartir).toBe('Compartir por WhatsApp')
  })
})
