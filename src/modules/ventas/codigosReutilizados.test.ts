// Mig 352: un código del PoS que se reutiliza es otro producto en cada vigencia.
import { describe, expect, it } from 'vitest'
import { parsearVentasProductos } from '../../shared/api/posNdf'
import { armarProductos } from './catalogoPos'
import { bebidasPorPersona, productosDelPeriodo } from './productosV2'

const rpc = parsearVentasProductos({
  productos: [
    ['680', 'FICTICIO VIEJO', 11, 'salon', 3, 0, 2, 'comida', 3, '2000-01-01'],
    ['680', 'CAVA TASTING x2', 11, 'salon', 5, 0, 4, 'bebida', 5, '2026-12-31'],
    ['192', 'MENU VIEJO', 11, 'salon', 2, 200000, 1, 'menu_especial', 0, '2000-01-01'],
    ['192', 'TASTING', 11, 'salon', 4, 500000, 2, 'menu_especial', 0, '2026-12-31'],
    ['20', 'NOMBRE DE ANTES', 3, 'salon', 1, 1000, 1, 'comida', 0],
  ],
  meses: [], familias: [[11, 'MENU', 'comida', 1]], sin_lineas: { facturas: 0, cts: 0 }, neta_cts: 701000,
  catalogo: [['680', 'CAVA TASTING x2', 11, 1, '2024-01-05', '2026-12-31', 'bebida'], ['192', 'TASTING', 11, 1, '2024-01-05', '2026-12-31', 'menu_especial'],
    ['20', 'NOMBRE DE HOY', 3, 1, '2024-01-05', '2026-12-31', 'comida']],
})

describe('un período que cruza la fecha', () => {
  it('no mezcla: una fila por vigencia, cada una con el nombre con que se vendió', () => {
    for (const filas of [productosDelPeriodo(rpc), armarProductos(rpc)]) {
      expect(filas.filter(p => p.codigo === '192').map(p => [p.nombre, p.unidades]).sort()).toEqual([['MENU VIEJO', 2], ['TASTING', 4]])
      expect(filas.filter(p => p.codigo === '680').map(p => [p.nombre, p.categoria]).sort())
        .toEqual([['CAVA TASTING x2', 'bebida'], ['FICTICIO VIEJO', 'comida']])
    }
  })
  it('un código que no se reutilizó sigue con el nombre del catálogo', () => {
    expect(productosDelPeriodo(rpc).find(p => p.codigo === '20')?.nombre).toBe('NOMBRE DE HOY')
  })
  it('lo incluido a ₡0 no suma bebidas vendidas por persona', () => {
    expect(bebidasPorPersona(rpc, 10)).toEqual({ vendidas: 0, incluidas: 5, valor: 0 })
  })
})
