// @vitest-environment happy-dom
//
// Rediseño de usabilidad, PR 3: un solo nivel de navegación. Con el módulo y el menú (`AppShell`) reales; las pantallas son
// marcadores, salvo «Competencias», que va entera para ver qué puede cada rol.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { useEffect, useLayoutEffect } from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import type { Comp } from '../../shared/types/ventas'

const st = vi.hoisted(() => ({ role: 'owner', comps: (async () => []) as () => Promise<unknown[]>, montadas: [] as string[] }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u-1', role: st.role, full_name: 'Persona de prueba' }, signOut: () => {} }) }))
vi.mock('../../shared/layout/useMenuVisible', () => ({ useMenuVisible: () => true }))
vi.mock('../../shared/api/ventas', () => ({
  getProductMap: async () => ({}), getMetas: async () => ({ restaurante: {}, margen: {}, global: {}, salMetas: {} }),
  getComps: () => st.comps(), saveComp: vi.fn(), deleteComp: vi.fn(async () => {}),
}))
vi.mock('./ventasFuente', () => ({
  cargarDiasEager: vi.fn(async () => ({ dias: {}, pm: {}, estadoPos: 'ok' })), cargarHistEager: async () => ({}), cargarDeFondo: vi.fn(() => new Promise(() => {})),
}))
function marcador(n: string) {
  const Vista = () => {
    // Layout y no efecto común: se anota en el mismo paso en que aparece. Con el común, bajo carga, el texto ya se veía sin anotar.
    useLayoutEffect(() => { st.montadas.push(n) }, [])
    return <div data-testid="vista">{n}</div>
  }
  return { default: Vista }
}
vi.mock('./VentasResumen', () => marcador('resumen'))
vi.mock('./VentasEnVivo', () => marcador('envivo'))
vi.mock('./VentasProductos', () => marcador('productos'))
vi.mock('./VentasEquipo', () => marcador('equipo'))
vi.mock('./VentasSaloneroLineas', () => marcador('salolineas'))
vi.mock('./VentasICP', () => marcador('icp'))
vi.mock('./VentasCajeros', () => marcador('cajeros'))
vi.mock('./VentasTiempos', () => marcador('tiempos'))
vi.mock('./VentasRegalias', () => marcador('regalias'))
vi.mock('./VentasMetas', () => marcador('metas'))
vi.mock('./VentasCatalogo', () => marcador('config'))
vi.mock('./VentasMesasInternas', () => marcador('internas'))

import * as fuente from './ventasFuente'
import VentasModule from './VentasModule'
import AppShell from '../../shared/layout/AppShell'
import { olvidarBarra } from './memoriaBarra'
import { ladosConMas } from './pestanas'
import { titularDe } from './titularesSecciones'

const nav = { url: '', ir: (() => {}) as (a: string | number) => void }
function Url() {
  const l = useLocation(), n = useNavigate()
  useEffect(() => { nav.url = l.pathname + l.search; nav.ir = x => (typeof x === 'number' ? n(x) : n(x)) }, [l, n])
  return null
}
const Pantalla = () => (useLocation().pathname === '/ventas' ? <VentasModule /> : <p>otra pantalla</p>)
const abrir = (url: string) => render(<MemoryRouter initialEntries={[url]}><AppShell><Pantalla /></AppShell><Url /></MemoryRouter>)
const seccion = (n: string) => screen.getByRole('button', { name: n })
const abiertas = () => [...document.querySelectorAll('.vt-seccion-cuerpo')].map(e => e.getAttribute('data-pantalla'))
const pestana = (n: string) => within(screen.getByRole('tablist', { name: 'Vistas de Ventas' })).getByRole('tab', { name: n })
const porMenu = (n: string) => fireEvent.click(within(screen.getAllByRole('navigation', { name: 'Menú principal' })[0]).getAllByRole('link', { name: n }).find(a => a.getAttribute('href')!.startsWith('/ventas'))!)
const comp = (id: string, inicio: string, fin: string): Comp => ({ id, nombre: `Competencia ${id}`, tipo: 'semanal', inicio, fin, premio: 'Premio ficticio', prods: [{ name: 'POSTRE', pts: 1 }], parts: [] } as unknown as Comp)

const alaVista: string[] = []
const arriba = vi.fn()
beforeEach(() => {
  // 23:30 del 18-nov en CR = 05:30 UTC del 19.
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-19T05:30:00Z'))
  st.role = 'owner'; st.comps = async () => []; st.montadas.length = 0; alaVista.length = 0
  olvidarBarra(); arriba.mockClear()
  vi.mocked(fuente.cargarDiasEager).mockClear(); vi.mocked(fuente.cargarDeFondo).mockClear()
  Element.prototype.scrollIntoView = function (this: Element) { alaVista.push(this.id) }
  vi.stubGlobal('scrollTo', arriba)
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('una sección cerrada no lee nada', () => {
  it('«Equipo» abre con las cuatro cerradas: ninguna se monta ni pide los 90 días; recién al abrir «Competencias»', async () => {
    abrir('/ventas?tab=equipo')
    await screen.findByTestId('vista')
    expect(st.montadas).toEqual(['equipo'])
    expect(fuente.cargarDiasEager).not.toHaveBeenCalled()
    fireEvent.click(seccion('Por línea'))
    await waitFor(() => expect(st.montadas).toEqual(['equipo', 'salolineas']))
    expect(fuente.cargarDiasEager).not.toHaveBeenCalled()
    fireEvent.click(seccion('ICP'))
    await waitFor(() => expect(st.montadas).toEqual(['equipo', 'salolineas', 'icp']))
    // Desde el PR 8 «ICP» y «Cajas y canales» leen solo el período de arriba.
    fireEvent.click(seccion('Cajas y canales'))
    await waitFor(() => expect(st.montadas).toEqual(['equipo', 'salolineas', 'icp', 'cajeros']))
    expect(fuente.cargarDiasEager).not.toHaveBeenCalled()
    fireEvent.click(seccion('Competencias'))
    await waitFor(() => expect(fuente.cargarDiasEager).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(fuente.cargarDeFondo).toHaveBeenCalledTimes(1))
  })
  it('«Productos» no pide la historia ni lleva secciones viejas; cerrar una sección de «Equipo» la desmonta', async () => {
    abrir('/ventas?tab=productos')
    await screen.findByTestId('vista')
    expect(fuente.cargarDiasEager).not.toHaveBeenCalled()
    expect(document.querySelector('.vt-seccion')).toBeNull()
    cleanup(); st.montadas.length = 0
    abrir('/ventas?tab=equipo')
    await screen.findByTestId('vista')
    fireEvent.click(seccion('ICP'))
    await waitFor(() => expect(st.montadas).toEqual(['equipo', 'icp']))
    fireEvent.click(seccion('ICP'))
    expect(abiertas()).toEqual([])
    expect(screen.getAllByTestId('vista').map(e => e.textContent)).toEqual(['equipo'])
  })
})

describe('«Ajustes»: «Metas» no se carga si se va directo a otra sección', () => {
  it.each([['tab=ajustes&v=catalogo', 'config'], ['tab=config', 'config'], ['tab=ajustes&v=productos', 'config'], ['tab=ajustes&v=internas', 'internas'], ['tab=internas', 'internas']])(
    'enlace ?%s: solo esa sección; ni 90 días ni historia', async (q, v) => {
      abrir(`/ventas?${q}`)
      await screen.findByText(v)
      expect(seccion('Metas').getAttribute('aria-expanded')).toBe('false')
      expect(st.montadas).toEqual([v])
      expect(fuente.cargarDiasEager).not.toHaveBeenCalled()
      expect(fuente.cargarDeFondo).not.toHaveBeenCalled()
      // Al abrirla, sí, y la dirección no cambia.
      const url = nav.url
      fireEvent.click(seccion('Metas'))
      await screen.findByText('metas')
      expect(fuente.cargarDiasEager).toHaveBeenCalledTimes(1)
      expect(nav.url).toBe(url)
      expect(abiertas()).toEqual(['metas', v])
    })
  it.each(['owner', 'manager', 'contador'])('%s sin enlace a otra: «Metas» abierta como siempre; abrir y cerrar «Catálogo» no la toca', async r => {
    st.role = r
    abrir('/ventas?tab=ajustes')
    await screen.findByText('metas')
    if (r === 'contador') { expect(document.querySelector('.vt-seccion')).toBeNull(); return }
    fireEvent.click(seccion('Catálogo'))
    await screen.findByText('config')
    fireEvent.click(seccion('Catálogo'))
    await waitFor(() => expect(nav.url).toBe('/ventas?tab=ajustes'))
    expect(abiertas()).toEqual(['metas'])
  })
  it('de un enlace a «Catálogo», «Ajustes de Ventas» en el menú vuelve a abrir «Metas»', async () => {
    abrir('/ventas?tab=ajustes&v=catalogo')
    await screen.findByText('config')
    porMenu('Ajustes de Ventas')
    await waitFor(() => expect(abiertas()).toEqual(['metas']))
  })
})

describe('direcciones, «Atrás» y período', () => {
  it('un enlace a una sección la abre y la lleva a la vista; tocarla a mano no mueve la pantalla', async () => {
    abrir('/ventas?tab=icp')
    await waitFor(() => expect(abiertas()).toEqual(['icp']))
    await waitFor(() => expect(nav.url).toBe('/ventas?tab=equipo&v=icp'))
    expect(new Set(alaVista)).toEqual(new Set(['vt-sec-icp']))
    fireEvent.keyDown(window, { key: 'Tab' })   // la persona toca algo: no se le mueve más
    alaVista.length = 0
    fireEvent.click(seccion('Por línea'))
    await waitFor(() => expect(nav.url).toBe('/ventas?tab=equipo&v=lineas'))
    expect(abiertas().sort()).toEqual(['icp', 'salolineas'])
    expect(alaVista).toEqual([])
  })
  it('mientras carga lo de arriba, la sección se vuelve a acomodar; deja de hacerlo cuando la persona toca algo', async () => {
    let avisar: () => void = () => {}
    let vivos = 0
    vi.stubGlobal('ResizeObserver', class {
      constructor(f: () => void) { avisar = () => { if (vivos > 0) f() } }
      observe() { vivos++ }
      disconnect() { vivos = 0 }
      unobserve() {}
    })
    abrir('/ventas?tab=equipo&v=cajas')
    await waitFor(() => expect(alaVista).toContain('vt-sec-cajeros'))
    const antes = alaVista.length
    avisar()
    expect(alaVista).toHaveLength(antes + 1)
    fireEvent.touchStart(window)
    avisar()
    expect(alaVista).toHaveLength(antes + 1)
  })
  it('abrir secciones no suma pasos: «Atrás» vuelve a la pestaña anterior, y «Adelante» trae la sección abierta', async () => {
    abrir('/ventas?tab=resumen&p=semana')
    await screen.findByText('resumen')
    fireEvent.click(pestana('Equipo'))
    await screen.findByText('equipo')
    fireEvent.click(seccion('ICP'))
    await waitFor(() => expect(nav.url).toBe('/ventas?tab=equipo&p=semana&v=icp'))
    act(() => nav.ir(-1))
    await screen.findByText('resumen')
    expect(nav.url).toBe('/ventas?tab=resumen&p=semana')
    act(() => nav.ir(1))
    await waitFor(() => expect(abiertas()).toEqual(['icp']))
  })
  it('un enlace del menú a la misma pestaña vuelve a empezar: secciones cerradas y arriba, con el mismo período', async () => {
    abrir('/ventas?tab=equipo&p=semana&v=icp')
    await waitFor(() => expect(abiertas()).toEqual(['icp']))
    porMenu('Equipo de Ventas')
    await waitFor(() => expect(nav.url).toBe('/ventas?tab=equipo&p=semana'))
    await waitFor(() => expect(screen.getAllByTestId('vista').map(e => e.textContent)).toEqual(['equipo']))
    expect(arriba).toHaveBeenCalledWith(0, 0)
  })
  it('un enlace de adentro de la app a una sección también conserva el período que se miraba', async () => {
    abrir('/ventas?tab=resumen&p=semana')
    await screen.findByText('resumen')
    act(() => nav.ir('/ventas?tab=icp'))
    await waitFor(() => expect(abiertas()).toEqual(['icp']))
    await waitFor(() => expect(nav.url).toBe('/ventas?tab=equipo&v=icp&p=semana'))
  })
  it('al cambiar de pestaña no queda ninguna sección abierta de la anterior', async () => {
    abrir('/ventas?tab=equipo&v=icp')
    await waitFor(() => expect(abiertas()).toEqual(['icp']))
    fireEvent.click(pestana('Productos'))
    await screen.findByText('productos')
    expect(abiertas()).toEqual([])
    expect(nav.url).not.toContain('v=')
  })
})

describe('titulares', () => {
  const HOY = '2026-11-18'
  it('«Competencias»: cuántas hay en curso y próximas; sin haberlas leído, sin número', () => {
    const en = comp('a', '2026-11-16', '2026-11-18'), pro = comp('b', '2026-11-19', '2026-11-25'), fin = comp('c', '2026-11-01', '2026-11-17')
    expect(titularDe('competencias', [en, pro, fin], HOY)).toBe('1 en curso · 1 próxima')
    expect(titularDe('competencias', [en, en], HOY)).toBe('2 en curso')
    expect(titularDe('competencias', [fin], HOY)).toBe('Ninguna en curso')
    expect(titularDe('competencias', null, HOY)).not.toMatch(/\d|Ninguna/)
  })
  it('si las competencias no se pudieron leer, el titular no dice que no hay', async () => {
    st.comps = async () => { throw new Error('sin red') }
    abrir('/ventas?tab=equipo')
    await screen.findByTestId('vista')
    expect(screen.getByText('sin red')).toBeTruthy()
    expect(screen.getByText('Ranking y premio de cada competencia')).toBeTruthy()
    expect(screen.queryByText(/Ninguna en curso/)).toBeNull()
  })
  it('en pantalla, de noche en CR: la que termina hoy sigue en curso', async () => {
    st.comps = async () => [comp('a', '2026-11-16', HOY)]
    abrir('/ventas?tab=equipo')
    await screen.findByText('1 en curso')
  })
  it('las demás van sin número: su dato no está cargado', () => {
    for (const v of ['icp', 'cajeros', 'salolineas', 'config', 'internas'] as const) {
      expect(titularDe(v, [], HOY), v).toMatch(/^[^\d]{10,}$/)
    }
  })
})

describe('permisos', () => {
  it.each([['owner', true], ['manager', true], ['contador', false]] as const)('%s en «Competencias»: puede crear y borrar = %s', async (role, puede) => {
    st.role = role
    st.comps = async () => [comp('a', '2026-11-16', '2026-11-18')]
    abrir('/ventas?tab=equipo&v=competencias')
    await screen.findByText('Competencia a')
    expect(screen.queryByRole('button', { name: '+ Nueva' }) !== null).toBe(puede)
    expect(screen.queryByRole('button', { name: 'Eliminar Competencia a' }) !== null).toBe(puede)
  })
  it('contador: ni «Productos» ni «Ajustes» llevan secciones', async () => {
    st.role = 'contador'
    abrir('/ventas?tab=productos')
    await screen.findByTestId('vista')
    expect(document.querySelector('.vt-seccion')).toBeNull()
    fireEvent.click(pestana('Ajustes'))
    await screen.findByText('metas')
    expect(document.querySelector('.vt-seccion')).toBeNull()
  })
  it('borrar una competencia vuelve a leer sin desarmar la pestaña ni cerrar las otras secciones', async () => {
    vi.stubGlobal('confirm', () => true)
    st.comps = async () => [comp('a', '2026-11-16', '2026-11-18')]
    abrir('/ventas?tab=equipo&v=lineas')
    await screen.findByText('salolineas')
    fireEvent.click(seccion('Competencias'))
    const borrar = await screen.findByRole('button', { name: 'Eliminar Competencia a' })
    st.comps = async () => []
    fireEvent.click(borrar)
    await screen.findByText('Sin competencias')
    expect(abiertas().sort()).toEqual(['competencias', 'salolineas'])
    expect(st.montadas).toEqual(['equipo', 'salolineas'])
  })
})

describe('teclado y lector de pantalla', () => {
  it('cada sección es un título con un botón que dice si está abierta, y su contenido lleva su nombre', async () => {
    abrir('/ventas?tab=ajustes')
    await screen.findByTestId('vista')
    expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual([expect.stringContaining('Metas'), expect.stringContaining('Catálogo'), expect.stringContaining('Mesas internas')])
    const b = seccion('Catálogo')
    expect(b.getAttribute('aria-expanded')).toBe('false')
    expect(document.getElementById(b.getAttribute('aria-describedby')!)!.textContent).toContain('rinde')
    fireEvent.click(b)
    await screen.findByText('config')
    expect(b.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('region', { name: 'Catálogo' }).id).toBe(b.getAttribute('aria-controls'))
  })
  it('la pantalla dice en qué pestaña se está, con el nombre del menú', async () => {
    abrir('/ventas?tab=equipo')
    await screen.findByTestId('vista')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Equipo de Ventas')
  })
})

describe('la fila de pestañas', () => {
  it('avisa de qué lado hay más', () => {
    expect(ladosConMas({ scrollLeft: 0, clientWidth: 390, scrollWidth: 640 })).toEqual({ izq: false, der: true })
    expect(ladosConMas({ scrollLeft: 120, clientWidth: 390, scrollWidth: 640 })).toEqual({ izq: true, der: true })
    expect(ladosConMas({ scrollLeft: 249.5, clientWidth: 390, scrollWidth: 640 })).toEqual({ izq: true, der: false })
    expect(ladosConMas({ scrollLeft: 0, clientWidth: 900, scrollWidth: 900 })).toEqual({ izq: false, der: false })
  })

  describe('con el CSS de la app', () => {
    const hoja = document.createElement('style')
    beforeAll(() => {
      hoja.textContent = ['src/styles/estandar.css', 'src/index.css', 'src/shared/layout/AppShell.css', 'src/modules/ventas/ventasNav.css']
        .map(f => readFileSync(join(process.cwd(), f), 'utf8')).join('\n')
    })
    const ancho = (width: number) => (window as unknown as { happyDOM: { setViewport: (v: object) => void } }).happyDOM.setViewport({ width, height: 844 })
    beforeEach(() => { document.head.appendChild(hoja) })
    afterEach(() => { hoja.remove(); ancho(1024) })
    const seVe = (e: Element) => getComputedStyle(e).display !== 'none'
    it.each([[390, true], [1023, true], [1024, false], [1280, false]])('a %i px se ve = %s (en la compu manda el menú lateral)', async (px, si) => {
      ancho(px)
      abrir('/ventas?tab=equipo')
      await screen.findByTestId('vista')
      expect(seVe(document.querySelector('.vt-pestanas-caja')!)).toBe(si)
      expect(seVe(document.querySelector('.shell-lateral')!)).toBe(!si)
    })
    it('ningún texto de menos de 12 px donde los había: «111» y «222» en Por línea, «Guardar metas» en la compu', () => {
      const conLineas = document.createElement('style')
      conLineas.textContent = readFileSync(join(process.cwd(), 'src/modules/ventas/ventasEnVivo.css'), 'utf8')
      document.head.appendChild(conLineas)
      ancho(1280)
      const { container } = render(<div className="vt-module"><p className="apos-nota"><code>111</code></p><button className="tips-btn-teal">Guardar metas</button></div>)
      try {
        for (const e of container.querySelectorAll('code, button')) expect(parseFloat(getComputedStyle(e).fontSize), e.textContent!).toBeGreaterThanOrEqual(13)
      } finally { conLineas.remove() }
    })
    it('sin el menú lateral, la fila queda también en la compu', async () => {
      ancho(1280)
      render(<MemoryRouter initialEntries={['/ventas']}><VentasModule /></MemoryRouter>)
      await screen.findByTestId('vista')
      expect(seVe(document.querySelector('.vt-pestanas-caja')!)).toBe(true)
    })
  })
})
