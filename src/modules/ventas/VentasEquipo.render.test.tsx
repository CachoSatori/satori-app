// @vitest-environment happy-dom
//
// Ventas v2 · 3.5.4 · «Equipo» en el DOM, por rol (SPEC-ventas-v2 §5.3, §6 y §12.5). Datos FICTICIOS (la fixture
// del Resumen). Lo que se prueba:
//   · Los tres roles ven TODO «Equipo»: ranking, columnas de evaluación, ICP y ficha (D18, DECISIÓN DEL DUEÑO 23-nov
//     22:35 CR: el contador igual que gerencia; corrige la de las 21:40, que le dejaba solo el ranking).
//   · Cualquier otro rol que llegue a montar la vista ve solo el ranking, sin propinas ni ficha (§6).
//   · La barra global: Santa Teresa por defecto (D16), cada % nombra su base y sus fechas (criterio 5), sin
//     «índice» (criterio 6), «Hoy» no entra. Reloj fijo DE NOCHE en CR (23:30 del 18-nov = 05:30 UTC del 19).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useEffect } from 'react'
import { act, render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import type { Meta } from '../../shared/types/ventas'

let role = 'owner'
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { role } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
const empleados = vi.fn(async () => [] as unknown[])
vi.mock('../../shared/api/admin', () => ({ getAllEmployees: () => empleados() }))
const propinas = vi.fn(async (...a: unknown[]) => { void a; return [] as unknown[] })
vi.mock('./equipoPropinas', () => ({ getPropinasRango: (...a: unknown[]) => propinas(...a) }))

import { datos } from './resumenV2.fixture'
import { armarLectura } from './resumenV2'
import { armarDiasMap } from './ventasDiasDesdePos'

const base = datos('2026-08-20', 90)
const lectura = armarLectura(base.tickets, base.lineas, {})
const pedidos: { fn: string; local: string; desde: string; hasta: string }[] = []
vi.mock('./resumenV2Datos', async orig => ({
  ...(await orig<typeof import('./resumenV2Datos')>()),
  cargarLecturaResumen: vi.fn(async (local: string, p: { desde: string; hasta: string }) => { pedidos.push({ fn: 'resumen', local, desde: p.desde, hasta: p.hasta }); return lectura }),
  cargarLecturaRango: vi.fn(async (local: string, r: { desde: string; hasta: string }) => { pedidos.push({ fn: 'rango', local, desde: r.desde, hasta: r.hasta }); return lectura }),
  getLocalesVentas: vi.fn(async () => [{ id: 'nosara', nombre: 'Local B' }, { id: 'santa-teresa', nombre: 'Local A' }]),
}))
vi.mock('./lineasPeriodo', async orig => ({
  ...(await orig<typeof import('./lineasPeriodo')>()),
  cargarLineasPeriodo: vi.fn(async (local: string, r: { desde: string; hasta: string }) => {
    pedidos.push({ fn: 'lineas', local, desde: r.desde, hasta: r.hasta })
    return armarDiasMap(base.tickets, base.lineas, r, { uploadedAt: 'x', avisar: () => {} })
  }),
}))

// A-001 (mig 255): las tapas por salonero salen de pos_ventas_mix. Ficticio: cada login de la fixture con 40 mesas,
// 20 con tapa, 30 tapas y 100 productos de comida → «Tapas cada 10 productos» 3,0 y «Mesas con tapa» 50,0 %.; 10 con postre y 5
// postres (mig 263) → «Postres cada 10 productos» 0,5 y «Mesas con postre» 25,0 %.
const mixFalla = { si: false }
vi.mock('../../shared/api/ventasMix', async orig => ({
  ...(await orig<typeof import('../../shared/api/ventasMix')>()),
  getVentasMix: vi.fn(async () => {
    if (mixFalla.si) throw new Error('caída de prueba')
    const logins = [...new Set(base.tickets.map(t => t.salonero_login).filter((l): l is string => !!l))]
    return { turnos: [], grupos: [], cuadre: {}, saloneros: logins.map(l => ({
      login: l, diaCR: '2026-11-10', mesas: 40, mesasConTapa: 20, uTapa: 30, uComida: 100, netaTapaCts: 2_000_000, netaComidaCts: 10_000_000,
      mesasConPostre: 10, uPostre: 5 })) }
  }),
}))

import { readFileSync } from 'node:fs'
import VentasEquipo from './VentasEquipo'
import { umbralMuestraChica } from './equipoV2'
import { cargarLecturaRango } from './resumenV2Datos'
import { tocarCifra } from './barraVentas.testutil'
import { COLUMNAS_EQUIPO, GRUPOS_EQUIPO } from './columnasEquipo'

const METAS = { restaurante: {}, margen: {}, global: { promPax: 9_000, bebPax: 0, ratioCB: 0, ticketItem: 0, ventas: 0 }, salMetas: {} } as unknown as Meta

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-19T05:30:00Z'))
  role = 'owner'
  pedidos.length = 0
  propinas.mockClear()
  empleados.mockClear()
})
afterEach(() => { cleanup(); vi.useRealTimers() })

const abrir = async (q = '') => {
  const r = render(<MemoryRouter initialEntries={[`/ventas?tab=equipo${q ? `&${q}` : ''}`]}><VentasEquipo metas={METAS} /></MemoryRouter>)
  await screen.findByRole('table', { name: 'Equipo' })
  return r
}
const grupos = () => within(screen.getByRole('group', { name: 'Columnas de la tabla' })).getAllByRole('button')
const verGrupo = (n: string) => fireEvent.click(grupos().find(b => b.textContent === n)!)
const cabeza = () => [...document.querySelectorAll('table[aria-label="Equipo"] thead th')].map(th => th.textContent)
/** Todas las columnas, pasando por los grupos: «#» y «Salonero» están siempre. */
const encabezados = () => {
  const out = ['#', 'Salonero']
  for (const g of grupos()) {
    fireEvent.click(g)
    expect(cabeza().slice(0, 2)).toEqual(['#', 'Salonero'])
    out.push(...(cabeza().slice(2) as string[]))
  }
  return out
}
const abrirFicha = (tr: Element) => fireEvent.click(tr.querySelector('button')!)
const RANKING = ['#', 'Salonero', 'Venta', 'Personas (PAX)', 'Venta por persona', 'vs equipo de su turno', 'Prom/PAX cargado',
  'Beb/PAX', 'Comida/bebida', 'Prom/plato', 'Ticket/ítem', 'Tapas cada 10 productos', 'Tapas en su venta', 'Mesas con tapa',
  'Postres cada 10 productos', 'Mesas con postre']
const DETALLE = ['ICP', '% meta', 'Días', 'Consistencia', 'Tendencia', 'Racha']

describe('«Equipo» · qué ve cada rol', () => {
  it.each(['owner', 'manager', 'contador'])('%s: el ranking más evaluación e ICP; tocar un salonero abre su ficha (D18: el contador igual)', async r => {
    role = r
    await abrir('p=mes&d=2026-11-17')
    expect(encabezados()).toEqual([...RANKING, ...DETALLE])
    expect(propinas).toHaveBeenCalledWith('2026-11-01', '2026-11-17', 'santa-teresa')
    expect(empleados).toHaveBeenCalled()
    const fila = document.querySelector('table[aria-label="Equipo"] tbody tr')!
    fireEvent.click(fila)
    const ficha = await screen.findByTestId('ficha-salonero')
    expect(screen.getByRole('dialog', { name: fila.getAttribute('data-salonero')! }).contains(ficha)).toBe(true)
    await screen.findByTestId('doce-semanas')
    expect(document.querySelectorAll('[data-testid="doce-semanas"] tbody tr')).toHaveLength(12)
    expect(pedidos).toContainEqual({ fn: 'rango', local: 'santa-teresa', desde: '2026-08-26', hasta: '2026-11-17' })
  })

  it('un rol sin detalle (no debería llegar: la ruta es OMC) ve solo el ranking, sin propinas, empleados ni ficha', async () => {
    role = 'salonero'
    await abrir('p=ayer')
    expect(encabezados()).toEqual(RANKING)
    expect(propinas).not.toHaveBeenCalled()
    expect(empleados).not.toHaveBeenCalled()
    const fila = document.querySelector('table[aria-label="Equipo"] tbody tr')!
    expect(fila.querySelector('button')).toBeNull()
    fireEvent.click(fila)
    expect(screen.queryByTestId('ficha-salonero')).toBeNull()
    expect(document.body.textContent).not.toMatch(/Consistencia|Racha|ficha|12 semanas/)
  })
})

describe('«Equipo» · la barra global', () => {
  it('abre en «Mes», el mes en curso hasta ayer (dueño, 25-dic), y en Santa Teresa aunque otro local venga primero en la lista (D16)', async () => {
    await abrir()
    await waitFor(() => expect(pedidos.some(p => p.fn === 'lineas')).toBe(true))
    expect(pedidos.filter(p => p.fn === 'lineas')).toEqual([{ fn: 'lineas', local: 'santa-teresa', desde: '2026-11-01', hasta: '2026-11-17' }])
    expect((screen.getByLabelText('Local') as HTMLSelectElement).value).toBe('santa-teresa')
  })

  it('criterio 5: cada % de arriba, al tocar la cifra, nombra su base y sus fechas', async () => {
    await abrir('p=mes&d=2026-11-17')
    for (const id of ['vpp', 'personas']) {
      const c = tocarCifra(id)
      expect(c.querySelectorAll('.vt2-delta'), id).toHaveLength(2)
      const bases = [...c.querySelectorAll('[data-base]')]
      expect(bases).toHaveLength(2)
      for (const b of bases) expect(b.textContent).toMatch(/vs .+\(.+\)/)
    }
  })

  it('criterio 6: ninguna medida «índice»', async () => {
    await abrir('p=mes&d=2026-11-17')
    expect(document.body.textContent!.toLowerCase()).not.toContain('índice')
  })

  it('«Hoy» no entra: lo manda a «En vivo» y no lee nada', async () => {
    render(<MemoryRouter initialEntries={['/ventas?tab=equipo&p=hoy']}><VentasEquipo metas={METAS} /></MemoryRouter>)
    expect((await screen.findAllByText(/el ranking de hoy, mientras se vende, se mira en «En vivo»/)).length).toBeGreaterThan(0)
    expect(pedidos.filter(p => p.fn !== 'rango')).toEqual([])
  })

  it('el local de la URL manda si el usuario lo ve', async () => {
    await abrir('p=ayer&local=nosara')
    await waitFor(() => expect(pedidos.some(p => p.fn === 'lineas' && p.local === 'nosara')).toBe(true))
  })
})

describe('«Equipo» · la ficha no deja a la vista un error viejo (menor 2 del verificador del #340)', () => {
  const alerta = () => document.querySelector('[data-testid="ficha-salonero"] [role="alert"]')
  const filasEquipo = () => [...document.querySelectorAll('table[aria-label="Equipo"] tbody tr')]

  it('falla la lectura de las 12 semanas con un salonero; al tocar otro, el error se va y se ven sus 12 semanas', async () => {
    vi.mocked(cargarLecturaRango).mockRejectedValueOnce(new Error('caída de prueba'))
    await abrir('p=mes&d=2026-11-17')
    const [a, b] = filasEquipo()
    expect(b).toBeDefined()
    abrirFicha(a)
    await waitFor(() => expect(alerta()?.textContent).toContain('No se pudo leer el PoS. Tocá «Reintentar»'))
    fireEvent.click(screen.getByRole('button', { name: 'Listo' }))
    abrirFicha(b)
    await screen.findByRole('dialog', { name: b.getAttribute('data-salonero')! })
    await screen.findByTestId('doce-semanas')
    expect(alerta()).toBeNull()
  })

  it('cambiar de período cierra la ficha (se vuelve a leer el equipo): ni el error ni una respuesta tardía quedan a la vista', async () => {
    let rechazar: (e: Error) => void = () => {}
    vi.mocked(cargarLecturaRango).mockImplementationOnce(() => new Promise((_, rej) => { rechazar = rej }))
    await abrir('p=mes&d=2026-11-17')
    abrirFicha(filasEquipo()[0])
    await screen.findByText('Leyendo las 12 semanas…')
    fireEvent.click(screen.getByRole('button', { name: 'Período anterior' }))
    await waitFor(() => expect(pedidos).toContainEqual({ fn: 'lineas', local: 'santa-teresa', desde: '2026-10-01', hasta: '2026-10-31' }))
    await screen.findByRole('table', { name: 'Equipo' })
    rechazar(new Error('tardía de prueba'))
    await new Promise(r => setTimeout(r, 0))
    expect(screen.queryByTestId('ficha-salonero')).toBeNull()
    expect(document.body.textContent).not.toContain('tardía de prueba')
  })
})

describe('«Equipo» · tapas y postres por salonero (A-001, N5–N9)', () => {
  afterEach(() => { mixFalla.si = false })
  it('cada fila trae sus tres columnas de tapas, con el mismo nombre que el resto de la fila', async () => {
    await abrir('p=mes&d=2026-11-17')
    verGrupo('Tapas y postres')
    const fila = document.querySelector('table[aria-label="Equipo"] tbody tr')!
    await waitFor(() => expect(fila.querySelector('[data-col="n5"]')!.textContent).toBe('3,0'))
    expect(fila.querySelector('[data-col="n6"]')!.textContent).toBe('20,0 %')
    expect(fila.querySelector('[data-col="n7"]')!.textContent).toBe('50,0 %')
  })
  it('postres (mig 263): «Postres cada 10 productos» y «Mesas con postre» por fila y en EQUIPO', async () => {
    await abrir('p=mes&d=2026-11-17')
    verGrupo('Tapas y postres')
    const fila = document.querySelector('table[aria-label="Equipo"] tbody tr')!
    await waitFor(() => expect(fila.querySelector('[data-col="n8"]')!.textContent).toBe('0,5'))
    expect(fila.querySelector('[data-col="n9"]')!.textContent).toBe('25,0 %')
    const eq = document.querySelector('tr[data-fila="general"]')!
    expect(eq.querySelector('[data-col="n8"]')!.textContent).toBe('0,5')
    expect(eq.querySelector('[data-col="n9"]')!.textContent).toBe('25,0 %')
    // 390 px: la tabla sigue dentro de su caja con scroll horizontal (no estira la página)
    expect((document.querySelector('table[aria-label="Equipo"]')!.parentElement as HTMLElement).style.overflowX).toBe('auto')
    // misma cantidad de celdas en el pie que en el encabezado
    const n = (tr: Element) => [...tr.children].reduce((s, td) => s + Number(td.getAttribute('colspan') ?? 1), 0)
    expect(n(eq)).toBe(cabeza().length)
  })
  it('si la lectura de tapas falla, las columnas dicen «—» y el resto de «Equipo» sigue', async () => {
    mixFalla.si = true
    await abrir('p=mes&d=2026-11-17')
    verGrupo('Tapas y postres')
    const fila = document.querySelector('table[aria-label="Equipo"] tbody tr')!
    await waitFor(() => expect(fila.querySelector('[data-col="n5"]')!.textContent).toBe('—'))
    verGrupo('Venta')
    expect(document.querySelector('table[aria-label="Equipo"] tbody tr [data-col="venta"]')!.textContent).not.toBe('')
  })
  it.each([[false, '3,0'], [true, '—']])('«Año», donde se piden al final: con la lectura caída = %s, la columna dice %s', async (falla, dice) => {
    mixFalla.si = falla
    await abrir('p=anioALaFecha')
    verGrupo('Tapas y postres')
    await waitFor(() => expect(document.querySelector('table[aria-label="Equipo"] tbody tr [data-col="n5"]')!.textContent).toBe(dice))
  })
})

describe('«Equipo» · los cuatro grupos (rediseño, PR 5)', () => {
  it('22 columnas: ninguna se pierde ni se repite, y cada una en su grupo', async () => {
    expect(COLUMNAS_EQUIPO.length + 2).toBe(22)
    expect(new Set(COLUMNAS_EQUIPO.map(c => c.id)).size).toBe(20)
    await abrir('p=mes&d=2026-11-17')
    const ve: Record<string, unknown> = {}
    for (const g of GRUPOS_EQUIPO) { verGrupo(g.nombre); ve[g.nombre] = cabeza().slice(2) }
    expect(ve).toEqual({
      'Venta': ['Venta', 'Personas (PAX)', 'Venta por persona', 'vs equipo de su turno', 'Prom/PAX cargado'],
      'Consumo': ['Beb/PAX', 'Comida/bebida', 'Prom/plato', 'Ticket/ítem'],
      'Tapas y postres': ['Tapas cada 10 productos', 'Tapas en su venta', 'Mesas con tapa', 'Postres cada 10 productos', 'Mesas con postre'],
      'Evaluación': DETALLE,
    })
  })
  it('ordenar por una cifra muestra el grupo donde está', async () => {
    await abrir('p=mes&d=2026-11-17')
    const puesto = () => grupos().filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.textContent)
    expect(puesto()).toEqual(['Venta'])
    for (const [o, g] of [['ticketItem', 'Consumo'], ['dias', 'Evaluación'], ['venta', 'Venta']]) {
      fireEvent.change(screen.getByLabelText('Ordenar por'), { target: { value: o } })
      expect(puesto()).toEqual([g])
    }
  })
  it('las 12 semanas se leen recién al abrir la ficha; la nota larga está en «Cómo se calcula»', async () => {
    await abrir('p=mes&d=2026-11-17')
    expect(pedidos.filter(p => p.fn === 'rango')).toEqual([])
    const calc = screen.getByText('Cómo se calcula').closest('details')!
    expect(calc.open).toBe(false)
    for (const t of ['Venta por persona:', 'Tapas (de la caja', 'ICP = propina', 'Racha = ']) expect(calc.textContent).toContain(t)
  })
})

describe('«Equipo» · en el celular (rediseño, PR 5)', () => {
  const ancho = (width: number) => (window as unknown as { happyDOM: { setViewport: (v: object) => void } }).happyDOM.setViewport({ width, height: 844 })
  beforeEach(() => ancho(390))
  afterEach(() => { cleanup(); ancho(1024) })
  const abrirLista = async (q: string) => {
    render(<MemoryRouter initialEntries={[`/ventas?tab=equipo&${q}`]}><VentasEquipo metas={METAS} /></MemoryRouter>)
    return screen.findByRole('list', { name: 'Equipo' })
  }
  const renglones = () => [...document.querySelectorAll('ol[aria-label="Equipo"] li[data-salonero]')]

  it('una persona por renglón, con la cifra de «Ordenar por» y su nombre; al cambiar el orden, cambian las dos', async () => {
    await abrirLista('p=mes&d=2026-11-17')
    expect(document.querySelector('table[aria-label="Equipo"]')).toBeNull()
    expect(renglones().length).toBeGreaterThan(1)
    for (const li of renglones()) {
      expect(li.querySelector('.v small')!.textContent).toBe('Venta por persona')
      expect(li.querySelector('.t small')!.textContent).toMatch(/^\d+ días? · \d+,\d % del equipo/)
    }
    fireEvent.change(screen.getByLabelText('Ordenar por'), { target: { value: 'personas' } })
    const n = renglones().map(li => Number(li.querySelector('.v b')!.textContent))
    expect(n).toEqual([...n].sort((a, b) => b - a))
    expect(renglones()[0].querySelector('.v small')!.textContent).toBe('Personas (PAX)')
  })

  it('en gris, quien tiene menos personas que la muestra mínima, y nadie más', async () => {
    await abrirLista('p=rango&desde=2026-11-08&hasta=2026-11-17')
    fireEvent.change(screen.getByLabelText('Ordenar por'), { target: { value: 'personas' } })
    const personas = (li: Element) => Number(li.querySelector('.v b')!.textContent)
    const grises = renglones().filter(li => li.getAttribute('data-muestra-chica') === 'si')
    expect(grises.map(personas)).toEqual(renglones().map(personas).filter(n => n < umbralMuestraChica(10)))
    for (const li of renglones()) expect(li.querySelector('.t small')!.textContent!.includes('muestra chica')).toBe(grises.includes(li))
    expect(grises.length).toBeGreaterThan(0)
    expect(grises.length).toBeLessThan(renglones().length)
    expect(document.querySelector('[data-fila="general"]')!.hasAttribute('data-muestra-chica')).toBe(false)
    // La marca se ve: la regla la pinta de gris.
    expect(readFileSync('src/modules/ventas/ventasNav.css', 'utf8')).toMatch(/\.vt-lista-equipo \[data-muestra-chica\] b \{ color: var\(--c-gris\)/)
  })

  it.each(['owner', 'contador'])('%s: la ficha trae las 20 cifras con el rótulo y el valor de la tabla de la compu', async r => {
    role = r
    ancho(1280)
    await abrir('p=mes&d=2026-11-17')
    await waitFor(() => { verGrupo('Tapas y postres'); expect(document.querySelector('[data-col="n5"]')!.textContent).toBe('3,0') })
    const tabla = new Map<string, Record<string, string>>()
    for (const g of GRUPOS_EQUIPO) {
      verGrupo(g.nombre)
      const nombres = cabeza().slice(2)
      for (const tr of document.querySelectorAll('table[aria-label="Equipo"] tbody tr')) {
        const o = tabla.get(tr.getAttribute('data-salonero')!) ?? {}
        ;[...tr.querySelectorAll('td[data-col]')].forEach((td, i) => { o[nombres[i]!] = td.textContent! })
        tabla.set(tr.getAttribute('data-salonero')!, o)
      }
    }
    cleanup()
    ancho(390)
    await abrirLista('p=mes&d=2026-11-17')
    expect(renglones().map(li => li.getAttribute('data-salonero'))).toEqual([...tabla.keys()])
    for (const [quien, esperado] of tabla) {
      expect(Object.keys(esperado)).toHaveLength(20)
      fireEvent.click(document.querySelector(`li[data-salonero="${quien}"] button`)!)
      const ficha = await screen.findByTestId('ficha-salonero')
      await waitFor(() => expect(ficha.querySelector('[data-col="n5"]')!.textContent).toContain('3,0'))
      const suya = Object.fromEntries([...ficha.querySelectorAll('.vt-ficha-grupo [data-col]')].map(c =>
        [c.querySelector('.est-etq')!.textContent, [...c.querySelectorAll('.est-cifra-val, .est-cifra-nota')].map(x => x.textContent).join('')]))
      expect(suya, quien).toEqual(esperado)
      fireEvent.click(screen.getByRole('button', { name: 'Listo' }))
    }
  })

  // La pestaña con otra pantalla detrás, como en el teléfono: se cuenta en qué paso del historial está.
  const nav: { ir: (n: number) => void; url: string; estado: unknown } = { ir: () => {}, url: '', estado: null }
  function Historial() {
    const l = useLocation(), n = useNavigate()
    useEffect(() => { nav.ir = x => n(x); nav.url = l.pathname + l.search; nav.estado = l.state }, [l, n])
    return l.pathname === '/caja' ? <p>otra pantalla</p> : <VentasEquipo metas={METAS} />
  }
  const URL_EQUIPO = '/ventas?tab=equipo&p=mes&d=2026-11-17'
  const conHistorial = async (entrada: string | { pathname: string; search: string; state: unknown } = URL_EQUIPO) => {
    render(<MemoryRouter initialEntries={['/caja', entrada]} initialIndex={1}><Historial /></MemoryRouter>)
    await screen.findByRole('list', { name: 'Equipo' })
  }
  const abrirPrimera = async () => {
    fireEvent.click(renglones()[0].querySelector('button')!)
    return screen.findByRole('dialog')
  }
  const sinFicha = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

  it('«Atrás» cierra la ficha y sigue en «Equipo»; otro «Atrás» recién sale', async () => {
    await conHistorial()
    await abrirPrimera()
    act(() => nav.ir(-1))
    await sinFicha()
    expect(nav.url).toBe(URL_EQUIPO)
    expect(renglones().length).toBeGreaterThan(1)
    act(() => nav.ir(-1))
    await screen.findByText('otra pantalla')
  })

  it.each([
    ['Listo', () => fireEvent.click(screen.getByRole('button', { name: 'Listo' }))],
    ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
    ['tocar afuera', () => fireEvent.click(document.querySelector('.vt-velo')!)],
    ['dos toques en «Listo»', () => { const b = screen.getByRole('button', { name: 'Listo' }); act(() => { b.click(); b.click() }) }],
  ])('cerrarla con %s no deja pasos de más, ni saca dos: después de verla tres veces, un «Atrás» sale', async (_, cerrar) => {
    await conHistorial()
    for (let i = 0; i < 3; i++) {
      await abrirPrimera()
      cerrar()
      await sinFicha()
      expect(nav.url).toBe(URL_EQUIPO)
    }
    act(() => nav.ir(-1))
    await screen.findByText('otra pantalla')
  })

  it('dos toques en el renglón abren una sola vez', async () => {
    await conHistorial()
    const b = renglones()[0].querySelector('button')!
    act(() => { b.click(); b.click() })
    await screen.findByRole('dialog')
    act(() => nav.ir(-1))
    await sinFicha()
    expect(nav.url).toBe(URL_EQUIPO)
  })

  it('la dirección no cambia con la ficha abierta: compartirla no abre la ficha de nadie', async () => {
    await conHistorial()
    const dialogo = await abrirPrimera()
    expect(nav.url).toBe(URL_EQUIPO)
    expect(nav.url).not.toContain(encodeURIComponent(dialogo.getAttribute('aria-label')!))
    cleanup()
    await conHistorial(nav.url)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('un paso con alguien que no está en el período no abre nada', async () => {
    await conHistorial({ pathname: '/ventas', search: '?tab=equipo&p=mes&d=2026-11-17', state: { fichaEquipo: 'NADIE' } })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('EQUIPO abre los totales; el foco vuelve al renglón al cerrar', async () => {
    await abrirLista('p=mes&d=2026-11-17')
    const b = document.querySelector<HTMLButtonElement>('li[data-fila="general"] button')!
    b.focus()
    fireEvent.click(b)
    const ficha = await screen.findByTestId('ficha-equipo')
    expect([...ficha.querySelectorAll('[data-col]')].map(c => c.getAttribute('data-col'))).toEqual(
      ['venta', 'personas', 'vpp', 'promPax', 'bebPax', 'ratioCB', 'ticketItem', 'n5', 'n6', 'n7', 'n8', 'n9'])
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(b)
  })
})
