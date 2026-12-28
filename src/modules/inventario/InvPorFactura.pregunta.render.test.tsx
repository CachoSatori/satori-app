// @vitest-environment happy-dom
// 28-dic · Líneas nuevas: en lote solo lo seguro; lo demás, una pregunta por línea con parecidos, buscador y la factura a mano. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { claveGrupo, type Factura } from '../../shared/fe/porFactura'
import type { ProductoCat } from '../../shared/fe/costos'
import { queEs } from './ficha.testutil'

const H = vi.hoisted(() => ({ datos: null as unknown }))
const api = vi.hoisted(() => ({
  aceptarLote: vi.fn(async () => ({ ok: true, data: { resultado: 'aceptado', id: 'lote-1', hechas: 2, yaEstaban: 0, creados: 0, reactivados: 0, aConfirmar: 0 } })),
  deshacerLote: vi.fn(), LOTE_NO_DISPONIBLE: 'x', getFacturasPorAsociar: vi.fn(async () => ({ ok: true, data: H.datos })),
  crearProducto: vi.fn(async () => ({ ok: true, data: { resultado: 'creado', id: 'p-nuevo' } })), resolverLinea: vi.fn(async () => ({ ok: true, data: {} })),
  registrarAsociarIgual: vi.fn(async () => ({ registrado: false })), reintentarAsociarIgual: vi.fn(),
}))
vi.mock('../../shared/api/invCompras', () => api)
import InvPorFactura from './InvPorFactura'

const PROV = '999000000001'
const renglon = (n: number, detalle: string, o: Partial<Factura['renglones'][number]> = {}): Factura['renglones'][number] => {
  const uni = (o.unidad ?? 'Kg').toLowerCase(); const ll = `c|C-${n}|${uni}`
  return { location_id: 'local-a', proveedor: PROV, numero_linea: n, codigo: `C-${n}`, cabys: null, detalle, unidad: 'Kg', unidad_comercial: null, cantidad: 4, precio_unitario: 3200, descuento: null,
    subtotal: 12800, monto_total: 12800, impuesto_tarifa: 1, impuesto_monto: 128, total_linea: 12928, unidad_llave: uni, llave: ll, grupo: claveGrupo('local-a', PROV, ll), pendiente: true, ...o }
}
const prod = (id: string, nombre: string, unidad = 'g'): ProductoCat => ({ id, location_id: 'local-a', nombre, unidad, area: 'cocina', categoria: 'alimentos', cuenta_pl: 'alimentos' })
const prods = [prod('pTo', 'Tomate pera'), prod('pTc', 'Tomate cherry rojo'), prod('pPe', 'Pepino'), prod('pQu', 'Queso crema'), prod('pTm', 'Tomate'), prod('pTs', 'Tomate seco en aceite'),
  ...Array.from({ length: 434 }, (_, i) => prod(`x${i}`, `Relleno ficticio ${i}`))]
const cuentas = [{ id: 'alimentos', nombre: 'Alimentos', tipo: 'costo_ventas', finance_account_id: null }, { id: 'servicios', nombre: 'Servicios', tipo: 'gasto_operativo', finance_account_id: null }]
const onHecho = vi.fn()
const linea = (n: number) => document.querySelector(`[data-linea="${n}"]`) as HTMLElement
const abiertas = () => [...document.querySelectorAll('[data-pregunta]')].map(x => x.getAttribute('data-pregunta'))
const abrir = async (angosto = false) => {
  window.matchMedia = vi.fn(() => ({ matches: angosto, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as never
  render(<InvPorFactura grupos={[]} productos={prods} cuentas={cuentas} ultimoDe={new Map()} local={() => ''} onHecho={onHecho} />)
  fireEvent.click(await screen.findByRole('button', { name: /^Abrir/ }))
}
beforeEach(() => {
  const renglones = [renglon(1, 'PEPINO'), renglon(2, 'TOMATE CHERRY ORGANICO CAJA'), renglon(3, 'Mano de obra', { unidad: 'Sp' }), renglon(4, 'HONGOS FRESCOS')]
  H.datos = { facturas: [{ id: 'f1', location_id: 'local-a', clave: '5'.repeat(50), tipo: 'factura', fecha: '2026-12-20', proveedor: PROV, emisor_nombre: 'Verdulería La Prueba', consecutivo: '1', moneda: 'CRC',
    tipo_cambio: 1, total_venta_neta: 1, total_descuentos: null, total_impuesto: 1, total_comprobante: 1, pendientes: 4, renglones }], reglas: [], reglasCuenta: [], emisores: [], sinFactura: 0 }
  window.confirm = vi.fn(() => true)
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('en lote, solo lo seguro', () => {
  it('lleva el producto que ya existe y el gasto; ningún producto nuevo, tampoco si alguien ya lo completó a mano', async () => {
    await abrir()
    queEs('TOMATE CHERRY ORGANICO CAJA', 'nuevo')
    expect(within(linea(2)).getByText('Guardar y seguir')).toBeTruthy()   // completo, y aun así no entra
    fireEvent.click(screen.getByText('Aceptar las 2 sugeridas'))
    await waitFor(() => expect(api.aceptarLote).toHaveBeenCalledTimes(1))
    expect((api.aceptarLote.mock.calls[0] as unknown as [string, { linea: number; destino: string }[]])[1].map(x => [x.linea, x.destino])).toEqual([[1, 'producto'], [3, 'cuenta']])
    expect(await screen.findByText('Deshacer el lote (2 líneas)')).toBeTruthy()
  })
  it('un producto nuevo que nadie confirmó no se crea de un toque: no hay botón hasta contestar', async () => {
    await abrir()
    expect(linea(4).textContent).toContain('No hay uno igual. Si es nuevo: «Hongos frescos»')
    expect(within(linea(4)).queryByText('Aceptar esta')).toBeNull()
    expect(within(linea(2)).queryByText('Guardar y seguir')).toBeNull()
  })
})

describe('una pregunta por línea', () => {
  it('una sola abierta, con los tres parecidos (el que más, primero) y lo que dice la factura; su renglón, marcado', async () => {
    await abrir()
    expect(screen.getByText('2 para mirar, una por una')).toBeTruthy()
    expect(abiertas()).toEqual(['2'])
    const q = linea(2)
    expect([...q.querySelectorAll('[data-bloque="parecidos"] [data-producto]')].map(x => x.getAttribute('data-producto'))).toEqual(['pTc', 'pTm', 'pTo'])
    expect(q.textContent).toContain('En la factura: 4 Kg a ₡3.200,00 · total ₡12.928,00')
    expect(document.querySelector('[data-renglon="2"]')?.getAttribute('data-resaltado')).toBe('si')
    expect(document.querySelectorAll('option').length).toBe(0)   // no se elige de una lista de 440
  })
  it('se elige un parecido, se guarda y sigue con la próxima; al releer queda una', async () => {
    await abrir()
    fireEvent.click(within(linea(2)).getByRole('button', { name: /^Tomate cherry rojo/ }))
    expect(screen.getByText('Aceptar las 2 sugeridas')).toBeTruthy()   // lo contestado se guarda en su línea: el lote no crece
    fireEvent.click(within(linea(2)).getByText('Guardar y seguir'))
    await waitFor(() => expect(api.resolverLinea).toHaveBeenCalledWith(expect.objectContaining({ codigo: 'C-2' }), 'producto', 'pTc', 1000, null))
    expect(api.crearProducto).not.toHaveBeenCalled()
    await waitFor(() => expect(onHecho).toHaveBeenCalled())
  })
  it('el buscador encuentra entre 440 sin acentos; con muchos resultados pide otra palabra; sin ninguno, lo dice', async () => {
    await abrir()
    const caja = screen.getByLabelText('Buscar producto para TOMATE CHERRY ORGANICO CAJA')
    fireEvent.change(caja, { target: { value: 'relleno' } })
    expect(linea(2).querySelectorAll('[data-bloque="hallados"] [data-producto]').length).toBe(8)
    expect(linea(2).textContent).toContain('y 426 más: escribí otra palabra.')
    fireEvent.change(caja, { target: { value: 'nada así' } })
    expect(linea(2).textContent).toContain('Ningún producto con «nada así».')
    fireEvent.change(caja, { target: { value: 'crema QUESO' } })
    fireEvent.click(within(linea(2)).getByRole('button', { name: /^Queso crema/ }))
    // no se parece: la guarda de siempre pide el segundo toque, y no hay atajo
    expect(linea(2).querySelector('[data-bloque="guarda-presentacion"]')).toBeTruthy()
    expect(within(linea(2)).queryByText('Guardar y seguir')).toBeNull()
    expect(within(linea(2)).getByText('Asociar igual')).toBeTruthy()
  })
  it('«Es un gasto» pregunta la cuenta y guarda; «Es un producto nuevo» trae el formulario ya llenado', async () => {
    await abrir()
    queEs('TOMATE CHERRY ORGANICO CAJA', 'cuenta')
    expect(within(linea(2)).queryByText('Guardar y seguir')).toBeNull()
    fireEvent.change(screen.getByLabelText('Cuenta para TOMATE CHERRY ORGANICO CAJA'), { target: { value: 'servicios' } })
    queEs('TOMATE CHERRY ORGANICO CAJA', 'nuevo')
    expect((screen.getByLabelText('Nombre del producto nuevo de la línea 2') as HTMLInputElement).value).toBe('Tomate cherry organico caja')
    fireEvent.click(within(linea(2)).getByText('Guardar y seguir'))
    await waitFor(() => expect(api.crearProducto).toHaveBeenCalledTimes(1))
  })
  it('«Saltar» pasa a la siguiente; «Contestar» vuelve a la que se dejó; nada se guarda', async () => {
    await abrir()
    fireEvent.click(within(linea(2)).getByText('Saltar'))
    expect(abiertas()).toEqual(['4'])
    expect(document.querySelector('[data-renglon="4"]')?.getAttribute('data-resaltado')).toBe('si')
    fireEvent.click(within(linea(4)).getByText('Saltar'))
    expect(abiertas()).toEqual([])
    fireEvent.click(within(linea(2)).getByText('Contestar'))
    expect(abiertas()).toEqual(['2'])
    expect(api.resolverLinea).not.toHaveBeenCalled()
  })
  it('celular: «Ver la factura» lleva a la factura con el renglón marcado, y al volver sigue lo elegido', async () => {
    await abrir(true)
    fireEvent.click(within(linea(2)).getByRole('button', { name: /^Tomate cherry rojo/ }))
    fireEvent.click(within(linea(2)).getByText('Ver la factura'))
    expect(document.querySelector('[data-renglon="2"]')?.getAttribute('data-resaltado')).toBe('si')
    fireEvent.click(screen.getByRole('tab', { name: 'Líneas' }))
    expect(within(linea(2)).getByRole('button', { name: /^Tomate cherry rojo/ }).getAttribute('aria-pressed')).toBe('true')
    expect((screen.getByLabelText('Factor de la línea 2') as HTMLInputElement).value).toBe('1000')
  })
})
