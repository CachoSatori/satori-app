// Incidente del 31-dic: «hoy», «ayer» y «madrugada» son de Costa Rica. Bordes: 05:59 / 06:00, 1-ene y fin de mes.
import { describe, it, expect } from 'vitest'
import { diaAnterior, diaConNombre, relojCaja } from './jornada'

describe('relojCaja', () => {
  it.each([
    ['23:59 del 31-dic', '2027-01-01T05:59:00Z', '2026-12-31', '2026-12-30', false],
    ['00:00 del 1-ene',  '2027-01-01T06:00:00Z', '2027-01-01', '2026-12-31', true],
    ['00:30 del 1-ene',  '2027-01-01T06:30:00Z', '2027-01-01', '2026-12-31', true],
    ['05:59 del 1-ene',  '2027-01-01T11:59:59Z', '2027-01-01', '2026-12-31', true],
    ['06:00 del 1-ene',  '2027-01-01T12:00:00Z', '2027-01-01', '2026-12-31', false],
    ['12:00 del 1-ene',  '2027-01-01T18:00:00Z', '2027-01-01', '2026-12-31', false],
    ['00:30 del 1-mar',  '2027-03-01T06:30:00Z', '2027-03-01', '2027-02-28', true],
    ['00:30 del 1-mar bisiesto', '2028-03-01T06:30:00Z', '2028-03-01', '2028-02-29', true],
  ])('%s', (_c, iso, hoy, ayer, madrugada) => {
    expect(relojCaja(new Date(iso))).toEqual({ hoy, ayer, madrugada })
  })
})
it('diaAnterior cruza mes y año', () => {
  expect(diaAnterior('2027-01-01')).toBe('2026-12-31')
  expect(diaAnterior('2026-12-01')).toBe('2026-11-30')
})
it('diaConNombre', () => expect(diaConNombre('2026-12-31')).toBe('jueves 31-dic'))
