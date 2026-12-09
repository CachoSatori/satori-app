// «🧮 Líneas y costos» v2, Fase 0 — armar las facturas con algo pendiente y «Aceptar las N sugeridas» en fila
// (SPEC-lineas-y-costos-v2 §3.1, §2.4 y §8). Datos ficticios.
import { describe, expect, it, vi } from 'vitest'
import { aceptarEnFila, armarFacturas, claveGrupo, conflictosNuevos, cuentasDeGasto, fotosDeCostos, itemsGastoFactura, puedeRecordarGasto, nuevosCompartidos, textoSeUne, unificarNombresNuevos, type CabeceraFe, type Factura, type FilaLinea, type ItemAceptar } from './porFactura'
import type { NuevoProducto } from './sugerencias'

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
  it('mig 214: un grupo anterior al corte NO trae su factura, pero dentro de una que entra sigue pendiente (no ✓)', () => {
    const hist = new Set([claveGrupo('local-a', '999000000001', 'c|C-2|kg'), claveGrupo('local-a', '999000000001', 'c|YA|kg')])
    const fs = armarFacturas(cabs, lineas, pend, hist)
    // f3 solo tiene una línea histórica: no entra; f1 entra por su línea de desde el corte y la histórica queda pendiente
    expect(fs.map(f => f.id)).toEqual(['f2', 'f1'])
    expect(fs[1].renglones.map(r => [r.numero_linea, r.pendiente])).toEqual([[1, true], [2, true]])
    expect(fs[1].pendientes).toBe(2)
    expect(armarFacturas(cabs, lineas, new Set(), hist)).toEqual([])
  })
  it('mig 214 ronda 2: con el corte, una factura emitida antes NO entra aunque comparta la llave con una nueva', () => {
    const corte = '2026-11-01T06:00:00.000Z'
    const cs = [cab({ id: 'nueva', fecha: '2026-11-20', emitida: '2026-11-20T16:00:00+00:00' }),
                cab({ id: 'vieja', fecha: '2026-10-20', emitida: '2026-10-20T16:00:00+00:00' }),
                cab({ id: 'borde', fecha: '2026-11-01', emitida: '2026-11-01T06:00:00+00:00' }),
                cab({ id: 'sinfecha', fecha: null, emitida: '2026-10-31T23:00:00+00:00' })]
    const ls = ['nueva', 'vieja', 'borde', 'sinfecha'].map(id => lin({ comprobante_id: id, numero_linea: 1 }))
    expect(armarFacturas(cs, ls, pend, new Set(), corte).map(f => f.id).sort()).toEqual(['borde', 'nueva'])
    // sin corte (como antes de la ronda 2) entraban las cuatro
    expect(armarFacturas(cs, ls, pend).length).toBe(4)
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
    expect(r).toEqual({ hechas: 4, creados: 1, frenoEn: null })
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
    expect(r).toEqual({ hechas: 1, creados: 1, frenoEn: { numero_linea: 3, error: 'No tenés permiso para esto (o ese local no es tuyo).' } })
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
    expect(await aceptarEnFila([], d)).toEqual({ hechas: 0, creados: 0, frenoEn: null })
    expect(d.resolverLinea).not.toHaveBeenCalled()
  })
})

describe('ronda 2 · mismo nombre nuevo con otra unidad («Tomate» por Kg y por Unid)', () => {
  const L = (codigo: string, unidad: string) => ({ local: 'local-a', proveedor: '999000000001', codigo, cabys: null, detalle: 'Tomate', unidad })
  const base = { nombre: 'Tomate', area: 'cocina', categoria: 'alimentos', cuenta: 'alimentos' }
  it('conflictosNuevos marca los dos grupos (mismo nombre normalizado, distinta unidad); con la misma unidad, ninguno', () => {
    expect(conflictosNuevos([{ grupo: 'g1', local: 'local-a', nombre: 'Tomate', unidad: 'g' },
                             { grupo: 'g2', local: 'local-a', nombre: ' TOMATE ', unidad: 'ud' },
                             { grupo: 'g3', local: 'local-a', nombre: 'Cebolla', unidad: 'g' }])).toEqual(new Set(['g1', 'g2']))
    expect(conflictosNuevos([{ grupo: 'g1', local: 'local-a', nombre: 'Tomate', unidad: 'g' },
                             { grupo: 'g2', local: 'local-a', nombre: 'tomate', unidad: 'g' }]).size).toBe(0)
  })
  it('cola (7) nuevosCompartidos: mismo nombre normalizado y MISMA unidad → cada grupo con las otras líneas; otra unidad u otro local, nada', () => {
    const m = nuevosCompartidos([{ grupo: 'g1', local: 'local-a', nombre: 'Limón', unidad: 'g', numero_linea: 7 },
                                 { grupo: 'g2', local: 'local-a', nombre: ' LIMON ', unidad: 'g', numero_linea: 2 },
                                 { grupo: 'g3', local: 'local-a', nombre: 'limon', unidad: 'g', numero_linea: 4 },
                                 { grupo: 'g4', local: 'local-a', nombre: 'Tomate', unidad: 'g', numero_linea: 5 },
                                 { grupo: 'g5', local: 'local-a', nombre: 'Tomate', unidad: 'ud', numero_linea: 6 },
                                 { grupo: 'g6', local: 'local-b', nombre: 'Cebolla', unidad: 'g', numero_linea: 8 },
                                 { grupo: 'g7', local: 'local-a', nombre: 'Cebolla', unidad: 'g', numero_linea: 9 }])
    expect([...m.entries()].sort()).toEqual([['g1', { otras: [2, 4], nombre: 'LIMON' }], ['g2', { otras: [4, 7], nombre: 'LIMON' }],
                                            ['g3', { otras: [2, 7], nombre: 'LIMON' }]])
    // el mismo grupo en dos renglones (renglones iguales) no es «otra línea que se une»
    expect(nuevosCompartidos([{ grupo: 'g1', local: 'local-a', nombre: 'Limón', unidad: 'g', numero_linea: 1 },
                              { grupo: 'g1', local: 'local-a', nombre: 'Limón', unidad: 'g', numero_linea: 3 }]).size).toBe(0)
  })
  it('cola (7) textoSeUne: una o varias líneas', () => {
    expect(textoSeUne(' Limón ', [3])).toBe('La línea 3 también propone el producto nuevo «Limón»: al aceptar se crea uno solo y las dos quedan asociadas a él.')
    expect(textoSeUne('Limón', [2, 4, 7])).toBe('Las líneas 2, 4 y 7 también proponen el producto nuevo «Limón»: al aceptar se crea uno solo y todas quedan asociadas a él.')
  })
  it('cola (7) unificarNombresNuevos: «Limon» toma el nombre de «Limón» (misma unidad y local); otra unidad, otro local o producto, igual', () => {
    const nu = (nombre: string, unidad: NuevoProducto['unidad'] = 'g') => ({ tipo: 'nuevo' as const, factor: 1000, nuevo: { nombre, unidad, area: 'cocina', categoria: 'alimentos', cuenta: 'alimentos' } })
    const it2 = (n: number, decision: ItemAceptar['decision'], local = 'local-a'): ItemAceptar =>
      ({ grupo: `g${n}`, numero_linea: n, linea: { local, proveedor: 'p', codigo: `C-${n}`, cabys: null, detalle: null, unidad: 'kg' }, decision })
    const out = unificarNombresNuevos([it2(1, nu('Limón')), it2(2, nu('LIMON ')), it2(3, nu('limon', 'ud')), it2(4, nu('Limon'), 'local-b'),
                                       it2(5, { tipo: 'producto', producto_id: 'pX', factor: 1 })])
    expect(out.map(x => (x.decision.tipo === 'nuevo' ? x.decision.nuevo.nombre : x.decision.tipo))).toEqual(['Limón', 'Limón', 'limon', 'Limon', 'producto'])
    expect(out[1].decision).toMatchObject({ factor: 1000, nuevo: { unidad: 'g', area: 'cocina' } })
  })
  it('aceptarEnFila: el segundo «Tomate» con otra unidad NO reusa el producto (nunca 1 Unid = 1 g): se frena', async () => {
    const d = {
      crearProducto: vi.fn(async () => ({ ok: true as const, data: { id: 'pT' } })),
      resolverLinea: vi.fn(async () => ({ ok: true as const, data: { resultado: 'asociada' } })),
    }
    const r = await aceptarEnFila([
      { grupo: 'g1', numero_linea: 1, linea: L('T1', 'kg'), decision: { tipo: 'nuevo', nuevo: { ...base, unidad: 'g' }, factor: 1000 } },
      { grupo: 'g2', numero_linea: 2, linea: L('T2', 'unid'), decision: { tipo: 'nuevo', nuevo: { ...base, unidad: 'ud' }, factor: 1 } },
    ], d)
    expect(r.hechas).toBe(1)
    expect(r.frenoEn?.numero_linea).toBe(2)
    expect(r.frenoEn?.error).toMatch(/ya se creó en esta tanda con otra unidad/)
    expect(d.resolverLinea.mock.calls).toEqual([[L('T1', 'kg'), 'producto', 'pT', 1000, null]])
  })
})

describe('ronda 2 · fotos en costos (D4/D5): solo «recibo sin FE», últimos 45 días', () => {
  const foto = (estado: string, fecha: string | null) => ({ estado, fecha })
  it('las «falta FE» no se ofrecen (solo se cuentan); 44 días adentro, 45 afuera; sin fecha → anteriores', () => {
    const r = fotosDeCostos([foto('recibo_sin_fe', '2026-11-30'), foto('recibo_sin_fe', '2026-10-17'), foto('recibo_sin_fe', '2026-10-16'),
                             foto('recibo_sin_fe', null), foto('falta_fe_vencida', '2026-11-29'), foto('falta_fe', '2026-11-29')], '2026-11-30')
    expect(r.recientes.map(f => f.fecha)).toEqual(['2026-11-30', '2026-10-17'])
    expect(r.anteriores.map(f => f.fecha)).toEqual(['2026-10-16', null])
    expect(r.esperanFe).toBe(2)
  })
  it('sin «hoy» de la base, nada pasa como reciente (no se adivina la fecha)', () => {
    expect(fotosDeCostos([foto('recibo_sin_fe', '2026-11-30')], null).recientes).toEqual([])
  })
})

describe('9-dic · «Es gasto o equipo → a una cuenta» (D3: el documento entero)', () => {
  const r = (n: number, grupo: string, pendiente = true) => ({ numero_linea: n, grupo, pendiente, location_id: 'local-a', proveedor: '999000000009',
    codigo: `E-${n}`, cabys: '4481600000000', detalle: `Equipo ficticio ${n}`, unidad_llave: 'unid' }) as unknown as Factura['renglones'][number]
  it('un ítem «cuenta» por grupo pendiente, en orden; lo ya asociado no se toca y se cuenta', () => {
    const f = { renglones: [r(1, 'g1'), r(2, 'g2', false), r(3, 'g1'), r(4, 'g3')] }
    const { items, yaAsociadas } = itemsGastoFactura(f, 'mantenimiento')
    expect(items.map(i => [i.numero_linea, i.grupo, i.decision])).toEqual([
      [1, 'g1', { tipo: 'cuenta', cuenta: 'mantenimiento' }], [4, 'g3', { tipo: 'cuenta', cuenta: 'mantenimiento' }]])
    expect(items[0].linea).toEqual({ local: 'local-a', proveedor: '999000000009', codigo: 'E-1', cabys: '4481600000000', detalle: 'Equipo ficticio 1', unidad: 'unid' })
    expect(yaAsociadas).toBe(1)
    expect(itemsGastoFactura(f, '').items).toEqual([])
  })
  it('solo cuentas que no son costo de ventas; recordar el proveedor: owner y contador', () => {
    const cs = [{ id: 'alimentos', tipo: 'costo_ventas' }, { id: 'menaje', tipo: 'gasto_operativo' }, { id: 'oficina', tipo: 'gasto_operativo' }]
    expect(cuentasDeGasto(cs).map(c => c.id)).toEqual(['menaje', 'oficina'])
    expect(['owner', 'contador', 'manager', 'staff', '', null].map(puedeRecordarGasto)).toEqual([true, true, false, false, false, false])
  })
})
