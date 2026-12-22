// D4 (14-nov, el dueño): puede ser HOY MISMO, no recién «en su próxima visita». Decisión del dueño (22-dic): sin validación
// aparte; se activa la primera vez que lo use en caja. ES y EN dicen lo mismo, y nunca que es automático.
import { test, expect } from 'vitest'
import { TEXTOS } from './i18n'

const activacion = { es: /se activa la primera vez que lo use/i, en: /is activated the first time you use it/i }
test.each(['es', 'en'] as const)('%s: el alta, «¡Listo!» y el portal pendiente dicen cuándo se activa y que hay que usarlo en caja', l => {
  for (const k of ['alta_sub', 'alta_listo', 'socio_pendiente'] as const) {
    expect(TEXTOS[l][k], k).toMatch(activacion[l])
    expect(TEXTOS[l][k], k).toMatch(/en caja|at the register/)
    expect(TEXTOS[l][k], k).not.toMatch(/valid|confirma|confirms|autom[aá]tic|próxima visita|next visit/i)
  }
})
test('«¡Listo!»: muestre su QR, puede ser hoy mismo; el alta conserva para quiénes es', () => {
  expect(TEXTOS.es.alta_listo).toMatch(/Muestre su QR de socio en caja.*hoy mismo/)
  expect(TEXTOS.en.alta_listo).toMatch(/Show your member QR at the register.*today/)
  expect(TEXTOS.es.alta_sub).toMatch(/^Para quienes viven en la zona\./)
  expect(TEXTOS.en.alta_sub).toMatch(/^For people who live in the area\./)
})
test.each(['es', 'en'] as const)('%s: a quien ya era socio no se le promete que la caja lo identifica; se le dice qué hacer si perdió su QR', l => {
  expect(TEXTOS[l].alta_listo_sin_link).not.toMatch(/identific|identify/i)
  for (const k of ['alta_listo_sin_link', 'alta_guarde'] as const) expect(TEXTOS[l][k]).toMatch(/encargado|manager/)
})
