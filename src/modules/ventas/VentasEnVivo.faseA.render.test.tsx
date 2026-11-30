// @vitest-environment happy-dom
//
// En vivo · Fase A, lo que PINTA la pantalla (G-010 v3: A-01, A-02, A-03, N7, N6/N12).
// Se mockea solo `getSnapshotEnVivo`: el snapshot se arma con el `armarSnapshot` REAL a media
// tarde (15:30 CR) y se le pegan los extras de mesas abiertas, igual que la carga de verdad.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react'
import type { SnapshotEnVivo } from './ventasEnVivoTypes'

vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))

const h = vi.hoisted(() => ({ snap: null as SnapshotEnVivo | null, pedidas: [] as (string | undefined)[] }))

vi.mock('./ventasEnVivoDatos', async (importOriginal) => {
  const real = await importOriginal<typeof import('./ventasEnVivoDatos')>()
  return {
    ...real,
    getSnapshotEnVivo: vi.fn(async (_l: string, f?: string) => {
      h.pedidas.push(f)
      return h.snap!
    }),
  }
})

import VentasEnVivo from './VentasEnVivo'
import {
  armarSnapshot, detallarMesasAbiertas, jornadasComparables, resumirAbiertoEstimado,
  type FilaComparable,
} from './ventasEnVivoDatos'
import { fi } from './ventasUtils'
import type { MesaAbiertaRow, TicketNdfConId } from '../../shared/api/posNdf'

const HOY = '2026-11-11'
const MEDIA_TARDE = new Date('2026-11-11T21:30:00Z')   // 15:30 CR

const TICKET: TicketNdfConId = {
  id: 'h1', numero_factura: 'h1', estado: 'C', fecha_registra: '2026-11-11T12:00:00-06:00',
  fecha_cierra: null, cajero_login: '111',
  canal: 'salon', mesa: null, salonero_login: '026', registrado_por: 'salonero', turno: 'manana',
  con_servicio: true, servicio_crc: 0, total_crc: 45_200, valor_servido_crc: 40_000,
  iva_crc: 0, regalia_crc: 0, descuento_crc: 0, clase_ingreso: 'cobrada',
  pax: 2, pax_nativo: 2, pax_articulo: 2, pax_alerta: 'ok',
}

const mesa = (over: Partial<MesaAbiertaRow>): MesaAbiertaRow => ({
  clave: 'pedido:1', numero_factura: null, id_pedido: '1', mesa: '4',
  salonero_login: '026', canal: 'salon', pax: 2, pax_alerta: 'ok',
  updated_at: '2026-11-11T14:00:00-06:00',
  // salón ×1,23 → 15.000 neto
  monto_estimado_crc: 18_450, pax_pedido: 2, items_valor: 3, detalle_productos: null,
  ...over,
})

function snapshot(
  enServicio: boolean, cobrado = 40_000, estimado: number | null = 18_450,
  /** Cierre de caja de la factura cobrada (ISO). `null` = todavía sin cierre. */
  cierre: string | null = null,
  /** `false` = sin mesas abiertas (como justo después de cerrar caja). */
  conMesas = true,
): SnapshotEnVivo {
  const comp = jornadasComparables(HOY)
  const filas: FilaComparable[] = comp.flatMap(f => [
    { jornada: f, instante: Date.parse(`${f}T13:00:00-06:00`), neta: 32_000 },
    { jornada: f, instante: Date.parse(`${f}T20:00:00-06:00`), neta: 88_000 },
  ])
  const base = armarSnapshot({
    local: 'santa-teresa', fecha: HOY, tickets: cobrado > 0 ? [{ ...TICKET, fecha_cierra: cierre }] : [],
    lineas: [{ ticket_id: 'h1', codigo_producto: '1', nombre: 'ROLL', cantidad: 1, monto: cobrado, familia: 3, usuario_registra: null }],
    comparables: filas, ahora: MEDIA_TARDE, enServicio,
  })
  if (!enServicio) return base
  const detalle = conMesas
    ? detallarMesasAbiertas([mesa({ monto_estimado_crc: estimado })], { '026': 'SALONERO A' }, true, HOY)
    : []
  return {
    ...base,
    mesasAbiertas: detalle.length, paxAbierto: conMesas ? 2 : 0,
    abiertasPorSalonero: conMesas ? [{ salonero: 'SALONERO A', mesas: 1, pax: 2 }] : [],
    mesasDetalle: detalle,
    mesasJornadaAnterior: 0,
    abiertoEstimado: resumirAbiertoEstimado(detalle),
    frescura: { ultimoPollAt: '2026-11-11T15:29:30-06:00', minutos: 0, desactualizado: false, error: null },
    tiempoAbiertaConfiable: true,
    provisional: { monto: 7_000, tickets: 1 },
  }
}

const textoDe = (testId: string) => screen.getByTestId(testId).textContent ?? ''

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(MEDIA_TARDE)
  h.pedidas = []
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('En vivo · Fase A, en servicio a media tarde', () => {
  beforeEach(() => { h.snap = snapshot(true) })

  it('A-01: no hay ninguna cifra llamada proyección; se dice que todavía no la hay', async () => {
    render(<VentasEnVivo />)
    await screen.findByTestId('kpi-cobrado')
    expect(textoDe('kpi-sin-proyeccion')).toContain('Todavía no hay proyección de cierre')
    expect(textoDe('kpi-sin-proyeccion')).not.toMatch(/₡|\d/)
    // Ningún otro lugar de la pantalla dice «proyección» con un monto, y menos el cobrado.
    const todo = document.body.textContent ?? ''
    expect(todo.match(/proyecci[oó]n/gi) ?? []).toHaveLength(1)
    expect(todo).not.toContain('no es venta real')
  })

  it('A-03: tres renglones de plata, sin mezclar; la mesa abierta con estimado va a «Abierto ≈»', async () => {
    render(<VentasEnVivo />)
    await screen.findByTestId('kpi-cobrado')
    expect(textoDe('kpi-cobrado')).toContain(fi(40_000))
    expect(textoDe('kpi-cobrado')).not.toContain(fi(40_000 + 15_000))
    expect(textoDe('kpi-cobrado')).not.toContain(fi(40_000 + 7_000))
    expect(textoDe('kpi-en-curso')).toContain(fi(7_000))
    expect(textoDe('kpi-en-curso')).toContain('puede cambiar')
    // En NETO (18.450 ÷ 1,23), la misma base que Cobrado y En curso; dice que es sin IVA ni servicio.
    expect(textoDe('kpi-abierto')).toContain(`≈ ${fi(15_000)}`)
    expect(textoDe('kpi-abierto')).not.toContain(fi(18_450))
    expect(textoDe('kpi-abierto')).toContain('sin IVA ni servicio')
    expect(textoDe('kpi-abierto')).toContain('no es venta')
    // Ni la suma cobrado + en curso ni el texto contradictorio de antes.
    const todo = document.body.textContent ?? ''
    expect(todo).not.toContain('Vendido hasta ahora')
    expect(todo).not.toContain('el PoS no lo manda')
  })

  it('ronda 3: en servicio NO hay %, aunque haya cobrado y abierto', async () => {
    h.snap = snapshot(true, 40_000, 18_450, '2026-11-11T15:05:00-06:00', true)
    render(<VentasEnVivo />)
    await screen.findByTestId('comp-hoy')
    expect(textoDe('comp-hoy')).toContain('La comparación aparece después de cada cierre de caja')
    expect(textoDe('comp-hoy')).toContain(fi(40_000))
    expect(textoDe('comp-hoy')).toContain(fi(15_000))      // Abierto ≈ en neto
    expect(textoDe('panel-comparativa')).not.toMatch(/%/)
    expect(screen.queryByTestId('comp-semana-pasada')).toBeNull()
    expect(document.body.textContent).not.toContain('incluye lo abierto')
  })

  it('N7: el campo de jornada muestra la fecha del snapshot y «en vivo» es un sello', async () => {
    render(<VentasEnVivo />)
    await screen.findByTestId('kpi-cobrado')
    const input = document.querySelector<HTMLInputElement>('input[type="date"]')!
    expect(input.value).toBe(HOY)
    expect(textoDe('sello-en-vivo')).toContain('en vivo')
    // Borrar el campo no lo deja vacío: vuelve al vivo, con la fecha del snapshot.
    fireEvent.change(input, { target: { value: '' } })
    await waitFor(() => expect(input.value).toBe(HOY))
  })

  it('N6/N12: sin textos internos en pantalla', async () => {
    render(<VentasEnVivo />)
    await screen.findByTestId('kpi-cobrado')
    const todo = document.body.textContent ?? ''
    for (const interno of ['§3.F', 'getDayStats', 'DiaData', 'ventasUtils', 'pos_ndf', 'cajero_login',
                           'fecha_cierra', 'CAJAS_POR_LOGIN', '«Hoy»', 'cuentas en R']) {
      expect(todo, interno).not.toContain(interno)
    }
  })
})

describe('Ronda 3 · el % aparece después de un cierre de caja', () => {
  it('cerró la caja a las 15:05 y no quedan mesas: % de Cobrado contra las comparables cortadas a las 15:05', async () => {
    h.snap = snapshot(true, 40_000, null, '2026-11-11T15:05:00-06:00', false)
    render(<VentasEnVivo />)
    await screen.findByTestId('comp-semana-pasada')
    const fila = textoDe('comp-semana-pasada')
    expect(fila).toContain('hasta las 15:05')
    expect(fila).toContain(fi(32_000))                    // solo el almuerzo (13:00), no el cierre
    expect(fila).toContain('▲ 25.0%')                     // (40.000 − 32.000) / 32.000: solo Cobrado
    expect(textoDe('comp-hoy')).toContain('hasta el cierre de caja de las 15:05')
    expect(textoDe('comp-cierre')).toContain(fi(120_000))
  })

  it('sin cierre de caja todavía (y sin mesas): sigue sin %', async () => {
    h.snap = snapshot(true, 40_000, null, null, false)
    render(<VentasEnVivo />)
    await screen.findByTestId('comp-hoy')
    expect(textoDe('panel-comparativa')).not.toMatch(/%/)
  })

  it('sin ventas: «Todavía sin ventas para comparar» y ningún %', async () => {
    h.snap = snapshot(true, 0, null, null, false)
    render(<VentasEnVivo />)
    await screen.findByTestId('comp-hoy')
    expect(textoDe('comp-hoy')).toContain('Todavía sin ventas para comparar')
    expect(textoDe('panel-comparativa')).not.toMatch(/%/)
  })

  it('el sello dice la hora CR del snapshot además de «hace N s»', async () => {
    h.snap = snapshot(true)
    render(<VentasEnVivo />)
    await screen.findByTestId('kpi-cobrado')
    expect(document.body.textContent).toContain('a las 15:30 CR')
  })
})

describe('Lo que vio el dueño a las 12:07 (en servicio, mesas abiertas, cobrado 0)', () => {
  it('PoS al día y sin cierre de caja: explica el cierre, no culpa al agente', async () => {
    h.snap = snapshot(true, 0)
    render(<VentasEnVivo />)
    await screen.findByTestId('aviso-sin-ventas')
    expect(textoDe('aviso-sin-ventas')).toContain('Lo cobrado aparece en cada cierre de caja (el primero, ~16:00)')
    expect(textoDe('aviso-sin-ventas')).toContain('mirá lo abierto')
    expect(document.body.textContent).not.toContain('agente del PoS esté corriendo')
  })

  it('latido del PoS viejo: ahí sí el aviso del agente', async () => {
    const s = snapshot(true, 0)
    h.snap = { ...s, frescura: { ultimoPollAt: '2026-11-11T15:00:00-06:00', minutos: 30, desactualizado: true, error: null } }
    render(<VentasEnVivo />)
    await screen.findByTestId('aviso-sin-ventas')
    expect(textoDe('aviso-sin-ventas')).toContain('Revisá que el agente del PoS esté corriendo')
    expect(textoDe('aviso-sin-ventas')).not.toContain('Lo cobrado aparece')
  })

  it('el panel de mesas dice que entran solo en «Abierto ≈»', async () => {
    h.snap = snapshot(true, 0)
    render(<VentasEnVivo />)
    await screen.findByTestId('kpi-abierto')
    expect(document.body.textContent).toContain('todavía sin cobrar: entran solo en «Abierto ≈»')
    expect(document.body.textContent).not.toContain('entran en las cifras de abajo')
  })

  it('«En curso» no se muestra sin cuentas R; con R, sí', async () => {
    h.snap = { ...snapshot(true), provisional: { monto: 0, tickets: 0 } }
    const { unmount } = render(<VentasEnVivo />)
    await screen.findByTestId('kpi-cobrado')
    expect(screen.queryByTestId('kpi-en-curso')).toBeNull()
    unmount()
    h.snap = snapshot(true)   // provisional 7.000 en 1 cuenta
    render(<VentasEnVivo />)
    await screen.findByTestId('kpi-en-curso')
    expect(textoDe('kpi-en-curso')).toContain(fi(7_000))
  })
})

describe('En vivo · Fase A, mirando una jornada cerrada', () => {
  beforeEach(() => { h.snap = snapshot(false) })

  it('la comparativa es de jornada completa y la fecha sigue a la vista', async () => {
    render(<VentasEnVivo />)
    await screen.findByTestId('comp-semana-pasada')
    expect(textoDe('comp-semana-pasada')).toContain(fi(120_000))
    expect(textoDe('comp-semana-pasada')).not.toContain('hasta las')
    expect(screen.queryByTestId('comp-cierre')).toBeNull()
    expect(screen.queryByTestId('sello-en-vivo')).toBeNull()
    expect(document.querySelector<HTMLInputElement>('input[type="date"]')!.value).toBe(HOY)
  })
})
