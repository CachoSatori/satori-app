// D4 (14-nov, el dueño) · Autoalta en /alta: el socio puede validar su alta en caja HOY MISMO (no recién «en su
// próxima visita»). Mientras no la valide, el beneficio no aplica. ES y EN dicen lo mismo.
import { test, expect } from 'vitest'
import { TEXTOS } from './i18n'

test('alta_listo (ES): puede validarla hoy mismo; hasta entonces no hay beneficio', () => {
  expect(TEXTOS.es.alta_listo).toBe('¡Listo! Se activa la primera vez que lo use en caja; puede ser hoy mismo.')
  expect(TEXTOS.es.alta_listo).not.toMatch(/próxima visita/i)
})

test('alta_listo (EN): el mismo mensaje', () => {
  expect(TEXTOS.en.alta_listo).toMatch(/it can be today/)
  expect(TEXTOS.en.alta_listo).toMatch(/activates the first time you use it at the register/)
  expect(TEXTOS.en.alta_listo).not.toMatch(/next visit/i)
})
