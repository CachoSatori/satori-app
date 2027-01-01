// @vitest-environment happy-dom
// Incidente 27/28-nov: Caja calcula el día pendiente POR LOCAL y lo pasa al Cierre y a la Caja Diaria; «Cerrar el turno
// ahora» del Cierre lleva a la Caja Diaria al cierre del turno, y «Volver al <día>» de la apertura lleva al Cierre de
// ese día. Solo navegación. Las pantallas hijas son dobles que muestran lo que reciben. Datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { conRelojCR } from '../../test/relojCR.testutil'

const s = vi.hoisted(() => ({
  role: 'manager',
  sessions: [] as unknown[],
  movements: [] as unknown[],
  cierres: [] as unknown[],
  // (#390) Lecturas de cierres controlables: cada llamada pide la siguiente respuesta de la cola (o la lista fija).
  colaCierres: [] as Array<() => Promise<unknown[]>>,
  falla: false,
  colaOpen: [] as Array<() => Promise<unknown>>,
  rt: null as null | (() => void),
}))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: s.role, full_name: 'Prueba' } }) }))
vi.mock('../../shared/hooks/useRealtimeRefetch', () => ({ useRealtimeRefetch: (_c: string, _t: string[], cb: () => void) => { s.rt = cb } }))
vi.mock('../../shared/api/cash', () => ({
  getOpenCashSession: async () => { if (s.falla) throw new Error('sin conexión'); const f = s.colaOpen.shift(); return f ? f() : null },
  getCashSessions: async () => s.sessions,
  getAllCashMovements: async () => s.movements,
  getSuppliers: async () => [],
  getSupplierCredits: async () => [],
  getCreditApplications: async () => [],
  getCierresDia: () => (s.colaCierres.shift() ?? (async () => s.cierres))(),
}))
vi.mock('../../shared/api/jornadasConVentas', () => ({ getJornadasConVentas: async () => [] }))
vi.mock('./useReemplazosAparato', () => ({ useMovimientosSinReemplazados: (m: unknown[]) => ({ cuenta: m, abiertos: [], estados: {} }) }))
vi.mock('./CashTurno', () => ({
  default: (p: { diaPendiente?: string | null; irAlCierre?: boolean; pendienteCargando?: boolean; onIrACierre?: (f: string) => void; onSessionClose: () => void }) => (
    <div>
      <p>pantalla turno · pendiente={String(p.diaPendiente)} · irAlCierre={String(!!p.irAlCierre)} · cargando={String(!!p.pendienteCargando)}</p>
      <button onClick={() => p.onIrACierre?.('2026-11-27')}>volver al pendiente</button>
      <button onClick={() => p.onSessionClose()}>cerrar el turno</button>
    </div>
  ),
}))
vi.mock('./CashCierre', () => ({
  default: (p: { diaPendiente?: string | null; fechaInicial?: string; estadoPendiente?: string; openSession?: { id: string } | null; onIrACerrarTurno?: () => void; ayerSinCaja?: string | null; onIrACajaDiaria?: () => void; onRefresh: () => void; onFechaCambia?: (f: string) => void; onTrabajo?: () => void }) => (
    <div>
      <p>pantalla cierre · pendiente={String(p.diaPendiente)} · inicial={String(p.fechaInicial)} · estado={String(p.estadoPendiente)} · turno={String(p.openSession?.id ?? null)}</p>
      <button onClick={() => p.onFechaCambia?.('2026-11-27')}>trabajar en el 27</button>
      <button onClick={p.onTrabajo}>tocar un campo</button>
      <button onClick={p.onIrACerrarTurno}>cerrar turno ahora</button>
      <p>ayerSinCaja={String(p.ayerSinCaja)}</p>
      <button onClick={p.onIrACajaDiaria}>ir a caja diaria</button>
      <button onClick={p.onRefresh}>refrescar</button>
      <button onClick={() => p.onFechaCambia?.('2026-11-28')}>trabajar en el 28</button>
    </div>
  ),
}))
vi.mock('./CashMovimientos', () => ({ default: () => <p>pantalla movimientos</p> }))
vi.mock('./CashProveedores', () => ({ default: () => <p>pantalla proveedores</p> }))
vi.mock('./CashPendientes',  () => ({ default: () => <p>pantalla pendientes</p> }))
vi.mock('./CashResumen',     () => ({ default: () => <p>pantalla resumen</p> }))

import CashModule from './CashModule'

const mov = (id: string, session_id: string, location_id: string) => ({
  id, session_id, location_id, movement_type: 'egreso_operativo', amount_crc: 15_000, amount_usd: 0, currency: 'CRC',
  method: 'Efectivo', caja_origen: 'Caja Proveedores', status: 'aprobado', created_at: '2026-11-27T20:00:00Z',
})
const montar = (url = '/caja?vista=cierre') => render(<MemoryRouter initialEntries={[url]}><CashModule /></MemoryRouter>)

beforeEach(() => {
  cleanup(); s.role = 'manager'
  s.sessions = [{ id: 's27', session_date: '2026-11-27', status: 'closed', cajero_name: 'C', location_id: 'santa-teresa' }]
  s.movements = [mov('m1', 's27', 'santa-teresa')]
  s.cierres = []
  s.colaCierres = []
  s.falla = false
  s.colaOpen = []
  s.rt = null
})

/** Una lectura de cierres que queda en vuelo hasta `soltar`. */
function enVuelo() {
  let soltar: (v: unknown[]) => void = () => {}
  const p = new Promise<unknown[]>(r => { soltar = r })
  return { leer: () => p, soltar: (v: unknown[]) => soltar(v) }
}
const completo27 = { session_date: '2026-11-27', tipo: 'completo', location_id: 'santa-teresa' }

describe('Caja · día pendiente y navegación (00:30 CR del 28-nov)', () => {
  conRelojCR({ iso: '2026-11-28T06:30:00Z', hoy: '2026-11-28' })

  it('el 27 de Santa Teresa sin cierre → el Cierre recibe pendiente 2026-11-27', async () => {
    montar()
    expect(await screen.findByText(/pendiente=2026-11-27/)).toBeTruthy()
  })

  it('el pendiente de otro local no se ve en Santa Teresa', async () => {
    s.sessions = [{ id: 'n27', session_date: '2026-11-27', status: 'closed', cajero_name: 'C', location_id: 'nosara' }]
    s.movements = [mov('m1', 'n27', 'nosara')]
    montar()
    await waitFor(() => expect(screen.getByText(/pantalla cierre/).textContent).toContain('pendiente=null'))
  })

  it('(#730) ayer sin caja → el Cierre lo sabe, y «Ir a Caja Diaria» NO lleva a la sección de cerrar', async () => {
    s.sessions = [{ id: 's28', session_date: '2026-11-28', status: 'open', cajero_name: 'C', location_id: 'santa-teresa' }]
    s.movements = []
    montar()
    expect(await screen.findByText('ayerSinCaja=2026-11-27')).toBeTruthy()
    fireEvent.click(screen.getByText('ir a caja diaria'))
    expect(await screen.findByText(/pantalla turno .* irAlCierre=false/)).toBeTruthy()
  })

  it('(#730) con la caja de ayer ya abierta o cerrada, no', async () => {
    montar()
    expect(await screen.findByText('ayerSinCaja=null')).toBeTruthy()
  })

  it('«Cerrar el turno ahora» abre la Caja Diaria en el cierre del turno', async () => {
    montar()
    fireEvent.click(await screen.findByText('cerrar turno ahora'))
    expect(await screen.findByText(/pantalla turno .* irAlCierre=true/)).toBeTruthy()
  })

  it('el cajero también recibe el pendiente (aviso de apertura) y «Volver» lleva al Cierre de ese día', async () => {
    s.role = 'cajero'
    montar('/caja')
    expect(await screen.findByText(/pantalla turno · pendiente=2026-11-27/)).toBeTruthy()
    // El cajero no ve la alerta de días sin cierre (solo gerencia).
    expect(screen.queryByText(/sin cierre completo/)).toBeNull()
  })

  it('«Volver al pendiente» desde la apertura abre el Cierre del día con esa fecha', async () => {
    montar('/caja')
    fireEvent.click(await screen.findByText('volver al pendiente'))
    expect(await screen.findByText(/pantalla cierre .* inicial=2026-11-27/)).toBeTruthy()
  })

  it('(#390 I1) mientras cargan los cierres: el Cierre recibe «cargando» (sin fecha) y la apertura espera', async () => {
    const lectura = enVuelo()
    s.colaCierres = [lectura.leer]
    montar()
    expect(await screen.findByText(/estado=cargando/)).toBeTruthy()
    expect(screen.getByText(/pantalla cierre/).textContent).toContain('pendiente=undefined')
    expect(screen.queryByText(/sin cierre completo/)).toBeNull()   // la alerta no sale con la lista vacía
    lectura.soltar([])
    expect(await screen.findByText(/estado=listo/)).toBeTruthy()
    expect(screen.getByText(/pantalla cierre/).textContent).toContain('pendiente=2026-11-27')
  })

  it('(#390 I1) dos cargas en paralelo: la vieja que llega tarde no pisa la nueva', async () => {
    const vieja = enVuelo(), nueva = enVuelo()
    s.colaCierres = [vieja.leer, nueva.leer]
    montar()
    fireEvent.click(await screen.findByText('refrescar'))   // 2.ª carga mientras la 1.ª sigue en vuelo
    await waitFor(() => expect(s.colaCierres.length).toBe(0))
    nueva.soltar([completo27])   // la nueva: el 27 ya tiene completo
    await waitFor(() => expect(screen.getByText(/pantalla cierre/).textContent).toContain('pendiente=null'))
    vieja.soltar([])             // la vieja, sin cierres, llega última
    await new Promise(r => setTimeout(r, 30))
    expect(screen.getByText(/pantalla cierre/).textContent).toContain('pendiente=null · inicial')
    expect(screen.getByText(/pantalla cierre/).textContent).toContain('estado=listo')
  })

  it('(#390 I3) si getCierresDia falla: pendiente null (desconocido) y estado error, nunca «lista vacía»', async () => {
    s.colaCierres = [async () => { throw new Error('red') }]
    montar()
    expect(await screen.findByText(/estado=error/)).toBeTruthy()
    // Con lista vacía el 27 (plata movida, sin cierre) saldría pendiente; desconocido = null.
    expect(screen.getByText(/pantalla cierre/).textContent).toContain('pendiente=null')
    fireEvent.click(screen.getByText('Caja Diaria'))   // la apertura no avisa ni espera: el día de apertura sigue fijo en hoy
    expect(await screen.findByText(/pantalla turno · pendiente=null .* cargando=false/)).toBeTruthy()
  })

  it('(#390 I2) offline (falla la carga entera): estado error, no «cargando» para siempre', async () => {
    s.falla = true
    montar()
    expect(await screen.findByText(/estado=error/)).toBeTruthy()
  })

  it('(pedido del dueño) la fecha de trabajo sigue tras el refresco que desmonta la pestaña', async () => {
    s.cierres = []
    montar()
    fireEvent.click(await screen.findByText('trabajar en el 28'))
    fireEvent.click(screen.getByText('refrescar'))           // loadAll normal: el spinner desmonta el Cierre
    await waitFor(() => expect(screen.getByText(/pantalla cierre/).textContent).toContain('inicial=2026-11-28'))
  })

  it('(pedido del dueño) «Cerrar el turno ahora» → cerrar el turno → vuelve al Cierre en la MISMA fecha', async () => {
    montar('/caja?vista=cierre&fecha=2026-11-27&local=santa-teresa')
    expect(await screen.findByText(/inicial=2026-11-27/)).toBeTruthy()
    fireEvent.click(screen.getByText('cerrar turno ahora'))
    fireEvent.click(await screen.findByText('cerrar el turno'))
    expect(await screen.findByText(/pantalla cierre .* inicial=2026-11-27/)).toBeTruthy()
  })

  it('(pedido del dueño) la fecha guardada es por local: la de otro local no se usa', async () => {
    montar('/caja?vista=cierre&fecha=2026-11-26&local=nosara')
    await waitFor(() => expect(screen.getByText(/pantalla cierre/).textContent).toContain('inicial=undefined'))
  })

  it('(#390 r2 I1) una fecha guardada ya CERRADA no le gana al pendiente (26 completo, 27 pendiente → 27)', async () => {
    s.cierres = [{ session_date: '2026-11-26', tipo: 'completo', location_id: 'santa-teresa' }]
    montar('/caja?vista=cierre&fecha=2026-11-26&local=santa-teresa')
    await waitFor(() => expect(screen.getByText(/pantalla cierre/).textContent).toContain('estado=listo'))
    const t = screen.getByText(/pantalla cierre/).textContent
    expect(t).toContain('pendiente=2026-11-27')
    expect(t).toContain('inicial=undefined')   // → el Cierre abre en el pendiente, no en el 26
  })

  it('(#390 r2 I1) una fecha guardada ya cerrada sin pendiente → tampoco manda (abre en hoy)', async () => {
    s.cierres = [completo27]
    montar('/caja?vista=cierre&fecha=2026-11-27&local=santa-teresa')
    await waitFor(() => expect(screen.getByText(/pantalla cierre/).textContent).toContain('pendiente=null'))
    expect(screen.getByText(/pantalla cierre/).textContent).toContain('inicial=undefined')
  })

  it('(#390 r2 I1) la fecha trabajada en ESTA visita sigue aunque se cierre (sellar la Noche y refrescar)', async () => {
    montar()
    fireEvent.click(await screen.findByText('trabajar en el 27'))
    s.cierres = [completo27]                              // se selló la Noche del 27
    fireEvent.click(screen.getByText('refrescar'))
    await waitFor(() => expect(screen.getByText(/pantalla cierre/).textContent).toContain('pendiente=null'))
    expect(screen.getByText(/pantalla cierre/).textContent).toContain('inicial=2026-11-27')
  })

  it('(#390 r2 Menor 3) la carga vieja (turno abierto viejo) que llega última no pisa la nueva', async () => {
    let soltarVieja: (v: unknown) => void = () => {}
    s.colaOpen = [() => new Promise(r => { soltarVieja = r }), async () => null]
    montar()
    await waitFor(() => expect(s.rt).not.toBeNull())
    s.rt?.()   // tiempo real: carga silenciosa más nueva, sin turno abierto
    expect(await screen.findByText(/estado=listo .* turno=null/)).toBeTruthy()
    soltarVieja({ id: 'viejo', session_date: '2026-11-27', status: 'open' })
    await new Promise(r => setTimeout(r, 30))
    expect(screen.getByText(/pantalla cierre/).textContent).toContain('turno=null')
  })

  it('(#390 r4 I1) Caja abierta sin recargar: el reloj pasa al día siguiente, se vuelve a entrar → la fecha cerrada ya no manda', async () => {
    montar()
    fireEvent.click(await screen.findByText('trabajar en el 27'))
    s.cierres = [completo27]                                   // esa noche se cerró el 27
    vi.setSystemTime(new Date('2026-11-29T15:00:00Z'))         // 09:00 CR del 29, la tablet siguió en Caja
    fireEvent.click(screen.getByText('Movimientos'))
    fireEvent.click(screen.getByText('🔒 Cierre del día'))     // entrada nueva a la pestaña
    fireEvent.click(await screen.findByText('refrescar'))
    await waitFor(() => expect(screen.getByText(/pantalla cierre/).textContent).toContain('estado=listo'))
    expect(screen.getByText(/pantalla cierre/).textContent).toContain('inicial=undefined')   // → pendiente u hoy
  })

  it('(#390 r4 I1) en la misma entrada la marca vence a las 12 h aunque no se cambie de pestaña', async () => {
    montar()
    fireEvent.click(await screen.findByText('trabajar en el 27'))
    s.cierres = [completo27]
    vi.setSystemTime(new Date('2026-11-28T19:00:00Z'))         // 12 h 30 min después, sin tocar pestañas
    fireEvent.click(screen.getByText('refrescar'))
    await waitFor(() => expect(screen.getByText(/pantalla cierre/).textContent).toContain('pendiente=null'))
    expect(screen.getByText(/pantalla cierre/).textContent).toContain('inicial=undefined')
  })

  it('(#390 r4 I1) antes de las 12 h, una entrada nueva a la pestaña ya no usa la marca (el 27 cerrado no manda)', async () => {
    montar()
    fireEvent.click(await screen.findByText('trabajar en el 27'))
    s.cierres = [completo27]
    vi.setSystemTime(new Date('2026-11-28T10:00:00Z'))         // 3 h 30 min después
    fireEvent.click(screen.getByText('Movimientos'))
    fireEvent.click(screen.getByText('🔒 Cierre del día'))
    fireEvent.click(await screen.findByText('refrescar'))
    await waitFor(() => expect(screen.getByText(/pantalla cierre/).textContent).toContain('pendiente=null'))
    expect(screen.getByText(/pantalla cierre/).textContent).toContain('inicial=undefined')
  })

  it('(#390 r5) entra a las 12:00 por el Mediodía, deja la pestaña y sella la Noche a las 00:20 → sigue en el 27', async () => {
    vi.setSystemTime(new Date('2026-11-27T18:00:00Z'))         // 12:00 CR del 27
    s.movements = []; s.sessions = []                           // a esa hora no hay nada pendiente
    montar('/caja?vista=cierre&fecha=2026-11-27&local=santa-teresa')
    expect(await screen.findByText(/inicial=2026-11-27/)).toBeTruthy()
    fireEvent.click(screen.getByText('trabajar en el 27'))     // sella el Mediodía: la marca nace a las 12:00
    vi.setSystemTime(new Date('2026-11-28T06:20:00Z'))         // 00:20 CR del 28: 12 h 20 min después, misma pestaña
    fireEvent.click(screen.getByText('tocar un campo'))        // cuenta la Noche y toca «Confirmar»: renueva
    s.cierres = [completo27]                                    // la Noche del 27 quedó sellada
    fireEvent.click(screen.getByText('refrescar'))              // el refresco de después de sellar
    await waitFor(() => expect(screen.getByText(/pantalla cierre/).textContent).toContain('estado=listo'))
    expect(screen.getByText(/pantalla cierre/).textContent).toContain('inicial=2026-11-27')   // no salta al 28
  })

  it('(#390 r5) volver de la Caja Diaria renueva la marca: 12 h después de la entrada sigue en esa fecha', async () => {
    vi.setSystemTime(new Date('2026-11-27T18:00:00Z'))
    s.movements = []; s.sessions = []
    montar('/caja?vista=cierre&fecha=2026-11-27&local=santa-teresa')
    fireEvent.click(await screen.findByText('trabajar en el 27'))
    vi.setSystemTime(new Date('2026-11-28T06:20:00Z'))
    fireEvent.click(screen.getByText('cerrar turno ahora'))
    fireEvent.click(await screen.findByText('cerrar el turno'))   // vuelve al Cierre
    s.cierres = [completo27]
    fireEvent.click(await screen.findByText('refrescar'))
    await waitFor(() => expect(screen.getByText(/pantalla cierre/).textContent).toContain('estado=listo'))
    expect(screen.getByText(/pantalla cierre/).textContent).toContain('inicial=2026-11-27')
  })
})
