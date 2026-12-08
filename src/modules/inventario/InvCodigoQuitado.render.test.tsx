// @vitest-environment happy-dom
// Menores del #482 en pantalla: el aviso de motivo «codigo» en «Por factura». Una línea que coincide con un artículo
// solo porque se le quitó un código de modelo («Filtro 88B3», «Filtro-88B3» → «Filtro») y una cuyo detalle es solo un
// código (artículo nuevo «ZQ-77», tal cual) muestran «A confirmar: …» y quedan fuera de «Aceptar las N sugeridas». Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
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

import InvPorFactura from './InvPorFactura'

const PROV = '999000000001'
const CAB = '2411111111111'
const llamadas = () => api.resolverLinea.mock.calls as unknown as [{ codigo: string }, string, string, number][]
const renglon = (n: number, detalle: string): Factura['renglones'][number] => {
  const ll = `c|C-${n}|unid`
  return {
    location_id: 'local-a', proveedor: PROV, numero_linea: n, codigo: `C-${n}`, cabys: CAB, detalle, unidad: 'Unid', unidad_comercial: null,
    cantidad: 1, precio_unitario: 1000, descuento: null, subtotal: 1000, monto_total: 1000, impuesto_tarifa: 13, impuesto_monto: 130,
    total_linea: 1130, unidad_llave: 'unid', llave: ll, grupo: claveGrupo('local-a', PROV, ll), pendiente: true,
  }
}
const factura = (renglones: Factura['renglones']): Factura => ({
  id: 'f1', location_id: 'local-a', clave: '50600000000000000000000000000000000000000000000001', tipo: 'factura', fecha: '2026-12-07',
  proveedor: PROV, emisor_nombre: 'Proveedor A', consecutivo: '00100001010000000042', moneda: 'CRC', tipo_cambio: 1,
  total_venta_neta: 4000, total_descuentos: null, total_impuesto: 520, total_comprobante: 4520, renglones, pendientes: renglones.length,
})
const prods: ProductoCat[] = [{ id: 'pF', location_id: 'local-a', nombre: 'Filtro', unidad: 'ud', area: 'barra', categoria: 'bebidas', cuenta_pl: 'bebidas' }]
const cuentas = [{ id: 'bebidas', nombre: 'Bebidas', tipo: 'costo_ventas', finance_account_id: null }]
const grupos: GrupoCola[] = []
const onHecho = vi.fn()

beforeEach(() => {
  H.datos = {
    facturas: [factura([renglon(1, 'Filtro 88B3'), renglon(2, 'Filtro-88B3'), renglon(3, 'ZQ-77'), renglon(4, 'Filtro')])],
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
const aviso = (n: number) => linea(n).querySelector('[data-bloque="codigo-quitado"]')?.textContent ?? null

describe('«Por factura» · aviso de código de modelo (motivo «codigo»)', () => {
  it('código quitado (con espacio y pegado con guion): el aviso aparece con el código; «Filtro» a secas, sin aviso', async () => {
    await abrir()
    const texto = 'A confirmar: se quitó un código del nombre («88B3»): ¿es el mismo producto? Aceptala en esta línea si es el mismo (no entra en «Aceptar las N sugeridas»).'
    expect(aviso(1)).toBe(texto)
    expect(aviso(2)).toBe(texto)
    expect(aviso(4)).toBeNull()
  })

  it('detalle que es solo un código: artículo nuevo con el código como nombre y el aviso para ponerle nombre', async () => {
    await abrir()
    expect(aviso(3)).toBe('A confirmar: el detalle es solo un código («ZQ-77»): ¿cómo se llama el producto? Ponele nombre con «Cambiar» y aceptala en esta línea (no entra en «Aceptar las N sugeridas»).')
  })

  it('«Aceptar las N sugeridas» deja afuera las tres con aviso: solo entra «Filtro»', async () => {
    await abrir()
    fireEvent.click(screen.getByText('Aceptar las 1 sugeridas'))
    await waitFor(() => expect(onHecho).toHaveBeenCalledTimes(1))
    expect(llamadas().map(c => c[0].codigo)).toEqual(['C-4'])
  })
})
