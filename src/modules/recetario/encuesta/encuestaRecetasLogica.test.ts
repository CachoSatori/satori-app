// Mig 280 · lógica pura de «Recetas · lo que falta». Datos ficticios.
import { describe, expect, it } from 'vitest'
import {
  buscarInsumos, cantidadValida, leerNumero, parsearEncuestaRecetas, siguienteSinRespuesta, textoPct, textoRespuesta,
  textoRespuestaGerencia, unidadesPara,
} from './encuestaRecetasLogica'

const BASE = {
  local: 'local-ficticio', area: 'barra', activa: true, faltan: 2, destraba_pct: 12.5,
  preguntas: [
    { id: 'q1', receta: 'Trago ficticio', receta_tipo: 'plato', tipo: 'cantidad', texto: '¿Cuánto lleva?', contexto: 'Pepino · línea en oz',
      opciones: [], admite: ['cantidad', 'no_lleva', 'no_se'], unidad_familia: 'ud', estado: 'pendiente', venta_pct: 12.5, precio: 999 },
    { id: 'q2', receta: 'Almíbar ficticio', receta_tipo: 'preparacion', tipo: 'inventado', texto: 'x', admite: ['no_se'] },
    { id: 'q3', receta: 'Salsa ficticia', receta_tipo: 'preparacion', tipo: 'sin_ficha', texto: '¿Cómo es?',
      opciones: [{ v: 'se_compra', t: 'Se compra hecha' }, { v: '', t: 'sin valor' }], admite: ['opcion', 'raro'], estado: 'salteada', venta_pct: 0 },
  ],
  jefes: [{ id: 'e1', nombre: 'Ana F.' }],
  insumos: [{ id: 'i1', nombre: 'Limón mandarina', unidad_base: 'ud', costo: 5 }, { id: 'i2', nombre: 'Leche de coco', unidad_base: 'ml' }],
}

describe('parsearEncuestaRecetas (lista blanca)', () => {
  it('lee lo conocido, descarta tipos raros y nunca copia claves de plata', () => {
    const e = parsearEncuestaRecetas(BASE)!
    expect(e.preguntas.map(p => p.id)).toEqual(['q1', 'q3'])
    expect(e.preguntas[1].admite).toEqual(['opcion'])
    expect(e.preguntas[1].opciones).toEqual([{ v: 'se_compra', t: 'Se compra hecha' }])
    expect(e.preguntas[1].estado).toBe('salteada')
    expect(JSON.stringify(e)).not.toMatch(/precio|costo|999/)
    expect(e.destrabaPct).toBe(12.5)
  })
  it('sin área o sin local: ilegible', () => {
    expect(parsearEncuestaRecetas({ ...BASE, area: 'sushi' })).toBeNull()
    expect(parsearEncuestaRecetas({ ...BASE, local: '' })).toBeNull()
  })
})

describe('unidades y cantidad', () => {
  it('con familia exigida, solo esa (como la base); rinde sin dash, pizca ni a gusto', () => {
    expect(unidadesPara({ tipo: 'cantidad', unidadFamilia: 'ud' })).toEqual(['ud', 'hoja', 'porcion'])
    const rinde = unidadesPara({ tipo: 'rinde', unidadFamilia: null })
    expect(rinde).not.toContain('pizca'); expect(rinde).not.toContain('a_gusto'); expect(rinde).toContain('porcion')
    expect(unidadesPara({ tipo: 'cantidad', unidadFamilia: null })).toContain('a_gusto')
  })
  it('número con coma o punto; a gusto sin número; 0 o vacío no', () => {
    expect(leerNumero('1,5')).toBe(1.5); expect(leerNumero('2')).toBe(2); expect(leerNumero('abc')).toBeNull(); expect(leerNumero('')).toBeNull()
    expect(cantidadValida(null, 'a_gusto')).toBe(true)
    expect(cantidadValida(0, 'g')).toBe(false); expect(cantidadValida(null, 'g')).toBe(false); expect(cantidadValida(3, null)).toBe(false)
    expect(cantidadValida(100001, 'g')).toBe(false)
  })
})

describe('buscador, textos y avance', () => {
  it('busca sin acentos ni mayúsculas, todas las palabras', () => {
    const ins = parsearEncuestaRecetas(BASE)!.insumos
    expect(buscarInsumos(ins, 'LIMON').map(i => i.id)).toEqual(['i1'])
    expect(buscarInsumos(ins, 'leche coco').map(i => i.id)).toEqual(['i2'])
    expect(buscarInsumos(ins, '  ')).toEqual([])
  })
  it('textos de respuesta y porcentaje con coma (nunca montos)', () => {
    const p = parsearEncuestaRecetas(BASE)!.preguntas[1]
    expect(textoRespuesta({ tipo: 'cantidad', cantidad: 1.5, unidad: 'oz' }, p, [])).toBe('1,5 oz')
    expect(textoRespuesta({ tipo: 'opcion', opcion: 'se_compra' }, p, [])).toBe('Se compra hecha')
    expect(textoRespuesta({ tipo: 'no_se' }, p, [])).toBe('No sé · preguntar al dueño')
    expect(textoRespuesta(undefined, p, [])).toBe('sin responder')
    expect(textoPct(12.54)).toBe('12,5 %')
    expect(textoRespuestaGerencia({ opciones: [], respuesta: { tipo: 'cantidad', cantidad: 2, unidad: 'ud', insumo: null, opcion: null } })).toBe('2 unidad')
    expect(textoRespuestaGerencia({ opciones: [], respuesta: null })).toBe('—')
  })
  it('siguiente sin respuesta, o el final', () => {
    expect(siguienteSinRespuesta(['a', 'b', 'c'], { b: 1 }, 0)).toBe(2)
    expect(siguienteSinRespuesta(['a', 'b', 'c'], { b: 1, c: 1 }, 0)).toBe(3)
  })
})
