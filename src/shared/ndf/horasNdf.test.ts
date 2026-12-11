// Contrato del modo «solo horas» (mig 253): lo que la Edge `ingest-ndf-horas` acepta y cómo normaliza las horas.
import { describe, expect, it } from 'vitest'

import { MAX_CLAVES_HORAS, diaValido, esRespuestaHoras, validarPayloadHoras } from './horasNdf.ts'

const clave = (extra: Record<string, unknown> = {}) => ({
  numero_factura: '99253001', codigo_producto: 'ZZ-1', dia: '2026-12-10',
  pedido_registra_en: '2026-12-10T19:10:00-06:00', ...extra,
})
const sobre = (claves: unknown[], extra: Record<string, unknown> = {}) => ({ local: 'santa-teresa', seco: true, claves, ...extra })

describe('validarPayloadHoras', () => {
  it('normaliza las horas con zona a ISO UTC (la misma conversión que la ingesta en vivo) y deja null lo que falta', () => {
    const r = validarPayloadHoras(sobre([clave({ pedido_sirve_en: '2026-12-10T19:40:00-06:00' })]))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.valor.claves[0]).toEqual({
      numero_factura: '99253001', codigo_producto: 'ZZ-1', dia: '2026-12-10',
      pedido_registra_en: '2026-12-11T01:10:00.000Z', pedido_envia_en: null, pedido_preparando_en: null,
      pedido_prepara_en: null, pedido_sirve_en: '2026-12-11T01:40:00.000Z',
    })
    expect(r.valor.seco).toBe(true)
  })

  it('una hora sin zona o ilegible viaja null (nunca una hora inventada), la clave no se descarta', () => {
    const r = validarPayloadHoras(sobre([clave({ pedido_registra_en: '2026-12-10 19:10:00', pedido_envia_en: '2026-02-31T10:00:00-06:00' })]))
    expect(r.ok && r.valor.claves[0].pedido_registra_en).toBeNull()
    expect(r.ok && r.valor.claves[0].pedido_envia_en).toBeNull()
  })

  it('seco es obligatorio y explícito (ni ausente ni "true")', () => {
    expect(validarPayloadHoras({ local: 'santa-teresa', claves: [] }).ok).toBe(false)
    expect(validarPayloadHoras(sobre([], { seco: 'true' })).ok).toBe(false)
    expect(validarPayloadHoras(sobre([], { seco: false })).ok).toBe(true)
  })

  it('rechaza el lote ENTERO ante cualquier cosa que no sea de este contrato', () => {
    const malos: unknown[] = [
      sobre([clave({ monto: 1000 })]),                               // un monto: este camino no toca plata
      sobre([clave({ nombre: 'x' })]),
      sobre([clave(), clave()]),                                     // (factura, producto) repetida
      sobre([clave({ dia: '2026-02-31' })]),
      sobre([clave({ dia: '10/12/2026' })]),
      sobre([clave({ numero_factura: '' })]),
      sobre([clave({ numero_factura: '9'.repeat(61) })]),
      sobre([clave({ codigo_producto: '  ' })]),
      sobre([clave()], { local: 'otro-local' }),
      sobre([clave()], { tickets: [] }),                             // nada del sobre de la ingesta
      sobre([clave()], { cursor: {} }),
      sobre(Array.from({ length: MAX_CLAVES_HORAS + 1 }, (_, i) => clave({ numero_factura: String(i) }))),
      sobre([null]),
      sobre([[1]]),
      [],
      null,
    ]
    for (const m of malos) expect(validarPayloadHoras(m).ok, JSON.stringify(m)?.slice(0, 80)).toBe(false)
  })

  it('el mismo producto en dos facturas, o dos productos en la misma factura, no son repetidos', () => {
    const r = validarPayloadHoras(sobre([clave(), clave({ numero_factura: '99253002' }), clave({ codigo_producto: 'ZZ-2' })]))
    expect(r.ok && r.valor.claves.length).toBe(3)
  })

  it('al tope exacto pasa', () => {
    const r = validarPayloadHoras(sobre(Array.from({ length: MAX_CLAVES_HORAS }, (_, i) => clave({ numero_factura: String(i) }))))
    expect(r.ok).toBe(true)
  })
})

describe('diaValido', () => {
  it('solo AAAA-MM-DD que existe', () => {
    expect(diaValido('2024-02-29')).toBe(true)
    expect(diaValido('2025-02-29')).toBe(false)
    expect(diaValido('2026-13-01')).toBe(false)
    expect(diaValido(20261210)).toBe(false)
  })
})

describe('esRespuestaHoras', () => {
  const tot = {
    claves: 1, claves_sin_hora: 0, claves_no_encontradas: 0, claves_sin_ticket: 0, claves_sin_linea: 0, claves_otro_dia: 0,
    horas_ilegibles: 0, lineas_encontradas: 1, lineas_a_completar: 1, lineas_actualizadas: 0, lineas_ya_completas: 0,
    lineas_con_conflicto: 0, columnas_a_llenar: 1,
  }
  it('exige ok, seco y todos los totales enteros', () => {
    expect(esRespuestaHoras({ ok: true, local: 'santa-teresa', seco: true, totales: tot, por_dia: [] })).toBe(true)
    const sinConflicto: Record<string, number> = { ...tot }
    delete sinConflicto.lineas_con_conflicto
    expect(esRespuestaHoras({ ok: true, seco: true, totales: sinConflicto, por_dia: [] })).toBe(false)
    expect(esRespuestaHoras({ ok: false, seco: true, totales: tot, por_dia: [] })).toBe(false)
    expect(esRespuestaHoras({ ok: true, totales: tot, por_dia: [] })).toBe(false)
  })
})
