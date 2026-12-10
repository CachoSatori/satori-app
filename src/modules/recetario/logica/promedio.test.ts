// R1 recetas — costo de un insumo con varios artículos. Datos ficticios.
import { describe, expect, it } from 'vitest'
import { costoFicha, type Catalogo } from './explosion'
import { aCostoInsumo, costoPromedioInsumo } from './promedio'

describe('promedio ponderado por cantidad base comprada', () => {
  it.each([
    [[{ costo_base: 2, cantidad_base_comprada: 1000 }], 2],
    [[{ costo_base: 2, cantidad_base_comprada: 3000 }, { costo_base: 4, cantidad_base_comprada: 1000 }], 2.5],
    [[{ costo_base: 1, cantidad_base_comprada: 500 }, { costo_base: 3, cantidad_base_comprada: 500 }], 2],
    // el artículo sin compras no pesa
    [[{ costo_base: 2, cantidad_base_comprada: 1000 }, { costo_base: 99, cantidad_base_comprada: 0 }], 2],
    [[{ costo_base: 0.5, cantidad_base_comprada: 200 }, { costo_base: 0.8, cantidad_base_comprada: 600 }, { costo_base: 1.1, cantidad_base_comprada: 200 }], 0.8],
  ])('%j ⇒ %s', (arts, esperado) => {
    const r = costoPromedioInsumo(arts)
    expect(r.ok && r.metodo).toBe('ponderado')
    expect(r.ok && r.costo_base).toBeCloseTo(esperado, 10)
  })
  it('no es el promedio simple cuando las cantidades difieren', () => {
    const r = costoPromedioInsumo([{ costo_base: 2, cantidad_base_comprada: 3000 }, { costo_base: 4, cantidad_base_comprada: 1000 }])
    expect(r.ok && r.costo_base).not.toBeCloseTo(3, 5)
    expect(r.ok && r.metodo === 'ponderado' && r.cantidad_total).toBe(4000)
  })
})

describe('sin compras y sin costo', () => {
  it('ninguna compra ⇒ promedio simple marcado como estimado', () => {
    const r = costoPromedioInsumo([{ costo_base: 2, cantidad_base_comprada: 0 }, { costo_base: 4, cantidad_base_comprada: 0 }])
    expect(r).toEqual({ ok: true, metodo: 'simple', estimado: true, costo_base: 3, descartados: 0 })
    expect(aCostoInsumo(r)).toEqual({ costo_base: 3, estimado: true })
  })
  it.each([
    [[]],
    [[{ costo_base: 0, cantidad_base_comprada: 100 }]],
    [[{ costo_base: -2, cantidad_base_comprada: 100 }]],
    [[{ costo_base: Number.NaN, cantidad_base_comprada: 100 }]],
  ])('%j ⇒ sin_costo (nunca 0)', arts => {
    const r = costoPromedioInsumo(arts)
    expect(r.ok).toBe(false)
    expect(aCostoInsumo(r)).toBeUndefined()
  })
  it('descarta y cuenta las filas inválidas', () => {
    const r = costoPromedioInsumo([
      { costo_base: 2, cantidad_base_comprada: 100 },
      { costo_base: 0, cantidad_base_comprada: 900 },
      { costo_base: 5, cantidad_base_comprada: -1 },
    ])
    expect(r).toEqual({ ok: true, metodo: 'ponderado', costo_base: 2, cantidad_total: 100, descartados: 2 })
  })
  it('ponderado ⇒ costo sin marca de estimado', () => {
    expect(aCostoInsumo(costoPromedioInsumo([{ costo_base: 2, cantidad_base_comprada: 10 }]))).toEqual({ costo_base: 2 })
  })
})

describe('de punta a punta con la ficha', () => {
  const cat: Catalogo = {
    insumos: { 'ins-x': { id: 'ins-x', unidad_base: 'g' } },
    recetas: { 'plato-x': { id: 'plato-x', rinde_cantidad: 1, rinde_unidad: 'porcion', lineas: [{ insumo_id: 'ins-x', cantidad: 100, unidad: 'g' }] } },
  }
  it('dos artículos ⇒ ficha con el ponderado', () => {
    const c = aCostoInsumo(costoPromedioInsumo([{ costo_base: 2, cantidad_base_comprada: 3000 }, { costo_base: 4, cantidad_base_comprada: 1000 }]))
    const r = costoFicha(cat, { 'ins-x': c! }, 'plato-x')
    expect(r.ok && r.estado === 'completo' && r.total).toBeCloseTo(250, 9)
  })
  it('sin costo ⇒ ficha incompleta', () => {
    const c = aCostoInsumo(costoPromedioInsumo([]))
    const r = costoFicha(cat, c ? { 'ins-x': c } : {}, 'plato-x')
    expect(r.ok && r.estado).toBe('incompleto')
  })
})
