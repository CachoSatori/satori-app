// @vitest-environment happy-dom
// Mig 229 (ítem 42): «Aceptar las N sugeridas» en UNA llamada (inv_lote_aceptar) y su «Deshacer» de un toque. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Factura } from '../../shared/fe/porFactura'
import { claveGrupo } from '../../shared/fe/porFactura'
import type { GrupoCola, ProductoCat } from '../../shared/fe/costos'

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

const montar = () => render(<InvPorFactura grupos={grupos} productos={prods} cuentas={cuentas} ultimoDe={new Map([['pA', 5]])} local={() => ''} onHecho={onHecho} />)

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

describe('InvPorFactura · lote con deshacer (mig 229)', () => {
  it('«Aceptar las N sugeridas» va en UNA llamada con lo visible (no en fila) y deja «Deshacer el lote»', async () => {
    montar()
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    fireEvent.click(screen.getByText('Aceptar las 2 sugeridas'))
    await waitFor(() => expect(onHecho).toHaveBeenCalledTimes(1))
    expect(api.aceptarLote).toHaveBeenCalledTimes(1)
    expect(api.resolverLinea).not.toHaveBeenCalled()
    expect(api.crearProducto).not.toHaveBeenCalled()
    const [local, items, op] = api.aceptarLote.mock.calls[0] as unknown as [string, Record<string, unknown>[], string]
    expect(local).toBe('local-a')
    expect(op).toMatch(/^[0-9a-f-]{36}$/)
    expect(items.map(x => [x.linea, x.destino])).toEqual([[1, 'producto'], [4, 'nuevo']])
    expect(items[0]).toMatchObject({ proveedor: PROV, codigo: 'C-1', unidad: 'kg', producto_id: 'pA', factor: 1000 })
    expect(items[1]).toMatchObject({ nuevo: { nombre: 'Producto cuatro', unidad: 'g', area: 'cocina', categoria: 'alimentos', cuenta: 'alimentos' } })
    const banda = document.querySelector('[data-bloque="ultimo-lote"]') as HTMLElement
    expect(banda.textContent).toContain('2 asociada(s) en un solo paso')
    expect(banda.textContent).toContain('Deshacer el lote (2 líneas)')
  })

  it('«Deshacer el lote» es un toque: llama a la base con el id y dice lo que NO se tocó porque cambió después', async () => {
    montar()
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    fireEvent.click(screen.getByText('Aceptar las 2 sugeridas'))
    fireEvent.click(await screen.findByText('Deshacer el lote (2 líneas)'))
    await waitFor(() => expect(api.deshacerLote).toHaveBeenCalledWith('lote-1'))
    await waitFor(() => expect(screen.queryByText(/Deshacer el lote/)).toBeNull())
    const banda = document.querySelector('[data-bloque="ultimo-lote"]') as HTMLElement
    expect(banda.textContent).toContain('1 línea(s) volvieron a como estaban')
    expect(banda.textContent).toContain('línea 4 (se cambió después)')
    expect(onHecho).toHaveBeenCalledTimes(2)
  })

  it('cola (7): dos líneas con el mismo producto nuevo y la misma unidad: cada tarjeta lo dice y van al lote con el MISMO nombre', async () => {
    const r4 = renglon(4, { detalle: 'Producto cuatro' })
    const r5 = renglon(5, { detalle: 'PRODUCTO CUÁTRO' })   // tilde: la base no la sacaría (lower(btrim)): se manda el nombre de la 4
    const r6 = renglon(6, { detalle: 'Producto seis' })
    H.datos = { ...(H.datos as object), facturas: [factura({ id: 'f1', renglones: [r4, r5, r6] })] }
    montar()
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    const notas = [...document.querySelectorAll('[data-bloque="se-une"]')].map(n => n.textContent)
    expect(notas).toEqual([
      'La línea 5 también propone el producto nuevo «Producto cuatro»: al aceptar se crea uno solo y las dos quedan asociadas a él.',
      'La línea 4 también propone el producto nuevo «Producto cuatro»: al aceptar se crea uno solo y las dos quedan asociadas a él.',
    ])
    expect(document.querySelector('[data-bloque="conflicto"]')).toBeNull()
    fireEvent.click(screen.getByText('Aceptar las 3 sugeridas'))
    await waitFor(() => expect(api.aceptarLote).toHaveBeenCalledTimes(1))
    const items = (api.aceptarLote.mock.calls[0] as unknown as [string, { linea: number; nuevo: { nombre: string; unidad: string } }[]])[1]
    expect(items.map(x => [x.linea, x.nuevo.nombre, x.nuevo.unidad])).toEqual([[4, 'Producto cuatro', 'g'], [5, 'Producto cuatro', 'g'], [6, 'Producto seis', 'g']])
  })

  it('cola (7): con otra unidad no dice «se crea uno solo»: queda el aviso de conflicto de siempre', async () => {
    const r4 = renglon(4, { detalle: 'Producto cuatro' })
    const r5 = renglon(5, { detalle: 'PRODUCTO CUATRO', unidad: 'Unid', unidad_llave: 'unid', llave: 'c|C-5|unid', grupo: claveGrupo('local-a', PROV, 'c|C-5|unid') })
    H.datos = { ...(H.datos as object), facturas: [factura({ id: 'f1', renglones: [r4, r5] })] }
    montar()
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    expect(document.querySelectorAll('[data-bloque="conflicto"]').length).toBe(2)
    expect(document.querySelector('[data-bloque="se-une"]')).toBeNull()
  })

  it('si la base rechaza el lote no queda nada a medias: lo dice, no hay «Deshacer» ni llamadas en fila', async () => {
    api.aceptarLote.mockResolvedValueOnce({ ok: false, error: 'Elegí un producto activo de este local' })
    montar()
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    fireEvent.click(screen.getByText('Aceptar las 2 sugeridas'))
    expect(await screen.findByText('Elegí un producto activo de este local')).toBeTruthy()
    expect(screen.queryByText(/Deshacer el lote/)).toBeNull()
    expect(api.resolverLinea).not.toHaveBeenCalled()
    expect(onHecho).not.toHaveBeenCalled()
  })

  it('sin señal: el reintento manda el MISMO op (la base no duplica); después de una respuesta, otro', async () => {
    api.aceptarLote.mockResolvedValueOnce({ ok: false, error: 'No se pudo aceptar: no se guardó nada. Probá de nuevo.' })
    montar()
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    fireEvent.click(screen.getByText('Aceptar las 2 sugeridas'))
    await screen.findByText(/no se guardó nada/)
    fireEvent.click(screen.getByText('Aceptar las 2 sugeridas'))
    await waitFor(() => expect(api.aceptarLote).toHaveBeenCalledTimes(2))
    const ops = api.aceptarLote.mock.calls.map(c => (c as unknown as unknown[])[2])
    expect(ops[0]).toBe(ops[1])
  })

  it('sin la 229 en la base: vuelve a aceptar en fila, como antes, sin «Deshacer»', async () => {
    api.aceptarLote.mockResolvedValueOnce({ ok: false, error: 'inv_lote_aceptar no está en esta base' })
    montar()
    fireEvent.click((await screen.findAllByText('Abrir'))[0])
    fireEvent.click(screen.getByText('Aceptar las 2 sugeridas'))
    await waitFor(() => expect(onHecho).toHaveBeenCalledTimes(1))
    expect(api.resolverLinea).toHaveBeenCalledTimes(2)
    expect(screen.queryByText(/Deshacer el lote/)).toBeNull()
  })
})
