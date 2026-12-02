// AUD-296: una sola tabla de conversiones. Contrato: la §2.2 (`sugerencias.ts`, desde UnidadMedida) y la lectura de la
// descripción (`contenidoDelDetalle.ts`) dan el MISMO número para la misma medida, y ninguna de las dos escribe el número
// a mano (los dos leen `conversiones.ts`). Datos ficticios.
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { G_POR_KG, G_POR_LB, G_POR_OZ, MEDIDA_BASE, ML_POR_CL, ML_POR_GALON, ML_POR_L, ML_POR_OZ_LIQUIDA } from './conversiones'
import { contenidoDelDetalle, ML_POR_GALON as ML_POR_GALON_DETALLE } from './contenidoDelDetalle'
import { factorUnidad, tamanoDelNombre } from './sugerencias'

// el código sin comentarios (los comentarios pueden nombrar «453,592 g» para explicarse)
const codigo = (f: string) => fs.readFileSync(path.resolve(__dirname, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

describe('conversiones — tabla única (AUD-296)', () => {
  it('los valores (onza y libra avoirdupois, galón de EE. UU.)', () => {
    expect([G_POR_KG, G_POR_LB, G_POR_OZ, ML_POR_L, ML_POR_GALON]).toEqual([1000, 453.592, 28.3495, 1000, 3785])
    expect(MEDIDA_BASE.oz).toEqual({ base: 'g', mult: G_POR_OZ })
    expect(ML_POR_GALON_DETALLE).toBe(ML_POR_GALON)
    expect([ML_POR_CL, ML_POR_OZ_LIQUIDA]).toEqual([10, 29.5735])
    expect(contenidoDelDetalle('Vino ficticio 75cl', 'Unid', 'BOT')).toMatchObject({ base: 'ml', porUnidad: 750, confianza: 'alta' })
  })
  // 10 000 unidades para que la diferencia de la 296 (28,35 vs 28,3495) no se esconda en el redondeo de la descripción
  it.each([
    ['Oz', 'g', '10000 oz'], ['Kg', 'g', '10000 kg'], ['g', 'g', '10000 g'],
    ['L', 'litro', '10000 L'], ['mL', 'litro', '10000 ml'], ['Gal', 'litro', '10000 gal'],
  ])('gemelas: 1 %s → %s por la tabla = lo que lee la descripción de «%s» / 10 000', (fe, prod, detalle) => {
    const c = contenidoDelDetalle(`Producto ficticio ${detalle}`, 'Unid', 'BOT')
    const porTabla = (factorUnidad(fe, prod) as number) * 10000 * (prod === 'litro' ? ML_POR_L : 1)
    expect(c.factorPropuesto).toBeCloseTo(porTabla, 6)
  })
  it('el tamaño del nombre usa la misma tabla (kg y ml)', () => {
    expect(tamanoDelNombre('Producto ficticio 2 kg', 'g')).toBe(2 * G_POR_KG)
    expect(tamanoDelNombre('Producto ficticio 250 ml', 'litro')).toBe(250 / ML_POR_L)
  })
  it('ni sugerencias.ts ni contenidoDelDetalle.ts escriben un factor de conversión a mano', () => {
    for (const f of ['sugerencias.ts', 'contenidoDelDetalle.ts']) {
      expect(codigo(f)).not.toMatch(/\b(28[.,]35\d*|29[.,]57\d*|453[.,]59\d*|3[.,]785|3785|0[.,]001)\b/)
    }
  })
})
