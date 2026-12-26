// @vitest-environment happy-dom
//
// La entrada de «Resumen» (rediseño de usabilidad, dic-2026): «Meta del mes» y «Hoy, en vivo», cada una por su lado, en
// todas las situaciones de la spec. La lectura de hoy se arma con el `armarSnapshot` real sobre facturas ficticias; lo
// único simulado es pedirla. Reloj de noche en CR: 20:40 del 17-nov = 02:40 UTC del 18.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useEffect } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import type { TicketNdfConId, LineaNdfRow } from '../../shared/api/posNdf'
import type { Meta } from '../../shared/types/ventas'
import type { SnapshotEnVivo } from './ventasEnVivoTypes'

const st = vi.hoisted(() => ({ role: 'owner', hoy: vi.fn(), rango: vi.fn(), locales: vi.fn() }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { role: st.role } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/posNdf', async orig => ({
  ...(await orig<typeof import('../../shared/api/posNdf')>()),
  getPromPaxAgregado: vi.fn(async () => []), getSaloneroNombres: vi.fn(async () => ({})),
}))
vi.mock('./ventasEnVivoDatos', async orig => ({ ...(await orig<typeof import('./ventasEnVivoDatos')>()), getSnapshotEnVivo: st.hoy }))
vi.mock('./resumenV2Datos', () => ({
  // El período de la barra no llega nunca: la entrada no lo espera.
  cargarLecturaResumen: vi.fn(() => new Promise(() => {})),
  cargarLecturaRango: st.rango,
  getLocalesVentas: st.locales,
}))

import VentasResumen from './VentasResumen'
import { armarSnapshot, frescuraDe } from './ventasEnVivoDatos'
import { armarLectura } from './resumenV2'
import { datos, l, t } from './resumenV2.fixture'

const fx = datos('2026-09-01', 78)
const NOCHE = new Date('2026-11-18T02:40:00Z')
const metas = { restaurante: { '2026-11': 5_000_000 }, margen: {}, global: {}, salMetas: {} } as unknown as Meta

const factura = (id: string, instante: string, monto: number, estado = 'C') => ({
  tk: { ...t({ id, fecha_registra: instante, estado: estado as 'C', fecha_cierra: null }), local: 'santa-teresa' } as unknown as TicketNdfConId,
  ln: l(id, monto) as LineaNdfRow,
})
interface Opciones { ventas?: number[]; cajaAbierta?: number[]; mesas?: number; poll?: string | null; error?: string | null; fecha?: string; local?: string }
/** El snapshot de la jornada: el martes pasado llevaba ₡100.000 a esta hora y cerró en ₡160.000. */
function snapshot(o: Opciones = {}): SnapshotEnVivo {
  const ahora = new Date(), fecha = o.fecha ?? '2026-11-17'
  const c = (o.ventas ?? [150_000]).map((m, i) => factura(`C${i}`, `${fecha}T18:0${i}:00-06:00`, m))
  const r = (o.cajaAbierta ?? []).map((m, i) => factura(`R${i}`, `${fecha}T20:0${i}:00-06:00`, m, 'R'))
  const s = armarSnapshot({
    local: (o.local ?? 'santa-teresa') as 'santa-teresa', fecha, ahora, enServicio: true, nombres: {},
    tickets: c.map(x => x.tk), lineas: c.map(x => x.ln), provisionales: r.map(x => x.tk), lineasProvisionales: r.map(x => x.ln),
    comparables: [
      { jornada: '2026-11-10', instante: Date.parse('2026-11-10T19:00:00-06:00'), neta: 100_000 },
      { jornada: '2026-11-10', instante: Date.parse('2026-11-10T21:30:00-06:00'), neta: 60_000 },
    ],
  })
  const poll = o.poll === undefined ? new Date(ahora.getTime() - 40_000).toISOString() : o.poll
  const mesas = o.mesas ?? 2
  return {
    ...s, mesasAbiertas: mesas, paxAbierto: mesas * 3,
    abiertoEstimado: { monto: mesas * 40_000, montoBruto: mesas * 49_200, mesasConTotal: mesas, mesasSinTotal: 0, deJornadaAnterior: 0 },
    frescura: frescuraDe({ ultimoPollAt: poll, error: o.error ?? null }, ahora),
  }
}

const ultima = { url: '' }
function Url() { const u = useLocation(); useEffect(() => { ultima.url = u.pathname + u.search }, [u]); return null }
type Extra = Partial<Parameters<typeof VentasResumen>[0] & object>
const abrir = (q = 'tab=resumen', extra: Extra = {}) =>
  render(<MemoryRouter initialEntries={[`/ventas?${q}`]}><VentasResumen metas={metas} {...extra} /><Url /></MemoryRouter>)
const tarjetaMeta = () => screen.getByRole('region', { name: 'Meta de noviembre' })
const tarjetaHoy = () => screen.getByRole('region', { name: 'Hoy, en vivo' })
const nunca = () => new Promise<never>(() => {})
const verPantalla = (estado: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: estado })
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOCHE)
  st.role = 'owner'
  st.hoy.mockReset().mockImplementation(async () => snapshot())
  st.rango.mockReset().mockImplementation(async () => armarLectura(fx.tickets, fx.lineas, {}))
  st.locales.mockReset().mockResolvedValue([{ id: 'santa-teresa', nombre: 'Local A' }, { id: 'nosara', nombre: 'Local B' }])
})
afterEach(() => { cleanup(); vi.useRealTimers(); verPantalla('visible') })

describe('En servicio', () => {
  it('«Hoy»: cobrado, abierto, mesas, personas y la comparación a la misma hora; dice que no entra en la meta', async () => {
    abrir()
    await waitFor(() => expect(tarjetaHoy().textContent).toContain('₡150.000'))
    const h = tarjetaHoy().textContent!
    expect(h).toContain('≈ ₡80.000')
    expect(h).toContain('2 mesas · 6 personas')
    expect(h).toContain('▲ +50,0 % contra el martes pasado a esta hora')   // 150.000 contra 100.000, no contra el cierre de 160.000
    expect(h).toContain('No entra en la meta hasta que cierre el día.')
    expect(st.hoy).toHaveBeenCalledWith('santa-teresa')
    await waitFor(() => expect(tarjetaMeta().textContent).toContain('hasta ayer · lun 16'))
    // La meta suma del 1 al 16: hoy (17) no está.
    expect(tarjetaMeta().textContent).toContain('Vendido del 1 al 16')
    expect(st.rango).toHaveBeenCalledWith('santa-teresa', expect.objectContaining({ hasta: '2026-11-16' }))
  })

  it('las cuentas cobradas con la caja abierta suman a «Cobrado» y se avisa, como en «En vivo»', async () => {
    st.hoy.mockImplementation(async () => snapshot({ cajaAbierta: [30_000, 20_000] }))
    abrir()
    await waitFor(() => expect(tarjetaHoy().textContent).toContain('₡200.000'))
    expect(tarjetaHoy().textContent).toContain('2 con la caja abierta: alguna puede anularse')
  })

  it('«Ver En vivo» dice siempre qué local se está mirando, aunque no esté en la dirección', async () => {
    st.role = 'manager'
    st.locales.mockResolvedValue([{ id: 'nosara', nombre: 'Local B' }])
    st.hoy.mockImplementation(async () => snapshot({ local: 'nosara' }))
    abrir()
    await waitFor(() => expect(tarjetaHoy().textContent).toContain('₡150.000'))
    fireEvent.click(within(tarjetaHoy()).getByRole('button', { name: 'Ver En vivo' }))
    await waitFor(() => expect(ultima.url).toBe('/ventas?tab=envivo&local=nosara'))
  })

  it('una cuenta cerrada en ₡0 (cortesía) no es «no había ventas a esta hora»', async () => {
    st.hoy.mockImplementation(async () => snapshot({ ventas: [0], mesas: 0 }))
    abrir()
    await screen.findByText('Las cuentas cerradas hasta ahora suman ₡0.')
    expect(tarjetaHoy().textContent).not.toMatch(/no había ventas|Sin ventas/)
  })

  it('no dependen del período de la barra: con otro mes elegido dicen lo mismo', async () => {
    abrir('tab=resumen&p=mes&d=2026-10-05')
    await waitFor(() => expect(tarjetaMeta().textContent).toContain('Vendido del 1 al 16'))
    await waitFor(() => expect(tarjetaHoy().textContent).toContain('₡150.000'))
  })

  it('«Ver En vivo» abre esa pestaña y conserva el período y el local', async () => {
    abrir('tab=resumen&p=mes&d=2026-10-05&local=santa-teresa')
    await waitFor(() => expect(tarjetaHoy().textContent).toContain('₡150.000'))
    fireEvent.click(within(tarjetaHoy()).getByRole('button', { name: 'Ver En vivo' }))
    await waitFor(() => expect(ultima.url).toBe('/ventas?tab=envivo&p=mes&d=2026-10-05&local=santa-teresa'))
  })
})

describe('Cargando: cada tarjeta por su lado', () => {
  it('la meta se ve aunque hoy no llegue nunca', async () => {
    st.hoy.mockImplementation(nunca)
    abrir()
    await waitFor(() => expect(document.querySelector('[data-meta="vendido"]')).not.toBeNull())
    expect(tarjetaHoy().getAttribute('aria-busy')).toBe('true')
    expect(tarjetaHoy().textContent).not.toContain('₡')
  })
  it('hoy se ve aunque la meta (o las metas) no lleguen nunca', async () => {
    st.rango.mockImplementation(nunca)
    abrir()
    await waitFor(() => expect(tarjetaHoy().textContent).toContain('₡150.000'))
    expect(tarjetaMeta().getAttribute('aria-busy')).toBe('true')
    cleanup()
    abrir('tab=resumen', { metas: { restaurante: {} } as Meta, estadoMetas: 'cargando' })
    await waitFor(() => expect(tarjetaHoy().textContent).toContain('₡150.000'))
    expect(tarjetaMeta().textContent).not.toContain('No hay meta')
  })
})

describe('Antes de abrir', () => {
  it('«Sin ventas hoy», con la última lectura del PoS y cómo cerró el mismo día de la semana pasada', async () => {
    st.hoy.mockImplementation(async () => snapshot({ ventas: [], mesas: 0 }))
    abrir()
    await screen.findByText('Sin ventas hoy')
    const h = tarjetaHoy().textContent!
    expect(h).toContain('Última lectura del PoS: hace 40 s, está conectado.')
    expect(h).toContain('El martes pasado cerró en ₡160.000.')
    expect(h).not.toContain('₡0')
    expect(h).not.toMatch(/−\d/)
  })
  it('con mesas abiertas y nada cobrado, muestra las mesas', async () => {
    st.hoy.mockImplementation(async () => snapshot({ ventas: [], mesas: 1 }))
    abrir()
    await screen.findByText('Todavía no se cobró ninguna cuenta.')
    expect(tarjetaHoy().textContent).toContain('1 mesa · 3 personas')
  })
})

describe('PoS sin conexión', () => {
  it('dice hasta qué hora es lo cobrado, sin comparar ni mostrar mesas viejas', async () => {
    st.hoy.mockImplementation(async () => snapshot({ poll: '2026-11-18T02:02:00Z' }))
    abrir()
    await screen.findByText('PoS sin conexión')
    const h = tarjetaHoy().textContent!
    expect(h).toContain('Cobrado hasta las 20:02')
    expect(h).toContain('Sin lecturas del PoS hace 38 min.')
    expect(h).not.toContain('%')
    expect(h).not.toContain('mesas')
    await waitFor(() => expect(document.querySelector('[data-meta="vendido"]')).not.toBeNull())
  })
  it('sin nada cobrado no afirma que no hubo ventas ni muestra ₡0', async () => {
    st.hoy.mockImplementation(async () => snapshot({ ventas: [], mesas: 0, poll: '2026-11-17T20:00:00Z' }))
    abrir()
    await screen.findByText('PoS sin conexión')
    expect(tarjetaHoy().textContent).toContain('No se sabe si hubo ventas hoy.')
    expect(tarjetaHoy().textContent).not.toContain('₡')
  })
  it('sin latido en la lectura no se afirma que el PoS está al día', async () => {
    st.hoy.mockImplementation(async () => ({ ...snapshot(), frescura: undefined }))
    abrir()
    await screen.findByText('PoS sin conexión')
    expect(tarjetaHoy().textContent).not.toMatch(/en servicio|%/)
  })
  it('un lote que falló también es dato viejo, aunque el reloj sea de recién', async () => {
    st.hoy.mockImplementation(async () => snapshot({ error: 'lote rechazado' }))
    abrir()
    await screen.findByText('La última lectura del PoS falló.')
  })
})

describe('Sin meta', () => {
  it.each(['owner', 'manager'])('%s: aviso y «Cargar la meta», que abre Ajustes', async r => {
    st.role = r
    abrir('tab=resumen', { metas: { restaurante: {} } as Meta })
    await screen.findByText('No hay meta cargada para noviembre.')
    fireEvent.click(screen.getByRole('button', { name: 'Cargar la meta' }))
    await waitFor(() => expect(ultima.url).toBe('/ventas?tab=ajustes'))
  })
  it('contador: le dice quién la carga, sin botón', async () => {
    st.role = 'contador'
    abrir('tab=resumen', { metas: { restaurante: {} } as Meta })
    await screen.findByText(/La carga el dueño o el manager/)
    expect(screen.queryByRole('button', { name: 'Cargar la meta' })).toBeNull()
  })
})

describe('Error', () => {
  it('hoy: dice que no se pudo leer, sin ₡0 y sin tapar la meta; «Reintentar» vuelve a leer', async () => {
    st.hoy.mockRejectedValueOnce(new Error('sin red'))
    abrir()
    await screen.findByText('No se pudo leer lo de hoy.')
    expect(tarjetaHoy().textContent).not.toContain('₡')
    await waitFor(() => expect(document.querySelector('[data-meta="vendido"]')).not.toBeNull())
    fireEvent.click(within(tarjetaHoy()).getByRole('button', { name: 'Reintentar' }))
    await waitFor(() => expect(tarjetaHoy().textContent).toContain('₡150.000'))
  })
  it('meta: aviso con «Reintentar», y hoy se ve igual', async () => {
    st.rango.mockRejectedValueOnce(new Error('sin red'))
    abrir()
    await screen.findByText('No se pudo leer el PoS.')
    await waitFor(() => expect(tarjetaHoy().textContent).toContain('₡150.000'))
    fireEvent.click(within(tarjetaMeta()).getByRole('button', { name: 'Reintentar' }))
    await waitFor(() => expect(document.querySelector('[data-meta="vendido"]')).not.toBeNull())
  })
  it('si no se pudieron leer las metas no dice «no hay meta»: ofrece reintentar', async () => {
    const otra = vi.fn()
    abrir('tab=resumen', { metas: { restaurante: {} } as Meta, estadoMetas: 'error', onReintentarMetas: otra })
    await screen.findByText('No se pudo leer la meta.')
    expect(screen.queryByText(/No hay meta cargada/)).toBeNull()
    fireEvent.click(within(tarjetaMeta()).getByRole('button', { name: 'Reintentar' }))
    expect(otra).toHaveBeenCalledTimes(1)
  })
})

describe('Multi-local', () => {
  it('un local sin meta y sin PoS: lo dice en las dos tarjetas, y la meta no se lee', async () => {
    st.hoy.mockImplementation(async () => snapshot({ local: 'nosara', ventas: [], mesas: 0, poll: null }))
    abrir('tab=resumen&local=nosara')
    await screen.findByText('Este local todavía no tiene meta propia.')
    await screen.findByText('Local B todavía no tiene el PoS conectado.')
    expect(st.hoy).toHaveBeenCalledWith('nosara')
    expect(st.rango).not.toHaveBeenCalled()
  })
  it('manager de otro local: no se lee nada hasta saber cuál es el suyo', async () => {
    st.role = 'manager'
    let soltar: (l: unknown) => void = () => {}
    st.locales.mockImplementation(() => new Promise(r => { soltar = r }))
    abrir()
    await act(async () => { await Promise.resolve() })
    expect(st.hoy).not.toHaveBeenCalled()
    expect(st.rango).not.toHaveBeenCalled()
    await act(async () => { soltar([{ id: 'nosara', nombre: 'Local B' }]) })
    await waitFor(() => expect(st.hoy).toHaveBeenCalledWith('nosara'))
    expect(st.hoy.mock.calls.map(c => c[0])).not.toContain('santa-teresa')
  })
})

describe('El reloj', () => {
  it('refresca cada 60 s solo con la pantalla a la vista; al volver, enseguida', async () => {
    vi.useRealTimers()
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(NOCHE)
    abrir()
    await act(async () => { await vi.advanceTimersByTimeAsync(59_000) })
    expect(st.hoy).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
    expect(st.hoy).toHaveBeenCalledTimes(2)
    await act(async () => { verPantalla('hidden'); await vi.advanceTimersByTimeAsync(600_000) })
    expect(st.hoy).toHaveBeenCalledTimes(2)
    await act(async () => { verPantalla('visible'); await vi.advanceTimersByTimeAsync(10) })
    expect(st.hoy).toHaveBeenCalledTimes(3)
  })
  it('si un refresco falla, deja lo último y dice de qué hora es', async () => {
    vi.useRealTimers()
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(NOCHE)
    abrir()
    await act(async () => { await vi.advanceTimersByTimeAsync(10) })
    st.hoy.mockRejectedValue(new Error('sin red'))
    await act(async () => { await vi.advanceTimersByTimeAsync(61_000) })
    expect(tarjetaHoy().textContent).toContain('sin actualizar')
    expect(tarjetaHoy().textContent).toContain('No se actualiza desde las 20:40.')
    expect(tarjetaHoy().textContent).toContain('₡150.000')
    // Lo de las 20:40 no se compara «a esta hora».
    expect(tarjetaHoy().textContent).not.toMatch(/%|a esta hora/)
  })
  it('de medianoche a las 7:00 la jornada en curso es la de ayer: no dice «hoy» ni «no entra en la meta»', async () => {
    vi.setSystemTime(new Date('2026-11-18T06:30:00Z'))   // 00:30 CR del 18
    abrir()
    await waitFor(() => expect(tarjetaHoy().textContent).toContain('₡150.000'))
    expect(within(tarjetaHoy()).getByRole('heading').textContent).toBe('Jornada de ayer')
    expect(tarjetaHoy().textContent).not.toContain('No entra en la meta')
    await waitFor(() => expect(tarjetaMeta().textContent).toContain('Vendido del 1 al 17'))
  })
  it('la app abierta de un día para el otro: la meta avanza sola al día nuevo', async () => {
    abrir()
    await waitFor(() => expect(tarjetaMeta().textContent).toContain('Vendido del 1 al 16'))
    await act(async () => { verPantalla('hidden') })
    vi.setSystemTime(new Date('2026-11-18T18:00:00Z'))   // mediodía del 18
    st.hoy.mockImplementation(async () => snapshot({ fecha: '2026-11-18', ventas: [12_000] }))
    await act(async () => { verPantalla('visible') })
    await waitFor(() => expect(tarjetaMeta().textContent).toContain('Vendido del 1 al 17'))
    await waitFor(() => expect(tarjetaHoy().textContent).toContain('₡12.000'))
  })
})

describe('La lectura de hoy, cuando la red se porta mal', () => {
  const RELOJ = ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] as const
  const pasar = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  const dice = () => tarjetaHoy().textContent!
  beforeEach(() => {
    vi.useRealTimers()
    vi.useFakeTimers({ toFake: [...RELOJ] })
    vi.setSystemTime(NOCHE)
  })

  it('colgada, sin error: a los 2 min del dato ya no dice «en servicio» ni compara, y no se apilan pedidos', async () => {
    abrir()
    await pasar(10)
    expect(dice()).toContain('en servicio')
    st.hoy.mockReset().mockImplementation(nunca)
    await pasar(130_000)
    expect(dice()).toContain('sin actualizar')
    expect(dice()).toContain('No se actualiza desde las 20:40.')
    expect(dice()).not.toMatch(/en servicio|a esta hora|%/)
    expect(st.hoy).toHaveBeenCalledTimes(1)
    await pasar(38 * 60_000)
    // Uno solo en vuelo: sale otro recién cuando el anterior se da por perdido (5 min), no uno por minuto.
    expect(st.hoy.mock.calls.length).toBeLessThanOrEqual(8)
    expect(dice()).toContain('₡150.000')
    // Vuelve la red: con el próximo pedido se pone al día sola.
    st.hoy.mockImplementation(async () => snapshot({ ventas: [175_000] }))
    await pasar(6 * 60_000)
    expect(dice()).toContain('₡175.000')
    expect(dice()).toContain('en servicio')
  })

  it('al volver después de un rato, lo viejo no se ve como de ahora mientras llega lo nuevo', async () => {
    abrir()
    await pasar(10)
    st.hoy.mockImplementation(nunca)
    await act(async () => { verPantalla('hidden') })
    await pasar(10 * 60_000)
    await act(async () => { verPantalla('visible') })
    await pasar(100)
    // El pedido nuevo está en camino: sin alarma, pero tampoco como si fuera de ahora.
    expect(dice()).toContain('actualizando…')
    expect(dice()).toContain('Esto es de las 20:40.')
    expect(dice()).not.toMatch(/en servicio|a esta hora|%|No se actualiza/)
    await pasar(31_000)
    expect(dice()).toContain('No se actualiza desde las 20:40.')
  })

  /** La red se cuelga con un dato en pantalla y a los 2 min y 5 s vuelve la señal. */
  const colgadaYVuelve = async () => {
    abrir()
    await pasar(10)
    st.hoy.mockReset().mockImplementation(nunca)
    await pasar(125_000)
    expect(dice()).toContain('sin actualizar')
    expect(st.hoy).toHaveBeenCalledTimes(1)
    st.hoy.mockImplementation(async () => snapshot({ ventas: [170_000] }))
  }
  const alDia = () => { expect(dice()).toContain('₡170.000'); expect(dice()).toContain('en servicio'); expect(st.hoy).toHaveBeenCalledTimes(2) }

  it('vuelve la señal: «Reintentar» está también con un dato en pantalla', async () => {
    await colgadaYVuelve()
    await act(async () => { fireEvent.click(within(tarjetaHoy()).getByRole('button', { name: 'Reintentar' })) })
    await pasar(10)
    alDia()
  })
  it('vuelve la señal: salir y volver a los 10 s ya relee', async () => {
    await colgadaYVuelve()
    await act(async () => { verPantalla('hidden') })
    await pasar(10_000)
    await act(async () => { verPantalla('visible') })
    await pasar(10)
    alDia()
  })
  it('vuelve la conexión: relee sin que nadie toque nada, aunque el pedido en vuelo sea reciente', async () => {
    await colgadaYVuelve()
    const buena = st.hoy.getMockImplementation()!
    // Un pedido recién salido, todavía sin conexión: ese ya se perdió.
    st.hoy.mockImplementation(nunca)
    await act(async () => { verPantalla('hidden'); verPantalla('visible') })
    await pasar(5_000)
    expect(st.hoy).toHaveBeenCalledTimes(2)
    st.hoy.mockImplementation(buena)
    await act(async () => { window.dispatchEvent(new Event('online')) })
    await pasar(10)
    expect(st.hoy).toHaveBeenCalledTimes(3)
    expect(dice()).toContain('₡170.000')
    expect(dice()).toContain('en servicio')
  })
  /** La conexión se corta y vuelve cada 5 s, tantas veces. */
  const vaYViene = async (veces: number) => {
    for (let i = 0; i < veces; i++) { await act(async () => { window.dispatchEvent(new Event('online')) }); await pasar(5_000) }
  }
  it('la conexión va y viene cada 5 s y la red tarda 8 s: igual termina de leer', async () => {
    await colgadaYVuelve()
    st.hoy.mockImplementation(() => new Promise(dar => { setTimeout(() => dar(snapshot({ ventas: [170_000] })), 8_000) }))
    await vaYViene(2)
    alDia()
  })
  it('la conexión va y viene y no llega nada: a los 30 s del primero avisa, y «Reintentar» queda a mano y es inmediato', async () => {
    abrir()
    await pasar(10)
    // Escondida con un dato fresco; al volver, el dato ya es viejo.
    await act(async () => { verPantalla('hidden') })
    await pasar(300_000)
    st.hoy.mockReset().mockImplementation(nunca)
    await act(async () => { verPantalla('visible') })
    await vaYViene(5)
    expect(dice()).toContain('actualizando…')
    await vaYViene(2)
    expect(dice()).toContain('No se actualiza desde las 20:40.')
    // Los de la conexión salieron cada 10 s, no cada 5.
    expect(st.hoy.mock.calls.length).toBeLessThanOrEqual(5)
    await vaYViene(4)
    const boton = within(tarjetaHoy()).getByRole('button', { name: 'Reintentar' })
    st.hoy.mockReset().mockImplementation(async () => snapshot({ ventas: [170_000] }))
    await act(async () => { fireEvent.click(boton) })
    expect(st.hoy).toHaveBeenCalledTimes(1)
    await pasar(10)
    expect(dice()).toContain('₡170.000')
  })
  it('con el dato fresco, volver a la pantalla o a la conexión no pide de más', async () => {
    abrir()
    await pasar(20_000)
    await act(async () => { verPantalla('hidden'); verPantalla('visible'); window.dispatchEvent(new Event('online')) })
    expect(st.hoy).toHaveBeenCalledTimes(1)
  })
  it('un pedido reemplazado que contesta (o falla) tarde no libera al nuevo ni lo da por fallado', async () => {
    const pedidos: { dar: (s: SnapshotEnVivo) => void; fallar: () => void }[] = []
    st.hoy.mockImplementation(() => new Promise((dar, no) => { pedidos.push({ dar, fallar: () => no(new Error('tarde')) }) }))
    abrir()
    await pasar(31_000)
    await act(async () => { fireEvent.click(within(tarjetaHoy()).getByRole('button', { name: 'Reintentar' })) })
    expect(pedidos).toHaveLength(2)
    await act(async () => { pedidos[0].fallar() })
    // Sigue leyendo el nuevo…
    expect(within(tarjetaHoy()).getByRole('button', { name: 'Leyendo…' })).toBeTruthy()
    // …y sigue siendo el único: el refresco del minuto no manda otro.
    await pasar(29_000)
    expect(pedidos).toHaveLength(2)
    await act(async () => { pedidos[1].dar(snapshot({ ventas: [222_000] })) })
    expect(dice()).toContain('₡222.000')
  })

  it('la antigüedad sale del reloj: «hace N s» avanza aunque no haya otro pedido', async () => {
    abrir()
    await pasar(10)
    st.hoy.mockImplementation(nunca)
    await pasar(50_000)
    expect(dice()).toContain('en servicio · hace 50 s')
  })

  it('la primera lectura colgada no deja la tarjeta cargando: a los 30 s ofrece «Reintentar», que sí vuelve a pedir', async () => {
    st.hoy.mockImplementation(nunca)
    abrir()
    await pasar(29_000)
    expect(tarjetaHoy().getAttribute('aria-busy')).toBe('true')
    await pasar(2_000)
    expect(dice()).toContain('No se pudo leer lo de hoy.')
    st.hoy.mockImplementation(async () => snapshot())
    await act(async () => { fireEvent.click(within(tarjetaHoy()).getByRole('button', { name: 'Reintentar' })) })
    await pasar(10)
    expect(st.hoy).toHaveBeenCalledTimes(2)
    expect(dice()).toContain('₡150.000')
  })

  it('una respuesta vieja que llega tarde no pisa a la nueva, ni la de otro local', async () => {
    const pedidos: { local: string; dar: (s: SnapshotEnVivo) => void }[] = []
    st.hoy.mockImplementation((local: string) => new Promise(dar => { pedidos.push({ local, dar }) }))
    abrir('tab=resumen&local=santa-teresa')
    await pasar(31_000)
    await act(async () => { fireEvent.click(within(tarjetaHoy()).getByRole('button', { name: 'Reintentar' })) })
    expect(pedidos).toHaveLength(2)
    await act(async () => { pedidos[1].dar(snapshot({ ventas: [222_000] })) })
    expect(dice()).toContain('₡222.000')
    await act(async () => { pedidos[0].dar(snapshot({ ventas: [111_000] })) })
    expect(dice()).toContain('₡222.000')
    // De un local a otro: lo que quedó pedido del primero no aparece en el segundo.
    await pasar(60_000)
    expect(pedidos).toHaveLength(3)
    await act(async () => { fireEvent.change(screen.getByLabelText('Local'), { target: { value: 'nosara' } }) })
    expect(pedidos.at(-1)!.local).toBe('nosara')
    expect(dice()).not.toContain('₡222.000')
    await act(async () => { pedidos[2].dar(snapshot({ ventas: [333_000] })) })
    expect(dice()).not.toContain('₡333.000')
    await act(async () => { pedidos.at(-1)!.dar(snapshot({ ventas: [44_000], local: 'nosara' })) })
    expect(dice()).toContain('₡44.000')
  })

  it('a las 7:00 empieza otra jornada: lo de la anterior no queda como «hoy»', async () => {
    vi.setSystemTime(new Date('2026-11-18T12:59:30Z'))   // 6:59:30 CR del 18
    abrir()
    await pasar(10)
    expect(dice()).toContain('₡150.000')
    st.hoy.mockImplementation(nunca)
    await pasar(40_000)
    expect(dice()).not.toContain('₡150.000')
    expect(within(tarjetaHoy()).getByRole('heading').textContent).toBe('Hoy, en vivo')
  })

  it('al salir de la pantalla no queda ningún reloj ni pedido andando', async () => {
    const { unmount } = abrir()
    await pasar(10)
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
    st.hoy.mockClear()
    verPantalla('hidden')
    await pasar(600_000)
    verPantalla('visible')
    expect(st.hoy).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})
