import { readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { conOffsetCR, normalizarOpen, normalizarTicket } from './ingestNdf'
import { mapTicket } from './mapTicket'
import { ABIERTAS, FACTURAS, carta, lote, loteParaLaBase, pax, tasting, viejas } from './tasting.fixture'
import { jornadaOperativa, paxAbiertaConTasting, paxConTasting, REGLAS_TASTING, reglaTasting, tastingDeLineas } from './tastingNdf'

const porNro = (l: ReturnType<typeof lote>) =>
  Object.fromEntries(l.tickets.map(t => [t.fila.numero_factura.replace('Z352-', ''), t.fila]))
const filas = porNro(lote('santa-teresa', FACTURAS))
const una = (hora: string, items: typeof FACTURAS[number]['items'], local = 'santa-teresa') =>
  lote(local, [{ nro: 'U', hora, items }]).tickets[0].fila

describe('personas = el mayor entre PAX y tasting, nunca la suma', () => {
  it.each([
    ['A', 2], ['B', 2], ['C', 4], ['D', 2], ['E', 3],                       // los cinco casos del dueño
    ['IMPAR', 2], ['MAS', 4], ['P678', 5], ['MADRUGADA', 2], ['LINEAS', 2],
    ['ANULADA', 0], ['NEGATIVA', 1], ['SOLOCERO', 0], ['DIA1', 1], ['DIV-PAX', 4], ['DIV-T', 2],
  ])('%s → %i', (nro, personas) => {
    expect(filas[nro]).toMatchObject({ pax: personas, pax_articulo: personas })
  })

  it('el aviso queda entre los que admite la base: con personas, el de siempre; sin personas, sin_pax', () => {
    expect(filas.B.pax_alerta).toBe('falta_nativo')
    expect(filas.SOLOCERO.pax_alerta).toBe('sin_pax')
  })

  it('las líneas no cambian: 192 sigue sin ser pax y conserva cantidad y monto', () => {
    const l = lote('santa-teresa', FACTURAS).tickets.find(t => t.fila.numero_factura === 'Z352-B')!.lineas[0]
    expect(l).toMatchObject({ codigo_producto: '192', nombre: 'TASTING', cantidad: 2, monto: 2000, es_pax: false })
  })
})

it('una línea negativa resta y nunca deja personas negativas (el agente ya manda 0 en lugar de la negativa)', () => {
  const l = (...cantidades: number[]) => cantidades.map(cantidad => ({ codigo_producto: '192', cantidad }))
  const de = (...c: number[]) => tastingDeLineas('santa-teresa', '2027-01-01T03:00:00Z', l(...c))
  expect([de(2, -2), de(-2), de(3, -1), de(1, 1), de(NaN)]).toEqual([0, 0, 2, 2, 0])
})

describe('desde cuándo y dónde', () => {
  it('vale desde la jornada del 31-dic-2026: la madrugada del 31 es de la jornada del 30', () => {
    expect(una('2026-12-30 23:59:00', [tasting(2)]).pax).toBe(0)
    expect(una('2026-12-31 04:59:59', [tasting(2)]).pax).toBe(0)
    expect(una('2026-12-31 05:00:00', [tasting(2)]).pax).toBe(2)
    expect(una('2027-01-01 00:10:00', [tasting(2)]).pax).toBe(2)
  })

  it('antes de la fecha y en otro local la salida es idéntica a la de una factura sin la regla', () => {
    // La salida de siempre: lo que manda el agente, tal cual.
    const crudo = (items: typeof FACTURAS[number]['items'], hora: string) => ({
      ...mapTicket({ numero_factura: '1', fecha_hora: hora, estado: 'C', tipo: 'M', area: 'S', login_cajero: '222', usuario_registra: '971',
        salonero_nombre: null, personas: 0, medios: { efectivo: 0 }, items }), fecha_registra: conOffsetCR(hora),
    })
    for (const [local, hora] of [['santa-teresa', '2024-12-31 21:00:00'], ['santa-teresa', '2025-12-31 21:00:00'], ['nosara', '2026-12-31 21:00:00']]) {
      for (const items of [[tasting(2)], [pax(1), tasting(4)], [tasting(2), carta()]]) {
        const t = crudo(items, hora)
        const r = normalizarTicket(local, t)
        expect(r.ok && [r.valor.fila.pax, r.valor.fila.pax_articulo, r.valor.fila.pax_nativo, r.valor.fila.pax_alerta])
          .toEqual([t.pax, t.pax_articulo, t.pax_nativo, t.pax_alerta])
      }
    }
    expect(lote('santa-teresa', viejas('TASTING')).tickets.map(t => t.fila.pax)).toEqual([0, 0])
  })

  it('una regla con «hasta» deja de valer al día siguiente', () => {
    const r = [{ ...REGLAS_TASTING[0], hasta: '2026-12-31' }]
    expect(reglaTasting('santa-teresa', '2027-01-01T06:30:00Z', r)).not.toBeNull()
    expect(reglaTasting('santa-teresa', '2027-01-01T18:00:00Z', r)).toBeNull()
    expect(jornadaOperativa('roto')).toBeNull()
  })
})

describe('campo nativo del PoS (hoy siempre 0)', () => {
  const p = (pax: number, pax_articulo: number, pax_nativo: number) => ({ pax, pax_articulo, pax_nativo, pax_alerta: 'ok' as const })
  it('nunca baja las personas que ya se leían', () => {
    const cinco = p(5, 0, 5)
    expect(paxConTasting(cinco, 2)).toBe(cinco)
    expect(paxConTasting(p(5, 2, 5), 3)).toEqual({ pax: 5, pax_articulo: 3, pax_nativo: 5, pax_alerta: 'difiere' })
  })
})

describe('mesas abiertas (por nombre exacto: no viene el código)', () => {
  const abrir = (o: object, local = 'santa-teresa') => {
    const r = normalizarOpen(local, { ...ABIERTAS[0], ...o }, '2028-01-01T06:20:00.000Z')
    if (!r.ok) throw new Error(r.error)
    return [r.valor.pax, r.valor.pax_pedido, r.valor.pax_alerta]
  }
  it('TASTING cuenta personas; «SAKE TASTING x2» no', () => {
    expect(abrir({})).toEqual([2, 2, 'falta_nativo'])
    expect(abrir({ detalle_productos: ABIERTAS[1].detalle_productos })).toEqual([0, null, 'sin_pax'])
  })
  it('con PAX cargado vale el mayor', () => {
    expect(abrir({ pax: 4, pax_pedido: 4, pax_alerta: 'falta_nativo' })).toEqual([4, 4, 'falta_nativo'])
    expect(abrir({ pax: 1, pax_pedido: 1, pax_alerta: 'falta_nativo' })).toEqual([2, 2, 'falta_nativo'])
    const igual = { pax: 0, pax_pedido: 4, pax_alerta: null }
    expect(paxAbiertaConTasting(igual, 2)).toBe(igual)
  })
  it('sin detalle, en Nosara, antes de la fecha o con una cantidad absurda: como siempre', () => {
    const antes = [0, null, 'sin_pax']
    expect(abrir({ detalle_productos: null })).toEqual(antes)
    expect(abrir({}, 'nosara')).toEqual(antes)
    expect(abrir({ pedido_abierto_en: conOffsetCR('2026-12-30 21:00:00') })).toEqual(antes)
    expect(abrir({ detalle_productos: [{ nombre: 'TASTING', cantidad: 100_000 }] })).toEqual(antes)
  })
})

it('el lote de la batería de la base (scripts/sql/352_lote.json) es el que sale de acá', () => {
  const ruta = 'scripts/sql/352_lote.json'
  const actual = JSON.stringify(loteParaLaBase(), null, 1) + '\n'
  if (process.env.ESCRIBIR_LOTE_352) writeFileSync(ruta, actual)
  expect(readFileSync(ruta, 'utf8')).toBe(actual)
})
