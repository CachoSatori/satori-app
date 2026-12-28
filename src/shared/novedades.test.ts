// @vitest-environment happy-dom
// Novedades de Inventario: interruptores solo del owner, por usuario y por local.
import { describe, expect, it, beforeEach } from 'vitest'
import { guardarVerNovedad, leerVerNovedad } from './novedades'

beforeEach(() => localStorage.clear())

// PASE-226 §9 (dueño 5-dic, opción b): la novedad de pantalla del cruce, mismo mecanismo, clave aparte.
describe('novedad cruce226 (interruptor solo-owner)', () => {
  it('por usuario y por local; solo el owner la guarda y la lee', () => {
    expect(leerVerNovedad('cruce226', 'owner', 'u1', 'local-a')).toBe(false)
    expect(guardarVerNovedad('cruce226', 'owner', 'u1', 'local-a', true)).toBe(true)
    expect(leerVerNovedad('cruce226', 'owner', 'u1', 'local-a')).toBe(true)
    expect(leerVerNovedad('cruce226', 'owner', 'u1', 'local-b')).toBe(false)
    expect(leerVerNovedad('cruce226', 'owner', 'u2', 'local-a')).toBe(false)
    for (const rol of ['contador', 'manager', 'cajero', '', null]) {
      expect(guardarVerNovedad('cruce226', rol, 'u3', 'local-a', true)).toBe(false)
    }
    localStorage.setItem('inv.novedad.cruce226:u3:local-a', '1')
    expect(leerVerNovedad('cruce226', 'manager', 'u3', 'local-a')).toBe(false)
    expect(leerVerNovedad('cruce226', 'contador', 'u3', 'local-a')).toBe(false)
    expect(guardarVerNovedad('cruce226', 'owner', 'u1', 'local-a', false)).toBe(true)
    expect(leerVerNovedad('cruce226', 'owner', 'u1', 'local-a')).toBe(false)
    expect(leerVerNovedad('cruce226', 'owner', 'u1', null)).toBe(false)
  })
})

// Mig 239: «Cobertura de fotos» (medidor solo owner), mismo mecanismo, clave aparte.
describe('novedad cobertura239 (interruptor solo-owner)', () => {
  it('por usuario y por local; solo el owner; no prende el cruce', () => {
    expect(leerVerNovedad('cobertura239', 'owner', 'u9', 'local-a')).toBe(false)
    expect(guardarVerNovedad('cobertura239', 'owner', 'u9', 'local-a', true)).toBe(true)
    expect(leerVerNovedad('cobertura239', 'owner', 'u9', 'local-a')).toBe(true)
    expect(leerVerNovedad('cobertura239', 'owner', 'u9', 'local-b')).toBe(false)
    expect(leerVerNovedad('cruce226', 'owner', 'u9', 'local-a')).toBe(false)
    for (const rol of ['contador', 'manager', 'cajero', '', null]) {
      expect(guardarVerNovedad('cobertura239', rol, 'u8', 'local-a', true)).toBe(false)
    }
    localStorage.setItem('inv.novedad.cobertura239:u8:local-a', '1')
    expect(leerVerNovedad('cobertura239', 'manager', 'u8', 'local-a')).toBe(false)
    expect(guardarVerNovedad('cobertura239', 'owner', 'u9', 'local-a', false)).toBe(true)
    expect(leerVerNovedad('cobertura239', 'owner', 'u9', 'local-a')).toBe(false)
  })
})
