import { describe, it, expect } from 'vitest'

import { leerCerradas, leerProvisionales } from './consultaAgente.ts'
import { conteoLineasConHora, leerDiaBackfill } from './backfill.ts'
import type { FilaDetalle, FilaFactura, Queryable } from './consulta.ts'
import { resolverEsquema } from './esquema.ts'
import type { SesionPos } from './extraerDia.ts'
import { assertSoloSelect } from './sqlGuard.ts'
import { HORAS_NULAS, HORAS_PEDIDOSDET, pegarTiempos, puedeLeerTiempos, sqlTiemposLineas, type FilaTiempo } from './tiempos.ts'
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

// ── Diagnóstico 11-dic: «preparando y sirve vienen siempre vacíos» ─────────────────────────────────────────────────
// Esta prueba simula al SQL Server: arma cada fila DESDE el texto del SELECT (`CONVERT(…, d.[Columna], 120) AS campo`),
// con un valor DISTINTO por columna real del PoS. Si una columna estuviera mal mapeada (otro nombre, dos campos
// cruzados, un campo que quedó en NULL), el campo de la línea —ya normalizado por la Edge— no daría el valor de SU
// columna. Muerde: cambiar 'FechaSirve' por 'FechaServida' en esquema.ts, o cruzar dos entradas de HORAS_PEDIDOSDET,
// la pone en rojo.
describe('diagnóstico: las cinco horas son simétricas de punta a punta (columna del PoS → campo de la Edge)', () => {
  const VALOR: Record<string, string> = {
    FechaRegistra: '2026-09-01 19:01:00', FechaEnvia: '2026-09-01 19:02:00', FechaPreparando: '2026-09-01 19:03:00',
    FechaPrepara: '2026-09-01 19:04:00', FechaSirve: '2026-09-01 19:05:00',
  }
  const UTC: Record<string, string> = {
    FechaRegistra: '2026-09-02T01:01:00.000Z', FechaEnvia: '2026-09-02T01:02:00.000Z',
    FechaPreparando: '2026-09-02T01:03:00.000Z', FechaPrepara: '2026-09-02T01:04:00.000Z',
    FechaSirve: '2026-09-02T01:05:00.000Z',
  }
  const CAMPO: Record<string, string> = {
    FechaRegistra: 'pedido_registra_en', FechaEnvia: 'pedido_envia_en', FechaPreparando: 'pedido_preparando_en',
    FechaPrepara: 'pedido_prepara_en', FechaSirve: 'pedido_sirve_en',
  }
  // Un «SQL Server» de mentira: lee del SELECT qué columna real va a qué alias.
  const pos = (cols: string[]): Queryable => ({
    async query<T>(sql: string): Promise<{ rows: T[] }> {
      if (sql.includes('FROM [dbo].[FAC_PedidosDet] d')) {
        const fila: Record<string, unknown> = { numero_factura: '5001', codigo: '100', cantidad: 2, estado: 'S' }
        for (const m of sql.matchAll(/CONVERT\(varchar\(19\), d\.\[(\w+)\], 120\) AS (\w+)/g)) fila[m[2]] = VALOR[m[1]] ?? null
        for (const m of sql.matchAll(/NULL AS (pedido_\w+)/g)) fila[m[1]] = null
        return { rows: [fila] as T[] }
      }
      if (sql.includes('FROM [dbo].[FAC_FacturasDet] d')) return { rows: [filaDetalle()] as T[] }
      if (sql.includes('COUNT(*) AS n')) return { rows: [{ estado: 'C', n: 1 }] as T[] }
      void cols
      return { rows: [filaFactura()] as T[] }
    },
  })

  it('con las cinco columnas, cada campo trae el valor de SU columna (preparando y sirve incluidos)', async () => {
    const r = await leerCerradas(pos(HORAS), ESQ, { desde: 'a', hasta: 'b', ultima: null })
    const n = normalizarTicket('santa-teresa', r.tickets[0])
    expect(n.ok).toBe(true)
    if (!n.ok) return
    const l = n.valor.lineas[0] as unknown as Record<string, unknown>
    for (const c of HORAS) expect([c, l[CAMPO[c]]]).toEqual([c, UTC[c]])
  })

  for (const sola of HORAS) {
    it(`con SOLO ${sola} en el PoS, solo ${CAMPO[sola]} sale con hora (ningún cruce entre campos)`, async () => {
      const esq = esquema([...DET, sola])
      const r = await leerCerradas(pos([sola]), esq, { desde: 'a', hasta: 'b', ultima: null })
      const n = normalizarTicket('santa-teresa', r.tickets[0])
      expect(n.ok).toBe(true)
      if (!n.ok) return
      const l = n.valor.lineas[0] as unknown as Record<string, unknown>
      for (const c of HORAS) expect([c, l[CAMPO[c]]]).toEqual([c, c === sola ? UTC[c] : null])
    })
  }

  it('la regla «todas iguales o null» es la MISMA para las cinco (preparando/sirve no tienen una regla aparte)', () => {
    // Dos rondas del plato: igual en preparando, distinta en sirve → preparando sale, sirve null; y al revés.
    const a = pegarTiempos([ticket([{ codigo: '100', cantidad: 2 }])], [
      filaTiempo({ pedido_sirve_en: '2026-09-01 19:22:30' }), filaTiempo({ pedido_sirve_en: '2026-09-01 19:40:00' })])
    expect(it0(a.tickets[0]).pedido_preparando_en).toBe('2026-09-01T19:08:00-06:00')
    expect(it0(a.tickets[0]).pedido_sirve_en).toBeNull()
    const b = pegarTiempos([ticket([{ codigo: '100', cantidad: 2 }])], [
      filaTiempo({ pedido_preparando_en: '2026-09-01 19:08:00' }), filaTiempo({ pedido_preparando_en: '2026-09-01 19:09:00' })])
    expect(it0(b.tickets[0]).pedido_preparando_en).toBeNull()
    expect(it0(b.tickets[0]).pedido_sirve_en).toBe('2026-09-01T19:22:30-06:00')
  })
})
