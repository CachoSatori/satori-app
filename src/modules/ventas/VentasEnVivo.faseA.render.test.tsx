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
import { abrirSeccion } from './barraVentas.testutil'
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
  /** Fase B: una cuenta cobrada con la caja abierta (R, 7.000, 14:10 CR). Solo en servicio. */
  conR = true,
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
    provisionales: enServicio && conR ? [{ ...TICKET, id: 'r1', numero_factura: 'r1', estado: 'R', fecha_registra: '2026-11-11T14:10:00-06:00' }] : [],
    lineasProvisionales: [{ ticket_id: 'r1', codigo_producto: '1', nombre: 'ROLL', cantidad: 1, monto: 7_000, familia: 3, usuario_registra: null }],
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
    await abrirSeccion('Canales y caja')
    expect(textoDe('kpi-sin-proyeccion')).toContain('Todavía no hay proyección de cierre')
    expect(textoDe('kpi-sin-proyeccion')).not.toMatch(/₡|\d/)
    // Ningún otro lugar de la pantalla dice «proyección» con un monto, y menos el cobrado.
    const todo = document.body.textContent ?? ''
    expect(todo.match(/proyecci[oó]n/gi) ?? []).toHaveLength(1)
    expect(todo).not.toContain('no es venta real')
  })

  it('A-03 + Fase B: «Cobrado» = oficial + caja abierta; la mesa abierta con estimado va solo a «Abierto ≈»', async () => {
    render(<VentasEnVivo />)
    await screen.findByTestId('kpi-cobrado')
    // Fase B: la R (7.000) ya está en «Cobrado»; el estimado de la mesa (15.000) nunca.
    expect(textoDe('kpi-cobrado')).toContain(fi(40_000 + 7_000))
    expect(textoDe('kpi-cobrado')).not.toContain(fi(40_000 + 7_000 + 15_000))
    expect(textoDe('kpi-cobrado')).not.toContain(fi(40_000 + 15_000))
    expect(screen.queryByTestId('kpi-en-curso')).toBeNull()
    // En NETO (18.450 ÷ 1,23), la misma base que Cobrado y En curso; dice que es sin IVA ni servicio.
    expect(textoDe('kpi-abierto')).toContain(`≈ ${fi(15_000)}`)
    expect(textoDe('kpi-abierto')).not.toContain(fi(18_450))
    expect(textoDe('kpi-abierto')).toContain('no es venta')
    fireEvent.click(screen.getByRole('button', { name: 'Cómo se calcula' }))
    expect(textoDe('kpi-abierto')).toContain('sin IVA ni servicio')
    expect(textoDe('kpi-abierto')).toContain('no es venta')
    // Ni la suma cobrado + en curso ni el texto contradictorio de antes.
    const todo = document.body.textContent ?? ''
    expect(todo).not.toContain('Vendido hasta ahora')
    expect(todo).not.toContain('el PoS no lo manda')
  })

  it('Fase B: con la lectura del PoS vieja, en servicio NO hay %', async () => {
    const s0 = snapshot(true)
    h.snap = { ...s0, frescura: { ultimoPollAt: '2026-11-11T15:20:00-06:00', minutos: 10, desactualizado: true, error: null } }
    render(<VentasEnVivo />)
    await screen.findByTestId('comp-hoy')
    expect(textoDe('comp-hoy')).toContain('Sin comparación mientras la lectura del PoS esté vieja')
    expect(textoDe('comp-hoy')).toContain(fi(47_000))
    expect(textoDe('comp-hoy')).toContain(fi(15_000))      // Abierto ≈ en neto, a la vista y aparte
    expect(textoDe('panel-comparativa')).not.toMatch(/%/)
    expect(screen.queryByTestId('comp-semana-pasada')).toBeNull()
  })

  it('Fase B r2: SIN dato de frescura del PoS, en servicio NO hay % (no se afirma que esté al día)', async () => {
    const s0 = snapshot(true)
    h.snap = { ...s0, frescura: undefined }
    render(<VentasEnVivo />)
    await screen.findByTestId('comp-hoy')
    expect(textoDe('comp-hoy')).toContain('Sin comparación mientras la lectura del PoS esté vieja')
    expect(textoDe('panel-comparativa')).not.toMatch(/%/)
    expect(screen.queryByTestId('comp-semana-pasada')).toBeNull()
  })

  it('N7: el campo de jornada muestra la fecha del snapshot y «en vivo» es un sello', async () => {
    render(<VentasEnVivo />)
    await screen.findByTestId('kpi-cobrado')
    const input = document.querySelector<HTMLInputElement>('input[type="date"]')!
    expect(input.value).toBe(HOY)
    expect(document.querySelector('.vt-rango-txt strong')!.textContent).toBe('Hoy · mié 11 nov')
    expect(document.querySelector('[data-bloque="ahora"] .est-pildora')!.textContent).toContain('en servicio')
    // Borrar el campo no lo deja vacío: vuelve al vivo, con la fecha del snapshot.
    fireEvent.change(input, { target: { value: '' } })
    await waitFor(() => expect(input.value).toBe(HOY))
  })

  it('N6/N12: sin textos internos en pantalla', async () => {
    render(<VentasEnVivo />)
    await screen.findByTestId('kpi-cobrado')
    for (const s of ['Por turno', 'Ritmo por hora', 'Saloneros', 'Qué se vendió hoy', 'Canales y caja', 'Calidad del pax']) await abrirSeccion(s)
    const todo = document.body.textContent ?? ''
    for (const interno of ['§3.F', 'getDayStats', 'DiaData', 'ventasUtils', 'pos_ndf', 'cajero_login',
                           'fecha_cierra', 'CAJAS_POR_LOGIN', '«Hoy»', 'cuentas en R']) {
      expect(todo, interno).not.toContain(interno)
    }
  })
})

describe('Fase B · el % en servicio, cortado a la hora actual', () => {
  it('sin cierre de caja y con mesas abiertas: % de «Cobrado» (C + R) contra las comparables a las 15:30', async () => {
    h.snap = snapshot(true, 40_000, 18_450, null, true)
    render(<VentasEnVivo />)
    await screen.findByTestId('comp-semana-pasada')
    const fila = textoDe('comp-semana-pasada')
    expect(fila).toContain('hasta las 15:30')
    expect(fila).toContain(fi(32_000))                    // solo el almuerzo (13:00), no el cierre
    expect(fila).toContain('▲ 46.9%')                     // (47.000 − 32.000) / 32.000: C + R, sin Abierto ≈
    expect(textoDe('comp-hoy')).toContain('hasta las 15:30')
    expect(textoDe('comp-rotulo')).toContain('Incluye 1 cuenta cobrada con la caja todavía abierta')
    expect(textoDe('comp-cierre')).toContain(fi(120_000))
  })

  it('sin ventas: «Todavía sin ventas para comparar» y ningún %', async () => {
    h.snap = snapshot(true, 0, null, null, false, false)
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
  it('PoS al día y nada cobrado: dice que cada cuenta aparece ~2 min después del cobro, no culpa al agente', async () => {
    h.snap = snapshot(true, 0, 18_450, null, true, false)
    render(<VentasEnVivo />)
    await screen.findByTestId('aviso-sin-ventas')
    expect(textoDe('aviso-sin-ventas')).toContain('unos 2 minutos después de cobrarse')
    expect(textoDe('aviso-sin-ventas')).toContain('mirá lo abierto')
    expect(textoDe('aviso-sin-ventas')).not.toContain('cierre de caja')
    expect(document.body.textContent).not.toContain('agente del PoS esté corriendo')
  })

  it('latido del PoS viejo: ahí sí el aviso del agente', async () => {
    const s = snapshot(true, 0, 18_450, null, true, false)
    h.snap = { ...s, frescura: { ultimoPollAt: '2026-11-11T15:00:00-06:00', minutos: 30, desactualizado: true, error: null } }
    render(<VentasEnVivo />)
    await screen.findByTestId('aviso-sin-ventas')
    expect(textoDe('aviso-sin-ventas')).toContain('Revisá que el agente del PoS esté corriendo')
    expect(textoDe('aviso-sin-ventas')).not.toContain('2 minutos')
  })

  it('el panel de mesas dice que entran solo en «Abierto ≈»', async () => {
    h.snap = snapshot(true, 0)
    render(<VentasEnVivo />)
    await screen.findByTestId('kpi-abierto')
    expect(document.body.textContent).toContain('todavía sin cobrar: entran solo en «Abierto ≈»')
    expect(document.body.textContent).not.toContain('entran en las cifras de abajo')
  })

  it('Fase B: el rótulo de caja abierta solo con cuentas R; sin R, «Cobrado» es la oficial sin rótulo', async () => {
    h.snap = snapshot(true, 40_000, 18_450, null, true, false)
    const { unmount } = render(<VentasEnVivo />)
    await screen.findByTestId('kpi-cobrado')
    expect(screen.queryByTestId('rotulo-caja-abierta')).toBeNull()
    expect(textoDe('kpi-cobrado')).toContain(fi(40_000))
    unmount()
    h.snap = snapshot(true)   // 1 R de 7.000
    render(<VentasEnVivo />)
    await screen.findByTestId('rotulo-caja-abierta')
    expect(textoDe('rotulo-caja-abierta')).toContain('Tené en cuenta que alguna puede anularse')
    fireEvent.click(screen.getByRole('button', { name: 'Cómo se calcula' }))
    expect(textoDe('kpi-cobrado')).toContain(`venta oficial ${fi(40_000)} + ${fi(7_000)} con la caja abierta`)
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
    expect(document.querySelector('[data-bloque="ahora"] .est-pildora')!.textContent).toBe('servicio cerrado')
    expect(document.querySelector<HTMLInputElement>('input[type="date"]')!.value).toBe(HOY)
  })
})

describe('Fase B · jornada cerrada con una cuenta que quedó en R (huérfana)', () => {
  it('«Cobrado» es solo la oficial, sin rótulo, y se avisa la huérfana', async () => {
    h.snap = armarSnapshot({
      local: 'santa-teresa', fecha: HOY, tickets: [TICKET],
      lineas: [{ ticket_id: 'h1', codigo_producto: '1', nombre: 'ROLL', cantidad: 1, monto: 40_000, familia: 3, usuario_registra: null }],
      comparables: [], ahora: MEDIA_TARDE, enServicio: false,
      provisionales: [{ ...TICKET, id: 'r9', numero_factura: 'r9', estado: 'R', fecha_registra: '2026-11-11T21:00:00-06:00' }],
      lineasProvisionales: [{ ticket_id: 'r9', codigo_producto: '1', nombre: 'ROLL', cantidad: 1, monto: 9_000, familia: 3, usuario_registra: null }],
    })
    render(<VentasEnVivo />)
    await screen.findByTestId('aviso-huerfanas')
    expect(textoDe('aviso-huerfanas')).toContain('1 cuenta quedó cobrada sin cierre de caja')
    expect(textoDe('kpi-cobrado')).toContain(fi(40_000))
    expect(textoDe('kpi-cobrado')).not.toContain(fi(49_000))
    expect(screen.queryByTestId('rotulo-caja-abierta')).toBeNull()
  })
})
