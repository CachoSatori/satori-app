// @vitest-environment happy-dom
//
// Pulso · pantalla (fase 1). Gerencia ve las tarjetas; el personal no entra (vuelve a «Inicio») aunque escriba la URL.
// Estados: cargando, error total con «Reintentar», tarjeta que falló. Feed vertical estilo Reels (29-nov): botones
// «Tarjeta anterior / siguiente», teclado ↑ ↓ / Inicio / Fin, posición «N de M». La base está simulada. Datos ficticios.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const st = vi.hoisted(() => ({ role: 'owner', falla: false, sinProductos: false, locales: [{ id: 'santa-teresa', name: 'Local Ejemplo' }] }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { role: st.role } }) }))
vi.mock('../../shared/api/supabase', () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: async () => ({ data: st.locales, error: null }) }) }),
    rpc: async () => ({ data: ['santa-teresa', 'nosara'], error: null }),   // mis_locales del manager
  },
}))

import { lecturaDe, prod, rangoDe, rpcProductos } from './pulso.fixture'
const cargar = vi.fn()
vi.mock('./pulsoDatos', async () => {
  const { periodosDelPulso } = await import('./pulso')
  return {
    cargarPulsoGerencia: async (local: string, nombreLocal: string, D: string) => {
      cargar(local, D)
      if (st.falla) return { entrada: { D, nombreLocal, periodos: periodosDelPulso(D), lectura: null, productos: null, latido: 'ok' }, error: 'boom' }
      const lectura = lecturaDe([...rangoDe('2026-10-01', '2026-11-25', 10, 10_000, 2), { fecha: '2026-11-26', facturas: 12, monto: 10_000, pax: 3 }])
      const p = rpcProductos([prod('Rollo Ejemplo', 40, 1), prod('Entrada Ejemplo', 20, 1)])
      return { entrada: { D, nombreLocal, periodos: periodosDelPulso(D), lectura, productos: st.sinProductos ? null : { ayer: p, base: p }, latido: 'ok' }, error: null }
    },
  }
})

import PulsoModule from './PulsoModule'

const abrir = () => render(
  <MemoryRouter initialEntries={['/pulso']}>
    <Routes>
      <Route path="/" element={<p>INICIO</p>} />
      <Route path="/pulso" element={<PulsoModule />} />
    </Routes>
  </MemoryRouter>,
)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-28T05:30:00Z'))   // viernes 27, 23:30 CR (05:30 UTC del sábado 28): sigue siendo el 27
  st.role = 'owner'; st.falla = false; st.sinProductos = false
  st.locales = [{ id: 'santa-teresa', name: 'Local Ejemplo' }]
  cargar.mockClear()
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('Pulso · acceso', () => {
  it.each(['salonero', 'cajero', 'barman', 'barback', 'runner', 'cocina', 'proveedor'])('%s: por URL vuelve a «Inicio» y no lee nada', async role => {
    st.role = role
    abrir()
    expect(await screen.findByText('INICIO')).toBeTruthy()
    expect(cargar).not.toHaveBeenCalled()
  })
})

describe('Pulso · gerencia', () => {
  it.each(['owner', 'manager', 'contador'])('%s ve las tarjetas del día, con G1 primero', async role => {
    st.role = role
    abrir()
    const tarjetas = await screen.findAllByRole('article')
    expect(tarjetas[0].getAttribute('data-tarjeta')).toBe('G1')
    expect(tarjetas[0].getAttribute('aria-label')).toBe(`Tarjeta 1 de ${tarjetas.length}: venta de ayer · Local Ejemplo`)
    expect(tarjetas.map(t => t.getAttribute('data-tarjeta'))).toEqual(expect.arrayContaining(['G1', 'G2', 'G4', 'G5']))
    expect(screen.getByRole('region', { name: 'Pulso del viernes 27 de noviembre' })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Compartir esta tarjeta' })).toHaveLength(tarjetas.length)
    expect(cargar).toHaveBeenCalledWith('santa-teresa', '2026-11-27')
    expect(screen.getByText('Eso es todo por hoy.')).toBeTruthy()
  })
  it('«Ver en Ventas» lleva a la pestaña y el período de donde sale la cifra', async () => {
    abrir()
    const [g1] = await screen.findAllByRole('article')
    const a = g1.querySelector('a')!
    expect(a.getAttribute('href')).toBe('/ventas?tab=resumen&p=ayer&d=2026-11-26&local=santa-teresa')
  })
  it('«Ver en Ventas» de la quincena abre el mismo rango de la tarjeta, también en un día anterior', async () => {
    abrir()
    const g4 = (await screen.findAllByRole('article')).find(t => t.getAttribute('data-tarjeta') === 'G4')!
    expect(g4.querySelector('a')!.getAttribute('href'))
      .toBe('/ventas?tab=resumen&p=rango&desde=2026-11-16&hasta=2026-11-26&local=santa-teresa')
    fireEvent.click(screen.getByRole('button', { name: 'Pulso del día anterior' }))
    await waitFor(() => expect(cargar).toHaveBeenLastCalledWith('santa-teresa', '2026-11-26'))
    const g4b = (await screen.findAllByRole('article')).find(t => t.getAttribute('data-tarjeta') === 'G4')!
    expect(g4b.querySelector('a')!.getAttribute('href'))
      .toBe('/ventas?tab=resumen&p=rango&desde=2026-11-16&hasta=2026-11-25&local=santa-teresa')
    const g1b = (await screen.findAllByRole('article'))[0]
    expect(g1b.querySelector('a')!.getAttribute('href')).toBe('/ventas?tab=resumen&p=ayer&d=2026-11-25&local=santa-teresa')
  })
  it('antes de las 06:00 CR: el Pulso de ayer, con su aviso, y los enlaces de SU fecha', async () => {
    vi.setSystemTime(new Date('2026-11-28T11:00:00Z'))   // sábado 28, 05:00 CR
    abrir()
    const tarjetas = await screen.findAllByRole('article')
    expect(cargar).toHaveBeenCalledWith('santa-teresa', '2026-11-27')
    expect(screen.getByText('Todavía no son las 6:00: este es el Pulso de ayer.')).toBeTruthy()
    const g4 = tarjetas.find(t => t.getAttribute('data-tarjeta') === 'G4')!
    expect(g4.querySelector('a')!.getAttribute('href'))
      .toBe('/ventas?tab=resumen&p=rango&desde=2026-11-16&hasta=2026-11-26&local=santa-teresa')
  })
  it('error de la lectura: aviso y «Reintentar» (nunca una cifra en 0)', async () => {
    st.falla = true
    abrir()
    expect(await screen.findByText('No se pudo armar el Pulso.')).toBeTruthy()
    expect(screen.queryAllByRole('article')).toHaveLength(0)
    st.falla = false
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await waitFor(() => expect(screen.getAllByRole('article').length).toBeGreaterThan(0))
  })
  it('productos sin leer: las demás salen y se avisa la que falló', async () => {
    st.sinProductos = true
    abrir()
    await screen.findAllByRole('article')
    expect(screen.getByText('No se pudo leer 1 tarjeta.')).toBeTruthy()
  })
  it('con un solo local no hay selector; con dos, sí (Santa Teresa por defecto)', async () => {
    abrir()
    await screen.findAllByRole('article')
    expect(screen.queryByLabelText('Local')).toBeNull()
    cleanup()
    st.locales = [{ id: 'nosara', name: 'Local Dos' }, { id: 'santa-teresa', name: 'Local Ejemplo' }]
    abrir()
    await waitFor(() => expect((screen.getByLabelText('Local') as HTMLSelectElement).value).toBe('santa-teresa'))
  })
})

describe('Pulso · feed vertical (29-nov: una tarjeta por pantalla, se pasa hacia arriba)', () => {
  it('botones de 48 px «Tarjeta anterior / siguiente», puntos discretos y la posición «N de M»', async () => {
    abrir()
    const tarjetas = await screen.findAllByRole('article')
    const n = tarjetas.length
    const anterior = screen.getByRole('button', { name: 'Tarjeta anterior' }) as HTMLButtonElement
    const siguiente = screen.getByRole('button', { name: 'Tarjeta siguiente' }) as HTMLButtonElement
    expect(anterior.disabled).toBe(true)
    expect(screen.getByText(`1 de ${n}`)).toBeTruthy()
    expect(document.querySelectorAll('.pulso-puntos li')).toHaveLength(n)
    fireEvent.click(siguiente)
    expect(screen.getByText(`2 de ${n}`)).toBeTruthy()
    expect(anterior.disabled).toBe(false)
    expect(document.querySelectorAll('.pulso-puntos li')[1].className).toBe('activa')
    fireEvent.click(anterior)
    expect(screen.getByText(`1 de ${n}`)).toBeTruthy()
  })
  it('el lector anuncia la posición Y la etiqueta de la tarjeta; el feed se presenta como «tarjetas»', async () => {
    abrir()
    const tarjetas = await screen.findAllByRole('article')
    const vivo = document.querySelector('[aria-live="polite"].pulso-posicion')!
    const etq = (i: number) => tarjetas[i].querySelector('.est-etq')!.textContent
    expect(vivo.textContent).toBe(`1 de ${tarjetas.length}: ${etq(0)}`)
    fireEvent.click(screen.getByRole('button', { name: 'Tarjeta siguiente' }))
    expect(vivo.textContent).toBe(`2 de ${tarjetas.length}: ${etq(1)}`)
    expect(screen.getByRole('region', { name: 'Pulso del viernes 27 de noviembre' }).getAttribute('aria-roledescription')).toBe('tarjetas')
  })
  it('teclado en el feed: ↓ y ↑ pasan de a una, Fin va al cierre y Inicio a la primera; dentro de un botón, no', async () => {
    abrir()
    const n = (await screen.findAllByRole('article')).length
    const feed = screen.getByRole('region', { name: 'Pulso del viernes 27 de noviembre' })
    expect(feed.tabIndex).toBe(0)
    fireEvent.keyDown(feed, { key: 'ArrowDown' })
    fireEvent.keyDown(feed, { key: 'ArrowDown' })
    expect(screen.getByText(`3 de ${n}`)).toBeTruthy()
    fireEvent.keyDown(feed, { key: 'ArrowUp' })
    expect(screen.getByText(`2 de ${n}`)).toBeTruthy()
    fireEvent.keyDown(feed, { key: 'End' })
    expect(screen.getByText('Fin')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Tarjeta siguiente' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.keyDown(feed, { key: 'Home' })
    expect(screen.getByText(`1 de ${n}`)).toBeTruthy()
    // Una flecha con el foco en «Compartir» no mueve el feed.
    fireEvent.keyDown(screen.getAllByRole('button', { name: 'Compartir esta tarjeta' })[0], { key: 'ArrowDown' })
    expect(screen.getByText(`1 de ${n}`)).toBeTruthy()
  })
  it('cada tarjeta mantiene «Ver en Ventas» y «Compartir»', async () => {
    abrir()
    for (const t of await screen.findAllByRole('article')) {
      expect(t.querySelector('a')?.textContent).toBe('Ver en Ventas')
      expect(t.querySelector('button[aria-label="Compartir esta tarjeta"]')).toBeTruthy()
    }
  })
})
