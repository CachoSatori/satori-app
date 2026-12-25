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
    expect(tarjetaHoy().textContent).toContain('Esto es de las 20:40.')
    expect(tarjetaHoy().textContent).toContain('₡150.000')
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
