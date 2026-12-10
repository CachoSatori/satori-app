// R1 recetas — contrato de la tabla de unidades de receta. Datos ficticios.
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { ML_POR_GALON, ML_POR_OZ_LIQUIDA } from '../../../shared/fe/conversiones'
import {
  aBase, baseDe, ML_POR_CDA, ML_POR_CDTA, ML_POR_GALON_RECETA, ML_POR_OZ_RECETA, normalizarUnidad, UNIDAD_RECETA,
} from './unidades'

const codigo = (f: string) => fs.readFileSync(path.resolve(__dirname, f), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

describe('dos onzas: receta (30 ml, D-G23-7) y compras (29,5735 ml)', () => {
  it('valores', () => {
    expect(ML_POR_OZ_RECETA).toBe(30)
    expect(ML_POR_OZ_LIQUIDA).toBe(29.5735)
  })
  it('no se unifican: son constantes distintas y la de receta no lee la de compras', () => {
    expect(ML_POR_OZ_RECETA).not.toBe(ML_POR_OZ_LIQUIDA)
    expect(UNIDAD_RECETA.oz).toEqual({ base: 'ml', mult: 30 })
    expect(codigo('unidades.ts')).not.toMatch(/ML_POR_OZ_LIQUIDA|29[.,]57/)
  })
  it('1 oz de receta = 30 ml exactos; 10 oz = 300 ml', () => {
    expect(aBase(1, 'oz', 'ml')).toEqual({ ok: true, cantidad: 30, base: 'ml' })
    expect(aBase(10, 'oz', 'ml')).toEqual({ ok: true, cantidad: 300, base: 'ml' })
  })
  it('galón = 3785 ml, el mismo de compras', () => {
    expect(ML_POR_GALON_RECETA).toBe(3785)
    expect(ML_POR_GALON_RECETA).toBe(ML_POR_GALON)
  })
})

describe('tabla: unidad de receta → base del insumo', () => {
  it.each([
    [250, 'g', 'g', 250],
    [1.5, 'kg', 'g', 1500],
    [40, 'ml', 'ml', 40],
    [0.75, 'l', 'ml', 750],
    [2, 'gal', 'ml', 7570],
    [1.5, 'oz', 'ml', 45],
    [2, 'cdta', 'ml', 10],
    [3, 'cda', 'ml', 45],
    [4, 'ud', 'ud', 4],
    [6, 'hoja', 'ud', 6],
    [1, 'porcion', 'ud', 1],
    [3, 'Unidad', 'ud', 3],
    [2, 'cucharadas', 'ml', 30],
    [1, 'Onza', 'ml', 30],
    [500, 'GR', 'g', 500],
    [2, 'litros', 'ml', 2000],
  ] as const)('%s %s → %s %s', (cant, u, base, esperado) => {
    const r = aBase(cant, u, base)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.cantidad).toBeCloseTo(esperado, 10)
  })
  it('cdta = 5 ml, cda = 15 ml', () => {
    expect(ML_POR_CDTA).toBe(5)
    expect(ML_POR_CDA).toBe(15)
  })
})

describe('no costean: dash, pizca, a gusto (nunca 0)', () => {
  it.each([
    [2, 'dash'], [1, 'pizca'], [null, 'a gusto'], [null, 'A GUSTO'], [undefined, 'al gusto'], [3, 'dashes'],
  ] as const)('%s %s ⇒ no_costea', (cant, u) => {
    for (const base of ['g', 'ml', 'ud'] as const) {
      expect(aBase(cant, u, base)).toEqual({ ok: false, motivo: 'no_costea' })
    }
  })
})

describe('sin dato ⇒ motivo, nunca factor 1 ni 0', () => {
  it.each([[0], [-5], [Number.NaN], [null], [undefined], [Number.POSITIVE_INFINITY]])('cantidad %s ⇒ cantidad_invalida', c => {
    expect(aBase(c as number, 'g', 'g')).toEqual({ ok: false, motivo: 'cantidad_invalida' })
  })
  it.each([['taza'], [''], [null], ['puñado']])('unidad «%s» ⇒ unidad_desconocida', u => {
    expect(aBase(10, u, 'g')).toEqual({ ok: false, motivo: 'unidad_desconocida' })
  })
  it('ml contra insumo en g sin conversión ⇒ sin_conversion (no factor 1)', () => {
    expect(aBase(100, 'ml', 'g')).toEqual({ ok: false, motivo: 'sin_conversion' })
    expect(aBase(100, 'g', 'ml')).toEqual({ ok: false, motivo: 'sin_conversion' })
    expect(aBase(2, 'ud', 'g')).toEqual({ ok: false, motivo: 'sin_conversion' })
    expect(aBase(2, 'oz', 'g')).toEqual({ ok: false, motivo: 'sin_conversion' })
  })
  it('conversión inválida (0, negativa, NaN) o de la otra base ⇒ sin_conversion', () => {
    expect(aBase(100, 'ml', 'g', { ml: 0 })).toEqual({ ok: false, motivo: 'sin_conversion' })
    expect(aBase(100, 'ml', 'g', { ml: -1 })).toEqual({ ok: false, motivo: 'sin_conversion' })
    expect(aBase(100, 'ml', 'g', { ml: Number.NaN })).toEqual({ ok: false, motivo: 'sin_conversion' })
    expect(aBase(100, 'ml', 'g', { ud: 50 })).toEqual({ ok: false, motivo: 'sin_conversion' })
  })
  it('con conversión explícita sí convierte', () => {
    expect(aBase(100, 'ml', 'g', { ml: 0.9 })).toEqual({ ok: true, cantidad: 90, base: 'g' })
    expect(aBase(3, 'ud', 'g', { ud: 50 })).toEqual({ ok: true, cantidad: 150, base: 'g' })
    expect(aBase(1, 'oz', 'g', { ml: 2 })).toEqual({ ok: true, cantidad: 60, base: 'g' })
    expect(aBase(120, 'g', 'ud', { g: 1 / 60 })).toMatchObject({ ok: true, base: 'ud' })
  })
})

describe('normalizarUnidad y baseDe', () => {
  it('alias y acentos', () => {
    expect(normalizarUnidad('Porción')).toBe('porcion')
    expect(normalizarUnidad(' CDTA. ')).toBe('cdta')
    expect(normalizarUnidad('Galón')).toBe('gal')
    expect(normalizarUnidad('xyz')).toBeNull()
  })
  it('base de cada unidad; las que no costean no tienen base', () => {
    expect([baseDe('kg'), baseDe('l'), baseDe('hoja'), baseDe('pizca'), baseDe('nada')]).toEqual(['g', 'ml', 'ud', null, null])
  })
})
