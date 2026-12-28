// @vitest-environment happy-dom
// Hallazgos 403 y 286 (decisión del dueño 7-dic) en pantalla: «Por factura» con una línea por «Unid» y unidad comercial
// de empaque (CJ) a un artículo por unidad con factor 1: «A confirmar», fuera de «Aceptar las N sugeridas», y se acepta
// en su línea con un toque (factor 1 tal cual). Con «1X24» o sin unidad comercial, como hoy. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Factura } from '../../shared/fe/porFactura'
import { claveGrupo } from '../../shared/fe/porFactura'
import type { GrupoCola, ProductoCat } from '../../shared/fe/costos'

const H = vi.hoisted(() => ({ datos: null as unknown }))
const api = vi.hoisted(() => ({
  aceptarLote: vi.fn(async () => ({ ok: false, error: 'inv_lote_aceptar no está en esta base' })),
  deshacerLote: vi.fn(),
  LOTE_NO_DISPONIBLE: 'inv_lote_aceptar no está en esta base',
  getFacturasPorAsociar: vi.fn(async () => ({ ok: true, data: H.datos })),
  getDetalleProducto: vi.fn(),
  crearProducto: vi.fn(async () => ({ ok: true, data: { resultado: 'creado', id: 'p-nuevo' } })),
  resolverLinea: vi.fn(async () => ({ ok: true, data: { resultado: 'asociada' } })),
  getReasignaciones: vi.fn(async () => ({ ok: true, data: [] })),
  registrarAsociarIgual: vi.fn(async () => ({ registrado: false })),
  reintentarAsociarIgual: vi.fn(),
}))
vi.mock('../../shared/api/invCompras', () => api)

import { elegirProducto } from './ficha.testutil'
import InvPorFactura from './InvPorFactura'

const PROV = '999000000001'
const CAB = '2411111111111'
const llamadas = () => api.resolverLinea.mock.calls as unknown as [{ codigo: string }, string, string, number][]
const renglon = (n: number, detalle: string, uc: string | null): Factura['renglones'][number] => {
  const u = uc ? uc.toLowerCase() : 'unid'
  const ll = `c|C-${n}|${u}`
  return {
    location_id: 'local-a', proveedor: PROV, numero_linea: n, codigo: `C-${n}`, cabys: CAB, detalle, unidad: 'Unid', unidad_comercial: uc,
    cantidad: 1, precio_unitario: 12000, descuento: null, subtotal: 12000, monto_total: 12000, impuesto_tarifa: 13, impuesto_monto: 1560,
    total_linea: 13560, unidad_llave: u, llave: ll, grupo: claveGrupo('local-a', PROV, ll), pendiente: true,
  }
}
const factura = (renglones: Factura['renglones']): Factura => ({
  id: 'f1', location_id: 'local-a', clave: '50600000000000000000000000000000000000000000000001', tipo: 'factura', fecha: '2026-12-07',
  proveedor: PROV, emisor_nombre: 'Proveedor A', consecutivo: '00100001010000000042', moneda: 'CRC', tipo_cambio: 1,
  total_venta_neta: 36000, total_descuentos: null, total_impuesto: 4680, total_comprobante: 40680, renglones, pendientes: renglones.length,
})
const prods: ProductoCat[] = [{ id: 'pX', location_id: 'local-a', nombre: 'Refresco X', unidad: 'ud', area: 'barra', categoria: 'bebidas', cuenta_pl: 'bebidas' }]
const cuentas = [{ id: 'bebidas', nombre: 'Bebidas', tipo: 'costo_ventas', finance_account_id: null }]
const grupos: GrupoCola[] = []
const onHecho = vi.fn()

beforeEach(() => {
  H.datos = {
    facturas: [factura([renglon(1, 'Refresco X', 'CJ'), renglon(2, 'Refresco X 1X24', 'CJ'), renglon(3, 'Refresco X', null)])],
    reglas: [], reglasCuenta: [], sinFactura: 0,
  }
  window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as never
  window.confirm = vi.fn(() => true)
})
afterEach(() => vi.clearAllMocks())

const abrir = async () => {
  render(<InvPorFactura grupos={grupos} productos={prods} cuentas={cuentas} ultimoDe={new Map()} local={() => ''} onHecho={onHecho} />)
  fireEvent.click((await screen.findAllByText('Abrir'))[0])
}
const linea = (n: number) => document.querySelector(`[data-linea="${n}"]`) as HTMLElement

describe('«Por factura» · caja con factor 1', () => {
  it('«Refresco X» Unid/CJ: «A confirmar» con el porqué; «1X24»/CJ y sin unidad comercial, sin aviso', async () => {
    await abrir()
    expect(linea(1).querySelector('[data-bloque="empaque-factor-1"]')?.textContent)
      .toBe('A confirmar: la factura dice caja («CJ») y el factor es 1. Revisá cuántas unidades trae y aceptala en esta línea (no entra en «Aceptar las N sugeridas»).')
    expect(linea(2).querySelector('[data-bloque="empaque-factor-1"]')).toBeNull()
    expect(linea(2).querySelector('[data-bloque="leido-descripcion"]')?.textContent).toContain('24')
    expect(linea(3).querySelector('[data-bloque="empaque-factor-1"]')).toBeNull()
  })

  it('«Aceptar las N sugeridas» deja afuera la caja; se elige y se guarda en su línea, con factor 1', async () => {
    await abrir()
    fireEvent.click(screen.getByText('Aceptar las 2 sugeridas'))
    await waitFor(() => expect(onHecho).toHaveBeenCalledTimes(1))
    expect(llamadas().map(c => [c[0].codigo, c[3]])).toEqual([['C-2', 24], ['C-3', 1]])
    vi.clearAllMocks()
    expect(within(linea(1)).queryByText('Guardar y seguir')).toBeNull()      // ronda 2: nada viene elegido
    elegirProducto('Refresco X', 'pX')
    fireEvent.click(within(linea(1)).getByText('Guardar y seguir'))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledTimes(1))
    expect(llamadas()[0][0].codigo).toBe('C-1')
    expect(llamadas()[0][3]).toBe(1)
  })
})
