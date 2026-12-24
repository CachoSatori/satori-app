// IDEA A-008 (18-dic) · la tarjeta para imprimir y si el navegador comparte archivos (lo usa «Guardar mi QR» en el iPhone).
import { describe, it, expect } from 'vitest'
import { comparteImagenes, nombreTarjeta } from './tarjetaCompartir'
import { TEXTOS_TARJETA, pieTarjeta } from './tarjetaReferente'
import { TEXTOS } from './i18n'

it('comparteImagenes: solo si comparte y acepta un PNG; sin eso, o si tira error, no', () => {
  const share = async () => {}
  expect(comparteImagenes({ share, canShare: d => (d.files ?? []).every(f => f.type === 'image/png') })).toBe(true)
  expect(comparteImagenes({})).toBe(false)
  expect(comparteImagenes({ share, canShare: () => false })).toBe(false)
  expect(comparteImagenes({ share, canShare: () => { throw new Error('x') } })).toBe(false)
})

describe('textos de la tarjeta y del portal en «usted»', () => {
  // Mismas palabras que usted.test.ts.
  const TUTEO_VOSEO = /(^|[^\p{L}])(tu|tus|te|ti|vos|sos|tenés|podés|mostrá|mostralo|guardá|guardalo|abrí|usá|tocá|descargá|compartí)(?=$|[^\p{L}])/iu
  it('los textos fijos de la tarjeta (los ve el huésped) y el pie', () => {
    for (const t of [...Object.values(TEXTOS_TARJETA), pieTarjeta('Local Uno')]) expect(TUTEO_VOSEO.test(t), t).toBe(false)
  })
  it('los botones del portal, en los dos idiomas', () => {
    for (const k of ['tarjeta_imprimir', 'tarjeta_generando', 'tarjeta_descargada', 'tarjeta_error'] as const) {
      expect(TEXTOS.es[k]).toBeTruthy(); expect(TEXTOS.en[k]).toBeTruthy()
      expect(TUTEO_VOSEO.test(TEXTOS.es[k]), k).toBe(false)
    }
    expect(TEXTOS.es.tarjeta_imprimir).toBe('Tarjeta para imprimir')
  })
})

// Seguimiento A-008 (mig 278): el nombre grande es el negocio; sin negocio (o sin la 278), el de la persona.
describe('nombreTarjeta', () => {
  it('con negocio: el negocio, sin espacios de más', () => {
    expect(nombreTarjeta({ nombre: 'Persona Ficticia', negocio: '  Posada Ficticia  ' })).toBe('Posada Ficticia')
  })
  it('negocio null, vacío o ausente (base sin la 278): el nombre de la persona', () => {
    expect(nombreTarjeta({ nombre: 'Persona Ficticia', negocio: null })).toBe('Persona Ficticia')
    expect(nombreTarjeta({ nombre: 'Persona Ficticia', negocio: '   ' })).toBe('Persona Ficticia')
    expect(nombreTarjeta({ nombre: 'Persona Ficticia' })).toBe('Persona Ficticia')
  })
})
