// «🧮 Líneas y costos» v2, Fase 0 — armar las facturas con algo pendiente y «Aceptar las N sugeridas» en fila
// (SPEC-lineas-y-costos-v2 §3.1, §2.4 y §8). Datos ficticios.
import { describe, expect, it, vi } from 'vitest'
import { aceptarEnFila, armarFacturas, claveGrupo, type CabeceraFe, type FilaLinea, type ItemAceptar } from './porFactura'

const cab = (o: Partial<CabeceraFe> & { id: string }): CabeceraFe => ({
  location_id: 'local-a', clave: `clave-${o.id}`, tipo: 'factura', fecha: '2026-11-30', proveedor: '999000000001', emisor_nombre: 'Proveedor de prueba 1',
  consecutivo: null, moneda: 'CRC', tipo_cambio: 1, total_venta_neta: 1000, total_descuentos: null, total_impuesto: 10, total_comprobante: 1010, ...o,
})
const lin = (o: Partial<FilaLinea> & { comprobante_id: string; numero_linea: number }): FilaLinea => ({
  cabys: '1111111111111', codigo_comercial: `C-${o.numero_linea}`, detalle: 'Producto', cantidad: 1, unidad: 'Kg', unidad_comercial: null,
  precio_unitario: 1000, monto_total: 1000, descuento: null, subtotal: 1000, impuesto_tarifa: 1, impuesto_monto: 10, total_linea: 1010, ...o,
})

describe('armarFacturas', () => {
  const cabs = [cab({ id: 'f1', fecha: '2026-11-28' }), cab({ id: 'f2', fecha: '2026-11-30' }), cab({ id: 'f3', fecha: '2026-11-29' })]
  const lineas = [
    lin({ comprobante_id: 'f1', numero_linea: 2 }), lin({ comprobante_id: 'f1', numero_linea: 1 }),
    lin({ comprobante_id: 'f2', numero_linea: 1 }), lin({ comprobante_id: 'f3', numero_linea: 1, codigo_comercial: 'YA' }),
  ]
  const pend = new Set([claveGrupo('local-a', '999000000001', 'c|C-1|kg')])
  it('solo las facturas con algo pendiente, más nueva primero; renglones en su orden con ✓ o pendiente', () => {
    const fs = armarFacturas(cabs, lineas, pend)
    expect(fs.map(f => f.id)).toEqual(['f2', 'f1'])
    const f1 = fs[1]
    expect(f1.renglones.map(r => [r.numero_linea, r.pendiente])).toEqual([[1, true], [2, false]])
    expect(f1.pendientes).toBe(1)
    expect(f1.renglones[0].llave).toBe('c|C-1|kg')
  })
  it('A7: segunda factura del mismo proveedor, con la llave ya resuelta (no está en la cola) → no aparece', () => {
    expect(armarFacturas(cabs, lineas, new Set())).toEqual([])
  })
  it('a igual fecha, desempate fijo por clave (R06)', () => {
    const fs = armarFacturas([cab({ id: 'b', clave: 'zz' }), cab({ id: 'a', clave: 'aa' })],
      [lin({ comprobante_id: 'a', numero_linea: 1 }), lin({ comprobante_id: 'b', numero_linea: 1 })], pend)
    expect(fs.map(f => f.id)).toEqual(['a', 'b'])
  })
  it('multi-local: la misma llave pendiente en otro local no marca esta factura', () => {
    expect(armarFacturas([cab({ id: 'x', location_id: 'local-b' })], [lin({ comprobante_id: 'x', numero_linea: 1 })], pend)).toEqual([])
  })
})

describe('aceptarEnFila — manda exactamente la lista, en fila, y se frena en el primer error', () => {
  const L = (codigo: string) => ({ local: 'local-a', proveedor: '999000000001', codigo, cabys: null, detalle: 'x', unidad: 'kg' })
  const nuevo = { nombre: 'Salmón fresco', unidad: 'g' as const, area: 'cocina', categoria: 'alimentos', cuenta: 'alimentos' }
  const items: ItemAceptar[] = [
    { grupo: 'g1', numero_linea: 1, linea: L('A'), decision: { tipo: 'producto', producto_id: 'p1', factor: 1000 } },
    { grupo: 'g1', numero_linea: 2, linea: L('A'), decision: { tipo: 'producto', producto_id: 'p1', factor: 1000 } },
    { grupo: 'g2', numero_linea: 3, linea: L('B'), decision: { tipo: 'nuevo', nuevo, factor: 1000 } },
    { grupo: 'g3', numero_linea: 4, linea: L('C'), decision: { tipo: 'nuevo', nuevo: { ...nuevo, nombre: ' salmon  fresco' }, factor: 1 } },
    { grupo: 'g4', numero_linea: 5, linea: L('D'), decision: { tipo: 'cuenta', cuenta: 'servicios' } },
  ]
  const deps = () => ({
    crearProducto: vi.fn(async () => ({ ok: true as const, data: { id: 'pN' } })),
    resolverLinea: vi.fn(async () => ({ ok: true as const, data: { resultado: 'asociada' } })),
  })

  it('una llamada por grupo; el producto nuevo con el mismo nombre se crea UNA vez y se reusa', async () => {
    const d = deps()
    const r = await aceptarEnFila(items, d)
    expect(r).toEqual({ hechas: 4, frenoEn: null })
    expect(d.crearProducto).toHaveBeenCalledTimes(1)
    expect(d.crearProducto).toHaveBeenCalledWith({ local: 'local-a', nombre: 'Salmón fresco', unidad: 'g', area: 'cocina', categoria: 'alimentos', cuenta: 'alimentos' })
    expect(d.resolverLinea.mock.calls).toEqual([
      [L('A'), 'producto', 'p1', 1000, null],
      [L('B'), 'producto', 'pN', 1000, null],
      [L('C'), 'producto', 'pN', 1, null],
      [L('D'), 'cuenta', null, null, 'servicios'],
    ])
  })
  it('si una falla, se frena ahí: lo anterior queda y lo siguiente NO se manda', async () => {
    const d = deps()
    d.resolverLinea.mockImplementationOnce(async () => ({ ok: true as const, data: { resultado: 'asociada' } }))
      .mockImplementationOnce(async () => ({ ok: false as const, error: 'No tenés permiso para esto (o ese local no es tuyo).' }) as never)
    const r = await aceptarEnFila(items, d)
    expect(r).toEqual({ hechas: 1, frenoEn: { numero_linea: 3, error: 'No tenés permiso para esto (o ese local no es tuyo).' } })
    expect(d.resolverLinea).toHaveBeenCalledTimes(2)
  })
  it('si crear el producto falla, no se asocia esa línea ni las siguientes', async () => {
    const d = deps()
    d.crearProducto.mockImplementationOnce(async () => ({ ok: false as const, error: 'Ya hay un producto con ese nombre en este local' }) as never)
    const r = await aceptarEnFila(items, d)
    expect(r.frenoEn).toEqual({ numero_linea: 3, error: 'Ya hay un producto con ese nombre en este local' })
    expect(d.resolverLinea).toHaveBeenCalledTimes(1)
  })
  it('lista vacía: no llama a nada', async () => {
    const d = deps()
    expect(await aceptarEnFila([], d)).toEqual({ hechas: 0, frenoEn: null })
    expect(d.resolverLinea).not.toHaveBeenCalled()
  })
})
