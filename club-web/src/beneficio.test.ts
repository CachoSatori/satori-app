// E8 (22-dic) · el beneficio que se le dice al socio no puede ser distinto del que aplica la caja.
import { test, expect } from 'vitest'
import { BENEFICIO_ALTA, beneficioVigente, textoBeneficio } from './beneficio'
import { TEXTOS } from './i18n'

test('activo: la primera promoción vigente que vale para socios (el orden lo da la base); las de otros roles no', () => {
  expect(beneficioVigente([{ para: ['referente'], beneficio: '30 %' }, { para: ['socio'], beneficio: '10 % + 1 cortesía' }, { para: ['todos'], beneficio: '5 %' }])).toBe('10 % + 1 cortesía')
  expect(beneficioVigente([{ para: ['todos'], beneficio: '5 %' }])).toBe('5 %')
})
test('sin promoción para socios: «»; si el dato no vino: null (no se promete nada)', () => {
  expect(beneficioVigente([])).toBe('')
  expect(beneficioVigente([{ para: ['referente'], beneficio: '30 %' }, null])).toBe('')
  expect(beneficioVigente(undefined)).toBeNull()
})
test('mismos números en ES y EN, para los dos beneficios posibles', () => {
  expect(textoBeneficio('15 %', 'es')).toBe('15\u00a0% de descuento')
  expect(textoBeneficio('10 % + 1 cortesía', 'es')).toBe('10\u00a0% de descuento + 1 cortesía')
  expect(textoBeneficio('15 %', 'en')).toBe('15% off')
  expect(textoBeneficio('10 % + 1 cortesía', 'en')).toBe('10% off + 1 complimentary item')
  expect(textoBeneficio('2 cortesías', 'en')).toBe('2 complimentary items')
})
test('el dueño lanza con 15 % (22-dic): cambiar la constante va el mismo día que la promo «Local Club»', () => {
  expect(BENEFICIO_ALTA).toBe('15 %')
})
test('la constante del alta tiene el formato de la base (club_promo_beneficio) y el alta aclara desde cuándo vale', () => {
  expect(BENEFICIO_ALTA).toMatch(/^\d+(\.\d+)? %( \+ (1 cortesía|\d+ cortesías))?$/)
  expect(TEXTOS.es.alta_beneficio(BENEFICIO_ALTA)).toMatch(/desde la primera vez que lo use en caja\.$/)
  expect(TEXTOS.en.alta_beneficio(BENEFICIO_ALTA)).toMatch(/from the first time you use it at the register\.$/)
})
