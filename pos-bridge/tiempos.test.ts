import { describe, it, expect } from 'vitest'

import { leerCerradas, leerProvisionales } from './consultaAgente.ts'
import { conteoLineasConHora, leerDiaBackfill } from './backfill.ts'
import type { FilaDetalle, FilaFactura, Queryable } from './consulta.ts'
import { resolverEsquema } from './esquema.ts'
import type { SesionPos } from './extraerDia.ts'
import { assertSoloSelect } from './sqlGuard.ts'
import { HORAS_NULAS, pegarTiempos, puedeLeerTiempos, sqlTiemposLineas, type FilaTiempo } from './tiempos.ts'
import { normalizarTicket, type TicketIngest } from '../src/shared/ndf/ingestNdf.ts'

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
  comandada_en: '2026-09-01 19:05:00', enviada_cocina_en: '2026-09-01 19:05:10',
  preparando_en: '2026-09-01 19:08:00', lista_en: '2026-09-01 19:20:00', servida_en: '2026-09-01 19:22:30',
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
    expect(sql).toContain('NULL AS servida_en')
    expect(sql).toContain('CONVERT(varchar(19), d.[FechaRegistra], 120) AS comandada_en')
  })

  it('puedeLeerTiempos: sin tabla, sin clave o sin ninguna hora → no se consulta', () => {
    expect(puedeLeerTiempos(ESQ)).toBe(true)
    expect(puedeLeerTiempos(esquema(null))).toBe(false)
    expect(puedeLeerTiempos(esquema(DET))).toBe(false)
    expect(puedeLeerTiempos(esquema(DET.filter((c) => c !== 'Dia').concat(HORAS)))).toBe(false)
  })
})

describe('pegarTiempos (cruce inequívoco o null)', () => {
  it('una línea de pedido ↔ una de factura, misma cantidad → las cinco horas con zona CR', () => {
    const r = pegarTiempos([ticket([{ codigo: '100', cantidad: 2 }])], [filaTiempo()])
    expect(r.tickets[0].items[0]).toMatchObject({
      comandada_en: '2026-09-01T19:05:00-06:00', enviada_cocina_en: '2026-09-01T19:05:10-06:00',
      preparando_en: '2026-09-01T19:08:00-06:00', lista_en: '2026-09-01T19:20:00-06:00',
      servida_en: '2026-09-01T19:22:30-06:00',
    })
    expect(r.conHora).toBe(1)
  })

  it('vacías o ilegibles → null cada una, las demás quedan', () => {
    const r = pegarTiempos([ticket([{ codigo: '100', cantidad: 2 }])],
      [filaTiempo({ preparando_en: null, lista_en: '', servida_en: '1900-02-31 00:00:00' })])
    expect(r.tickets[0].items[0]).toMatchObject({ comandada_en: '2026-09-01T19:05:00-06:00', preparando_en: null, lista_en: null, servida_en: null })
  })

  it('dos rondas del mismo plato (2 líneas de pedido) → null, nunca elegir una', () => {
    const r = pegarTiempos([ticket([{ codigo: '100', cantidad: 2 }])],
      [filaTiempo(), filaTiempo({ comandada_en: '2026-09-01 20:00:00' })])
    expect(r.tickets[0].items[0]).toMatchObject(HORAS_NULAS)
    expect(r.conHora).toBe(0)
  })

  it('dos líneas de factura con el mismo código → null', () => {
    const r = pegarTiempos([ticket([{ codigo: '100', cantidad: 2 }, { codigo: '100', cantidad: 2 }])], [filaTiempo()])
    expect(r.tickets[0].items.every((i) => i.comandada_en === null)).toBe(true)
  })

  it('cantidad distinta (cuenta dividida) → null', () => {
    const r = pegarTiempos([ticket([{ codigo: '100', cantidad: 1 }])], [filaTiempo({ cantidad: 2 })])
    expect(r.tickets[0].items[0]).toMatchObject(HORAS_NULAS)
  })

  it('la línea de pedido anulada no cuenta (la otra cruza sola)', () => {
    const r = pegarTiempos([ticket([{ codigo: '100', cantidad: 2 }])],
      [filaTiempo({ estado: 'X', comandada_en: '2026-09-01 18:00:00' }), filaTiempo()])
    expect(r.tickets[0].items[0].comandada_en).toBe('2026-09-01T19:05:00-06:00')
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
    expect(r.tickets[0].items[0].servida_en).toBe('2026-09-01T19:22:30-06:00')
    const n = normalizarTicket('santa-teresa', r.tickets[0])
    expect(n.ok).toBe(true)
    if (n.ok) expect(n.valor.lineas[0].servida_en).toBe('2026-09-02T01:22:30.000Z')
  })

  it('agente (provisionales) también, y sin las columnas NO se consulta FAC_PedidosDet', async () => {
    const a = fake([filaTiempo()])
    const r = await leerProvisionales(a.qy, ESQ, { desde: 'a', hasta: 'b' })
    expect(r.tickets[0].items[0].comandada_en).toBe('2026-09-01T19:05:00-06:00')
    const b = fake([filaTiempo()])
    const r2 = await leerCerradas(b.qy, esquema(null), { desde: 'a', hasta: 'b', ultima: null })
    expect(b.sqls.some((s) => s.includes('FAC_PedidosDet'))).toBe(false)
    expect(r2.tickets[0].items[0].comandada_en).toBeUndefined()
  })

  it('backfill: el MISMO armado (un re-backfill no borra las horas del agente)', async () => {
    const { qy } = fake([filaTiempo()])
    const sesion = { conn: qy, esquema: ESQ, origen: 'x', close: async () => {} } as unknown as SesionPos
    const r = await leerDiaBackfill(sesion, '2026-09-01', '2026-09-02T00:00:00Z')
    expect(r.tickets[0].items[0].lista_en).toBe('2026-09-01T19:20:00-06:00')
    expect(conteoLineasConHora(r.tickets)).toEqual({ conHora: 1, lineas: 1 })
  })
})
