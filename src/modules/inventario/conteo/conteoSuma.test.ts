// 267 · lógica pura: lo ya contado hoy (servidor + borrador) y el «+ Sumar». Datos ficticios.
import { describe, expect, it } from 'vitest'
import { VACIO, parsearLineas, sumarValores, valoresIniciales, type LugarConteo } from './conteoLogica'

const lugar = (envio: LugarConteo['envio']): LugarConteo => ({ id: 'L1', nombre: 'Heladera', orden: 1, envio,
  productos: [{ id: 'p1', nombre: 'A', unidad: 'botella', orden: 1 }, { id: 'p2', nombre: 'B', unidad: 'botella', orden: 2 }] })
const env = { tipo: 'parcial', aprobado: false, reconteo: false, reconteo_motivo: null }

describe('parsearLineas', () => {
  it('lista blanca: solo producto, número, cerradas/fracción válidas y confirmaciones', () => {
    const l = parsearLineas([{ producto_id: 'p1', cantidad: '2.5', cerradas: 2, fraccion: 0.5, costo: 999, stock: 3 },
      { producto_id: 'p2', cantidad: 1, fraccion: 0.3 }, { producto_id: '', cantidad: 1 }, { producto_id: 'p3', cantidad: null }])
    expect(l).toEqual([
      { producto_id: 'p1', cantidad: 2.5, cerradas: 2, fraccion: 0.5, gramos_confirmado: false, fuera_confirmado: false },
      { producto_id: 'p2', cantidad: 1, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false },
    ])
    expect(JSON.stringify(l)).not.toMatch(/costo|stock/)
  })
})

describe('valoresIniciales', () => {
  const lineas = [{ producto_id: 'p1', cantidad: 12, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: true },
    { producto_id: 'px', cantidad: 3, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false }]
  it('carga lo enviado (solo productos del lugar) y el borrador lo pisa', () => {
    expect(valoresIniciales(lugar({ ...env, lineas }), null)).toEqual({ p1: { ...VACIO, cantidad: 12, fuera_confirmado: true } })
    const b = { p1: { ...VACIO, cantidad: 20 }, p2: { ...VACIO, cantidad: 1 } }
    expect(valoresIniciales(lugar({ ...env, lineas }), b)).toEqual(b)
  })
  it('aprobado: no carga lo enviado', () => {
    expect(valoresIniciales(lugar({ ...env, aprobado: true, reconteo: true, lineas }), null)).toEqual({})
  })
})

describe('sumarValores', () => {
  it('enteros, fracciones y decimales', () => {
    expect(sumarValores({ ...VACIO, cantidad: 12 }, { ...VACIO, cantidad: 3 })).toMatchObject({ cantidad: 15, cerradas: null, fraccion: null })
    expect(sumarValores({ ...VACIO, cantidad: 12 }, { ...VACIO, cantidad: 3.5, cerradas: 3, fraccion: 0.5 }))
      .toMatchObject({ cantidad: 15.5, cerradas: 15, fraccion: 0.5 })
    expect(sumarValores({ ...VACIO, cantidad: 7.5, cerradas: 7, fraccion: 0.5 }, { ...VACIO, cantidad: 0.75, cerradas: 0, fraccion: 0.75 }))
      .toMatchObject({ cantidad: 8.25, cerradas: 8, fraccion: 0.25 })
    expect(sumarValores({ ...VACIO, cantidad: 1.2 }, { ...VACIO, cantidad: 0.1 })).toMatchObject({ cantidad: 1.3, fraccion: null })
  })
  it('vacío no suma; cambiar el número borra el «Sí, son N» viejo', () => {
    const base = { ...VACIO, cantidad: 40, fuera: true, fuera_confirmado: true }
    expect(sumarValores(base, VACIO)).toBe(base)
    expect(sumarValores(base, { ...VACIO, cantidad: 1 })).toMatchObject({ cantidad: 41, fuera: false, fuera_confirmado: false })
  })
})
