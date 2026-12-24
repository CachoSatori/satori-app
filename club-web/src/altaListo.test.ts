// D4 (14-nov, el dueño): puede ser HOY MISMO. Decisión del dueño (22-dic): sin validación aparte; se activa la primera vez que
// lo use. (24-dic) El QR se muestra ANTES de pedir la cuenta: al pagar ya es tarde y hay que rehacer la factura.
import { test, expect } from 'vitest'
import { TEXTOS } from './i18n'

const ANTES = { es: /antes de pedir la cuenta/, en: /before you ask for the check/ }
const L = ['es', 'en'] as const
test.each(L)('%s: el alta, «¡Listo!», el pase y el portal pendiente dicen cuándo se activa; nunca que es automático', l => {
  for (const k of ['alta_activa', 'alta_listo', 'pase_activa', 'socio_pendiente'] as const) {
    expect(TEXTOS[l][k], k).toMatch(/se activa (la primera vez|con su primera visita)|activated (the first time|on your first visit)/i)
    expect(TEXTOS[l][k], k).not.toMatch(/valid|confirma|confirms|autom[aá]tic|próxima visita|next visit/i)
  }
  expect(TEXTOS[l].alta_activa).toMatch(/Puede ser hoy|It can be today/)
  expect(TEXTOS[l].alta_sub).toMatch(/^Para quienes viven en la zona\.|^For people who live in the area\./)
})
test.each(L)('%s: todo lo que dice cuándo mostrar el QR del socio o del cupón dice «antes de pedir la cuenta»', l => {
  const t = TEXTOS[l]
  for (const s of [t.antes_cuenta, t.cupon_img_uso('x'), t.alta_listo, t.alta_listo_sin_link, t.pase_muestre, t.pase_pasos[1], t.socio_pendiente,
    t.socio_activo, t.socio_qr_txt, t.s_txt, t.qr_img_uso]) expect(s).toMatch(ANTES[l])
})
test.each(L)('%s: ningún texto fijo manda a mostrar el QR al pagar', l => {
  for (const [k, v] of Object.entries(TEXTOS[l])) expect(String(v), k).not.toMatch(/al pagar|when you pay|when paying/i)
})
test.each(L)('%s: a quien ya era socio no se le promete que la caja lo identifica; se le dice qué hacer si perdió su QR', l => {
  expect(TEXTOS[l].alta_listo_sin_link).not.toMatch(/identific|identify/i)
  for (const k of ['alta_listo_sin_link', 'alta_guarde'] as const) expect(TEXTOS[l][k]).toMatch(/encargado|manager/)
})
