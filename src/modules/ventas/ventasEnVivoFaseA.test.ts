import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ── En vivo · Fase A (G-010 v3: A-01, A-02, A-03) ─────────────────────────────────────────────
// Lo que se fija acá:
//   · A-02: la comparativa en servicio usa lo acumulado por las jornadas comparables HASTA LA
//     MISMA HORA CR, no su cierre; el cierre viaja aparte.
//   · A-03: «Abierto ≈» es la Σ del estimado de las mesas abiertas y nunca toca «Cobrado».
//   · A-01: el snapshot ya no trae ninguna «proyección» que sea el cobrado.
// Se mockea solo el borde de I/O (`posNdf`), igual que `ventasEnVivoDatos.cache.test.ts`.

vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))

/** Neta de cada factura ficticia, por id. Las líneas del mock salen de acá. */
const NETA: Record<string, number> = { h1: 10_000, r1: 7_000 }

vi.mock('../../shared/api/posNdf', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../shared/api/posNdf')>()
  return {
    ...real,
    getTicketsJornada:         vi.fn(async () => [TICKET_HOY, TICKET_EN_CURSO]),
    getLineasDeTickets:        vi.fn(async (ids: string[]) => ids.map(id => ({
      ticket_id: id, codigo_producto: '1', nombre: 'ROLL', cantidad: 1,
      monto: NETA[id] ?? (id.endsWith('-almuerzo') ? 30_000 : 90_000), familia: 3, usuario_registra: null,
    }))),
    getSaloneroNombres:        vi.fn(async () => ({ '026': 'SALONERO A' })),
    // Cada jornada comparable: un almuerzo a las 13:00 CR (30.000) y una cena a las 20:00 (90.000).
    getTicketsDeJornadas:      vi.fn(async (_l: string, fechas: string[]) => fechas.flatMap(f => [
      { id: `${f}-almuerzo`, numero_factura: `${f}-a`, fecha_registra: `${f}T13:00:00-06:00`, valor_servido_crc: 30_000 },
      { id: `${f}-cena`,     numero_factura: `${f}-c`, fecha_registra: `${f}T20:00:00-06:00`, valor_servido_crc: 90_000 },
    ])),
    getMesasAbiertas:          vi.fn(async () => [
      mesa({ clave: 'pedido:1', id_pedido: '1', mesa: '4', monto_estimado_crc: 24_600 }),   // salón ×1,23 → 20.000 neto
      mesa({ clave: 'pedido:2', id_pedido: '2', mesa: '7', monto_estimado_crc: null }),
    ]),
    getPedidosCerradosJornada: vi.fn(async () => new Set<string>()),
    getUltimoPollPoS:          vi.fn(async () => ({ ultimoPollAt: '2026-11-11T15:29:30-06:00', error: null })),
  }
})

import type { MesaAbiertaRow, TicketNdfConId } from '../../shared/api/posNdf'
import {
  armarSnapshot, compararAMismaHora, avisoSinVentas, estadoComparacion, horaCRHHMM, netoDeEstimado, ultimoCierreDeCaja, filasComparables, getSnapshotEnVivo, horaDelCorte,
  jornadasComparables, olvidarCacheEnVivo, resumirAbiertoEstimado, ritmoPorHora, transcurridoDeJornada,
  type FilaComparable,
} from './ventasEnVivoDatos'
import { getDayStats } from './ventasUtils'
import type { MesaAbiertaDetalle } from './ventasEnVivoTypes'

function mesa(over: Partial<MesaAbiertaRow>): MesaAbiertaRow {
  return {
    clave: 'pedido:0', numero_factura: null, id_pedido: '0', mesa: '1',
    salonero_login: '026', canal: 'salon', pax: 2, pax_alerta: 'ok',
    updated_at: '2026-11-11T14:00:00-06:00',
    monto_estimado_crc: null, pax_pedido: null, items_valor: null, detalle_productos: null,
    ...over,
  }
}

const TICKET_BASE: TicketNdfConId = {
  id: 'h1', numero_factura: 'h1', estado: 'C', fecha_registra: '2026-11-11T12:00:00-06:00',
  fecha_cierra: null, cajero_login: '111',
  canal: 'salon', mesa: null, salonero_login: '026', registrado_por: 'salonero', turno: 'manana',
  con_servicio: true, servicio_crc: 0, total_crc: 11_300, valor_servido_crc: 10_000,
  iva_crc: 0, regalia_crc: 0, descuento_crc: 0, clase_ingreso: 'cobrada',
  pax: 2, pax_nativo: 2, pax_articulo: 2, pax_alerta: 'ok',
}
const TICKET_HOY: TicketNdfConId = TICKET_BASE
const TICKET_EN_CURSO: TicketNdfConId = { ...TICKET_BASE, id: 'r1', numero_factura: 'r1', estado: 'R' }

// Miércoles 11-nov-2026, 15:30 CR (21:30 UTC): media tarde, la cena de las comparables todavía no pasó.
const MEDIA_TARDE = new Date('2026-11-11T21:30:00Z')
const HOY = '2026-11-11'

/** Una factura comparable a una hora CR dada. */
const fila = (jornada: string, horaCR: string, neta: number, dia = jornada): FilaComparable =>
  ({ jornada, instante: Date.parse(`${dia}T${horaCR}:00-06:00`), neta })

describe('A-02 · compararAMismaHora', () => {
  const comp = jornadasComparables(HOY)   // 04-nov, 28-oct, 21-oct, 14-oct
  const filas = comp.flatMap(f => [fila(f, '13:00', 30_000), fila(f, '20:00', 90_000)])

  it('a media tarde, «semana pasada» es lo acumulado hasta esa hora, no el cierre', () => {
    const t = transcurridoDeJornada(HOY, MEDIA_TARDE)
    const h = compararAMismaHora(filas, comp, t, HOY)
    expect(h.mismoDiaSemanaPasada).toBe(30_000)        // solo el almuerzo; no 120.000
    expect(h.promedio4Semanas).toBe(30_000)
    expect(h.cierreSemanaPasada).toBe(120_000)          // el cierre, en su renglón
    expect(h.cierrePromedio4Semanas).toBe(120_000)
    expect(h.aLaHora).toBe('15:30')
  })

  it('mirando una jornada cerrada (sin corte), jornada completa contra jornada completa', () => {
    const h = compararAMismaHora(filas, comp, null, HOY)
    expect(h.mismoDiaSemanaPasada).toBe(120_000)
    expect(h.aLaHora).toBeNull()
  })

  it('un día que existió pero a esa hora no había vendido cuenta en el promedio (con 0)', () => {
    const f2 = [
      fila(comp[0], '13:00', 40_000), fila(comp[0], '20:00', 60_000),
      fila(comp[1], '20:00', 100_000),                     // abrió de noche
    ]
    const h = compararAMismaHora(f2, comp, transcurridoDeJornada(HOY, MEDIA_TARDE), HOY)
    expect(h.promedio4Semanas).toBe(20_000)              // (40.000 + 0) / 2; no 40.000
    expect(h.cierrePromedio4Semanas).toBe(100_000)
  })

  it('después de medianoche, la factura de las 00:30 entra en su jornada al final, no al principio', () => {
    // La de las 00:30 del día civil siguiente es de la jornada `comp[0]` (07→07).
    const siguiente = new Date(Date.parse(`${comp[0]}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
    const f3 = [fila(comp[0], '13:00', 30_000), fila(comp[0], '00:30', 5_000, siguiente)]
    const a23 = compararAMismaHora(f3, comp, transcurridoDeJornada(HOY, new Date('2026-11-12T05:00:00Z')), HOY)
    expect(a23.mismoDiaSemanaPasada).toBe(30_000)        // 23:00 CR: la de las 00:30 todavía no
    const a01 = compararAMismaHora(f3, comp, transcurridoDeJornada(HOY, new Date('2026-11-12T07:00:00Z')), HOY)
    expect(a01.mismoDiaSemanaPasada).toBe(35_000)        // 01:00 CR: ya sí
    expect(a01.aLaHora).toBe('01:00')
  })

  it('fuera de la jornada no hay «misma hora»', () => {
    expect(transcurridoDeJornada(HOY, new Date('2026-11-11T12:59:00Z'))).toBeNull()   // 06:59 CR
    expect(transcurridoDeJornada(HOY, new Date('2026-11-12T13:00:00Z'))).toBeNull()   // 07:00 del día siguiente
    expect(horaDelCorte(HOY, 0)).toBe('07:00')
  })

  it('filasComparables usa la misma neta por ticket y descarta jornadas no pedidas', () => {
    const r = filasComparables(
      [
        { id: 'a', numero_factura: 'a', fecha_registra: `${comp[0]}T13:00:00-06:00`, valor_servido_crc: 1 },
        { id: 'z', numero_factura: 'z', fecha_registra: '2020-01-01T13:00:00-06:00', valor_servido_crc: 1 },
      ],
      [{ ticket_id: 'a', codigo_producto: '1', nombre: 'ROLL', cantidad: 1, monto: 12_345, familia: 3, usuario_registra: null }],
      comp,
    )
    expect(r).toEqual([{ jornada: comp[0], instante: Date.parse(`${comp[0]}T13:00:00-06:00`), neta: 12_345 }])
  })
})

describe('A-02 · armarSnapshot corta la comparativa a la hora del snapshot', () => {
  const comp = jornadasComparables(HOY)
  const filas = comp.flatMap(f => [fila(f, '13:00', 30_000), fila(f, '20:00', 90_000)])
  const base = {
    local: 'santa-teresa' as const, fecha: HOY, tickets: [TICKET_HOY],
    lineas: [{ ticket_id: 'h1', codigo_producto: '1', nombre: 'ROLL', cantidad: 1, monto: 10_000, familia: 3, usuario_registra: null }],
    comparables: filas, ahora: MEDIA_TARDE,
  }

  it('en servicio: delta contra la acumulada a las 15:30', () => {
    const s = armarSnapshot({ ...base, enServicio: true })
    expect(s.historico.mismoDiaSemanaPasada).toBe(30_000)
    expect(s.historico.aLaHora).toBe('15:30')
  })

  it('servicio cerrado: jornada completa', () => {
    const s = armarSnapshot({ ...base, enServicio: false })
    expect(s.historico.mismoDiaSemanaPasada).toBe(120_000)
    expect(s.historico.aLaHora).toBeNull()
  })

  it('A-01: no hay ninguna «proyección» en el snapshot', () => {
    const s = armarSnapshot({ ...base, enServicio: true })
    expect(Object.keys(s).some(k => /proyecc/i.test(k))).toBe(false)
  })
})

describe('A-03 · resumirAbiertoEstimado', () => {
  const det = (over: Partial<MesaAbiertaDetalle>): MesaAbiertaDetalle => ({
    clave: 'k', idPedido: '1', mesa: '1', salonero: 'S', canal: 'salon', pax: 2,
    abiertaDesde: null, deJornadaAnterior: false,
    montoEstimado: null, paxPedido: null, itemsValor: null, productos: null,
    ...over,
  })

  it('suma solo las mesas de la jornada con total; cuenta aparte las sin total y las viejas', () => {
    const r = resumirAbiertoEstimado([
      det({ clave: 'a', montoEstimado: 24_600 }),                       // salón: ÷1,23 → 20.000
      det({ clave: 'e', montoEstimado: 22_600, canal: 'delivery' }),    // delivery: ÷1,13 → 20.000
      det({ clave: 'b', montoEstimado: 0 }),               // cortesía: cero real, tiene total
      det({ clave: 'c', montoEstimado: null }),
      det({ clave: 'd', montoEstimado: 50_000, deJornadaAnterior: true }),
    ])
    expect(r).toEqual({ monto: 40_000, montoBruto: 47_200, mesasConTotal: 3, mesasSinTotal: 1, deJornadaAnterior: 1 })
  })

  it('sin mesas, cero y nada con total', () => {
    expect(resumirAbiertoEstimado([])).toEqual({ monto: 0, montoBruto: 0, mesasConTotal: 0, mesasSinTotal: 0, deJornadaAnterior: 0 })
  })
})

describe('getSnapshotEnVivo · media tarde con mesas abiertas (A-02 + A-03)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(MEDIA_TARDE)
    olvidarCacheEnVivo()
  })
  afterEach(() => { vi.useRealTimers() })

  it('Cobrado, En curso y Abierto ≈ son tres cifras separadas', async () => {
    const s = await getSnapshotEnVivo('santa-teresa')
    expect(s.fecha).toBe(HOY)
    expect(s.servicioEnCurso).toBe(true)
    // Cobrado: solo la C. Ni la R ni el estimado de la mesa abierta.
    expect(getDayStats(s.dia).ventaNeta).toBe(10_000)
    expect(s.provisional).toEqual({ monto: 7_000, tickets: 1 })
    // La mesa con estimado aparece en «Abierto ≈»; la que no trae total, contada aparte.
    expect(s.abiertoEstimado).toEqual({ monto: 20_000, montoBruto: 24_600, mesasConTotal: 1, mesasSinTotal: 1, deJornadaAnterior: 0 })
  })

  it('la comparativa usa lo acumulado de las comparables a las 15:30, no su cierre', async () => {
    const s = await getSnapshotEnVivo('santa-teresa')
    expect(s.historico.mismoDiaSemanaPasada).toBe(30_000)
    expect(s.historico.promedio4Semanas).toBe(30_000)
    expect(s.historico.cierreSemanaPasada).toBe(120_000)
    expect(s.historico.aLaHora).toBe('15:30')
  })

  it('el corte avanza con el reloj aunque las comparables estén en memoria', async () => {
    await getSnapshotEnVivo('santa-teresa')
    vi.setSystemTime(new Date('2026-11-12T03:00:00Z'))   // 21:00 CR, misma jornada
    const s = await getSnapshotEnVivo('santa-teresa')
    expect(s.historico.mismoDiaSemanaPasada).toBe(120_000)
    expect(s.historico.aLaHora).toBe('21:00')
  })
})

describe('A-02 · hoy y las comparables se cortan por el MISMO campo (fecha_registra)', () => {
  // Factura registrada a las 13:00 CR y cerrada la caja a las 16:07 (una estampa por lote).
  const REG = '13:00', CIERRE_CAJA = '16:07'

  it('hoy: el ritmo ubica la factura por su registro, no por el cierre de caja', () => {
    const t = { ...TICKET_BASE, fecha_registra: `${HOY}T${REG}:00-06:00`, fecha_cierra: `${HOY}T${CIERRE_CAJA}:00-06:00` }
    expect(ritmoPorHora([t], () => 1).map(h => h.hora)).toEqual([13])
  })

  it('comparable: la misma factura entra en el corte de las 15:30 por su registro', () => {
    const comp = jornadasComparables(HOY)
    // El objeto trae `fecha_cierra` aunque la consulta no lo pida: si alguien cambiara el campo
    // del corte, esta factura quedaría fuera (16:07 > 15:30) y la prueba cae.
    const tk = { id: 'x', numero_factura: 'x', fecha_registra: `${comp[0]}T${REG}:00-06:00`,
                 fecha_cierra: `${comp[0]}T${CIERRE_CAJA}:00-06:00`, valor_servido_crc: 1 }
    const filas = filasComparables([tk],
      [{ ticket_id: 'x', codigo_producto: '1', nombre: 'ROLL', cantidad: 1, monto: 25_000, familia: 3, usuario_registra: null }],
      comp)
    expect(filas[0].instante).toBe(Date.parse(tk.fecha_registra))
    const h = compararAMismaHora(filas, comp, transcurridoDeJornada(HOY, MEDIA_TARDE), HOY)
    expect(h.mismoDiaSemanaPasada).toBe(25_000)
  })
})

describe('Ronda 2 · la vara de hoy y el estimado en neto (dueño, 30-nov)', () => {
  it('netoDeEstimado: salón y barra ÷1,23; delivery y para llevar ÷1,13; canal desconocido ÷1,23', () => {
    expect(netoDeEstimado(12_300, 'salon')).toBeCloseTo(10_000)
    expect(netoDeEstimado(12_300, 'barra')).toBeCloseTo(10_000)
    expect(netoDeEstimado(11_300, 'delivery')).toBeCloseTo(10_000)
    expect(netoDeEstimado(11_300, 'llevar')).toBeCloseTo(10_000)
    expect(netoDeEstimado(12_300, null)).toBeCloseTo(10_000)
  })

  it('ronda 3: en servicio sin cierre o con mesas abiertas, sin %; después del cierre, sí', () => {
    const base = { servicioEnCurso: true, cobrado: 40_000, mesasAbiertasJornada: 0, ultimoCierre: '2026-11-11T16:05:00-06:00' }
    expect(estadoComparacion(base)).toBe('comparable')
    expect(estadoComparacion({ ...base, mesasAbiertasJornada: 2 })).toBe('en-servicio')
    expect(estadoComparacion({ ...base, ultimoCierre: null })).toBe('en-servicio')
    expect(estadoComparacion({ ...base, feedViejo: true })).toBe('en-servicio')
    expect(estadoComparacion({ ...base, servicioEnCurso: false, mesasAbiertasJornada: 2 })).toBe('comparable')
  })

  it('sin cobrado: sin % en cualquier estado (nunca −100 %)', () => {
    for (const servicioEnCurso of [true, false]) {
      expect(estadoComparacion({ servicioEnCurso, cobrado: 0, mesasAbiertasJornada: 0, ultimoCierre: '2026-11-11T16:05:00-06:00' }))
        .toBe('sin-ventas')
    }
  })

  it('ultimoCierreDeCaja: la fecha_cierra más nueva; null sin cierres', () => {
    expect(ultimoCierreDeCaja([{ fecha_cierra: null }])).toBeNull()
    expect(ultimoCierreDeCaja([
      { fecha_cierra: '2026-11-11T16:05:00-06:00' }, { fecha_cierra: '2026-11-11T22:30:00-06:00' }, { fecha_cierra: null },
    ])).toBe('2026-11-11T22:30:00-06:00')
  })

  it('armarSnapshot corta las comparables a la hora del último cierre de caja, no a la de ahora', () => {
    const comp = jornadasComparables(HOY)
    const s = armarSnapshot({
      local: 'santa-teresa', fecha: HOY,
      tickets: [{ ...TICKET_BASE, fecha_cierra: `${HOY}T15:05:00-06:00` }],
      lineas: [{ ticket_id: 'h1', codigo_producto: '1', nombre: 'ROLL', cantidad: 1, monto: 10_000, familia: 3, usuario_registra: null }],
      comparables: comp.flatMap(f => [fila(f, '13:00', 30_000), fila(f, '15:20', 5_000), fila(f, '20:00', 90_000)]),
      ahora: new Date('2026-11-12T03:00:00Z'), enServicio: true,   // 21:00 CR
    })
    expect(s.ultimoCierreCaja).toBe(`${HOY}T15:05:00-06:00`)
    expect(s.historico.aLaHora).toBe('15:05')
    expect(s.historico.mismoDiaSemanaPasada).toBe(30_000)      // no 35.000 (15:20) ni 125.000 (21:00)
  })

  it('horaCRHHMM da la hora de Costa Rica', () => {
    expect(horaCRHHMM('2026-11-11T21:30:00Z')).toBe('15:30')
    expect(horaCRHHMM('2026-12-01T05:30:00Z')).toBe('23:30')
    expect(horaCRHHMM('basura')).toBeNull()
  })
})

describe('avisoSinVentas (dueño, 30-nov)', () => {
  it('en servicio: agente solo con el latido viejo; al día y sin cierre, «cierre pendiente»', () => {
    expect(avisoSinVentas({ servicioEnCurso: true, feedViejo: true,  ultimoCierre: null })).toBe('agente')
    expect(avisoSinVentas({ servicioEnCurso: true, feedViejo: false, ultimoCierre: null })).toBe('cierre-pendiente')
    expect(avisoSinVentas({ servicioEnCurso: true, feedViejo: false, ultimoCierre: '2026-11-11T16:05:00-06:00' })).toBe('sin-ventas')
  })
  it('jornada pasada: sin ventas, sin culpar al agente', () => {
    expect(avisoSinVentas({ servicioEnCurso: false, feedViejo: true, ultimoCierre: null })).toBe('sin-ventas')
  })
})
