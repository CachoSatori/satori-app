// @vitest-environment happy-dom
// 9-dic (D3): «Es gasto o equipo → a una cuenta»: toda la factura a UNA cuenta por el lote (229) y, si se pide, el proveedor
// recordado (217). Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Factura } from '../../shared/fe/porFactura'
import { claveGrupo } from '../../shared/fe/porFactura'
import type { GastoEmisor, GrupoCola, ProductoCat } from '../../shared/fe/costos'

const H = vi.hoisted(() => ({ datos: null as unknown }))
const api = vi.hoisted(() => ({
  getFacturasPorAsociar: vi.fn(async () => ({ ok: true, data: H.datos })),
  crearProducto: vi.fn(async () => ({ ok: true, data: { resultado: 'creado', id: 'p-nuevo' } })),
  resolverLinea: vi.fn(async () => ({ ok: true, data: { resultado: 'asociada' } })),
  registrarAsociarIgual: vi.fn(async () => ({ registrado: false })),
  reintentarAsociarIgual: vi.fn(),
  aceptarLote: vi.fn(async () => ({ ok: true, data: { resultado: 'aceptado', id: 'lote-1', hechas: 2, yaEstaban: 0, creados: 1, reactivados: 0, aConfirmar: 0 } }) as unknown),
  deshacerLote: vi.fn(async () => ({ ok: true, data: { resultado: 'deshecho', deshechas: 1, tocadas: [{ linea: 4, motivo: 'cambio_despues' }], desactivados: 1, quedanActivos: 0 } })),
  LOTE_NO_DISPONIBLE: 'inv_lote_aceptar no está en esta base',
}))
vi.mock('../../shared/api/invCompras', () => api)
const gasto = vi.hoisted(() => ({
  confirmarGastoEmisor: vi.fn(async () => ({ ok: true, data: { resultado: 'confirmado', id: 'dec-1', alcance: {} } }) as unknown),
  deshacerGastoEmisor: vi.fn(async () => ({ ok: true, data: {} }) as unknown),
}))
vi.mock('../../shared/api/feGasto', () => gasto)

import InvPorFactura from './InvPorFactura'

const PROV = '999000000001'
const renglon = (n: number, o: Partial<Factura['renglones'][number]> = {}): Factura['renglones'][number] => {
  const codigo = o.codigo === undefined ? `C-${n}` : o.codigo
  const uni = (o.unidad ?? 'Kg').toLowerCase()
  const ll = `c|${codigo}|${uni}`
  return {
    location_id: 'local-a', proveedor: PROV, numero_linea: n, codigo, cabys: null, detalle: `Producto ${n}`, unidad: 'Kg', unidad_comercial: null,
    cantidad: 2, precio_unitario: 5000, descuento: null, subtotal: 10000, monto_total: 10000, impuesto_tarifa: 1, impuesto_monto: 100,
    total_linea: 10100, unidad_llave: uni, llave: ll, grupo: claveGrupo('local-a', PROV, ll), pendiente: true, ...o,
  }
}
const factura = (o: Partial<Factura> & { id: string; renglones: Factura['renglones'] }): Factura => ({
  location_id: 'local-a', clave: `5060000000000000000000000000000000000000000000000${o.id}`.slice(-50), tipo: 'factura', fecha: '2026-11-30',
  proveedor: PROV, emisor_nombre: 'Proveedor de prueba 1', consecutivo: '00100001010000000042', moneda: 'CRC', tipo_cambio: 1,
  total_venta_neta: 30000, total_descuentos: null, total_impuesto: 300, total_comprobante: 30300,
  pendientes: o.renglones.filter(r => r.pendiente).length, ...o,
})
const prods: ProductoCat[] = [{ id: 'pA', location_id: 'local-a', nombre: 'Producto uno', unidad: 'g', area: 'cocina', categoria: 'alimentos', cuenta_pl: 'alimentos' }]
const cuentas = [{ id: 'alimentos', nombre: 'Alimentos', tipo: 'costo_ventas', finance_account_id: null },
                 { id: 'servicios', nombre: 'Servicios', tipo: 'gasto_operativo', finance_account_id: null }]
const grupos: GrupoCola[] = []
const onHecho = vi.fn()

const cuentasG = [...cuentas, { id: 'mantenimiento', nombre: 'Mantenimiento', tipo: 'gasto_operativo', finance_account_id: null }]
const montar = (rol: string | null = 'owner', gastosEmisor: GastoEmisor[] = []) => render(<InvPorFactura grupos={grupos} productos={prods} cuentas={cuentasG}
  ultimoDe={new Map([['pA', 5]])} local={() => ''} onHecho={onHecho} rol={rol} gastosEmisor={gastosEmisor} />)

beforeEach(() => {
  const r1 = renglon(1, { detalle: 'PRODUCTO UNO' })                       // 💡 nombre igual → pA, Kg → g × 1000
  const r2 = renglon(2, { detalle: 'Producto dos', unidad: 'Otros', unidad_llave: 'otros',
                          llave: 'c|C-2|otros', grupo: claveGrupo('local-a', PROV, 'c|C-2|otros') })   // ✏️ unidad sin fila: falta el factor
  const r3 = renglon(3, { pendiente: false, llave: 'c|C-3|kg' })           // ✓ ya aprendida
  const r4 = renglon(4, { detalle: 'Producto cuatro' })                    // 💡 nuevo ya llenado (tarifa 1 %)
  H.datos = {
    facturas: [factura({ id: 'f1', renglones: [r1, r2, r3, r4] }), factura({ id: 'f2', fecha: '2026-11-29', renglones: [renglon(1, { detalle: 'Otro' })] })],
    reglas: [{ location_id: 'local-a', proveedor: PROV, llave: 'c|C-3|kg', codigo_comercial: 'C-3', cabys: null, unidad: 'kg', producto_id: 'pA', factor: 1000 }],
    reglasCuenta: [], emisores: [], sinFactura: 0,
  }
  window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as never
})
afterEach(() => vi.clearAllMocks())

describe('InvPorFactura · «Es gasto o equipo → a una cuenta» (9-dic)', () => {
  const abrirGasto = async () => {
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    fireEvent.click(screen.getByText('Es gasto o equipo → a una cuenta'))
  }
  it('solo ofrece cuentas de gasto (no costo de ventas) y avisa lo ya asociado', async () => {
    montar()
    await abrirGasto()
    const opciones = [...(screen.getByLabelText('Cuenta de gasto de la factura') as HTMLSelectElement).options].map(o => o.value)
    expect(opciones).toEqual(['', 'servicios', 'mantenimiento'])
    expect(document.querySelector('[data-bloque="gasto-ya-asociadas"]')?.textContent).toBe('La línea que ya está asociada a un artículo no cambia.')
    expect((screen.getByText('Elegí la cuenta') as HTMLButtonElement).disabled).toBe(true)
  })
  it('manda TODAS las líneas pendientes (una por grupo) a la cuenta en UN lote; sin recordar, no toca el proveedor', async () => {
    montar()
    await abrirGasto()
    fireEvent.change(screen.getByLabelText('Cuenta de gasto de la factura'), { target: { value: 'mantenimiento' } })
    fireEvent.click(screen.getByText('Mandar las 3 líneas a Mantenimiento'))
    await waitFor(() => expect(api.aceptarLote).toHaveBeenCalledTimes(1))
    const items = (api.aceptarLote.mock.calls[0] as unknown as [string, Record<string, unknown>[]])[1]
    expect(items.map(x => [x.linea, x.destino, x.cuenta])).toEqual([[1, 'cuenta', 'mantenimiento'], [2, 'cuenta', 'mantenimiento'], [4, 'cuenta', 'mantenimiento']])
    expect(gasto.confirmarGastoEmisor).not.toHaveBeenCalled()
    await waitFor(() => expect(onHecho).toHaveBeenCalledTimes(1))
  })
  it('«Recordar para este proveedor» (owner): después del lote confirma la decisión de la 217 con local, cédula y cuenta', async () => {
    montar('contador')
    await abrirGasto()
    fireEvent.change(screen.getByLabelText('Cuenta de gasto de la factura'), { target: { value: 'mantenimiento' } })
    fireEvent.click(screen.getByLabelText('Recordar para este proveedor'))
    fireEvent.click(screen.getByText('Mandar las 3 líneas a Mantenimiento y recordar el proveedor'))
    await waitFor(() => expect(gasto.confirmarGastoEmisor).toHaveBeenCalledWith('local-a', PROV, 'mantenimiento'))
    expect(api.aceptarLote.mock.invocationCallOrder[0]).toBeLessThan(gasto.confirmarGastoEmisor.mock.invocationCallOrder[0])
    await waitFor(() => expect(document.querySelector('[data-bloque="ultimo-lote"]')?.textContent).toContain('Quedó recordado'))
    expect(onHecho).toHaveBeenCalledTimes(2)
  })
  it('si el lote falla, no se recuerda el proveedor', async () => {
    api.aceptarLote.mockResolvedValueOnce({ ok: false, error: 'Elegí una cuenta de la lista' })
    montar()
    await abrirGasto()
    fireEvent.change(screen.getByLabelText('Cuenta de gasto de la factura'), { target: { value: 'mantenimiento' } })
    fireEvent.click(screen.getByLabelText('Recordar para este proveedor'))
    fireEvent.click(screen.getByText('Mandar las 3 líneas a Mantenimiento y recordar el proveedor'))
    expect(await screen.findByText('Elegí una cuenta de la lista')).toBeTruthy()
    expect(gasto.confirmarGastoEmisor).not.toHaveBeenCalled()
  })
  it('el manager manda la factura a gasto pero NO ve «Recordar» (la 217 se lo niega)', async () => {
    montar('manager')
    await abrirGasto()
    expect(screen.queryByLabelText('Recordar para este proveedor')).toBeNull()
  })
  it('proveedores recordados: el owner los olvida con motivo; el manager solo los ve', async () => {
    const g: GastoEmisor = { decision_id: 'dec-9', location_id: 'local-a', proveedor: PROV, emisor_nombre: 'Proveedor de prueba 1', cuenta: 'mantenimiento',
      decidido_en: null, rol: 'owner', reglas_producto: 0, pase_id: null }
    const { unmount } = montar('manager', [g])
    await screen.findAllByText('Abrir')
    expect(document.querySelector('[data-bloque="recordados-gasto"]')?.textContent).toContain('Proveedor de prueba 1 → Mantenimiento')
    expect(screen.queryByText('Olvidar')).toBeNull()
    unmount()
    montar('owner', [g])
    await screen.findAllByText('Abrir')
    fireEvent.click(screen.getByText('Olvidar'))
    expect((screen.getByText('Olvidar el proveedor') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Motivo para olvidar'), { target: { value: 'era una compra suelta' } })
    fireEvent.click(screen.getByText('Olvidar el proveedor'))
    await waitFor(() => expect(gasto.deshacerGastoEmisor).toHaveBeenCalledWith('dec-9', 'era una compra suelta'))
    await waitFor(() => expect(onHecho).toHaveBeenCalledTimes(1))
  })
  it('un proveedor ya recordado no vuelve a ofrecer «Recordar»', async () => {
    const g: GastoEmisor = { decision_id: 'dec-9', location_id: 'local-a', proveedor: PROV, emisor_nombre: null, cuenta: 'mantenimiento',
      decidido_en: null, rol: 'owner', reglas_producto: 0, pase_id: null }
    montar('owner', [g])
    await abrirGasto()
    expect(screen.queryByLabelText('Recordar para este proveedor')).toBeNull()
    expect(document.querySelector('[data-bloque="gasto-recordado"]')).toBeTruthy()
  })
})
