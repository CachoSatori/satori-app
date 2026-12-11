import { describe, expect, it } from 'vitest'

import {
  CAMPOS_HORA, MAX_CLAVES_POR_LLAMADA, anomalias, armarClaves, correrHoras, enviarHoras, leerDiaHoras, parsearArgsHoras,
  sqlCodigosFactura, totalesVacios, urlHoras,
  type ClaveHoras, type ClavesDia, type PayloadHoras, type PuertosHoras, type RespuestaHoras, type TotalesHoras,
} from './horas.ts'
import type { Queryable } from './consulta.ts'
import { resolverEsquema } from './esquema.ts'
import { assertSoloSelect } from './sqlGuard.ts'
import type { FilaTiempo } from './tiempos.ts'

const BASE = {
  fac_facturas: ['NumeroFactura', 'FechaRegistra', 'Estado', 'Login', 'Efectivo', 'Tarjeta', 'MontoElectronico', 'Deposito',
    'Cheque', 'CuentaCobrar', 'DolaresEfectivo', 'DolaresTarjeta', 'Vuelto', 'FechaCierra'],
  fac_pedidos: ['NumeroFactura', 'UsuarioRegistra', 'Personas', 'Tipo', 'Area', 'NumeroPedido', 'Mesa', 'FechaRegistra', 'Estado',
    'Periodo', 'Mes', 'Dia'],
  fac_facturasdet: ['NumeroFactura', 'CodigoProducto', 'Cantidad', 'Monto', 'ImpS'],
  fac_productos: ['Codigo', 'Nombre', 'Clasificacion', 'PrecioVenta'],
  fac_clasificaciones: ['Codigo', 'Nombre'],
  fac_empleados: ['Login', 'Nombre'],
  fac_pedidosdet: ['NumeroPedido', 'Periodo', 'Mes', 'Dia', 'CodigoProducto', 'Cantidad', 'Estado',
    'FechaRegistra', 'FechaEnvia', 'FechaPreparando', 'FechaPrepara', 'FechaSirve'],
}
const ESQ = resolverEsquema(new Map(Object.entries(BASE)))

const ft = (over: Partial<FilaTiempo> = {}): FilaTiempo => ({
  numero_factura: '5001', codigo: '100', cantidad: 1, estado: 'S',
  pedido_registra_en: '2026-09-01 19:05:00', pedido_envia_en: '2026-09-01 19:05:10',
  pedido_preparando_en: '2026-09-01 19:08:00', pedido_prepara_en: '2026-09-01 19:20:00', pedido_sirve_en: '2026-09-01 19:22:30',
  ...over,
})

describe('sqlCodigosFactura', () => {
  it('solo SELECT, pasa el candado, solo cerradas del día, sin montos ni nombres', () => {
    const sql = sqlCodigosFactura(ESQ)
    expect(() => assertSoloSelect(sql)).not.toThrow()
    expect(sql).toMatch(/\[Estado\] = 'C'/)
    expect(sql).toContain('CONVERT(datetime, @desde, 120)')
    expect(sql).toContain('CONVERT(datetime, @hasta, 120)')
    expect(sql).not.toMatch(/Monto|Efectivo|Tarjeta|Nombre|Login/)
  })
})

describe('armarClaves — el MISMO cruce del agente (pegarTiempos)', () => {
  it('una clave por (factura, producto), con las cinco horas con zona CR', () => {
    const r = armarClaves('2026-09-01', [{ numero_factura: '5001', codigo: '100' }, { numero_factura: '5001', codigo: 100 }], [ft()])
    expect(r.total).toBe(1)
    expect(r.claves).toEqual([{
      numero_factura: '5001', codigo_producto: '100', dia: '2026-09-01',
      pedido_registra_en: '2026-09-01T19:05:00-06:00', pedido_envia_en: '2026-09-01T19:05:10-06:00',
      pedido_preparando_en: '2026-09-01T19:08:00-06:00', pedido_prepara_en: '2026-09-01T19:20:00-06:00',
      pedido_sirve_en: '2026-09-01T19:22:30-06:00',
    }])
  })

  it('dos rondas del mismo plato con horas distintas → null; si ninguna hora queda, la clave NO viaja', () => {
    const r = armarClaves('2026-09-01', [{ numero_factura: '5001', codigo: '100' }],
      [ft(), ft({ pedido_registra_en: '2026-09-01 20:00:00', pedido_envia_en: null, pedido_preparando_en: null,
        pedido_prepara_en: null, pedido_sirve_en: null })])
    expect(r.total).toBe(1)
    expect(r.claves).toEqual([])
  })

  it('producto sin línea de pedido (cuenta dividida) o código vacío: no viaja', () => {
    const r = armarClaves('2026-09-01', [{ numero_factura: '5001', codigo: '999' }, { numero_factura: '5001', codigo: '  ' }], [ft()])
    expect(r.total).toBe(1)
    expect(r.conHora).toBe(0)
  })

  it('una hora de fecha absurda (centinela 1900, otro mes) NO se manda y se cuenta; día−1 … día+1 sí', () => {
    const r = armarClaves('2026-09-01', [{ numero_factura: '5001', codigo: '100' }],
      [ft({ pedido_registra_en: '1900-01-01 00:00:00', pedido_sirve_en: '2026-09-02 00:30:00', pedido_envia_en: '2026-08-31 23:59:00' })])
    expect(r.fueraDeRango).toBe(1)
    expect(r.claves[0].pedido_registra_en).toBeNull()
    expect(r.claves[0].pedido_sirve_en).toBe('2026-09-02T00:30:00-06:00')
    expect(r.claves[0].pedido_envia_en).toBe('2026-08-31T23:59:00-06:00')
  })

  it('una línea anulada del pedido no cuenta (igual que el agente)', () => {
    const r = armarClaves('2026-09-01', [{ numero_factura: '5001', codigo: '100' }],
      [ft(), ft({ estado: 'X', pedido_registra_en: '2026-09-01 21:00:00' })])
    expect(r.claves[0].pedido_registra_en).toBe('2026-09-01T19:05:00-06:00')
  })
})

describe('leerDiaHoras', () => {
  it('dos SELECT con el rango del día, los dos pasan el candado; sin ventas no lee los tiempos', async () => {
    const vistas: string[] = []
    const conn = (codigos: unknown[]): Queryable => ({
      async query<T>(sql: string, params?: Record<string, unknown>) {
        assertSoloSelect(sql); vistas.push(sql)
        expect(params).toEqual({ desde: '2026-09-01 00:00:00', hasta: '2026-09-02 00:00:00' })
        return { rows: (/DISTINCT/.test(sql) ? codigos : [ft()]) as T[] }
      },
    })
    expect((await leerDiaHoras(conn([{ numero_factura: '5001', codigo: '100' }]), ESQ, '2026-09-01')).conHora).toBe(1)
    expect(vistas.length).toBe(2)
    vistas.length = 0
    expect((await leerDiaHoras(conn([]), ESQ, '2026-09-01')).total).toBe(0)
    expect(vistas.length).toBe(1)
  })
})

// ── El barrido ──────────────────────────────────────────────────────────────────────────────────────────────────────

const clave = (nf: string): ClaveHoras => ({
  numero_factura: nf, codigo_producto: '100', dia: '2026-09-01',
  ...Object.fromEntries(CAMPOS_HORA.map((c) => [c, '2026-09-01T19:05:00-06:00'])),
} as ClaveHoras)

function puertos(opts: { claves?: number; totales?: Partial<TotalesHoras>; real?: Partial<TotalesHoras>; falla?: string } = {}) {
  const enviados: PayloadHoras[] = []
  const log: string[] = []
  const p: PuertosHoras = {
    async leerDia(): Promise<ClavesDia> {
      if (opts.falla) throw new Error(opts.falla)
      const n = opts.claves ?? 2
      return { claves: Array.from({ length: n }, (_, i) => clave(String(5000 + i))), total: n, conHora: n, fueraDeRango: 0 }
    },
    async enviar(pl): Promise<RespuestaHoras> {
      enviados.push(structuredClone(pl))
      const base = { ...totalesVacios(), claves: pl.claves.length, lineas_encontradas: pl.claves.length, lineas_a_completar: pl.claves.length }
      const t = { ...base, ...opts.totales, ...(pl.seco ? {} : { lineas_actualizadas: pl.claves.length, ...opts.real }) }
      return { ok: true, local: pl.local, seco: pl.seco, totales: t }
    },
    async pausar() {},
    log(l) { log.push(l) },
  }
  return { p, enviados, log }
}
const OP = { local: 'santa-teresa', dias: ['2026-09-02', '2026-09-01'], dryRun: false, pausaMs: 0, aceptarNoEncontradas: false }

describe('correrHoras', () => {
  it('el sobre lleva SOLO local, seco y claves; cada clave solo factura, producto, día y las cinco horas', async () => {
    const { p, enviados } = puertos()
    await correrHoras(p, OP)
    for (const e of enviados) {
      expect(Object.keys(e).sort()).toEqual(['claves', 'local', 'seco'])
      for (const k of e.claves) expect(Object.keys(k).sort()).toEqual(['codigo_producto', 'dia', 'numero_factura', ...CAMPOS_HORA].sort())
    }
  })

  it('real: por cada día primero el seco y después el real; código 0', async () => {
    const { p, enviados, log } = puertos()
    const r = await correrHoras(p, OP)
    expect(enviados.map((e) => e.seco)).toEqual([true, false, true, false])
    expect(r.codigo).toBe(0)
    expect(r.real.lineas_actualizadas).toBe(4)
    expect(log.at(-1)).toMatch(/^TOTAL · días=2 .* actualizadas=4 .* errores=0 paradas=0 .* REAL$/)
  })

  it('--dry-run: NUNCA manda un real', async () => {
    const { p, enviados, log } = puertos()
    const r = await correrHoras(p, { ...OP, dryRun: true })
    expect(enviados.every((e) => e.seco)).toBe(true)
    expect(r.codigo).toBe(0)
    expect(log.at(-1)).toMatch(/SECO$/)
  })

  for (const [que, tot] of [
    ['conflicto', { lineas_con_conflicto: 1 }],
    ['otro día', { claves_otro_dia: 1 }],
    ['ilegible', { horas_ilegibles: 1 }],
    ['no encontradas', { claves_no_encontradas: 1, claves_sin_ticket: 1 }],
  ] as const) {
    it(`PARA antes de escribir si el seco trae ${que} (código 2, ningún real)`, async () => {
      const { p, enviados } = puertos({ totales: tot })
      const r = await correrHoras(p, OP)
      expect(r.codigo).toBe(2)
      expect(enviados.length).toBe(1)
      expect(enviados[0].seco).toBe(true)
    })
  }

  it('--aceptar-no-encontradas sigue con las no encontradas (y para igual con un conflicto)', async () => {
    const a = puertos({ totales: { claves_no_encontradas: 1, claves_sin_linea: 1 } })
    expect((await correrHoras(a.p, { ...OP, aceptarNoEncontradas: true })).codigo).toBe(0)
    const b = puertos({ totales: { claves_no_encontradas: 1, lineas_con_conflicto: 1 } })
    expect((await correrHoras(b.p, { ...OP, aceptarNoEncontradas: true })).codigo).toBe(2)
  })

  it('PARA si el real actualiza otra cantidad que la que dijo el seco', async () => {
    const { p, enviados } = puertos({ real: { lineas_actualizadas: 1 } })
    const r = await correrHoras(p, OP)
    expect(r.codigo).toBe(2)
    expect(r.motivo).toMatch(/real ≠ seco/)
    expect(enviados.length).toBe(2)   // no sigue con el día siguiente
  })

  it('un error de lectura para el barrido con código 1 y no manda nada', async () => {
    const { p, enviados } = puertos({ falla: 'PoS caído' })
    const r = await correrHoras(p, OP)
    expect(r.codigo).toBe(1)
    expect(enviados.length).toBe(0)
  })

  it(`un día con más de ${MAX_CLAVES_POR_LLAMADA} claves se parte en llamadas`, async () => {
    const { p, enviados } = puertos({ claves: MAX_CLAVES_POR_LLAMADA + 1 })
    await correrHoras(p, { ...OP, dias: ['2026-09-01'] })
    expect(enviados.map((e) => e.claves.length)).toEqual([MAX_CLAVES_POR_LLAMADA, 1, MAX_CLAVES_POR_LLAMADA, 1])
  })
})

describe('anomalias', () => {
  it('vacío con todo en cero', () => expect(anomalias(totalesVacios(), { aceptarNoEncontradas: false })).toEqual([]))
})

describe('urlHoras', () => {
  it('…/functions/v1/ingest-ndf → …/functions/v1/ingest-ndf-horas; otra cosa no se adivina', () => {
    expect(urlHoras('https://ejemplo-ficticio.supabase.co/functions/v1/ingest-ndf'))
      .toBe('https://ejemplo-ficticio.supabase.co/functions/v1/ingest-ndf-horas')
    expect(() => urlHoras('https://ejemplo-ficticio.supabase.co/functions/v1/otra')).toThrow()
    expect(() => urlHoras('https://ejemplo-ficticio.supabase.co/functions/v1/ingest-ndf-horas')).toThrow()
  })
})

describe('parsearArgsHoras', () => {
  it('exige el rango y valida pausa y fechas', () => {
    expect(parsearArgsHoras(['--desde', '2026-11-01', '--hasta', '2026-11-30', '--dry-run'])).toEqual({
      desde: '2026-11-01', hasta: '2026-11-30', dryRun: true, pausaMs: 1000, aceptarNoEncontradas: false,
    })
    for (const mal of [[], ['--desde', '2026-11-01'], ['--desde', '2026-11-30', '--hasta', '2026-11-01'],
      ['--desde', '2023-12-31', '--hasta', '2024-01-01'], ['--desde', '2026-02-31', '--hasta', '2026-03-01'],
      ['--desde', '2026-11-01', '--hasta', '2026-11-30', '--pausa-ms', '-1'], ['--todo']]) {
      expect(() => parsearArgsHoras(mal)).toThrow()
    }
  })
})

describe('enviarHoras', () => {
  const resp = (seco: boolean): RespuestaHoras => ({ ok: true, local: 'santa-teresa', seco, totales: totalesVacios() })
  const pl: PayloadHoras = { local: 'santa-teresa', seco: true, claves: [clave('5000')] }
  const D = { url: 'https://ejemplo-ficticio.supabase.co/functions/v1/ingest-ndf-horas', secreto: 'SECRETO-FICTICIO' }
  it('manda el secreto en el header, reintenta una vez un 5xx y no un 4xx', async () => {
    let n = 0
    const r = await enviarHoras(D, pl, async (_u, init) => {
      n++
      expect((init.headers as Record<string, string>)['x-ingest-secret']).toBe('SECRETO-FICTICIO')
      return n === 1 ? new Response('x', { status: 503 }) : new Response(JSON.stringify(resp(true)))
    }, 0)
    expect(r.seco).toBe(true)
    n = 0
    await expect(enviarHoras(D, pl, async () => { n++; return new Response('no', { status: 400 }) }, 0)).rejects.toThrow(/400/)
    expect(n).toBe(1)
  })
  it('rechaza una respuesta sin totales o en otro modo', async () => {
    await expect(enviarHoras(D, pl, async () => new Response(JSON.stringify({ ok: true, seco: true })), 0)).rejects.toThrow()
    await expect(enviarHoras(D, pl, async () => new Response(JSON.stringify(resp(false))), 0)).rejects.toThrow(/otro modo/)
  })
})
