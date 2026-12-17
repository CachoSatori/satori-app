// (mig 275) Espejo de public._fe_receptor_cuenta: mismos casos que scripts/sql/275_pruebas.sql (C01, C27 y la huella).
// Datos ficticios.
import { describe, expect, it } from 'vitest'
import { CUENTA_VALIDA, cuentaDeReceptor, normalizarCuenta } from './cuentaReceptor'

describe('cuentaDeReceptor', () => {
  it.each([
    ['SOCIEDAD FICTICIA ( cuenta  a )', 'CUENTA A'],
    ['A (X) B ( cuenta   b )', 'CUENTA B'],          // los ÚLTIMOS paréntesis
    ['SOCIEDAD FICTICIA (cuenta b)', 'CUENTA B'],
    ['SIN PARENTESIS', null],
    ['X ()', null],
    ['X (   )', null],
    [null, null],
    ['', null],
  ])('%s → %s', (nombre, cuenta) => {
    expect(cuentaDeReceptor(nombre)).toBe(cuenta)
  })
})

describe('normalizarCuenta y CUENTA_VALIDA (check de la tabla y de proveedor_fe_cuenta_regla_guardar)', () => {
  it('junta espacios y pasa a mayúsculas', () => {
    expect(normalizarCuenta('  cuenta   a ')).toBe('CUENTA A')
  })
  it.each([['CUENTA A', true], ['A1', true], ['(((', false], ['', false], ['X'.repeat(41), false], ['X'.repeat(40), true]])(
    '%s válida: %s', (c, ok) => {
      expect(CUENTA_VALIDA.test(c)).toBe(ok)
    })
})
