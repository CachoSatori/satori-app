import { describe, it, expect } from 'vitest'

import { leerCerradas, leerProvisionales } from './consultaAgente.ts'
import { conteoLineasConHora, leerDiaBackfill } from './backfill.ts'
import type { FilaDetalle, FilaFactura, Queryable } from './consulta.ts'
import { resolverEsquema } from './esquema.ts'
import type { SesionPos } from './extraerDia.ts'
import { assertSoloSelect } from './sqlGuard.ts'
import {
  HORAS_NULAS, HORAS_PEDIDOSDET, horasEnRango, pegarTiempos, pegarTiemposVivo, puedeLeerTiempos, sqlTiemposLineas,
  type FilaTiempo,
} from './tiempos.ts'
import { HORAS_LINEA, normalizarTicket, type LineaIngest, type TicketIngest } from '../src/shared/ndf/ingestNdf.ts'

const it0 = (t: TicketIngest, i = 0) => t.items[i] as LineaIngest

const BASE = {
  fac_facturas: [
    'NumeroFactura', 'FechaRegistra', 'Estado', 'Login', 'Efectivo', 'Tarjeta',
    'MontoElectronico', 'Deposito', 'Cheque', 'CuentaCobrar', 'DolaresEfectivo',
    'DolaresTarjeta', 'Vuelto', 'FechaCierra',
  ],
  fac_pedidos:         ['NumeroFactura', 'UsuarioRegistra', 'Personas', 'Tipo', 'Area', 'NumeroPedido', 'Mesa', 'FechaRegistra', 'Estado', 'Periodo', 'Mes', 'Dia'],
  fac_facturasdet:     ['NumeroFactura', 'CodigoProducto', 'Cantidad', 'Monto', 'ImpS'],
  fac_productos:       ['Codigo', 'Nombre', 'Clasificacion', 'PrecioVenta'],
  fac_clasificaciones: ['Codigo', 'Nombre'],
  fac_empleados:       ['Login', 'Nombre'],
}
const DET = ['NumeroPedido', 'Periodo', 'Mes', 'Dia', 'CodigoProducto', 'Cantidad', 'Estado']
const HORAS = ['FechaRegistra', 'FechaEnvia', 'FechaPreparando', 'FechaPrepara', 'FechaSirve']
const esquema = (det: string[] | null) =>
  resolverEsquema(new Map(Object.entries(det === null ? BASE : { ...BASE, fac_pedidosdet: det })))
const ESQ = esquema([...DET, ...HORAS])

const filaFactura = (over: Partial<FilaFactura> = {}): FilaFactura => ({
  numero_factura: '5001', fecha_hora: '2026-09-01 19:42:07', estado: 'C', login_cajero: '222',
  tipo_factura: null, area_factura: null, usuario_registra: '026', usuario_max: '026',
  personas: 0, pedidos: 1, tipo_pedido: 'M', area_pedido: 'SALON 1', salonero_nombre: 'EJEMPLO',
  efectivo: 12000, tarjeta: 0, monto_electronico: 0, deposito: 0, cheque: 0, cuenta_cobrar: 0,
  dolares_efectivo: 0, dolares_tarjeta: 0, vuelto: 0,
  ...over,
})
const filaDetalle = (over: Partial<FilaDetalle> = {}): FilaDetalle => ({
  numero_factura: '5001', usuario_registra: null, codigo: '100', nombre: 'ROLL', cantidad: 2, monto: 12000,
  imp_servicio: 1200, imp_venta: 0, familia: 2, familia_nombre: 'SUSHI', es_extra: 0, compuesto: null,
  ...over,
})
const filaTiempo = (over: Partial<FilaTiempo> = {}): FilaTiempo => ({
  numero_factura: '5001', codigo: '100', cantidad: 2, estado: 'S',
  pedido_registra_en: '2026-09-01 19:05:00', pedido_envia_en: '2026-09-01 19:05:10',
  pedido_preparando_en: '2026-09-01 19:08:00', pedido_prepara_en: '2026-09-01 19:20:00', pedido_sirve_en: '2026-09-01 19:22:30',
  ...over,
})

const ticket = (items: { codigo: string | null; cantidad: number }[], nf = '5001'): TicketIngest =>
  ({ numero_factura: nf, items: items.map((i) => ({ ...i, nombre: 'X', monto: 1 })) }) as unknown as TicketIngest

describe('sqlTiemposLineas', () => {
  it('solo SELECT, pasa el candado y convierte las cinco horas con estilo 120 (como FechaRegistra de la factura)', () => {
    for (const sql of [sqlTiemposLineas(ESQ), sqlTiemposLineas(ESQ, true), sqlTiemposLineas(ESQ, false, ['R', 'X'])]) {
      expect(() => assertSoloSelect(sql)).not.toThrow()
      expect(sql).not.toMatch(/select\s+\*/i)
      for (const c of HORAS) expect(sql).toContain(`CONVERT(varchar(19), d.[${c}], 120)`)
    }
  })

  it('mismas facturas que sqlDetalle: estado, ventana y corte incremental', () => {
    const inc = sqlTiemposLineas(ESQ, true)
    expect(inc).toContain("f.[Estado] = 'C'")
    expect(inc).toContain('CONVERT(datetime, @desde, 120)')
    expect(inc).toContain('CAST(@ultima AS decimal(38,0))')
    expect(sqlTiemposLineas(ESQ)).not.toContain('@ultima')
    expect(sqlTiemposLineas(ESQ, false, ['R', 'X'])).toContain("f.[Estado] IN ('R', 'X')")
    // la clave REAL del pedido: NumeroPedido se reinicia cada día
    for (const k of ['NumeroPedido', 'Periodo', 'Mes', 'Dia']) expect(inc).toContain(`p.[${k}] = d.[${k}]`)
  })

  it('columna de hora ausente → NULL (no explota, no inventa)', () => {
    const sql = sqlTiemposLineas(esquema([...DET, 'FechaRegistra']))
    expect(sql).toContain('NULL AS pedido_sirve_en')
    expect(sql).toContain('CONVERT(varchar(19), d.[FechaRegistra], 120) AS pedido_registra_en')
  })

  it('puedeLeerTiempos: sin tabla, sin clave o sin ninguna hora → no se consulta', () => {
    expect(puedeLeerTiempos(ESQ)).toBe(true)
    expect(puedeLeerTiempos(esquema(null))).toBe(false)
    expect(puedeLeerTiempos(esquema(DET))).toBe(false)
    expect(puedeLeerTiempos(esquema(DET.filter((c) => c !== 'Dia').concat(HORAS)))).toBe(false)
  })
})

describe('pegarTiempos (hora exacta por producto o null)', () => {
  it('los campos son EXACTAMENTE los de la mig 250 (HORAS_LINEA de ingestNdf, #517)', () => {
    expect(HORAS_PEDIDOSDET.map(([, c]) => c)).toEqual([...HORAS_LINEA])
  })

  it('una línea de pedido ↔ una de factura → las cinco horas con zona CR', () => {
    const r = pegarTiempos([ticket([{ codigo: '100', cantidad: 2 }])], [filaTiempo()])
    expect(it0(r.tickets[0])).toMatchObject({
      pedido_registra_en: '2026-09-01T19:05:00-06:00', pedido_envia_en: '2026-09-01T19:05:10-06:00',
      pedido_preparando_en: '2026-09-01T19:08:00-06:00', pedido_prepara_en: '2026-09-01T19:20:00-06:00',
      pedido_sirve_en: '2026-09-01T19:22:30-06:00',
    })
    expect(r.conHora).toBe(1)
  })

  it('vacías o ilegibles → null cada una, las demás quedan', () => {
    const r = pegarTiempos([ticket([{ codigo: '100', cantidad: 2 }])],
      [filaTiempo({ pedido_preparando_en: null, pedido_prepara_en: '', pedido_sirve_en: '1900-02-31 00:00:00' })])
    expect(it0(r.tickets[0])).toMatchObject({ pedido_registra_en: '2026-09-01T19:05:00-06:00', pedido_preparando_en: null, pedido_prepara_en: null, pedido_sirve_en: null })
  })

  it('dos rondas del mismo plato con horas distintas → esa hora en null, nunca elegir una; las iguales sí', () => {
    const r = pegarTiempos([ticket([{ codigo: '100', cantidad: 2 }])],
      [filaTiempo({ cantidad: 1 }), filaTiempo({ cantidad: 1, pedido_registra_en: '2026-09-01 20:00:00' })])
    expect(it0(r.tickets[0]).pedido_registra_en).toBeNull()
    expect(it0(r.tickets[0]).pedido_sirve_en).toBe('2026-09-01T19:22:30-06:00')
  })

  it('una de las líneas del producto sin esa hora → null (no se completa con la otra)', () => {
    const r = pegarTiempos([ticket([{ codigo: '100', cantidad: 2 }])],
      [filaTiempo({ cantidad: 1 }), filaTiempo({ cantidad: 1, pedido_prepara_en: null })])
    expect(it0(r.tickets[0]).pedido_prepara_en).toBeNull()
    expect(it0(r.tickets[0]).pedido_envia_en).toBe('2026-09-01T19:05:10-06:00')
  })

  it('el mismo producto en dos líneas de factura con una sola hora del pedido → las dos llevan esa hora', () => {
    const r = pegarTiempos([ticket([{ codigo: '100', cantidad: 1 }, { codigo: '100', cantidad: 1 }])], [filaTiempo()])
    expect(r.tickets[0].items.map((i) => (i as LineaIngest).pedido_sirve_en)).toEqual(['2026-09-01T19:22:30-06:00', '2026-09-01T19:22:30-06:00'])
  })

  it('la línea de pedido anulada no cuenta (la otra cruza sola)', () => {
    const r = pegarTiempos([ticket([{ codigo: '100', cantidad: 2 }])],
      [filaTiempo({ estado: 'X', pedido_registra_en: '2026-09-01 18:00:00' }), filaTiempo()])
    expect(it0(r.tickets[0]).pedido_registra_en).toBe('2026-09-01T19:05:00-06:00')
  })

  it('otra factura u otro código → null; sin filas → todas las líneas con las cinco claves en null', () => {
    const r = pegarTiempos([ticket([{ codigo: '100', cantidad: 2 }, { codigo: '200', cantidad: 1 }], '5002')], [filaTiempo()])
    for (const it of r.tickets[0].items) expect(it).toMatchObject(HORAS_NULAS)
    expect(r.lineas).toBe(2)
  })
})

describe('los dos caminos de escritura llevan las horas hasta el Edge', () => {
  const fake = (tiempos: FilaTiempo[]) => {
    const sqls: string[] = []
    const qy: Queryable = {
      async query<T>(sql: string): Promise<{ rows: T[] }> {
        sqls.push(sql)
        if (sql.includes('FROM [dbo].[FAC_PedidosDet] d')) return { rows: tiempos as T[] }
        if (sql.includes('FROM [dbo].[FAC_FacturasDet] d')) return { rows: [filaDetalle()] as T[] }
        if (sql.includes('COUNT(*) AS n')) return { rows: [{ estado: 'C', n: 1 }] as T[] }
        return { rows: [filaFactura()] as T[] }
      },
    }
    return { qy, sqls }
  }

  it('agente (cerradas): la línea sale con horas y el Edge las normaliza a UTC', async () => {
    const { qy } = fake([filaTiempo()])
    const r = await leerCerradas(qy, ESQ, { desde: 'a', hasta: 'b', ultima: null })
    expect(it0(r.tickets[0]).pedido_sirve_en).toBe('2026-09-01T19:22:30-06:00')
    const n = normalizarTicket('santa-teresa', r.tickets[0])
    expect(n.ok).toBe(true)
    if (n.ok) expect(n.valor.lineas[0].pedido_sirve_en).toBe('2026-09-02T01:22:30.000Z')
  })

  it('agente (provisionales) también, y sin las columnas NO se consulta FAC_PedidosDet', async () => {
    const a = fake([filaTiempo()])
    const r = await leerProvisionales(a.qy, ESQ, { desde: 'a', hasta: 'b' })
    expect(it0(r.tickets[0]).pedido_registra_en).toBe('2026-09-01T19:05:00-06:00')
    const b = fake([filaTiempo()])
    const r2 = await leerCerradas(b.qy, esquema(null), { desde: 'a', hasta: 'b', ultima: null })
    expect(b.sqls.some((s) => s.includes('FAC_PedidosDet'))).toBe(false)
    expect(it0(r2.tickets[0]).pedido_registra_en).toBeUndefined()
  })

  it('backfill: el MISMO armado (un re-backfill no borra las horas del agente)', async () => {
    const { qy } = fake([filaTiempo()])
    const sesion = { conn: qy, esquema: ESQ, origen: 'x', close: async () => {} } as unknown as SesionPos
    const r = await leerDiaBackfill(sesion, '2026-09-01', '2026-09-02T00:00:00Z')
    expect(it0(r.tickets[0]).pedido_prepara_en).toBe('2026-09-01T19:20:00-06:00')
    expect(conteoLineasConHora(r.tickets)).toEqual({ conHora: 1, lineas: 1 })
  })
})

// ── Agente en vivo: horas robustas (12-dic) ──────────────────────────────────────────────────────────────────────────
const ticketF = (nf: string, fecha = '2026-09-01T19:42:07-06:00'): TicketIngest =>
  ({ ...ticket([{ codigo: '100', cantidad: 2 }], nf), fecha_registra: fecha }) as TicketIngest
// un valor que el motor devolvió y que ni siquiera se puede pasar a texto (String() explota)
const venenoso = { toString(): string { throw new Error('valor ilegible') } }

describe('pegarTiemposVivo: una hora nunca tira la factura ni el ciclo', () => {
  it('la consulta de horas falla → las facturas viajan igual, con las cinco horas en null, y el log lo dice', async () => {
    const r = await pegarTiemposVivo([ticketF('5001'), ticketF('5002')], async () => { throw new Error('timeout del motor') })
    expect(r.tickets.map((t) => t.numero_factura)).toEqual(['5001', '5002'])
    for (const t of r.tickets) expect(t.items[0]).toMatchObject({ ...HORAS_NULAS, codigo: '100', cantidad: 2, monto: 1 })
    expect(r.avisos.join(' ')).toMatch(/no se pudieron leer las horas \(timeout del motor\): 2 factura\(s\) van sin horas/)
  })

  it('el cruce de UNA factura explota → solo esa va sin horas; la otra conserva las suyas', async () => {
    const filas = [filaTiempo(), filaTiempo({ numero_factura: '5002', pedido_sirve_en: venenoso })]
    expect(() => pegarTiempos([ticketF('5002')], filas)).toThrow()   // sin el arreglo, esto tiraba el ciclo
    const r = await pegarTiemposVivo([ticketF('5001'), ticketF('5002')], async () => filas)
    expect(it0(r.tickets[0]).pedido_sirve_en).toBe('2026-09-01T19:22:30-06:00')
    expect(it0(r.tickets[1])).toMatchObject({ ...HORAS_NULAS, monto: 1 })
    expect(r.avisos.join(' ')).toMatch(/el cruce falló en 1 factura/)
  })

  it('una fila con la clave ilegible → todas sin horas (no se sabe de qué factura es: fail-closed), ninguna se pierde', async () => {
    const r = await pegarTiemposVivo([ticketF('5001'), ticketF('5002')], async () => [filaTiempo(), filaTiempo({ codigo: venenoso })])
    expect(r.tickets).toHaveLength(2)
    for (const t of r.tickets) expect(t.items[0]).toMatchObject(HORAS_NULAS)
  })

  it('agente (cerradas): FAC_PedidosDet da error → la factura entra igual, con los MISMOS montos que sin horas', async () => {
    const mk = (fallar: boolean): Queryable => ({
      async query<T>(sql: string): Promise<{ rows: T[] }> {
        if (sql.includes('FROM [dbo].[FAC_PedidosDet] d')) {
          if (fallar) throw new Error('Invalid column name')
          return { rows: [filaTiempo()] as T[] }
        }
        if (sql.includes('FROM [dbo].[FAC_FacturasDet] d')) return { rows: [filaDetalle()] as T[] }
        return { rows: [filaFactura()] as T[] }
      },
    })
    const malo = await leerCerradas(mk(true), ESQ, { desde: 'a', hasta: 'b', ultima: null })
    const bueno = await leerCerradas(mk(false), ESQ, { desde: 'a', hasta: 'b', ultima: null })
    expect(malo.tickets).toHaveLength(1)
    expect(it0(malo.tickets[0])).toMatchObject(HORAS_NULAS)
    const sinHoras = (t: TicketIngest) => ({ ...t, items: t.items.map((i) => ({ ...i, ...HORAS_NULAS })) })
    expect(malo.tickets[0]).toEqual(sinHoras(bueno.tickets[0]))
    expect(normalizarTicket('santa-teresa', malo.tickets[0]).ok).toBe(true)
    expect(malo.avisos.join(' ')).toMatch(/no se pudieron leer las horas/)
  })
})

describe('horasEnRango: fuera de día−1 … día+1 de la factura → null y se cuenta (regla de la mig 253)', () => {
  const conHoras = (h: Partial<Record<(typeof HORAS_LINEA)[number], string | null>>, fecha = '2026-09-01T19:42:07-06:00') =>
    ({ numero_factura: '5001', fecha_registra: fecha, items: [{ codigo: '100', cantidad: 1, nombre: 'X', monto: 7, ...HORAS_NULAS, ...h }] }) as unknown as TicketIngest

  it('centinelas 1900/1970, año raro, futura y dos días después → null; los bordes (día−1 y día+1) quedan', () => {
    const r = horasEnRango([conHoras({
      pedido_registra_en:   '1900-01-01T00:00:00-06:00',
      pedido_envia_en:      '1970-01-01T00:00:00-06:00',
      pedido_preparando_en: '2031-09-01T19:00:00-06:00',
      pedido_prepara_en:    '2026-09-03T00:00:00-06:00',
      pedido_sirve_en:      '2026-08-31T23:59:59-06:00',
    })])
    expect(it0(r.tickets[0])).toMatchObject({
      pedido_registra_en: null, pedido_envia_en: null, pedido_preparando_en: null, pedido_prepara_en: null,
      pedido_sirve_en: '2026-08-31T23:59:59-06:00', monto: 7,
    })
    expect(r.fueraDeRango).toBe(4)
    const borde = horasEnRango([conHoras({ pedido_sirve_en: '2026-09-02T23:59:59-06:00' })])
    expect(it0(borde.tickets[0]).pedido_sirve_en).toBe('2026-09-02T23:59:59-06:00')
    expect(borde.fueraDeRango).toBe(0)
  })

  it('sin día de factura legible no se puede validar → las horas presentes en null (fail-closed)', () => {
    const r = horasEnRango([conHoras({ pedido_registra_en: '2026-09-01T19:05:00-06:00' }, 'basura')])
    expect(it0(r.tickets[0]).pedido_registra_en).toBeNull()
    expect(r.fueraDeRango).toBe(1)
  })

  it('el agente en vivo lo aplica (cerradas): la hora 1900 del PoS no viaja; las buenas sí, y se avisa', async () => {
    const qy: Queryable = {
      async query<T>(sql: string): Promise<{ rows: T[] }> {
        if (sql.includes('FROM [dbo].[FAC_PedidosDet] d')) return { rows: [filaTiempo({ pedido_sirve_en: '1900-01-01 00:00:00' })] as T[] }
        if (sql.includes('FROM [dbo].[FAC_FacturasDet] d')) return { rows: [filaDetalle()] as T[] }
        return { rows: [filaFactura()] as T[] }
      },
    }
    const r = await leerCerradas(qy, ESQ, { desde: 'a', hasta: 'b', ultima: null })
    expect(it0(r.tickets[0]).pedido_sirve_en).toBeNull()
    expect(it0(r.tickets[0]).pedido_registra_en).toBe('2026-09-01T19:05:00-06:00')
    expect(r.avisos.join(' ')).toMatch(/1 hora\(s\) fuera de rango/)
  })
})
