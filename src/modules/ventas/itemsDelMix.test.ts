import { describe, expect, it } from 'vitest'
import { cambioDeSeccion, itemsDelMix, parteDeSeccion } from './itemsDelMix'
import type { CategoriaV2, MixV2, ProductoV2 } from './productosV2'

const prod = (clave: string, montoCts: number) => ({ clave, montoCts } as ProductoV2)
const cat = (categoria: string, montoCts: number, unidades: number, unidadesCero: number, itemsVendidos: number, productos: ProductoV2[] = []) =>
  ({ categoria, montoCts, unidades, unidadesCero, itemsVendidos, familias: [{ productos }] } as unknown as CategoriaV2)
const mix = (categorias: CategoriaV2[], sinDetalleCts = 0) => ({ categorias, sinDetalleCts, netaCts: categorias.reduce((s, c) => s + c.montoCts, sinDetalleCts) } as MixV2)

describe('itemsDelMix', () => {
  it('suma las columnas de la tabla; el rinde cuenta en el ticket y no en las unidades', () => {
    // Una botella que rinde 4 y dos platos, uno en ₡0.
    expect(itemsDelMix(mix([cat('bebida', 40_000, 1, 0, 4), cat('comida', 10_000, 2, 1, 1)]))).toEqual({ unidades: 3, unidadesCero: 1, ticketCts: 10_000 })
  })
  it('la venta de las facturas sin detalle no entra en el ticket', () => {
    expect(itemsDelMix(mix([cat('comida', 10_000, 1, 0, 1)], 90_000)).ticketCts).toBe(10_000)
  })
  it('el artículo de personas (PAX) no es un producto: no entra en las unidades, en las de ₡0 ni en el ticket, aunque trajera plata', () => {
    const sin = itemsDelMix(mix([cat('comida', 20_000, 3, 1, 2)]))
    expect(itemsDelMix(mix([cat('comida', 20_000, 3, 1, 2), cat('pax', 0, 50, 50, 0)]))).toEqual(sin)
    expect(itemsDelMix(mix([cat('comida', 20_000, 3, 1, 2), cat('pax', 9_000, 50, 0, 50)]))).toEqual(sin)
    expect(itemsDelMix(mix([cat('pax', 0, 50, 50, 0)]))).toEqual({ unidades: null, unidadesCero: 0, ticketCts: null })
  })
  it('sin datos es null, nunca 0', () => {
    for (const m of [null, mix([]), mix([], 5_000)]) expect(itemsDelMix(m)).toEqual({ unidades: null, unidadesCero: 0, ticketCts: null })
    expect(itemsDelMix(mix([cat('comida', 0, 3, 3, 0)])).ticketCts).toBeNull()       // todo en ₡0
  })
})

describe('parte de su sección', () => {
  it('es sobre la venta de su sección, no sobre la del período', () => {
    expect(parteDeSeccion(2_500, 10_000)).toBe(0.25)
    expect(parteDeSeccion(0, 0)).toBeNull()
  })
  it('cambio en puntos contra la base; el que no estaba, contra 0; sin sección en la base, null', () => {
    const ahora = cat('comida', 100, 0, 0, 0)
    const base = mix([cat('comida', 200, 0, 0, 0, [prod('c:1', 20)])])
    expect(cambioDeSeccion(prod('c:1', 25), ahora, base)).toBeCloseTo(15)
    expect(cambioDeSeccion(prod('c:9', 25), ahora, base)).toBeCloseTo(25)
    expect(cambioDeSeccion(prod('c:1', 25), ahora, null)).toBeNull()
    expect(cambioDeSeccion(prod('c:1', 25), ahora, mix([cat('bebida', 200, 0, 0, 0)]))).toBeNull()
  })
})
