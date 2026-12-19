// Cuenta corriente (PR 2): las palabras de la pantalla cubren la lista CERRADA de la mig 235 (si la base suma un motivo,
// esta prueba cae antes de que la pantalla muestre una clave cruda), los JSON se leen sin inventar números y B-1 se
// avisa. Datos ficticios.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  MOTIVOS_A_REVISAR, MOTIVOS_FUERA, MOTIVOS_SIN_CUENTA, avisosEstadoDeCuenta, nombreMes, parsearEstadoDeCuenta, parsearSaldos,
  textoCajaAnotado, textoMontoMovimiento, necesitaMontoCaja, textoFuera, textoMotivo, titularCuenta, veCuentaCorriente,
  contadoresServicios, parDe, parsearMarcas, parsearServicios, serviciosSinCuenta, textosPar, resumenServicio, filaServicio, filaPorBanco, lineaFichaServicio,
} from './cuentaCorriente'

const SQL = readFileSync(resolve(__dirname, '../../../supabase/migrations/235_cc_proveedor_cuenta.sql'), 'utf8')
const CLAVE = /\b[a-z]+(?:_[a-z]+)+\b/

describe('cuenta corriente · palabras', () => {
  it('cada motivo de «a revisar» de la 235 (pago_de_mas, nc_en_duda y la lista de dudas) tiene texto y qué hacer', () => {
    const dudas = /array_position\(array\[([^\]]+)\]/.exec(SQL)?.[1] ?? ''
    const claves = [...dudas.matchAll(/'([a-z_]+)'/g)].map(m => m[1])
    expect(claves.length).toBeGreaterThanOrEqual(10)
    for (const k of ['pago_de_mas', 'nc_en_duda', ...claves]) {
      expect(MOTIVOS_A_REVISAR[k], k).toBeTruthy()
      expect(MOTIVOS_A_REVISAR[k].texto, k).not.toMatch(CLAVE)
      expect(MOTIVOS_A_REVISAR[k].queHacer.length, k).toBeGreaterThan(20)
    }
  })
  it('cada motivo de «fuera de cuenta» que escribe _cc_movimientos tiene texto', () => {
    const cuerpo = SQL.slice(SQL.indexOf('create function public._cc_movimientos'), SQL.indexOf('create function public._cc_cuentas'))
    const lits = new Set([...cuerpo.matchAll(/(?:then|else) '([a-z_]+)'/g)].map(m => m[1]))
    const noSonMotivos = new Set(['debe', 'haber', 'firme', 'en_duda', 'ingreso', 'pago', 'devolucion', 'normal'])
    const motivos = [...lits].filter(x => !noSonMotivos.has(x) && x.includes('_') || ['reclasificada'].includes(x))
    expect(motivos).toContain('factura_anterior_corte')
    for (const k of motivos) {
      if (k === 'pago_mixto') continue   // es duda (no saca al pago): va en MOTIVOS_A_REVISAR
      expect(MOTIVOS_FUERA[k], k).toBeTruthy()
    }
  })
  it('«sin cuenta» de cc_proveedores_saldos: los cuatro motivos con texto', () => {
    for (const k of ['sin_cedula', 'proveedor_inactivo', 'servicio_banco', 'no_emite_fe']) expect(MOTIVOS_SIN_CUENTA[k], k).toBeTruthy()
  })
  it('pago_de_mas → «Se pagó más de lo facturado»; una clave desconocida nunca sale cruda', () => {
    expect(textoMotivo('pago_de_mas').texto).toBe('Se pagó más de lo facturado')
    expect(textoMotivo('algo_nuevo_x').texto).not.toMatch(CLAVE)
    expect(textoFuera('algo_nuevo_x')).not.toMatch(CLAVE)
  })
  it('ningún texto usa «usted» (pantalla interna, voseo)', () => {
    const todo = JSON.stringify([MOTIVOS_A_REVISAR, MOTIVOS_FUERA, MOTIVOS_SIN_CUENTA])
    expect(todo).not.toMatch(/\busted\b|\brevise\b|\bsuba\b|\bconfirme\b/i)
  })
  it('roles: solo owner y contador', () => {
    expect(['owner', 'contador'].every(veCuentaCorriente)).toBe(true)
    expect(['manager', 'cajero', 'salonero', '', null, undefined].some(veCuentaCorriente)).toBe(false)
  })
})

describe('cuenta corriente · lectura y avisos', () => {
  it('parsea sin inventar: un campo que falta da 0 o null, un estado raro cae en «a revisar» (nunca «confiable»)', () => {
    const s = parsearSaldos({ contadores: { confiables: '2' }, cuentas: [{ supplier_id: 's1', estado: 'raro', motivos: ['pago_de_mas', 7] }] })
    expect(s.contadores).toMatchObject({ confiables: 2, a_revisar: 0, sin_cuenta: 0 })
    expect(s.cuentas[0]).toMatchObject({ estado: 'a_revisar', motivos: ['pago_de_mas'], caja_anotado: null, moneda: 'CRC' })
    expect(parsearSaldos(null).cuentas).toEqual([])
    expect(parsearEstadoDeCuenta({}).cuenta).toBeNull()
  })
  it('B-1 (D-11): un pago que sale por la fecha de la foto se avisa, con la fecha del corte que manda la base', () => {
    const base = { fe_reclasificadas: 0, anterior_a_la_marca: 0, pago_factura_anterior_corte: 0, fe_con_pago_anterior_corte: 0, credito_origen_no_aprobado: 0 }
    expect(avisosEstadoDeCuenta(base)).toEqual([])
    const a = avisosEstadoDeCuenta({ ...base, pago_factura_anterior_corte: 1 }, '2026-11-01T06:00:00Z')
    expect(a).toHaveLength(1)
    expect(a[0].clave).toBe('pago_factura_anterior_corte')
    expect(a[0].texto).toMatch(/^1 pago no cuenta porque su foto dice que paga una factura de antes del corte \(1 Nov 2026\)/)
    expect(avisosEstadoDeCuenta({ ...base, pago_factura_anterior_corte: 2 })[0].texto).toMatch(/^2 pagos no cuentan/)
  })
  it('«Caja ya tiene anotado» dice que no se suma ni se resta; sin saldo vivo no se muestra', () => {
    expect(textoCajaAnotado(1500)).toMatch(/Caja ya tiene anotado ₡1\.500 .*no se suma ni se resta/)
    expect(textoCajaAnotado(0)).toBeNull()
    expect(textoCajaAnotado(null)).toBeNull()
  })
  it('titular: confiable → firme; a revisar → «hasta» neto', () => {
    const c = { proveedor: 'Proveedor ficticio', saldo: 0, firme: 1500, neto: 2600, moneda: 'CRC' }
    expect(titularCuenta({ ...c, estado: 'confiable' })).toBe('Proveedor ficticio te debe ₡1.500')
    expect(titularCuenta({ ...c, estado: 'a_revisar' })).toBe('Puede que Proveedor ficticio te deba hasta ₡2.600')
  })
  it('mes en palabras', () => {
    expect(nombreMes('2026-11-01')).toBe('noviembre 2026')
  })
})

describe('servicios en la cuenta corriente (276, fase 2)', () => {
  it('par de Caja (§2.5): cada código en palabras, nunca crudo; vencida, sin pago, sin proveedor y NC en rojo', () => {
    const par = (o: Record<string, unknown>) => textosPar(parDe({ extra: { par: o } })!)
    expect(par({ estado: 'por_pagar', vence: '2026-12-20' })).toEqual({ lineas: ['Por pagar · vence 20-12'], alerta: false })
    expect(par({ estado: 'vencida', vence: '2026-12-10', dias_vencida: 3 })).toEqual({ lineas: ['Vencida hace 3 días'], alerta: true })
    expect(par({ estado: 'vencida', dias_vencida: 1 }).lineas).toEqual(['Vencida hace 1 día'])
    // 23:30 CR del 5-dic = 05:30 UTC del 6-dic: el día es el de Costa Rica
    expect(par({ estado: 'pagada', pagado_en: '2026-12-06T05:30:00+00:00' })).toEqual({ lineas: ['Pagada el 05-12'], alerta: false })
    expect(par({ estado: 'pagada_mano', pagado_en: '2026-12-04T15:00:00+00:00', aviso: 'pago_sin_proveedor' }))
      .toEqual({ lineas: ['Pagada a mano el 04-12', 'El pago no tiene proveedor'], alerta: true })
    expect(par({ estado: 'sin_pago' })).toEqual({ lineas: ['Sin pago en la app'], alerta: true })
    expect(par({ estado: 'por_pagar', vence: '2026-12-20', revisar: true }).lineas[1]).toBe('⚠ REVISAR · Revisar antes de pagar: llegó una nota de crédito')
    expect(par({ estado: 'otra_cosa' }).lineas).toEqual(['Sin dato de Caja'])
    expect(parDe({ extra: {} })).toBeNull()
  })
  it('«anterior a la marca» tiene texto propio, como motivo de fuera y como aviso del estado de cuenta', () => {
    expect(textoFuera('anterior_a_la_marca')).toBe('Anterior a la marca: no se cuenta')
    const base = { fe_reclasificadas: 0, anterior_a_la_marca: 2, pago_factura_anterior_corte: 0, fe_con_pago_anterior_corte: 0, credito_origen_no_aprobado: 0 }
    const a = avisosEstadoDeCuenta(base, null, '2026-12-16')
    expect(a[0].clave).toBe('anterior_a_la_marca')
    expect(a[0].texto).toMatch(/^2 facturas o pagos son anteriores a la marca «genera su pendiente» \(16 Dic 2026\): se ven en gris y no se cuentan/)
  })
  it('estado de servicio raro cae en «a revisar»; null = no es servicio', () => {
    const s = parsearSaldos({ cuentas: [{ supplier_id: 'a', estado_servicio: 'raro', es_servicio: true }, { supplier_id: 'b' }] })
    expect(s.cuentas[0]).toMatchObject({ es_servicio: true, estado_servicio: 'a_revisar' })
    expect(s.cuentas[1]).toMatchObject({ es_servicio: false, estado_servicio: null })
    const sv = parsearServicios({ marcados: [{ supplier_id: 'x', estado_servicio: 'raro' }] })
    expect(sv.marcados[0].estado_servicio).toBe('a_revisar')
  })
  it('hallazgo 2: un servicio marcado sin cuenta en el local aparece, con su PRIMERA marca y si sigue marcado', () => {
    const marcados = parsearServicios({ marcados: [{ supplier_id: 'con', proveedor: 'Servicio ficticio A', estado_servicio: 'al_dia' }] }).marcados
    const marcas = parsearMarcas([
      { supplier_id: 'con', activo: true, vigente: true, desde: '2026-12-01T15:00:00Z', suppliers: { name: 'Servicio ficticio A', cedula: '3101000000' } },
      // re-marcado: la vieja (no vigente) es la primera; la de hoy no mueve el arranque
      { supplier_id: 'sin', activo: true, vigente: false, desde: '2026-12-02T05:30:00Z', suppliers: { name: 'Servicio ficticio B', cedula: '3101000001' } },
      { supplier_id: 'sin', activo: true, vigente: true, desde: '2026-12-10T15:00:00Z', suppliers: { name: 'Servicio ficticio B', cedula: '3101000001' } },
      // desmarcado hoy y sin cédula
      { supplier_id: 'des', activo: true, vigente: false, desde: '2026-12-03T15:00:00Z', suppliers: { name: 'Servicio ficticio C', cedula: null } },
    ])
    expect(serviciosSinCuenta(marcados, marcas)).toEqual([
      { supplier_id: 'sin', proveedor: 'Servicio ficticio B', arranque: '2026-12-01', marcado_hoy: true, sin_cedula: false },
      { supplier_id: 'des', proveedor: 'Servicio ficticio C', arranque: '2026-12-03', marcado_hoy: false, sin_cedula: true },
    ])
  })
  it('contadores y titular de un servicio', () => {
    const ms = parsearServicios({ marcados: [
      { supplier_id: '1', estado_servicio: 'vencido' }, { supplier_id: '2', estado_servicio: 'vencido' },
      { supplier_id: '3', estado_servicio: 'factura_sin_pago' }, { supplier_id: '4', estado_servicio: 'al_dia' },
      { supplier_id: '5', estado_servicio: 'a_revisar' },
    ] }).marcados
    expect(contadoresServicios(ms)).toEqual({ vencido: 2, factura_sin_pago: 1, por_pagar: 0, al_dia: 1, a_revisar: 1, confiable: 0 })
  })
  it('contrato con la base: lo que devuelven cc_servicios y cc_proveedor_cuenta de la 276 (staging 17-dic, datos ficticios, recortado)', () => {
    const sv = parsearServicios({ hoy: '2026-12-17', corte: '2026-11-29T06:00:00+00:00', por_banco_sin_marca: [], marcados: [{
      debe: 15000, neto: -8000.00, firme: -8000.00, estado: 'le_debemos', exceso: -8000.00, moneda: 'CRC', pagado: 7000.00, motivos: [],
      arranque: '2026-12-05', proveedor: 'Servicio ficticio 277', location_id: 'santa-teresa', marcado_hoy: true,
      supplier_id: '00000000-0000-4000-8277-00000000c001', estado_servicio: 'vencido' }] })
    expect(sv.marcados[0]).toMatchObject({ estado_servicio: 'vencido', arranque: '2026-12-05', exceso: -8000, marcado_hoy: true })
    const ec = parsearEstadoDeCuenta({ corte: '2026-11-29T06:00:00+00:00', moneda: 'CRC', arranque: '2026-12-05', es_servicio: true,
      proveedor: 'Servicio ficticio 277', location_id: 'santa-teresa', caja_anotado: 0, meses: [],
      avisos: { fe_reclasificadas: 0, anterior_a_la_marca: 1, credito_origen_no_aprobado: 0, fe_con_pago_anterior_corte: 0, pago_factura_anterior_corte: 0 },
      cuenta: { debe: 15000, estado: 'le_debemos', es_servicio: true, estado_servicio: 'vencido', motivos: [], dudas: [] },
      movimientos: [
        { id: 'a', clase: 'FE', lado: 'debe', dentro: false, motivo: 'anterior_a_la_marca', monto: 0, monto_hecho: 9000, extra: { par: { estado: 'sin_pago' } } },
        { id: 'b', clase: 'FE', lado: 'debe', dentro: true, monto: 8000, extra: { par: { aviso: null, monto: 8000, vence: '2026-12-10', estado: 'vencida', revisar: false, pagado_en: null, dias_vencida: 7 } } },
        { id: 'c', clase: 'FE', lado: 'debe', dentro: true, monto: 7000, extra: { par: { aviso: null, monto: 7000, vence: '2027-01-11', estado: 'pagada', revisar: false, pagado_en: '2026-12-17T20:19:41.137263+00:00', dias_vencida: null } } },
        { id: 'd', clase: 'pago', lado: 'haber', dentro: true, monto: 7000, extra: { operativo: true, con_fecha_factura: true } },
      ] })
    expect([ec.es_servicio, ec.arranque, ec.cuenta?.estado_servicio, ec.avisos.anterior_a_la_marca]).toEqual([true, '2026-12-05', 'vencido', 1])
    expect(ec.movimientos.map(m => { const p = parDe(m); return p ? textosPar(p).lineas.join(' / ') : null }))
      .toEqual(['Sin pago en la app', 'Vencida hace 7 días', 'Pagada el 17-12', null])
  })
  it('§3.1 y §3.2: resumen desde el par de Caja y textos de fila, de banco y de la ficha', () => {
    const ec = parsearEstadoDeCuenta({ movimientos: [
      { id: '1', clase: 'FE', dentro: true, monto: 4000, extra: { par: { estado: 'por_pagar', monto: 4000, vence: '2027-01-08' } } },
      { id: '2', clase: 'FE', dentro: true, monto: 6000, extra: { par: { estado: 'por_pagar', monto: 6000, vence: '2027-01-05' } } },
      { id: '3', clase: 'FE', dentro: true, monto: 3000, extra: { par: { estado: 'vencida', monto: 3000, dias_vencida: 4 } } },
      { id: '4', clase: 'FE', dentro: true, monto: 2000, extra: { par: { estado: 'sin_pago' } } },
      { id: '5', clase: 'FE', dentro: false, motivo: 'anterior_a_la_marca', monto: 0, monto_hecho: 9000, extra: { par: { estado: 'sin_pago' } } },
      { id: '6', clase: 'FE', dentro: true, monto: 1000, extra: { par: { estado: 'pagada_mano', pagado_en: '2026-12-06T05:30:00+00:00' } } },
    ] })
    const r = resumenServicio(ec)
    // lo anterior a la marca no cuenta como «sin pago»; el vencimiento es el más próximo; la fecha es la de CR
    expect(r).toEqual({ porPagar: { monto: 10000, vence: '2027-01-05' }, vencida: { monto: 3000, dias: 4 }, sinPago: { n: 1, monto: 2000 }, ultimaPagada: '2026-12-05' })
    const s = { proveedor: 'Servicio ficticio', moneda: 'CRC', estado: 'le_debemos' as const, neto: -1, firme: -1 }
    expect(filaServicio({ ...s, estado_servicio: 'por_pagar' }, r)).toBe('Servicio ficticio · por pagar ₡10.000 · vence el 05-01')
    expect(filaServicio({ ...s, estado_servicio: 'vencido' }, r)).toBe('Servicio ficticio · vencida hace 4 días · ₡3.000')
    expect(filaServicio({ ...s, estado_servicio: 'factura_sin_pago' }, r))
      .toBe('Servicio ficticio · 1 factura sin pago en la app (₡2.000). Si ya se pagó por banco, cargá el pago en Caja.')
    expect(filaServicio({ ...s, estado_servicio: 'al_dia' }, r)).toBe('Servicio ficticio · al día · última factura pagada el 05-12')
    expect(filaServicio({ ...s, estado: 'a_revisar', neto: 2000, estado_servicio: 'a_revisar' }, null)).toBe('Puede que Servicio ficticio te deba hasta ₡2.000')
    const b = { location_id: 'x', emisor: 'Emisor ficticio', supplier_id: 's1', proveedor: 'Proveedor ficticio', fe_desde_corte: 3, ultima_fe: null }
    expect(filaPorBanco(b, '2026-11-01T06:00:00+00:00'))
      .toBe('Proveedor ficticio · se paga por banco, fuera de la app · 3 facturas desde noviembre. Para controlarlo, marcá el proveedor.')
    expect(filaPorBanco({ ...b, supplier_id: null, proveedor: null, fe_desde_corte: 1 }, null))
      .toBe('Emisor ficticio · se paga por banco, fuera de la app · 1 factura desde el corte. Primero hay que darlo de alta como proveedor.')
    expect(lineaFichaServicio({ moneda: 'CRC', estado_servicio: 'por_pagar' }, r)).toBe('Cuenta del servicio: por pagar ₡10.000')
    expect(lineaFichaServicio({ moneda: 'CRC', estado_servicio: 'al_dia' }, r)).toBe('Cuenta del servicio: al día')
    expect(lineaFichaServicio({ moneda: 'CRC', estado_servicio: 'factura_sin_pago' }, r)).toBe('Cuenta del servicio: 1 factura sin pago')
    expect(lineaFichaServicio(null, null)).toBe('Cuenta del servicio: todavía sin facturas desde la marca')
  })
})

describe('hallazgo 435: monto de un movimiento que no cuenta', () => {
  const pago = (o: Record<string, unknown>) => ({ hecho: 'pago', dentro: false, monto: 0, monto_hecho: 0, ...o })
  it('pago en dólares puros fuera de la cuenta: sus dólares, nunca «$0»', () => {
    expect(textoMontoMovimiento(pago({}), 'USD', { usd: 40, crc: 0 })).toBe('$ 40,00')
    expect(textoMontoMovimiento(pago({}), 'USD', null)).toBe('—')
  })
  it('con colones guardados: dólares y, al lado, los colones del movimiento (sin recalcular)', () => {
    expect(textoMontoMovimiento(pago({ monto_hecho: 26000 }), 'USD', { usd: 50, crc: 26000 })).toBe('$ 50,00 (₡26.000)')
    expect(textoMontoMovimiento(pago({ monto_hecho: 26000 }), 'USD', null)).toBe('₡26.000')
  })
  it('lo que cuenta, las FE y la cuenta en colones: igual que antes', () => {
    expect(textoMontoMovimiento(pago({ dentro: true, monto: 150 }), 'USD', { usd: 999, crc: 1 })).toBe('$ 150,00')
    expect(textoMontoMovimiento({ hecho: 'fe', dentro: false, monto: 0, monto_hecho: 90 }, 'USD')).toBe('$ 90,00')
    expect(textoMontoMovimiento(pago({ monto_hecho: 4000 }), 'CRC')).toBe('₡4.000')
    expect(necesitaMontoCaja({ hecho: 'ingreso', dentro: false }, 'USD')).toBe(true)
    expect(necesitaMontoCaja({ hecho: 'pago', dentro: true }, 'USD')).toBe(false)
    expect(necesitaMontoCaja({ hecho: 'pago', dentro: false }, 'CRC')).toBe(false)
  })
})

describe('286: menores de #570 (factura pagada a mano sin vínculo y una sola consulta para «Servicios»)', () => {
  // contrato: la fila de `cc_servicios` que devolvió la 286 en staging (caso Y01 de scripts/sql/286_pruebas.sql, datos
  // ficticios): una FE pagada a mano sin vínculo (mismo monto) y otra por pagar → la cuenta queda «por pagar»
  const filaY01 = {
    supplier_id: 'srv-y01', proveedor: 'Servicio ficticio Y01', location_id: 'santa-teresa', moneda: 'CRC', estado_servicio: 'por_pagar',
    estado: 'le_debemos', debe: 17000, pagado: 10000, exceso: -7000, neto: -7000, firme: -7000, motivos: [], marcado_hoy: true, arranque: '2026-11-19',
    facturas: [
      { par: { aviso: 'pago_sin_vinculo', monto: 10000, vence: '2027-01-06', estado: 'pagada_mano', revisar: false,
               pagado_en: '2026-12-11T16:00:00+00:00', dias_vencida: null }, clase: 'FE', monto: 10000 },
      { par: { aviso: null, monto: 7000, vence: '2027-01-13', estado: 'por_pagar', revisar: false, pagado_en: null, dias_vencida: null },
        clase: 'FE', monto: 7000 },
    ],
  }

  it('cc_servicios trae las facturas: la fila arma montos y fechas sin leer el estado de cuenta (y no cuenta la pagada como «sin pago»)', () => {
    const [s] = parsearServicios({ marcados: [filaY01] }).marcados
    expect(s.resumen).toEqual({ porPagar: { monto: 7000, vence: '2027-01-13' }, vencida: null, sinPago: null, ultimaPagada: '2026-12-11' })
    expect(filaServicio(s, s.resumen)).toBe('Servicio ficticio Y01 · por pagar ₡7.000 · vence el 13-01')
    expect(lineaFichaServicio(s, s.resumen)).toBe('Cuenta del servicio: por pagar ₡7.000')
  })

  it('sin «facturas» (base antes de la 286): resumen null, la fila dice solo el estado', () => {
    const { facturas, ...vieja } = filaY01
    void facturas
    const [s] = parsearServicios({ marcados: [vieja] }).marcados
    expect(s.resumen).toBeNull()
    expect(filaServicio(s, s.resumen)).toBe('Servicio ficticio Y01 · por pagar')
  })

  it('«En Caja» de la pagada a mano sin vínculo: lo dice, sin rojo y sin claves crudas', () => {
    const p = parDe({ extra: { par: filaY01.facturas[0].par } })!
    const t = textosPar(p)
    expect(t).toEqual({ lineas: ['Pagada a mano el 11-12', 'Pago del mismo monto, sin unir a esta factura'], alerta: false })
    expect(t.lineas.join(' ')).not.toMatch(CLAVE)
    // vínculo directo (foto, grupo o cruce): sin aviso
    expect(textosPar({ ...p, aviso: null }).lineas).toEqual(['Pagada a mano el 11-12'])
  })
})
