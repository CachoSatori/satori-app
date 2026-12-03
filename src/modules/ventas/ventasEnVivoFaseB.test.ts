import { describe, it, expect, vi } from 'vitest'

// ── En vivo · Fase B (SPEC-pos-cuenta-al-pagarse §4, camino A; D1–D3 del dueño) ──────────────
// La cuenta sube al pagarse como `R` (cobrada, caja abierta) y al cerrar caja pasa a `C` con el
// mismo total. Lo que se fija acá, punto por punto del contrato de lectura:
//   1. Cobrado al momento = oficial (C) + neta de las R de la jornada, por `fecha_registra`.
//   2. Comparables cortadas a la HORA ACTUAL.
//   3. % en servicio si hay algo cobrado y la lectura del PoS no está vieja.
//   4. Ritmo por hora con las R.
//   5. «Abierto ≈» nunca se suma (ver el render de la Fase B).
//   6. Rótulo honesto mientras haya R (D3: P2 dio 1 R→X de 44).
//   7. Guarda de huérfanas: una R de otra jornada no cuenta y se avisa.
//   8. Jornada cerrada: solo C.
// Reloj fijo de noche en CR (R34): 23:30 CR, cuando la fecha UTC ya es la del día siguiente.

vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))

import type { LineaNdfRow, TicketNdfConId } from '../../shared/api/posNdf'
import {
  armarDia, armarSnapshot, avisoHuerfanas, cajaAbiertaDe, cobradoAlMomento, corteComparables,
  cuentaComoCobrada, estadoComparacion, jornadaActualCR, jornadasComparables, rotuloCajaAbierta,
  type FilaComparable,
} from './ventasEnVivoDatos'
import { getDayStats } from './ventasUtils'
import { conRelojCR, RELOJES_CR } from '../../test/relojCR.testutil'

/** Instante ISO de una hora CR de la fecha civil `dia`. */
const a = (dia: string, hhmm: string) => `${dia}T${hhmm}:00-06:00`
/** La fecha civil siguiente (UTC, sin zona del navegador). */
const siguiente = (dia: string) => {
  const [y, m, d] = dia.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
}
const anterior = (dia: string) => {
  const [y, m, d] = dia.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10)
}

const BASE: TicketNdfConId = {
  id: 'x', numero_factura: 'x', estado: 'C', fecha_registra: '2026-01-01T12:00:00-06:00',
  fecha_cierra: null, cajero_login: '222',
  canal: 'salon', mesa: null, salonero_login: '026', registrado_por: 'salonero', turno: 'noche',
  con_servicio: true, servicio_crc: 0, total_crc: 0, valor_servido_crc: 0,
  iva_crc: 0, regalia_crc: 0, descuento_crc: 0, clase_ingreso: 'cobrada',
  pax: 2, pax_nativo: 2, pax_articulo: 2, pax_alerta: 'ok',
}
const tk = (id: string, estado: TicketNdfConId['estado'], fecha_registra: string, over: Partial<TicketNdfConId> = {}): TicketNdfConId =>
  ({ ...BASE, id, numero_factura: id, estado, fecha_registra, ...over })
const linea = (ticket_id: string, monto: number): LineaNdfRow =>
  ({ ticket_id, codigo_producto: '1', nombre: 'ROLL', cantidad: 1, monto, familia: 3, usuario_registra: null })

describe.each(RELOJES_CR)('Fase B · reloj fijo $hoy · $caso', reloj => {
  conRelojCR(reloj)

  /** Un servicio de cena ficticio de la jornada de hoy, con C, R, una X y una R huérfana. */
  function servicio() {
    const hoy = reloj.hoy
    const oficiales = [tk('c1', 'C', a(hoy, '19:00'), { fecha_cierra: a(hoy, '16:05') })]
    const provisionales = [
      tk('r1', 'R', a(hoy, '21:15')),
      tk('r2', 'R', a(hoy, '23:10')),
      // Huérfana: registrada a las 06:30 CR de hoy = jornada de AYER (07→07), quedó en R.
      tk('rh', 'R', a(hoy, '06:30')),
    ]
    const lineas  = [linea('c1', 10_000)]
    const lineasR = [linea('r1', 7_000), linea('r2', 3_000), linea('rh', 50_000)]
    const comp = jornadasComparables(hoy)
    const filas: FilaComparable[] = comp.flatMap(f => [
      { jornada: f, instante: Date.parse(a(f, '13:00')), neta: 30_000 },
      { jornada: f, instante: Date.parse(a(f, '20:00')), neta: 90_000 },
      // Después de las 23:30: no entra en el corte de ahora.
      { jornada: f, instante: Date.parse(a(f, '23:45')), neta: 5_000 },
    ])
    return { hoy, oficiales, provisionales, lineas, lineasR, filas }
  }

  const snap = (enServicio: boolean) => {
    const s = servicio()
    return armarSnapshot({
      local: 'santa-teresa', fecha: s.hoy, tickets: s.oficiales, lineas: s.lineas,
      comparables: s.filas, ahora: new Date(), enServicio,
      provisionales: s.provisionales, lineasProvisionales: s.lineasR,
    })
  }

  it('el reloj fijo cae en la jornada de hoy (07→07)', () => {
    expect(jornadaActualCR()).toBe(reloj.hoy)
  })

  it('punto 1: cobrado al momento = oficial (C) + R de la jornada; la oficial no cambia', () => {
    const s = snap(true)
    const oficial = getDayStats(s.dia).ventaNeta
    expect(oficial).toBe(10_000)                                       // solo la C
    expect(s.cajaAbierta).toEqual({ monto: 10_000, cuentas: 2, huerfanas: { cuentas: 1, monto: 50_000 } })
    const c = cobradoAlMomento(oficial, s.cajaAbierta, true)
    expect(c).toEqual({ total: 20_000, oficial: 10_000, cajaAbierta: 10_000, cuentasCajaAbierta: 2 })
  })

  it('punto 1: la venta oficial (`armarDia`) ignora las R aunque se le pasen', () => {
    const s = servicio()
    const d = armarDia(s.hoy, [...s.oficiales, ...s.provisionales], [...s.lineas, ...s.lineasR], new Date().toISOString())
    expect(getDayStats(d.dia).ventaNeta).toBe(10_000)
    expect(d.tickets).toBe(1)
  })

  it('punto 2: en servicio las comparables se cortan a la hora ACTUAL (23:30), no a la del cierre de caja', () => {
    const s = snap(true)
    expect(s.historico.aLaHora).toBe('23:30')
    expect(s.historico.mismoDiaSemanaPasada).toBe(120_000)            // 13:00 + 20:00; la de 23:45 no
    expect(s.historico.cierreSemanaPasada).toBe(125_000)
    expect(corteComparables(reloj.hoy, new Date(), false)).toBeNull()
  })

  it('punto 3: % en servicio con algo cobrado y la lectura al día, aunque no haya cierre ni falten mesas', () => {
    expect(estadoComparacion({ servicioEnCurso: true, cobrado: 20_000, feedViejo: false })).toBe('comparable')
    expect(estadoComparacion({ servicioEnCurso: true, cobrado: 20_000, feedViejo: true })).toBe('feed-viejo')
    expect(estadoComparacion({ servicioEnCurso: true, cobrado: 0, feedViejo: false })).toBe('sin-ventas')
    expect(estadoComparacion({ servicioEnCurso: false, cobrado: 20_000, feedViejo: true })).toBe('comparable')
  })

  it('punto 4: el ritmo por hora incluye las R que cuentan (no la X ni la huérfana)', () => {
    const s = snap(true)
    expect(s.porHora).toEqual([
      { hora: 19, monto: 10_000, tickets: 1 },
      { hora: 21, monto: 7_000, tickets: 1 },
      { hora: 23, monto: 3_000, tickets: 1 },
    ])
  })

  it('punto 7: una R de otra jornada es huérfana, no cuenta y se avisa', () => {
    const hoy = reloj.hoy
    expect(cuentaComoCobrada(tk('r', 'R', a(hoy, '21:00')), hoy, true)).toBe(true)
    expect(cuentaComoCobrada(tk('r', 'R', a(hoy, '06:59')), hoy, true)).toBe(false)           // jornada anterior
    expect(cuentaComoCobrada(tk('r', 'R', a(siguiente(hoy), '06:59')), hoy, true)).toBe(true) // madrugada: sigue siendo hoy
    expect(cuentaComoCobrada(tk('r', 'R', a(siguiente(hoy), '07:00')), hoy, true)).toBe(false)
    expect(cuentaComoCobrada(tk('r', 'R', a(anterior(hoy), '21:00')), hoy, true)).toBe(false)
    expect(cuentaComoCobrada(tk('c', 'C', a(hoy, '21:00')), hoy, true)).toBe(false)           // solo R
    expect(avisoHuerfanas(1)).toContain('1 cuenta quedó cobrada sin cierre de caja')
    expect(avisoHuerfanas(1)).toContain('Revisá')
    expect(avisoHuerfanas(0)).toBeNull()
  })

  it('punto 8: con la jornada cerrada ninguna R cuenta; «Cobrado» es solo la oficial', () => {
    const s = snap(false)
    expect(s.cajaAbierta).toEqual({ monto: 0, cuentas: 0, huerfanas: { cuentas: 3, monto: 60_000 } })
    expect(s.porHora.map(h => h.hora)).toEqual([19])
    // Aunque llegara algo de caja abierta, fuera de servicio no se suma.
    expect(cobradoAlMomento(10_000, { monto: 9_999, cuentas: 3 }, false).total).toBe(10_000)
  })

  it('al cerrar caja el número no salta: C + R un ciclo antes = C un ciclo después (cuadre P4)', () => {
    const s = servicio()
    const antes = snap(true)
    const totalAntes = cobradoAlMomento(getDayStats(antes.dia).ventaNeta, antes.cajaAbierta, true).total
    // Cierre de caja: r1 y r2 pasan a C con el mismo total. La huérfana sigue igual.
    const cerradas = s.provisionales.filter(t => t.id !== 'rh').map(t => ({ ...t, estado: 'C' as const, fecha_cierra: a(s.hoy, '23:20') }))
    const despues = armarSnapshot({
      local: 'santa-teresa', fecha: s.hoy, tickets: [...s.oficiales, ...cerradas], lineas: [...s.lineas, ...s.lineasR],
      comparables: s.filas, ahora: new Date(), enServicio: true,
      provisionales: s.provisionales.filter(t => t.id === 'rh'), lineasProvisionales: s.lineasR,
    })
    const totalDespues = cobradoAlMomento(getDayStats(despues.dia).ventaNeta, despues.cajaAbierta, true).total
    expect(totalDespues).toBe(totalAntes)
    expect(despues.cajaAbierta?.cuentas).toBe(0)
    expect(despues.porHora).toEqual(antes.porHora)
  })

  it('punto 6 (D3): rótulo honesto en voseo mientras haya R; sin R, nada', () => {
    expect(rotuloCajaAbierta(0)).toBeNull()
    expect(rotuloCajaAbierta(1)).toBe(
      'Incluye 1 cuenta cobrada con la caja todavía abierta. Tené en cuenta que alguna puede anularse antes del cierre de caja.')
    expect(rotuloCajaAbierta(5)).toContain('Incluye 5 cuentas cobradas con la caja todavía abierta')
  })

  it('cajaAbiertaDe ignora las C y las X que se cuelen', () => {
    const r = cajaAbiertaDe(
      [tk('c', 'C', a(reloj.hoy, '20:00')), tk('x', 'X', a(reloj.hoy, '20:00')), tk('r', 'R', a(reloj.hoy, '20:00'))],
      () => 1_000, reloj.hoy, true)
    expect(r.resumen).toEqual({ monto: 1_000, cuentas: 1, huerfanas: { cuentas: 0, monto: 0 } })
  })
})
