// @vitest-environment happy-dom
//
// Pulso v2 · pantalla (30-nov): feed de posts estilo Instagram. Gerencia ve los posts; el personal no entra (vuelve a
// «Inicio») aunque escriba la URL. Cada post: fecha del dato, «Ventas» y «Compartir» arriba, imagen con la tarjeta y el
// comentario con el contexto. Al final de un día sigue el anterior (se lee recién al pedirlo), hasta 30 días.
// Fotos: set fijo (simulado acá) o, sin fotos, el fondo de la paleta. La base está simulada. Datos ficticios.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const st = vi.hoisted(() => ({
  role: 'owner', falla: false, espera: null as Promise<void> | null, sinProductos: false, fotos: ['foto-a.jpg', 'foto-b.jpg'] as string[],
  locales: [{ id: 'santa-teresa', name: 'Local Ejemplo' }],
}))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { role: st.role } }) }))
vi.mock('../../shared/api/supabase', () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: async () => ({ data: st.locales, error: null }) }) }),
    rpc: async () => ({ data: ['santa-teresa', 'nosara'], error: null }),   // mis_locales del manager
  },
}))
vi.mock('./fotos', () => ({ get FOTOS() { return st.fotos }, NOMBRES_FOTOS: [] }))

import { lecturaDe, prod, rangoDe, rpcProductos } from './pulso.fixture'
const cargar = vi.fn()
vi.mock('./pulsoDatos', async () => {
  const { periodosDelPulso } = await import('./pulso')
  return {
    cargarPulsoGerencia: async (local: string, nombreLocal: string, D: string) => {
      cargar(local, D)
      if (st.espera) await st.espera
      if (st.falla) return { entrada: { D, nombreLocal, periodos: periodosDelPulso(D), lectura: null, productos: null, latido: 'ok' }, error: 'boom' }
      const lectura = lecturaDe([...rangoDe('2026-10-01', '2026-11-25', 10, 10_000, 2), { fecha: '2026-11-26', facturas: 12, monto: 10_000, pax: 3 }])
      const p = rpcProductos([prod('Rollo Ejemplo', 40, 1), prod('Entrada Ejemplo', 20, 1)])
      return { entrada: { D, nombreLocal, periodos: periodosDelPulso(D), lectura, productos: st.sinProductos ? null : { ayer: p, base: p }, latido: 'ok' }, error: null }
    },
  }
})

import PulsoModule from './PulsoModule'
import { DIAS_ATRAS, diaSiguienteDelFeed } from './pulso'
import { SIN_BOTON_INICIO, SIN_MENU } from '../../shared/layout/useMenuVisible'

// IntersectionObserver propio: happy-dom dispara el suyo según el tiempo y volvía inestable «se lee recién al pedirlo».
// Con este, la prueba decide cuándo el final del feed «entra en pantalla».
const observadores: { cb: IntersectionObserverCallback; el: Element | null }[] = []
class IOFalso {
  private o: { cb: IntersectionObserverCallback; el: Element | null }
  constructor(cb: IntersectionObserverCallback) { this.o = { cb, el: null }; observadores.push(this.o) }
  observe(el: Element) { this.o.el = el }
  disconnect() { this.o.el = null }
  unobserve() {}
  takeRecords() { return [] }
}
const entrarEnPantalla = () => {
  for (const o of observadores) if (o.el) o.cb([{ isIntersecting: true, target: o.el } as IntersectionObserverEntry], {} as IntersectionObserver)
}
// El feed empieza a observar el final en un efecto, DESPUÉS de pintar el botón: hay que esperar a que observe antes de
// «entrar en pantalla». Si no, bajo carga no había nadie observando y no se leía el día anterior (CI de main, 1 y 3-dic).
const observando = () => waitFor(() => expect(observadores.some(o => o.el)).toBe(true))

const abrir = () => render(
  <MemoryRouter initialEntries={['/pulso']}>
    <Routes>
      <Route path="/" element={<p>INICIO</p>} />
      <Route path="/pulso" element={<PulsoModule />} />
    </Routes>
  </MemoryRouter>,
)
const posts = () => screen.findAllByRole('article')
const delDia = (D: string) => document.querySelector(`section[aria-labelledby="pulso-dia-${D}"]`)!

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-28T05:30:00Z'))   // viernes 27, 23:30 CR (05:30 UTC del sábado 28): sigue siendo el 27
  st.role = 'owner'; st.falla = false; st.espera = null; st.sinProductos = false; st.fotos = ['foto-a.jpg', 'foto-b.jpg']
  st.locales = [{ id: 'santa-teresa', name: 'Local Ejemplo' }]
  cargar.mockClear()
  observadores.length = 0
  vi.stubGlobal('IntersectionObserver', IOFalso)
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('Pulso · acceso y experiencia propia', () => {
  it.each(['salonero', 'cajero', 'barman', 'barback', 'runner', 'cocina', 'proveedor'])('%s: por URL vuelve a «Inicio» y no lee nada', async role => {
    st.role = role
    abrir()
    expect(await screen.findByText('INICIO')).toBeTruthy()
    expect(cargar).not.toHaveBeenCalled()
  })
  it('/pulso va sin el menú de la app ni el botón 🏠, con su propio «Volver a la app»', async () => {
    expect(SIN_MENU).toContain('/pulso')
    expect(SIN_BOTON_INICIO).toContain('/pulso')
    abrir()
    await posts()
    expect(screen.getByRole('link', { name: '‹ Volver a la app' }).getAttribute('href')).toBe('/')
  })
})

describe('Pulso · el post', () => {
  it.each(['owner', 'manager', 'contador'])('%s ve los posts del día, con G1 primero', async role => {
    st.role = role
    abrir()
    const ps = await posts()
    expect(ps[0].getAttribute('data-tarjeta')).toBe('G1')
    expect(ps.map(t => t.getAttribute('data-tarjeta'))).toEqual(expect.arrayContaining(['G1', 'G2', 'G4', 'G5']))
    expect(cargar).toHaveBeenCalledWith('santa-teresa', '2026-11-27')
    expect(screen.getByRole('feed', { name: 'Pulso de Local Ejemplo' })).toBeTruthy()
  })
  it('cabecera con la FECHA DEL DATO y, a la derecha, «Ventas» y «Compartir»; debajo, frase y contexto', async () => {
    abrir()
    const [g1] = await posts()
    expect(g1.querySelector('.pulso-post-cab strong')!.textContent).toBe('jueves 26 de noviembre')
    const ventas = g1.querySelector('.pulso-post-cab a')!
    expect(ventas.getAttribute('aria-label')).toBe('Ver en Ventas')
    expect(ventas.getAttribute('href')).toBe('/ventas?tab=resumen&p=ayer&d=2026-11-26&local=santa-teresa')
    expect(g1.querySelector('.pulso-post-cab button[aria-label="Compartir esta tarjeta"]')).toBeTruthy()
    expect(g1.querySelector('.pulso-frase')!.textContent).toMatch(/^Pulso Ayer se vendieron/)
    expect(g1.querySelector('.pulso-contexto')!.textContent).toMatch(/^Los jueves de las últimas 8 semanas promediaron/)
    // El lector anuncia el post por su etiqueta y la frase.
    expect(document.getElementById(g1.getAttribute('aria-labelledby')!)!.textContent).toBe('venta de ayer · Local Ejemplo')
  })
  it('cada post lleva «Ver en Ventas» y «Compartir»', async () => {
    abrir()
    for (const t of await posts()) {
      expect(t.querySelector('a[aria-label="Ver en Ventas"]')).toBeTruthy()
      expect(t.querySelector('button[aria-label="Compartir esta tarjeta"]')).toBeTruthy()
    }
  })
  it('foto del set como <img> decorativa, estable al volver a abrir; el fondo de la paleta queda debajo', async () => {
    abrir()
    const fotos1 = (await posts()).map(p => p.querySelector('img.pulso-post-foto')!.getAttribute('src'))
    expect(fotos1.every(f => /^foto-[ab]\.jpg$/.test(f ?? ''))).toBe(true)
    const caja = (await posts())[0].querySelector('.pulso-post-imagen') as HTMLElement
    expect(caja.getAttribute('data-foto')).toBe('si')
    expect(caja.style.backgroundColor).toMatch(/var\(--c-/)
    expect(caja.querySelector('img')!.getAttribute('alt')).toBe('')
    // Sin recuadro: el dato va directo sobre la foto, con el velo detrás.
    expect(caja.querySelector('.pulso-velo')).toBeTruthy()
    cleanup()
    abrir()
    expect((await posts()).map(p => p.querySelector('img.pulso-post-foto')!.getAttribute('src'))).toEqual(fotos1)
  })
  it('si la foto no carga, queda el fondo de la paleta', async () => {
    abrir()
    const caja = (await posts())[0].querySelector('.pulso-post-imagen') as HTMLElement
    fireEvent.error(caja.querySelector('img')!)
    await waitFor(() => expect(caja.getAttribute('data-foto')).toBe('respaldo'))
    expect(caja.querySelector('img')).toBeNull()
  })
  it('sin fotos en el set: respaldo con el fondo de la paleta, sin romper nada', async () => {
    st.fotos = []
    abrir()
    const img = (await posts())[0].querySelector('.pulso-post-imagen') as HTMLElement
    expect(img.getAttribute('data-foto')).toBe('respaldo')
    expect(img.querySelector('img')).toBeNull()
    expect(img.style.backgroundColor).toMatch(/var\(--c-/)
  })
})

describe('Pulso · el feed sigue con el día anterior', () => {
  it('separador con la fecha; el día anterior se lee recién al pedirlo', async () => {
    abrir()
    await posts()
    expect(delDia('2026-11-27').querySelector('h2')!.textContent).toBe('Pulso del viernes 27 de noviembreventas del jueves 26 de noviembre')
    expect(cargar).toHaveBeenCalledTimes(1)
    // El botón aparece cuando el día quedó listo (un efecto después de pintar los posts): se espera, no se supone.
    fireEvent.click(await screen.findByRole('button', { name: 'Ver el Pulso del jueves 26 de noviembre' }))
    await waitFor(() => expect(cargar).toHaveBeenLastCalledWith('santa-teresa', '2026-11-26'))
    await waitFor(() => expect(delDia('2026-11-26').querySelectorAll('article').length).toBeGreaterThan(0))
    // Los enlaces del día anterior llevan SU fecha.
    const g1b = delDia('2026-11-26').querySelector('article')!
    expect(g1b.querySelector('a')!.getAttribute('href')).toBe('/ventas?tab=resumen&p=ayer&d=2026-11-25&local=santa-teresa')
    expect(g1b.querySelector('.pulso-post-cab strong')!.textContent).toBe('miércoles 25 de noviembre')
  })
  it('al llegar al final (entra en pantalla), carga solo el día anterior', async () => {
    abrir()
    await screen.findByRole('button', { name: 'Ver el Pulso del jueves 26 de noviembre' })
    expect(cargar).toHaveBeenCalledTimes(1)
    await observando()
    entrarEnPantalla()
    await waitFor(() => expect(cargar).toHaveBeenLastCalledWith('santa-teresa', '2026-11-26'))
  })
  it('no ofrece el día anterior mientras el actual se está leyendo (el feed queda «ocupado»)', async () => {
    let soltar = () => {}
    st.espera = new Promise<void>(r => { soltar = r })
    abrir()
    const feed = await screen.findByRole('feed')
    expect(feed.getAttribute('aria-busy')).toBe('true')
    expect(screen.queryByRole('button', { name: /Ver el Pulso del/ })).toBeNull()
    soltar()
    expect(await screen.findByRole('button', { name: 'Ver el Pulso del jueves 26 de noviembre' })).toBeTruthy()
    expect(feed.getAttribute('aria-busy')).toBe('false')
  })
  it('fotos en orden de baraja a lo largo del feed: el día anterior sigue la secuencia, sin repetir', async () => {
    st.fotos = Array.from({ length: 30 }, (_, i) => `f${String(i).padStart(2, '0')}.jpg`)
    abrir()
    await posts()
    fireEvent.click(await screen.findByRole('button', { name: 'Ver el Pulso del jueves 26 de noviembre' }))
    await waitFor(() => expect(delDia('2026-11-26').querySelectorAll('article').length).toBeGreaterThan(0))
    const src = Array.from(document.querySelectorAll('article img.pulso-post-foto')).map(i => i.getAttribute('src'))
    expect(src.length).toBeGreaterThan(5)
    expect(new Set(src).size).toBe(src.length)
  })
  it('hasta 30 días atrás', () => {
    expect(DIAS_ATRAS).toBe(30)
    expect(diaSiguienteDelFeed('2026-11-27', '2026-11-27')).toBe('2026-11-26')
    expect(diaSiguienteDelFeed('2026-11-27', '2026-10-29')).toBe('2026-10-28')   // 30 días atrás: el último
    expect(diaSiguienteDelFeed('2026-11-27', '2026-10-28')).toBeNull()
  })
  it('error de un día: aviso y «Reintentar» (nunca una cifra en 0)', async () => {
    st.falla = true
    abrir()
    expect(await screen.findByText('No se pudo armar este Pulso.')).toBeTruthy()
    expect(screen.queryAllByRole('article')).toHaveLength(0)
    st.falla = false
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await waitFor(() => expect(screen.getAllByRole('article').length).toBeGreaterThan(0))
  })
  it('productos sin leer: los demás posts salen y se avisa el que falló', async () => {
    st.sinProductos = true
    abrir()
    await posts()
    expect(screen.getByText('No se pudo leer 1 tarjeta.')).toBeTruthy()
  })
})

describe('Pulso · teclado (patrón «feed»)', () => {
  it('↓ y ↑ pasan el foco de post en post; dentro de un botón, las flechas no mueven el feed', async () => {
    abrir()
    const ps = await posts()
    const feed = screen.getByRole('feed')
    expect(feed.tabIndex).toBe(0)
    fireEvent.keyDown(feed, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(ps[0])
    fireEvent.keyDown(ps[0], { key: 'ArrowDown' })
    expect(document.activeElement).toBe(ps[1])
    fireEvent.keyDown(ps[1], { key: 'ArrowUp' })
    expect(document.activeElement).toBe(ps[0])
    const compartir = ps[0].querySelector('button')!
    compartir.focus()
    fireEvent.keyDown(compartir, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(compartir)
  })
})

describe('Pulso · hora y locales', () => {
  it('antes de las 06:00 CR: el Pulso de ayer arriba, con su aviso', async () => {
    vi.setSystemTime(new Date('2026-11-28T11:00:00Z'))   // sábado 28, 05:00 CR
    abrir()
    await posts()
    expect(cargar).toHaveBeenCalledWith('santa-teresa', '2026-11-27')
    expect(screen.getByText('Todavía no son las 6:00: arriba está el Pulso de ayer.')).toBeTruthy()
  })
  it('con un solo local no hay selector; con dos, sí (Santa Teresa por defecto)', async () => {
    abrir()
    await posts()
    expect(screen.queryByLabelText('Local')).toBeNull()
    cleanup()
    st.locales = [{ id: 'nosara', name: 'Local Dos' }, { id: 'santa-teresa', name: 'Local Ejemplo' }]
    abrir()
    await waitFor(() => expect((screen.getByLabelText('Local') as HTMLSelectElement).value).toBe('santa-teresa'))
  })
})
