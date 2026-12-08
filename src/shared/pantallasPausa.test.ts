// @vitest-environment happy-dom
// Compras P1 (SPEC-bandeja-compras-ia §6 fila 1): lista de pantallas en pausa e interruptor solo del owner, por local.
import { describe, expect, it, beforeEach } from 'vitest'
import {
  PANTALLAS_EN_PAUSA, estadoPestana, guardarVerNovedad, guardarVerPausa, leerVerNovedad, leerVerPausa, AVISO_PAUSA_TEXTO, AVISO_PAUSA_TITULO,
} from './pantallasPausa'

beforeEach(() => localStorage.clear())

describe('pantallas en pausa', () => {
  it('la lista es la de la spec: Stock, Revisión, Ingredientes, Recetas, Consumo, Food cost, Movimientos', () => {
    expect([...PANTALLAS_EN_PAUSA].sort()).toEqual(
      ['consumo', 'dashboard', 'foodcost', 'ingredientes', 'movimientos', 'recetas', 'revision'])
  })
  it('Facturas, Cruce y Líneas y costos siguen activas', () => {
    for (const id of ['fe', 'cruce', 'costos']) expect(estadoPestana(id, ['owner'], 'owner', false)).toBe('visible')
  })
  it('estado por rol e interruptor', () => {
    expect(estadoPestana('recetas', ['owner', 'manager'], 'manager', true)).toBe('en_pausa')
    expect(estadoPestana('recetas', ['owner', 'manager'], 'owner', false)).toBe('en_pausa')
    expect(estadoPestana('recetas', ['owner', 'manager'], 'owner', true)).toBe('visible')
    expect(estadoPestana('recetas', ['owner', 'manager'], 'contador', true)).toBe('sin_permiso')
    expect(estadoPestana('recetas', ['owner', 'manager'], '', true)).toBe('sin_permiso')
  })
  it('el interruptor es por usuario y por local, y solo lo guarda el owner', () => {
    expect(guardarVerPausa('owner', 'u1', 'local-a', true)).toBe(true)
    expect(leerVerPausa('owner', 'u1', 'local-a')).toBe(true)
    expect(leerVerPausa('owner', 'u1', 'local-b')).toBe(false)
    expect(leerVerPausa('owner', 'u2', 'local-a')).toBe(false)
    expect(guardarVerPausa('manager', 'u3', 'local-a', true)).toBe(false)
    expect(localStorage.length).toBe(1)
    localStorage.setItem('inv.pausa.ver:u3:local-a', '1')
    expect(leerVerPausa('manager', 'u3', 'local-a')).toBe(false)
    expect(guardarVerPausa('owner', 'u1', 'local-a', false)).toBe(true)
    expect(leerVerPausa('owner', 'u1', 'local-a')).toBe(false)
    expect(leerVerPausa('owner', null, 'local-a')).toBe(false)
  })
  it('el aviso va con voseo y sin «usted»', () => {
    expect(`${AVISO_PAUSA_TITULO} ${AVISO_PAUSA_TEXTO}`).toMatch(/Seguí/)
    expect(`${AVISO_PAUSA_TITULO} ${AVISO_PAUSA_TEXTO}`).not.toMatch(/usted|Siga /i)
  })
})

// PASE-226 §9 (dueño 5-dic, opción b): la novedad de pantalla del cruce, mismo mecanismo, clave aparte.
describe('novedad cruce226 (interruptor solo-owner)', () => {
  it('por usuario y por local; solo el owner la guarda y la lee; no se mezcla con «pantallas en pausa»', () => {
    expect(leerVerNovedad('cruce226', 'owner', 'u1', 'local-a')).toBe(false)
    expect(guardarVerNovedad('cruce226', 'owner', 'u1', 'local-a', true)).toBe(true)
    expect(leerVerNovedad('cruce226', 'owner', 'u1', 'local-a')).toBe(true)
    expect(leerVerNovedad('cruce226', 'owner', 'u1', 'local-b')).toBe(false)
    expect(leerVerNovedad('cruce226', 'owner', 'u2', 'local-a')).toBe(false)
    expect(leerVerPausa('owner', 'u1', 'local-a')).toBe(false)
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

// Mig 239: «Cobertura de fotos» (medidor solo owner), mismo mecanismo, clave aparte de las otras dos.
describe('novedad cobertura239 (interruptor solo-owner)', () => {
  it('por usuario y por local; solo el owner; no prende ni el cruce ni las pantallas en pausa', () => {
    expect(leerVerNovedad('cobertura239', 'owner', 'u9', 'local-a')).toBe(false)
    expect(guardarVerNovedad('cobertura239', 'owner', 'u9', 'local-a', true)).toBe(true)
    expect(leerVerNovedad('cobertura239', 'owner', 'u9', 'local-a')).toBe(true)
    expect(leerVerNovedad('cobertura239', 'owner', 'u9', 'local-b')).toBe(false)
    expect(leerVerNovedad('cruce226', 'owner', 'u9', 'local-a')).toBe(false)
    expect(leerVerPausa('owner', 'u9', 'local-a')).toBe(false)
    for (const rol of ['contador', 'manager', 'cajero', '', null]) {
      expect(guardarVerNovedad('cobertura239', rol, 'u8', 'local-a', true)).toBe(false)
    }
    localStorage.setItem('inv.novedad.cobertura239:u8:local-a', '1')
    expect(leerVerNovedad('cobertura239', 'manager', 'u8', 'local-a')).toBe(false)
    expect(guardarVerNovedad('cobertura239', 'owner', 'u9', 'local-a', false)).toBe(true)
    expect(leerVerNovedad('cobertura239', 'owner', 'u9', 'local-a')).toBe(false)
  })
})
