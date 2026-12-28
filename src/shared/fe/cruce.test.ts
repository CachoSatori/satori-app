// Compras F2 (mig 207): lógica pura del cruce del lado de la app. Datos ficticios («Proveedor de prueba N», cédulas y
// montos inventados). El cruce en sí lo calcula la base y lo prueba scripts/sql/207_pruebas.sql; acá se prueba que la
// app lo lea sin inventar, que la señal de cada pendiente diga lo correcto, la sugerencia de pago agrupado, la ficha y
// el filtro de avisos.
import { describe, expect, it } from 'vitest'
import {
  agruparPorEmisor, agruparSinPapel, apartarSinPapel, type PagoSinUnir, avisosCompras, diasDesde, textoPagoDistinto, type PagoConFacturas, fichasProveedor, gemelaDe, MAX_CANDIDATAS_GRUPO, monto, parsearConciliacion, parsearGemelas, proveedorDelPagoManda, recepcionCompatible, repartirSinFoto,
  senalPendiente,
  sugerirPagoAgrupado, parsearPagoExactas, type ParExacto,
  type ComprobanteCruce, type Conciliacion, type RecepcionCruce,
} from './cruce'

const comp = (o: Partial<ComprobanteCruce> & { id: string }): ComprobanteCruce => ({
  clave_fin: null, consecutivo: null, tipo: 'factura', location_id: 'local-a', location_original: 'local-a', clase: 'normal',
  emisor_cedula: '310100000901', emisor_nombre: 'Proveedor de prueba 1', supplier_id: 'sup-1', fecha_emision: '2026-11-20',
  moneda: 'CRC', total: 1000, esperado: 1000, margen: 100, estado: 'espera_recepcion', motivo: null, metodo: null,
  document_id: null, indice: null, total_recepcion: null, diferencia: null, hacienda: null, notas: [], factura_id: null,
  vence: null, candidatos: [], pago_movimiento: null, pago_estado: null, pago_via: null, pagada_con_nc_posterior: false, servicio: false, 
  nc_efecto: null, nc_vinculo: null, nc_origen: null, factura_ref: null, saldo_a_favor: 0, ...o,
})
const rec = (o: Partial<RecepcionCruce> & { document_id: string }): RecepcionCruce => ({
  indice: 0, movimiento: null, location_id: 'local-a', supplier_id: 'sup-1', proveedor: 'Proveedor de prueba 1', cedula: null,
  numero: null, clave_fin: null, fecha: '2026-11-21', total: 1000, moneda: 'CRC', pago_estado: 'pendiente', comprobante_id: null,
  estado: 'falta_fe', dias: 2, dias_limite: 15, historicas_posibles: 0, historica: null, clave_ignorada: false, clave_parecida: null, exacta_de: null, proveedor_leido: null, cedula_base: o.cedula ?? null, cedula_leida_distinta: false, ...o,
})
const conc = (o: Partial<Conciliacion> = {}): Conciliacion => ({ hoy: '2026-11-28', rol: 'owner', avisos_locales: ['*'], cruce_exacta_auto: false, comprobantes: [], recepciones: [], ...o })

describe('parsearConciliacion', () => {
  it('lee lo que manda la base y no inventa: número ilegible → null, estado desconocido → «Para revisar»', () => {
    const c = parsearConciliacion({
      hoy: '2026-11-28', rol: 'manager', avisos_locales: ['local-a', 3],
      comprobantes: [
        { id: 'c1', tipo: 'factura', estado: 'conciliada', total: '1000.50', esperado: 'abc', clase: 'personal', metodo: 'clave',
          pago_via: 'grupo', pagada_con_nc_posterior: true, candidatos: [{ document_id: 'd1', indice: 1, total: 900 }, { indice: 2 }],
          notas: [{ id: 'n1', tipo: 'nota_credito', total: 100 }] },
        { id: 'c2', estado: 'algo_nuevo', clase: 'rara', metodo: 'otro', pago_via: 'x', pagada_con_nc_posterior: 'si' },
        { sin_id: true },
      ],
      recepciones: [{ document_id: 'd1', estado: 'falta_fe_vencida', dias: 20, dias_limite: 15 }, { estado: 'falta_fe' }],
    })
    expect(c.avisos_locales).toEqual(['local-a'])
    expect(c.comprobantes).toHaveLength(2)
    expect(c.comprobantes[0]).toMatchObject({ total: 1000.5, esperado: null, clase: 'personal', metodo: 'clave', pago_via: 'grupo', pagada_con_nc_posterior: true })
    expect(c.comprobantes[0].candidatos).toEqual([{ document_id: 'd1', indice: 1, total: 900, fecha: null, diferencia: null, exacta: false, clave_parecida: false, por_pago: false }])
    expect(c.comprobantes[1]).toMatchObject({ estado: 'para_revisar', clase: 'normal', metodo: null, pago_via: null, pagada_con_nc_posterior: false })
    expect(c.recepciones).toHaveLength(1)
    expect(c.recepciones[0]).toMatchObject({ estado: 'falta_fe_vencida', dias: 20, dias_limite: 15 })
  })
  it('273: monto_fuente (foto | pago; otro valor o base vieja → null) y por_pago de las candidatas', () => {
    const c = parsearConciliacion({
      comprobantes: [
        { id: 'p1', estado: 'conciliada', monto_fuente: 'pago', revisar_foto: true, candidatos: [{ document_id: 'd1', indice: 0, por_pago: true }, { document_id: 'd2', indice: 0, por_pago: 'si' }] },
        { id: 'p2', estado: 'conciliada', monto_fuente: 'foto', revisar_foto: 'si' },
        { id: 'p3', estado: 'conciliada', monto_fuente: 'otro' },
        { id: 'p4', estado: 'espera_recepcion' },
      ],
    })
    expect(c.comprobantes.map(x => x.monto_fuente)).toEqual(['pago', 'foto', null, null])
    // ronda 2: revisar_foto solo con true (otro valor o base vieja → false)
    expect(c.comprobantes.map(x => x.revisar_foto)).toEqual([true, false, false, false])
    expect(c.comprobantes[0].candidatos.map(k => k.por_pago)).toEqual([true, false])
  })
  it('216: estado exacta_por_confirmar, método exacta, interruptor y clave ignorada / parecida; base vieja → valores neutros', () => {
    const c = parsearConciliacion({
      cruce_exacta_auto: true,
      comprobantes: [{ id: 'f1', estado: 'exacta_por_confirmar', metodo: 'exacta',
                       candidatos: [{ document_id: 'd1', indice: 0, total: 10, diferencia: 0, exacta: true, clave_parecida: 'x' }] }],
      recepciones: [{ document_id: 'd1', estado: 'exacta_por_confirmar', clave_ignorada: true, clave_parecida: { id: 'f1', clave_fin: '0000000041' } },
                    { document_id: 'd2', estado: 'falta_fe' }],
    })
    expect(c.cruce_exacta_auto).toBe(true)
    expect(c.comprobantes[0]).toMatchObject({ estado: 'exacta_por_confirmar', metodo: 'exacta' })
    expect(c.comprobantes[0].candidatos[0]).toMatchObject({ exacta: true, clave_parecida: false })
    expect(c.recepciones[0]).toMatchObject({ estado: 'exacta_por_confirmar', clave_ignorada: true, clave_parecida: { id: 'f1', clave_fin: '0000000041' } })
    expect(c.recepciones[1]).toMatchObject({ clave_ignorada: false, clave_parecida: null })
    expect(parsearConciliacion({}).cruce_exacta_auto).toBe(false)
  })
  it('216 ronda 2: Caja → Pendientes igual hasta el toque (la foto de una exacta trae su estado de antes y exacta_de)', () => {
    const c = parsearConciliacion({
      comprobantes: [{ id: 'f1', estado: 'exacta_por_confirmar', metodo: 'exacta', document_id: 'd1', indice: 0 }],
      recepciones: [{ document_id: 'd1', movimiento: 'm1', estado: 'para_revisar', comprobante_id: null, exacta_de: 'f1' },
                    { document_id: 'd2', movimiento: 'm2', estado: 'falta_fe', comprobante_id: null, exacta_de: 'f9', dias: 2, dias_limite: 15 }],
    })
    expect(c.recepciones[0].exacta_de).toBe('f1')
    expect(senalPendiente('m1', c)).toMatchObject({ estado: 'para_revisar', revisarAntes: true, comprobanteId: null })
    expect(senalPendiente('m2', c)?.texto).toBe('… Recibida, falta FE (día 2 de 15)')
  })
  it('respuesta vacía o rara: listas vacías, sin tirar', () => {
    expect(parsearConciliacion(null)).toEqual({ hoy: null, rol: null, avisos_locales: [], cruce_exacta_auto: false, comprobantes: [], recepciones: [] })
    expect(parsearConciliacion('x').comprobantes).toEqual([])
  })
})

describe('senalPendiente (lo que ve quien paga)', () => {
  it('sin foto ni grupo → nada (hoy tampoco hay nada)', () => {
    expect(senalPendiente('m1', conc())).toBeNull()
    expect(senalPendiente('m1', null)).toBeNull()
  })
  it('conciliada', () => {
    const c = conc({ recepciones: [rec({ document_id: 'd1', movimiento: 'm1', estado: 'conciliada', comprobante_id: 'c1' })] })
    expect(senalPendiente('m1', c)).toMatchObject({ estado: 'conciliada', texto: '✓ Conciliada', revisarAntes: false })
  })
  it('212 (D10): la factura tiene NC → «tiene nota de crédito: total a pagar …» (solo dice; no cambia el estado)', () => {
    const c = conc({
      comprobantes: [comp({ id: 'c1', estado: 'conciliada', total: 30000, esperado: 20000,
        notas: [{ id: 'n1', tipo: 'nota_credito', total: 10000, efecto: 'devolucion', origen: 'auto', descontado: false, clave_fin: null }] })],
      recepciones: [rec({ document_id: 'd1', movimiento: 'm1', estado: 'conciliada', comprobante_id: 'c1' })],
    })
    expect(senalPendiente('m1', c)).toMatchObject({ estado: 'conciliada', texto: '✓ Conciliada · tiene nota de crédito: total a pagar ₡20.000', revisarAntes: false })
  })
  it('212: estados nuevos de la nota se leen; uno desconocido sigue cayendo en «Para revisar»', () => {
    const r = parsearConciliacion({ comprobantes: [{ id: 'n', tipo: 'nota_credito', estado: 'nota_espera_factura', nc_vinculo: 'espera_factura',
      nc_efecto: 'raro', saldo_a_favor: '4000', factura_ref: { id: 'f', clave_fin: '1' } }, { id: 'm', estado: 'otro_estado_nuevo' }] })
    expect(r.comprobantes[0]).toMatchObject({ estado: 'nota_espera_factura', nc_vinculo: 'espera_factura', nc_efecto: null, saldo_a_favor: 4000,
      factura_ref: { id: 'f', clave_fin: '1', consecutivo: null, emisor_nombre: null } })
    expect(r.comprobantes[1].estado).toBe('para_revisar')
  })
  it('montos distintos: las dos cifras y «revisar antes de pagar»', () => {
    const c = conc({
      comprobantes: [comp({ id: 'c1', estado: 'montos_distintos', esperado: 25900, total_recepcion: 25000 })],
      recepciones: [rec({ document_id: 'd1', movimiento: 'm1', estado: 'montos_distintos', comprobante_id: 'c1', total: 25000 })],
    })
    const s = senalPendiente('m1', c)!
    expect(s.texto).toBe('⚠ Montos distintos: FE ₡25.900 · foto ₡25.000 — revisar antes de pagar')
    expect(s.revisarAntes).toBe(true)
    expect(s.tono).toBe('alerta')
  })
  it('falta FE: «día N de M»; recibo sin FE: neutro', () => {
    const c = conc({ recepciones: [
      rec({ document_id: 'd1', movimiento: 'm1', estado: 'falta_fe', dias: 2, dias_limite: 5 }),
      rec({ document_id: 'd2', movimiento: 'm2', estado: 'recibo_sin_fe' }),
    ] })
    expect(senalPendiente('m1', c)!.texto).toBe('… Recibida, falta FE (día 2 de 5)')
    expect(senalPendiente('m2', c)).toMatchObject({ texto: '· Recibo sin FE (no emite)', tono: 'neutro', revisarAntes: false })
  })
  it('varias fotos en un pago: manda la que más pide atención, sin importar el orden en que llegan', () => {
    const a = rec({ document_id: 'd1', movimiento: 'm1', estado: 'conciliada', comprobante_id: 'c1' })
    const b = rec({ document_id: 'd2', movimiento: 'm1', estado: 'para_revisar' })
    expect(senalPendiente('m1', conc({ recepciones: [a, b] }))!.estado).toBe('para_revisar')
    expect(senalPendiente('m1', conc({ recepciones: [b, a] }))!.estado).toBe('para_revisar')
    expect(senalPendiente('m1', conc({ recepciones: [b, a] }))!.texto).toBe('? Para revisar — revisar antes de pagar')
  })
  it('un pago con grupo de facturas confirmado lo dice con la suma', () => {
    const c = conc({ comprobantes: [
      comp({ id: 'c1', pago_via: 'grupo', pago_movimiento: 'm9', esperado: 10000 }),
      comp({ id: 'c2', pago_via: 'grupo', pago_movimiento: 'm9', esperado: 15000 }),
    ] })
    expect(senalPendiente('m9', c)!.texto).toBe('✓ Cubre 2 facturas electrónicas (₡25.000)')
  })
  it('211 ronda 3: un pago unido a UNA factura (servicio por Caja) dice «1 factura», en singular', () => {
    const c = conc({ comprobantes: [comp({ id: 'c1', pago_via: 'grupo', pago_movimiento: 'm8', esperado: 20000 })] })
    expect(senalPendiente('m8', c)!.texto).toBe('✓ Cubre 1 factura electrónica (₡20.000)')
  })
})

describe('sugerirPagoAgrupado (solo sugiere; confirma quien paga)', () => {
  const pago = { id: 'm1', supplier_id: 'sup-7', location_id: 'local-a', amount_crc: 25000 }
  const fe = (id: string, esperado: number, o: Partial<ComprobanteCruce> = {}) =>
    comp({ id, supplier_id: 'sup-7', esperado, fecha_emision: `2026-11-${10 + id.length}`, ...o })
  it('una sola combinación que suma el pago → la sugiere, con la diferencia', () => {
    const s = sugerirPagoAgrupado(pago, conc({ comprobantes: [fe('a', 10000), fe('bb', 15030), fe('ccc', 7000)] }))
    expect(s).toEqual({ tipo: 'una', ids: ['a', 'bb'], suma: 25030, moneda: 'CRC', diferencia: -30 })
  })
  it('dos combinaciones posibles → «varias» (no elige)', () => {
    const s = sugerirPagoAgrupado(pago, conc({ comprobantes: [fe('a', 10000), fe('bb', 15000), fe('ccc', 15000)] }))
    expect(s.tipo).toBe('varias')
  })
  it('no mira otras FE: de otro proveedor, otro local, ya pagadas por su foto o por otro grupo, anuladas, otra moneda, o una sola', () => {
    const otras = [
      fe('a', 10000), fe('x1', 15000, { supplier_id: 'sup-1' }), fe('x2', 15000, { location_id: 'local-b' }),
      fe('x3', 15000, { pago_via: 'recepcion' }), fe('x4', 15000, { pago_via: 'grupo', pago_movimiento: 'm8' }),
      fe('x5', 15000, { estado: 'anulada_nc' }), fe('x6', 15000, { moneda: 'USD' }), fe('x7', 15000, { tipo: 'nota_credito' }),
    ]
    expect(sugerirPagoAgrupado(pago, conc({ comprobantes: otras }))).toEqual({ tipo: 'ninguna' })
    expect(sugerirPagoAgrupado(pago, conc({ comprobantes: [fe('a', 25000)] }))).toEqual({ tipo: 'ninguna' })
  })
  it('si el pago ya tiene una foto cruzada con una FE, o ya tiene grupo, no sugiere nada', () => {
    const base = [fe('a', 10000), fe('bb', 15000)]
    expect(sugerirPagoAgrupado(pago, conc({ comprobantes: base, recepciones: [rec({ document_id: 'd', movimiento: 'm1', comprobante_id: 'z' })] }))).toEqual({ tipo: 'ninguna' })
    expect(sugerirPagoAgrupado(pago, conc({ comprobantes: [...base, fe('g', 1, { pago_via: 'grupo', pago_movimiento: 'm1' })] }))).toEqual({ tipo: 'ninguna' })
    expect(sugerirPagoAgrupado({ ...pago, supplier_id: null }, conc({ comprobantes: base }))).toEqual({ tipo: 'ninguna' })
  })
  it('fuera del margen (1 % o ₡100) no calza', () => {
    expect(sugerirPagoAgrupado(pago, conc({ comprobantes: [fe('a', 10000), fe('bb', 14700)] }))).toEqual({ tipo: 'ninguna' })
  })
  it(`más de ${MAX_CANDIDATAS_GRUPO} facturas candidatas → revisión a mano (no prueba combinaciones sin fin)`, () => {
    const muchas = Array.from({ length: MAX_CANDIDATAS_GRUPO + 1 }, (_, i) => fe('f'.repeat(i + 1), 1000 + i))
    expect(sugerirPagoAgrupado(pago, conc({ comprobantes: muchas })).tipo).toBe('varias')
  })
  // mig 264: la pareja exacta 1 a 1 (de la base) gana sobre las combinaciones
  const ex = (movimiento: string, comprobante: string, o: Partial<ParExacto> = {}): ParExacto =>
    ({ movimiento, comprobante, moneda: 'CRC', monto: 25000, esperado: 24999.6, dias: 1, fecha_pago: '2026-11-11', fecha_fe: '2026-11-12',
       tipo: 'exacta', n_pagos: 1, ...o })
  it('264: con su pareja exacta → «exacta», aunque haya más de 14 FE libres (antes: «varias» sin probar nada)', () => {
    const muchas = Array.from({ length: MAX_CANDIDATAS_GRUPO + 1 }, (_, i) => fe('f'.repeat(i + 1), 1000 + i))
    const s = sugerirPagoAgrupado(pago, conc({ comprobantes: [...muchas, fe('z', 24999.6)] }), new Map([['m1', ex('m1', 'z')]]))
    expect(s).toEqual({ tipo: 'exacta', id: 'z', esperado: 24999.6, moneda: 'CRC', fecha_fe: '2026-11-12', diferencia: 25000 - 24999.6 })
  })
  it('264: la pareja de la base ya no está libre en el cruce → no se ofrece (sigue la regla de siempre)', () => {
    const s = sugerirPagoAgrupado(pago, conc({ comprobantes: [fe('z', 24999.6, { pago_via: 'grupo', pago_movimiento: 'm9' }), fe('a', 10000), fe('bb', 15030)] }),
                                  new Map([['m1', ex('m1', 'z')]]))
    expect(s.tipo).toBe('una')
  })
  it('264: una FE que es pareja exacta de OTRO pago no entra a las combinaciones de este', () => {
    const c = conc({ comprobantes: [fe('a', 10000), fe('bb', 15000), fe('ccc', 15000)] })
    expect(sugerirPagoAgrupado(pago, c).tipo).toBe('varias')
    expect(sugerirPagoAgrupado(pago, c, new Map([['m2', ex('m2', 'ccc')]]))).toMatchObject({ tipo: 'una', ids: ['a', 'bb'] })
  })
  it('264: empate (dos pagos iguales a la misma distancia) → no ofrece pareja ni combinaciones con esa FE', () => {
    const c = conc({ comprobantes: [fe('z', 24999.6), fe('a', 10000), fe('bb', 15000)] })
    const e = new Map([['m1', ex('m1', 'z', { tipo: 'empate', n_pagos: 2 })], ['m2', ex('m2', 'z', { tipo: 'empate', n_pagos: 2 })]])
    expect(sugerirPagoAgrupado(pago, c, e)).toEqual({ tipo: 'empate', id: 'z', n: 2 })
    expect(sugerirPagoAgrupado({ ...pago, id: 'm3' }, c, e)).toMatchObject({ tipo: 'una', ids: ['a', 'bb'] })
  })
  it('264: parsearPagoExactas descarta filas incompletas o repetidas y no inventa', () => {
    const m = parsearPagoExactas({ pares: [
      { movimiento: 'm1', comprobante: 'z', moneda: 'CRC', monto: '25000', esperado: 24999.6, dias: 1, fecha_pago: '2026-11-11', fecha_fe: '2026-11-12', tipo: 'exacta', n_pagos: 1 },
      { movimiento: 'm4', comprobante: 'q', monto: 1, esperado: 1 },
      { movimiento: 'm1', comprobante: 'y', monto: 1, esperado: 1 }, { movimiento: 'm2', comprobante: null, monto: 1, esperado: 1 },
      { movimiento: 'm3', comprobante: 'w', monto: null, esperado: 1 }, 'basura',
    ] })
    expect([...m.keys()]).toEqual(['m1', 'm4'])
    expect(m.get('m1')).toEqual(ex('m1', 'z'))
    expect(m.get('m4')?.tipo).toBe('empate')   // sin tipo: nunca se toma como exacta
    expect(parsearPagoExactas(null).size).toBe(0)
  })
  it('pago en dólares: compara con las FE en USD', () => {
    const s = sugerirPagoAgrupado({ ...pago, amount_crc: 0, amount_usd: 300 },
      conc({ comprobantes: [fe('a', 100, { moneda: 'USD' }), fe('bb', 200, { moneda: 'USD' })] }))
    expect(s).toMatchObject({ tipo: 'una', moneda: 'USD', suma: 300 })
  })
})

describe('fichasProveedor (automática; el owner corrige)', () => {
  it('por emisor: cuántas FE, % de montos distintos, cuándo factura y el proveedor sugerido por los cruces por clave', () => {
    const c = conc({
      comprobantes: [
        comp({ id: 'c1', supplier_id: null, fecha_emision: '2026-11-01', estado: 'conciliada', metodo: 'clave', document_id: 'd1', indice: 0 }),
        comp({ id: 'c2', supplier_id: null, fecha_emision: '2026-11-11', estado: 'montos_distintos', metodo: 'clave', document_id: 'd2', indice: 0 }),
        comp({ id: 'c3', supplier_id: null, fecha_emision: '2026-11-21', estado: 'espera_recepcion' }),
        comp({ id: 'c4', supplier_id: null, emisor_cedula: '310100000999', clase: 'personal' }),
      ],
      recepciones: [
        rec({ document_id: 'd1', fecha: '2026-11-03', supplier_id: 'sup-5', comprobante_id: 'c1' }),
        rec({ document_id: 'd2', fecha: '2026-11-12', supplier_id: 'sup-5', comprobante_id: 'c2' }),
      ],
    })
    const [f] = fichasProveedor(c)
    expect(fichasProveedor(c)).toHaveLength(1)   // la personal no arma ficha
    expect(f).toMatchObject({ cedula: '310100000901', n_fe: 3, n_cruzadas: 2, pct_montos_distintos: 50, cuando: 'antes',
                              dias_mediana: 1.5, sugerido_supplier_id: 'sup-5', supplier_id: null })
  })
  it('proveedor de la Bandeja con 3 fotos y ninguna FE: «no parece emitir FE»; con 2, no se sabe', () => {
    const c = conc({ recepciones: [
      rec({ document_id: 'a', supplier_id: 'sup-3' }), rec({ document_id: 'b', supplier_id: 'sup-3' }), rec({ document_id: 'c', supplier_id: 'sup-3' }),
      rec({ document_id: 'd', supplier_id: 'sup-4' }), rec({ document_id: 'e', supplier_id: 'sup-4' }),
    ] })
    const f = fichasProveedor(c)
    expect(f.find(x => x.supplier_id === 'sup-3')).toMatchObject({ cedula: null, emite_fe_calc: false, n_recepciones: 3 })
    expect(f.find(x => x.supplier_id === 'sup-4')).toMatchObject({ emite_fe_calc: null })
  })
})

describe('avisosCompras (§12.1: al manager le llegan solo si el owner los encendió)', () => {
  const c0 = {
    comprobantes: [
      comp({ id: 'a', estado: 'fe_sin_recepcion' }), comp({ id: 'b', estado: 'para_revisar', location_id: 'local-b' }),
      comp({ id: 'c', estado: 'conciliada', pagada_con_nc_posterior: true }),
    ],
    recepciones: [rec({ document_id: 'd', estado: 'falta_fe_vencida' }), rec({ document_id: 'e', estado: 'falta_fe' })],
  }
  it('owner / contador (*): todo', () => {
    const a = avisosCompras(conc({ ...c0, avisos_locales: ['*'] }))
    expect([a.activos, a.paraRevisar.length, a.faltaFeVencida.length]).toEqual([true, 1, 1])
    // hallazgo 372 (dueño 6-dic): «Pagada con NC posterior» ya no es aviso (el dato de la 216 cuenta mal)
    expect(Object.keys(a).sort()).toEqual(['activos', 'faltaFeVencida', 'paraRevisar'])   // 27-dic: las sin foto van en su bloque, una sola vez
  })
  it('manager con avisos apagados: nada', () => {
    expect(avisosCompras(conc({ ...c0, avisos_locales: [], rol: 'manager' }))).toMatchObject({ activos: false, paraRevisar: [], faltaFeVencida: [] })
  })
  it('manager con avisos encendidos en su local: solo los de ese local', () => {
    const a = avisosCompras(conc({ ...c0, avisos_locales: ['local-a'], rol: 'manager' }))
    expect(a.activos).toBe(true)
    expect(a.faltaFeVencida.map(x => x.document_id)).toEqual(['d'])
    expect(a.paraRevisar).toEqual([])
  })
})

describe('monto', () => {
  it('₡ y $ con el estándar de la app; null → —', () => {
    expect(monto(1460000)).toBe('₡1.460.000')
    expect(monto(null)).toBe('—')
    expect(monto(12.5, 'USD')).toMatch(/^\$ 12,50$/)
  })
})

// ── Mig 226: gemelas (D-G21-1) e I10 en la pantalla ───────────────────────────────────────────────────────────────────
describe('226 · gemelas y recepción compatible', () => {
  const par = { a: 'fa', documento_a: 'da', indice_a: 0, b: 'fb', documento_b: 'db', indice_b: 1 }
  it('parsearGemelas lee los pares y descarta los incompletos o con la misma factura dos veces (no inventa)', () => {
    expect(parsearGemelas({ pares: [par, { a: 'x', b: 'x', documento_a: 'd1', documento_b: 'd2' }, { a: 'y', documento_a: 'd' }, 'basura'] }))
      .toEqual([par])
    expect(parsearGemelas(null)).toEqual([])
    expect(parsearGemelas({ pares: [{ ...par, indice_a: 'no' }] })[0].indice_a).toBe(0)
  })
  it('gemelaDe: cada lado del par trae SU recepción y la de la otra; fuera del par, null', () => {
    expect(gemelaDe([par], 'fa')).toEqual({ par, propia: { document_id: 'da', indice: 0 }, otra: { id: 'fb', document_id: 'db', indice: 1 } })
    expect(gemelaDe([par], 'fb')).toEqual({ par, propia: { document_id: 'db', indice: 1 }, otra: { id: 'fa', document_id: 'da', indice: 0 } })
    expect(gemelaDe([par], 'fc')).toBeNull()
  })
  it('recepcionCompatible (I10): misma moneda y misma cédula; sin cédula leída se ofrece igual; la cédula se compara en dígitos', () => {
    const c = { moneda: 'CRC', emisor_cedula: '3-101-000901' }
    expect(recepcionCompatible(c, { moneda: 'CRC', cedula: '3101000901' })).toBe(true)
    expect(recepcionCompatible(c, { moneda: 'CRC', cedula: null })).toBe(true)
    expect(recepcionCompatible(c, { moneda: 'CRC', cedula: '3101000999' })).toBe(false)
    expect(recepcionCompatible(c, { moneda: 'USD', cedula: '3101000901' })).toBe(false)
    expect(recepcionCompatible({ moneda: 'USD', emisor_cedula: null }, { moneda: 'usd', cedula: '3101000999' })).toBe(true)
  })
})

// ── Dueño 12-dic: el proveedor del pago manda sobre lo que leyó la IA en la foto ─────────────────────────────────────
describe('proveedorDelPagoManda (nombre y cédula del proveedor del pago)', () => {
  const sups = [{ id: 'sup-1', name: 'Proveedor de prueba 1', cedula: '3-101-000901' }, { id: 'sup-2', name: 'Proveedor de prueba 2', cedula: null }]
  // la IA cambió una letra del nombre y un dígito de la cédula (datos ficticios)
  const leida = (o: Partial<RecepcionCruce> & { document_id: string }) =>
    rec({ proveedor: 'Proveedor de prueva 1', proveedor_leido: 'Proveedor de prueva 1', cedula: '3101000907', cedula_base: o.cedula !== undefined ? o.cedula : '3101000907', ...o })

  it('parsearConciliacion guarda lo que mandó la base, sin marcar nada', () => {
    const [r] = parsearConciliacion({ recepciones: [{ document_id: 'd1', supplier_id: 'sup-1', proveedor: 'Leído', cedula: '3101000907' }] }).recepciones
    expect(r).toMatchObject({ proveedor: 'Leído', proveedor_leido: 'Leído', cedula: '3101000907', cedula_base: '3101000907', cedula_leida_distinta: false })
  })
  it('con proveedor del pago: su nombre y su cédula; la cédula leída distinta se ignora y se marca', () => {
    const [r] = proveedorDelPagoManda(conc({ recepciones: [leida({ document_id: 'd1', supplier_id: 'sup-1' })] }), sups).recepciones
    expect(r).toMatchObject({ proveedor: 'Proveedor de prueba 1', cedula: '3101000901', cedula_leida_distinta: true,
                              proveedor_leido: 'Proveedor de prueva 1', cedula_base: '3101000907' })
  })
  it('cédula leída igual (con guiones) o vacía: no se marca', () => {
    const c = conc({ recepciones: [leida({ document_id: 'd1', cedula: '3-101-000901' }), leida({ document_id: 'd2', cedula: null })] })
    expect(proveedorDelPagoManda(c, sups).recepciones.map(r => [r.cedula, r.cedula_leida_distinta])).toEqual([['3101000901', false], ['3101000901', false]])
  })
  it('proveedor sin cédula: cambia el nombre y deja la cédula como vino; sin proveedor (o no está en la lista): lo leído por la IA', () => {
    const c = conc({ recepciones: [leida({ document_id: 'd1', supplier_id: 'sup-2' }), leida({ document_id: 'd2', supplier_id: null }),
                                   leida({ document_id: 'd3', supplier_id: 'sup-9' })] })
    const [a, b, d] = proveedorDelPagoManda(c, sups).recepciones
    expect(a).toMatchObject({ proveedor: 'Proveedor de prueba 2', cedula: '3101000907', cedula_leida_distinta: false })
    expect(b).toMatchObject({ proveedor: 'Proveedor de prueva 1', cedula: '3101000907' })
    expect(d).toMatchObject({ proveedor: 'Proveedor de prueva 1', cedula: '3101000907' })
    expect(proveedorDelPagoManda(c, [])).toBe(c)
  })
  it('no toca estado, montos, pago ni vínculo', () => {
    const r0 = leida({ document_id: 'd1', estado: 'falta_fe', total: 4321, movimiento: 'm1', comprobante_id: null, dias: 1, dias_limite: 15 })
    const [r] = proveedorDelPagoManda(conc({ recepciones: [r0] }), sups).recepciones
    expect({ ...r, proveedor: r0.proveedor, cedula: r0.cedula, cedula_leida_distinta: false }).toEqual(r0)
  })
  it('la ficha sin FE y el aviso «falta la FE» llevan el nombre del proveedor del pago', () => {
    const c = proveedorDelPagoManda(conc({ avisos_locales: ['*'], recepciones: [leida({ document_id: 'd1', estado: 'falta_fe_vencida' })] }), sups)
    expect(fichasProveedor(c).find(f => f.supplier_id === 'sup-1')?.nombre).toBe('Proveedor de prueba 1')
    expect(avisosCompras(c).faltaFeVencida[0].proveedor).toBe('Proveedor de prueba 1')
  })
  it('I10: la pantalla compara con la cédula con la que hoy cruza la base (no ofrece lo que la base va a rechazar)', () => {
    const [r] = proveedorDelPagoManda(conc({ recepciones: [leida({ document_id: 'd1' })] }), sups).recepciones
    expect(recepcionCompatible({ moneda: 'CRC', emisor_cedula: '3101000901' }, r)).toBe(false)
    expect(recepcionCompatible({ moneda: 'CRC', emisor_cedula: '3101000907' }, r)).toBe(true)
  })
})

// ── Mig 260 (#537): la base manda la cédula del proveedor en `cedula` y la leída aparte en `cedula_foto` ──────────────
describe('proveedorDelPagoManda con y sin la 260', () => {
  const sups = [{ id: 'sup-1', name: 'Proveedor de prueba 1', cedula: '3101000901' }]
  const raw = (o: Record<string, unknown>) => ({ document_id: 'd1', supplier_id: 'sup-1', proveedor: 'Proveedor de prueva 1', ...o })
  it('con la 260: la marca sale de cedula_foto ≠ cedula, aunque la lista de proveedores no se pueda leer', () => {
    const c = parsearConciliacion({ recepciones: [raw({ cedula: '3101000901', cedula_foto: '3101000907' })] })
    expect(c.recepciones[0]).toMatchObject({ cedula: '3101000901', cedula_foto: '3101000907', cedula_leida_distinta: true })
    expect(proveedorDelPagoManda(c, []).recepciones[0].cedula_leida_distinta).toBe(true)
    expect(proveedorDelPagoManda(c, sups).recepciones[0]).toMatchObject({ cedula: '3101000901', cedula_leida_distinta: true })
  })
  it('con la 260: leída igual o sin leer (null), o foto sin proveedor → sin marca', () => {
    const c = parsearConciliacion({ recepciones: [raw({ cedula: '3101000901', cedula_foto: '3-101-000901' }), raw({ document_id: 'd2', cedula: '3101000901', cedula_foto: null }),
                                                  raw({ document_id: 'd3', supplier_id: null, cedula: '3101000907', cedula_foto: '3101000907' })] })
    expect(c.recepciones.map(r => [r.cedula_foto, r.cedula_leida_distinta])).toEqual([['3-101-000901', false], [null, false], ['3101000907', false]])
    expect(proveedorDelPagoManda(c, sups).recepciones.map(r => r.cedula_leida_distinta)).toEqual([false, false, false])
  })
  it('sin la 260 (como prod hoy): no hay cedula_foto y la marca sale de la cédula que mandó la base', () => {
    const c = parsearConciliacion({ recepciones: [raw({ cedula: '3101000907' })] })
    expect('cedula_foto' in c.recepciones[0]).toBe(false)
    expect(c.recepciones[0].cedula_leida_distinta).toBe(false)
    expect(proveedorDelPagoManda(c, sups).recepciones[0]).toMatchObject({ cedula: '3101000901', cedula_leida_distinta: true })
  })
  it('I10 sigue a la base en los dos estados: con la 260 se ofrece la recepción a la FE del proveedor; sin la 260, no', () => {
    const con = proveedorDelPagoManda(parsearConciliacion({ recepciones: [raw({ cedula: '3101000901', cedula_foto: '3101000907' })] }), sups).recepciones[0]
    const sin = proveedorDelPagoManda(parsearConciliacion({ recepciones: [raw({ cedula: '3101000907' })] }), sups).recepciones[0]
    expect(recepcionCompatible({ moneda: 'CRC', emisor_cedula: '3101000901' }, con)).toBe(true)
    expect(recepcionCompatible({ moneda: 'CRC', emisor_cedula: '3101000901' }, sin)).toBe(false)
  })
})

describe('repartirSinFoto · sin foto, ¿ya tiene su pago? (27-dic)', () => {
  const sf = (id: string, o = {}) => comp({ id, estado: 'fe_sin_recepcion', ...o })
  const unida = (pago_estado: string | null) => ({ pago_via: 'grupo' as const, pago_movimiento: 'm1', pago_estado })
  const ids = (cs: { id: string }[]) => cs.map(c => c.id)
  it('solo se aparta la que tiene un pago unido en pie; rechazado, sin estado, sin movimiento o sin pago, se sigue preguntando', () => {
    const r = repartirSinFoto([
      sf('nada'), sf('aprobado', unida('aprobado')), sf('pendiente', unida('pendiente')), sf('rechazado', unida('rechazado')),
      sf('sin-estado', unida(null)), sf('sin-mov', { ...unida('aprobado'), pago_movimiento: null }), sf('raro', unida('otro')),
      comp({ id: 'conciliada', estado: 'conciliada', ...unida('aprobado') }),
    ], true)
    expect(ids(r.conPago)).toEqual(['aprobado', 'pendiente'])
    expect(ids(r.faltan)).toEqual(['nada', 'rechazado', 'sin-estado', 'sin-mov', 'raro'])
  })
  it('si los pagos no se pudieron leer, no se aparta ninguna', () => {
    const r = repartirSinFoto([sf('nada'), sf('aprobado', unida('aprobado'))], false)
    expect([ids(r.faltan), r.conPago]).toEqual([['nada', 'aprobado'], []])
  })
  it('en espera: sin foto ni pago, la más vieja primero; la que ya tiene pago no cuenta, salvo que los pagos no se hayan leído', () => {
    const fs = [comp({ id: 'nueva', fecha_emision: '2026-12-20' }), comp({ id: 'vieja', fecha_emision: '2026-12-03' }),
                comp({ id: 'paga', fecha_emision: '2026-12-01', ...unida('pendiente') }), sf('vencida')]
    expect(ids(repartirSinFoto(fs, true).enEspera)).toEqual(['vieja', 'nueva'])
    expect(ids(repartirSinFoto(fs, false).enEspera)).toEqual(['paga', 'vieja', 'nueva'])
    expect([diasDesde('2026-12-03', '2026-12-27'), diasDesde(null, '2026-12-27'), diasDesde('2026-12-03', null)]).toEqual([24, null, null])
  })
  describe('apartarSinPapel · la marca explica que falta la foto, no el pago (308)', () => {
    const hoy = '2026-12-27', M = new Map([['s30', 30], ['s15', 15], ['s60', 60]])
    const f = (id: string, supplier_id: string | null, fecha_emision: string | null, o = {}) => comp({ id, supplier_id, fecha_emision, ...o })
    const fs = [
      sf('de-30', { supplier_id: 's30', fecha_emision: '2026-11-27' }),          // justo 30 días: ya avisa, como en Facturas sueltas
      sf('de-60', { supplier_id: 's60', fecha_emision: '2026-11-20' }),          // vencida para el cruce, en plazo para la marca
      f('de-15', 's15', '2026-12-10'), f('en-plazo', 's30', '2026-11-28'),       // el cruce todavía las espera
      sf('rechazada', { supplier_id: 's30', fecha_emision: '2026-11-01', ...unida('rechazado') }),
      sf('sin-fecha', { supplier_id: 's30', fecha_emision: null }),
      sf('pagada', { supplier_id: 's30', fecha_emision: '2026-11-01', ...unida('aprobado') }),
      sf('sin-marca', { supplier_id: 'otro' }), sf('sin-proveedor', { supplier_id: null }), f('espera-comun', 'otro', '2026-12-20'),
    ]
    it('ya no preguntan por la foto; las que cumplieron su plazo sin pago quedan como «sin pago», las demás en plazo', () => {
      const r = apartarSinPapel(repartirSinFoto(fs, true), M, true, hoy)
      expect(ids(r.faltan)).toEqual(['sin-marca', 'sin-proveedor'])
      expect(ids(r.enEspera)).toEqual(['espera-comun'])
      expect(ids(r.sinPago).sort()).toEqual(['de-15', 'de-30', 'rechazada', 'sin-fecha'])
      expect(ids(r.enPlazo).sort()).toEqual(['de-60', 'en-plazo'])
      expect(ids(r.conPago)).toEqual(['pagada'])
      expect(Object.values(r).flat()).toHaveLength(fs.length)   // ninguna se pierde
    })
    it('un renglón por proveedor (aunque facture con dos cédulas); solo un pago hecho, del mismo local y desde la fecha baja el rojo', () => {
      const v = [sf('a', { supplier_id: 's', emisor_cedula: '1', fecha_emision: '2026-11-01', location_id: 'l1', esperado: 100 }), sf('b', { supplier_id: 's', emisor_cedula: '2', fecha_emision: '2026-11-20', location_id: 'l1', esperado: 50 })]
      const p = (fecha: string, o: Partial<PagoSinUnir> = {}): PagoSinUnir => ({ supplier_id: 's', location_id: 'l1', fecha, estado: 'aprobado', moneda: 'CRC', monto: 1000, ...o })
      const ver = (pagos: PagoSinUnir[] | null) => { const g = agruparSinPapel({ sinPago: v, enPlazo: [] }, pagos, new Map([['s', 'Prov']])); expect(g).toHaveLength(1); return [g[0].tono, g[0].sinCubrir, g[0].pagosSinUnir] }
      expect(ver([p('2026-11-20')])).toEqual(['ambar', 0, 1])
      expect(ver([p('2026-11-19')])).toEqual(['rojo', 1, 1])
      expect(ver([p('2026-10-31')])).toEqual(['rojo', 2, 0])
      for (const o of [{ estado: 'pendiente' as const }, { location_id: 'l2' }, { location_id: null }, { supplier_id: 'otro' }] as Partial<PagoSinUnir>[]) expect(ver([p('2026-12-01', o)])).toEqual(['rojo', 2, 0])
      expect(ver(null)).toEqual(['rojo', 2, null])
      const g = agruparSinPapel({ sinPago: [], enPlazo: [v[0], { ...v[1], esperado: null, total: null }] }, null, new Map())[0]
      expect([g.tono, g.totales, g.sinMonto, g.vencidas]).toEqual(['gris', [{ moneda: 'CRC', total: 100 }], 1, 0])
    })
    it('los pagos cubren de la más vieja a la más nueva, cada colón una vez, en la misma moneda; a medias no cubre', () => {
      const f3 = (id: string, fecha_emision: string | null, esperado: number | null, moneda = 'CRC') => sf(id, { supplier_id: 's', location_id: 'l1', fecha_emision, esperado, total: esperado, moneda })
      const v = [f3('a', '2026-11-01', 100), f3('b', '2026-11-10', 100), f3('c', '2026-11-20', 100)]
      const p = (fecha: string, monto: number, moneda = 'CRC'): PagoSinUnir => ({ supplier_id: 's', location_id: 'l1', fecha, estado: 'aprobado', moneda, monto })
      const ver = (pagos: PagoSinUnir[], fs = v) => { const g = agruparSinPapel({ sinPago: fs, enPlazo: [] }, pagos, new Map())[0]; return [g.tono, g.sinCubrir] }
      expect(ver([p('2026-12-01', 1)])).toEqual(['rojo', 3])
      expect(ver([p('2026-12-01', 100)])).toEqual(['rojo', 2])                                 // uno solo no vale para las tres
      expect(ver([p('2026-12-01', 250)])).toEqual(['rojo', 1])
      expect(ver([p('2026-12-01', 300)])).toEqual(['ambar', 0])
      expect(ver([p('2026-12-01', 100), p('2026-11-12', 200)])).toEqual(['ambar', 0])          // el viejo se gasta en las viejas
      expect(ver([p('2026-11-12', 300)])).toEqual(['rojo', 1])                                 // le sobra, pero la «c» es posterior
      expect(ver([p('2026-12-01', 300, 'USD')])).toEqual(['rojo', 3])
      expect(ver([p('2026-12-01', 100), p('2026-12-01', 20, 'USD')], [v[0], f3('d', '2026-11-05', 20, 'USD')])).toEqual(['ambar', 0])
      expect(ver([p('2026-12-01', 9999)], [v[0], f3('x', '2026-11-05', null)])).toEqual(['rojo', 1])
      expect(ver([p('2026-12-01', 9999)], [v[0], f3('x', null, 5)])).toEqual(['rojo', 1])
      const g = agruparSinPapel({ sinPago: v, enPlazo: [f3('e', '2026-12-20', 7)] }, [p('2026-12-01', 60), p('2026-10-01', 500)], new Map())[0]
      expect([g.vencido, g.pagado, g.totales]).toEqual([[{ moneda: 'CRC', total: 300 }], [{ moneda: 'CRC', total: 60 }], [{ moneda: 'CRC', total: 307 }]])
    })
    it('sin saber qué día es hoy no se da ninguna por «en plazo»', () => {
      expect(apartarSinPapel(repartirSinFoto(fs, true), M, true, null).enPlazo).toEqual([])
    })
    it('marca sin leer, pagos sin leer o nadie marcado: no se aparta ninguna', () => {
      for (const [marcas, leidos] of [[null, true], [M, false], [new Map<string, number>(), true]] as const) {
        const base = repartirSinFoto(fs, leidos)
        expect(apartarSinPapel(base, marcas, leidos, hoy)).toEqual({ ...base, sinPago: [], enPlazo: [] })
      }
    })
  })
  it('pago que no da el monto: compara con la suma de lo que cubre; sin todos los datos dice que no pudo, nunca que coincide', () => {
    const a = sf('a', { ...unida('aprobado'), esperado: 1000 }), b = sf('b', { ...unida('aprobado'), esperado: 500 })
    const porId = new Map([['a', a], ['b', b]])
    const pago = (o: Partial<PagoConFacturas>) => new Map([['m1', { crc: 1500, usd: null, comprobantes: ['a', 'b'], ...o }]])
    const NO = 'no se pudo comparar con el monto del pago'
    expect(textoPagoDistinto(a, pago({}), porId)).toBe('')
    expect(textoPagoDistinto(a, pago({ crc: -1500 }), porId)).toBe('')   // los egresos pueden venir en negativo
    expect(textoPagoDistinto(a, pago({ crc: 1200 }), porId)).toBe('⚠ el pago es de ₡1.200 y sus 2 facturas suman ₡1.500')
    expect(textoPagoDistinto(a, pago({ crc: 900, comprobantes: ['a'] }), porId)).toBe('⚠ el pago es de ₡900 y la factura es de ₡1.000')
    expect(textoPagoDistinto(a, pago({ comprobantes: ['a', 'fuera'] }), porId)).toBe(NO)
    expect(textoPagoDistinto(a, pago({ crc: null }), porId)).toBe(NO)
    expect(textoPagoDistinto(a, new Map(), porId)).toBe(NO)
    expect(textoPagoDistinto(a, null, porId)).toBe(NO)
  })
  it('por emisor, primero el que tiene menos; no pierde ni repite ninguna, y dos sin cédula con otro nombre no se mezclan', () => {
    const fs = [sf('a1', { emisor_cedula: '1', emisor_nombre: 'Ferretería' }), sf('a2', { emisor_cedula: '1', emisor_nombre: 'Ferretería' }),
                sf('b1', { emisor_cedula: '2', emisor_nombre: 'Verduras' }), sf('x', { emisor_cedula: null, emisor_nombre: 'Equis' }), sf('y', { emisor_cedula: null, emisor_nombre: null })]
    const g = agruparPorEmisor(fs)
    expect(g.at(-1)?.nombre).toBe('Ferretería')
    expect(g).toHaveLength(4)
    expect(g.flatMap(x => ids(x.facturas)).sort()).toEqual(['a1', 'a2', 'b1', 'x', 'y'])
  })
})
