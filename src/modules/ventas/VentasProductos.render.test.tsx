// @vitest-environment happy-dom
//
// Ventas v2 · 3.2 — «Productos» definitiva en el DOM: lee `pos_ventas_productos` (período + bases, ≤ 3 pedidos), con la
// barra global; cada cambio nombra su base y sus fechas; la ingeniería de menú solo para owner y manager (SPEC §6);
// estados de carga, error, vacío y «Hoy». Datos ficticios; reloj de noche en CR (23:30 CR = 05:30 UTC).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { useEffect } from 'react'

let role = 'owner'
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { role } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))

const locales = vi.hoisted(() => ({ lista: [{ id: 'santa-teresa', nombre: 'Local A' }] as { id: string; nombre: string }[] }))
const mix = vi.hoisted(() => ({ getVentasMix: vi.fn(() => new Promise(() => {})) }))
vi.mock('../../shared/api/ventasMix', async orig => ({ ...(await orig<typeof import('../../shared/api/ventasMix')>()), ...mix }))
vi.mock('./resumenV2Datos', () => ({ getLocalesVentas: vi.fn(async () => locales.lista) }))

const api = vi.hoisted(() => ({ getVentasProductos: vi.fn() }))
vi.mock('../../shared/api/posNdf', async orig => ({ ...(await orig<typeof import('../../shared/api/posNdf')>()), getVentasProductos: api.getVentasProductos }))

import { parsearVentasProductos } from '../../shared/api/posNdf'
import { abrirSeccion, pantallaDe } from './barraVentas.testutil'
import VentasProductos from './VentasProductos'
import { fi } from './ventasUtils'

const FAMILIAS = [[2, 'ENTRADAS', 'comida', 1], [5, 'BEBIDAS', 'bebida', 1], [17, 'X CORTESIAS', 'cortesia', 1]]
const delPeriodo = (k: number) => parsearVentasProductos({
  productos: [
    ['10', 'GYOZA', 2, 'salon', 10, 50_000_00 * k, 8, 'comida', 0],
    ['30', 'CERVEZA', 5, 'salon', 30, 30_000_00, 20, 'bebida', 0],
    ['31', 'SAKE', 5, 'delivery', 2, 10_000_00, 2, 'bebida', 0],
    ['99', 'REGALO', 17, 'salon', 1, 5_000_00, 1, 'cortesia', 0],
  ],
  meses: [], catalogo: [['10', 'GYOZA', 2, 1, '2025-01-01', '2026-11-18', 'comida'], ['77', 'TEMPURA', 2, 1, '2025-01-01', '2026-09-01', 'comida']],
  familias: FAMILIAS, sin_lineas: { facturas: 0, cts: 0 }, neta_cts: 50_000_00 * k + 40_000_00,
})

const ultima = { url: '' }
function Url() { const l = useLocation(); useEffect(() => { ultima.url = l.search }, [l]); return null }
const abrir = (q: string) => render(<MemoryRouter initialEntries={[`/ventas?tab=productos&${q}`]}><VentasProductos /><Url /></MemoryRouter>)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-19T05:30:00Z'))   // 18-nov 23:30 CR
  role = 'owner'
  locales.lista = [{ id: 'santa-teresa', nombre: 'Local A' }]
  api.getVentasProductos.mockReset()
  api.getVentasProductos.mockImplementation(async (_l: string, desde: string) => delPeriodo(desde === '2026-10-01' ? 2 : 1))
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('buscador (viene del «Mix» viejo)', () => {
  const buscar = async (texto: string, q = 'p=mes&d=2026-10-01') => {
    abrir(q)
    await screen.findByRole('table', { name: 'Mix por categoría' })
    await abrirSeccion('Los más vendidos')
    fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar un producto' }), { target: { value: texto } })
  }
  const nombres = () => within(screen.getByRole('table', { name: 'Productos encontrados' })).getAllByRole('row').slice(1).map(r => r.textContent)

  it('vacío, los más vendidos; escrito, los que coinciden por nombre o código, con su venta', async () => {
    await buscar('')
    expect(screen.getByRole('table', { name: 'Los más vendidos' })).toBeTruthy()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'CERVÉZA' } })
    expect(screen.queryByRole('table', { name: 'Los más vendidos' })).toBeNull()
    expect(nombres()).toEqual([`CERVEZABebida${fi(30_000)}30${fi(1_000)}`])
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '31' } })
    expect(nombres()).toHaveLength(1)
    expect(nombres()[0]).toContain('SAKE')
  })

  it('respeta el canal, dice cuáles no vendieron y no mezcla las cortesías', async () => {
    await buscar('sake', 'p=mes&d=2026-10-01&canal=salon')
    expect(screen.queryByRole('table', { name: 'Productos encontrados' })).toBeNull()
    expect(document.body.textContent).toContain('Ningún producto vendido en el período por este canal coincide.')
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'tempura' } })
    expect(document.body.textContent).toContain('Sin ventas en el período: TEMPURA.')
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'regalo' } })
    expect(document.body.textContent).toContain('están en «Regalías»')
    expect(api.getVentasProductos).toHaveBeenCalledTimes(3)          // buscar no lee nada
  })
})

describe('lo que vino de «Mix» e «Ing. Menú» (PR 9)', () => {
  const linea = (rotulo: string) => [...document.querySelectorAll('[data-bloque="ticket-item"] dt')].find(e => e.textContent === rotulo)!.nextElementSibling!
  const ver = async (q: string) => { abrir(q); await screen.findByRole('table', { name: 'Mix por categoría' }) }

  it('ticket por ítem y unidades: los de la tabla, contra las dos bases, y siguen el canal', async () => {
    await ver('p=mes&d=2026-10-01')
    // ₡140.000 ÷ 42 vendidas; la base, ₡90.000 ÷ 42.
    expect(linea('Ticket por ítem').querySelector('strong')!.textContent).toBe(fi(3_333))
    expect([...linea('Ticket por ítem').querySelectorAll('[data-base]')].map(b => b.textContent)).toEqual([`▲ +55,6 % anterior (${fi(2_143)})`, `▲ +55,6 % año pasado (${fi(2_143)})`])
    expect(linea('Unidades').querySelector('strong')!.textContent).toBe('42')
    cleanup()
    await ver('p=mes&d=2026-10-01&canal=delivery')
    expect(linea('Ticket por ítem').querySelector('strong')!.textContent).toBe(fi(5_000))
    expect(linea('Unidades').querySelector('strong')!.textContent).toBe('2')
  })

  it('«Unidades» dice cuántas fueron en ₡0, sin el empaque ni las personas, y sin ninguna no lo dice', async () => {
    let cero = 3
    api.getVentasProductos.mockImplementation(async () => {
      const r = delPeriodo(1), [gyoza, ...resto] = r.productos
      return { ...r, productos: [{ ...gyoza, unidadesCero: cero }, ...resto, { ...gyoza, codigo: '688', nombre: 'EMPAQUE FICTICIO', familia: 19, categoria: 'pax', unidades: 9, unidadesCero: 4, montoCts: 0 }] }
    })
    await ver('p=mes&d=2026-10-01')
    expect([...linea('Unidades').children].slice(0, 2).map(e => e.textContent)).toEqual(['42', '3 en ₡0'])
    cleanup(); cero = 0
    await ver('p=mes&d=2026-10-01')
    expect(linea('Unidades').textContent).not.toContain('en ₡0')
  })

  it('el artículo de personas (PAX) sigue en su fila, pero no suma en «Unidades» ni en el ticket, tampoco en las bases', async () => {
    api.getVentasProductos.mockImplementation(async (_l: string, desde: string) => {
      const r = delPeriodo(1), n = desde === '2026-10-01' ? 90 : 7
      return { ...r, productos: [...r.productos, { ...r.productos[0], codigo: '677', nombre: 'PAX', familia: 19, categoria: 'pax', unidades: n, unidadesCero: n, montoCts: 0 }] }
    })
    await ver('p=mes&d=2026-10-01')
    expect(document.querySelector('tr[data-categoria="pax"]')!.textContent).toContain('90')
    expect(linea('Unidades').querySelector('strong')!.textContent).toBe('42')
    expect([...linea('Unidades').querySelectorAll('[data-base]')].map(b => b.textContent!.match(/\((.+)\)/)![1])).toEqual(['42', '42'])
    expect(linea('Unidades').textContent).not.toContain('en ₡0')
    expect(linea('Ticket por ítem').querySelector('strong')!.textContent).toBe(fi(2_143))
    expect(document.body.textContent).toContain('Ninguna de las dos cuenta la fila «Pax»: ni el artículo de personas ni el empaque')
  })

  it('en la compu, el producto dice qué parte es de su sección y su cambio', async () => {
    await ver('p=mes&d=2026-10-01')
    const tabla = screen.getByRole('table', { name: 'Mix por categoría' })
    fireEvent.click(within(tabla).getByRole('button', { name: /Bebida/ }))
    fireEvent.click(within(tabla).getByRole('button', { name: /BEBIDAS/ }))
    expect([...tabla.querySelectorAll('tr[data-producto] td:nth-child(2) .vt-de-seccion')].map(e => e.textContent)).toEqual(['75,0 % de Bebida', '25,0 % de Bebida'])
    expect(tabla.querySelector('tr[data-producto] td:nth-child(3)')!.textContent).toBe('0,0 ptsde Bebida')
  })

  it('popularidad: comida y bebida por separado, cada una con sus productos y su umbral', async () => {
    await ver('p=mes&d=2026-10-01')
    await abrirSeccion('Ingeniería de menú')
    const filas = (n: string) => within(screen.getByRole('table', { name: n })).getAllByRole('row').slice(1).map(r => [...r.children].map(c => c.textContent))
    expect(filas('Popularidad de comida')).toEqual([['GYOZA', '10', '100,0 %', 'Sí']])
    expect(filas('Popularidad de bebida')).toEqual([['CERVEZA', '30', '93,8 %', 'Sí'], ['SAKE', '2', '6,3 %', 'No']])
    expect(document.querySelector('[data-bloque="popularidad-bebida"]')!.textContent).toContain('0,70 ÷ 2 bebidas (35,0 %)')
  })

  it('sin comida en el canal, queda solo la de bebida; el contador no ve ninguna', async () => {
    await ver('p=mes&d=2026-10-01&canal=delivery')
    expect(screen.getByText('Popularidad de bebida · 1 de 1 populares')).toBeTruthy()
    cleanup(); role = 'contador'
    await ver('p=mes&d=2026-10-01')
    expect(screen.queryByText('Ingeniería de menú')).toBeNull()
  })
})

describe('VentasProductos', () => {
  it.each(['owner', 'manager', 'contador'])('%s ve el mix por categoría con la neta de «Resumen» y lo que no es venta aparte', async r => {
    role = r
    abrir('p=mes&d=2026-10-01')
    const tabla = await screen.findByRole('table', { name: 'Mix por categoría' })
    expect([...tabla.querySelectorAll('tbody tr[data-categoria]')].map(x => x.getAttribute('data-categoria'))).toEqual(['comida', 'bebida', 'total'])
    expect(screen.getByTestId('productos-neta').textContent).toBe(fi(140_000))
    expect(document.querySelector('[data-bloque="fuera-de-venta"]')!.textContent).toContain('Regalías')
  })

  it('lee período + 2 bases (3 pedidos como máximo), por día CR, del local por defecto (Santa Teresa)', async () => {
    abrir('p=mes&d=2026-10-01')
    await screen.findByRole('table', { name: 'Mix por categoría' })
    expect(api.getVentasProductos).toHaveBeenCalledTimes(3)
    expect(api.getVentasProductos).toHaveBeenCalledWith('santa-teresa', '2026-10-01', '2026-10-31')
    for (const c of api.getVentasProductos.mock.calls) expect(c[1] <= c[2] && /^\d{4}-\d{2}-\d{2}$/.test(c[1])).toBe(true)
  })

  it('cada cambio en puntos nombra su base y sus fechas (criterio 5)', async () => {
    abrir('p=mes&d=2026-10-01')
    const tabla = await screen.findByRole('table', { name: 'Mix por categoría' })
    const cab = [...tabla.querySelectorAll('thead th[data-base]')].map(th => th.textContent)
    expect(cab).toHaveLength(2)
    for (const c of cab) expect(c).toMatch(/^vs .+\(.+\)$/)
    expect(screen.getByTestId('productos-bajada').textContent).toMatch(/pts contra .+\(/)
  })

  it('la ingeniería de menú (popularidad) la ven owner y manager; el contador no (§6)', async () => {
    for (const [r, ve] of [['owner', true], ['manager', true], ['contador', false]] as const) {
      cleanup(); role = r
      abrir('p=mes&d=2026-10-01')
      await screen.findByRole('table', { name: 'Mix por categoría' })
      expect(!!screen.queryByRole('button', { name: 'Ingeniería de menú' }), r).toBe(ve)
      if (!ve) continue
      expect(document.querySelector('[data-bloque="popularidad"]')).toBeNull()
      await abrirSeccion('Ingeniería de menú')
      expect(document.querySelector('[data-bloque="popularidad"]')).toBeTruthy()
    }
  })

  it('el canal queda en la URL y cambia la neta (delivery: solo lo suyo)', async () => {
    abrir('p=mes&d=2026-10-01')
    await screen.findByRole('table', { name: 'Mix por categoría' })
    fireEvent.click(within(screen.getByRole('group', { name: 'Canal' })).getByRole('button', { name: 'Delivery' }))
    await vi.waitFor(() => expect(ultima.url).toContain('canal=delivery'))
    expect(screen.getByTestId('productos-neta').textContent).toBe(fi(10_000))
  })

  it('«Sin ventas en el período» lista los activos que no vendieron', async () => {
    abrir('p=mes&d=2026-10-01')
    await screen.findByRole('table', { name: 'Mix por categoría' })
    await abrirSeccion('Sin ventas en el período')
    expect(within(screen.getByRole('table', { name: 'Sin ventas en el período' })).getByText('TEMPURA')).toBeTruthy()
  })

  it('error: lo avisa y no pinta números', async () => {
    api.getVentasProductos.mockRejectedValue(new Error('No autorizado para este local'))
    abrir('p=mes&d=2026-10-01')
    expect((await screen.findByRole('alert')).textContent).toContain('No se pudo leer el PoS. Tocá «Reintentar»')
    expect(document.body.textContent).not.toContain('No autorizado')
    expect(screen.queryByRole('table', { name: 'Mix por categoría' })).toBeNull()
  })

  it('carga y vacío', async () => {
    const soltar: ((v: unknown) => void)[] = []
    api.getVentasProductos.mockImplementation(() => new Promise(r => { soltar.push(r) }))
    abrir('p=ayer')
    expect(screen.getByRole('status').textContent).toContain('Leyendo los productos del PoS')
    const vacio = (parsearVentasProductos({ productos: [], meses: [], catalogo: [], familias: [], sin_lineas: { facturas: 0, cts: 0 }, neta_cts: 0 }))
    await vi.waitFor(() => expect(soltar.length).toBeGreaterThan(0))
    soltar.forEach(f => f(vacio))
    await vi.waitFor(() => expect(screen.queryByTestId('productos-vacio')).toBeTruthy())
  })

  it('«Hoy» no se lee (está en curso)', async () => {
    abrir('p=hoy')
    expect(document.querySelector('.vt2-hoy')!.textContent).toMatch(/Hoy está en curso/)
    expect(api.getVentasProductos).not.toHaveBeenCalled()
  })

  it('multi-local: con dos locales aparece el selector y se lee el de la URL', async () => {
    locales.lista = [{ id: 'santa-teresa', nombre: 'Local A' }, { id: 'nosara', nombre: 'Local B' }]
    abrir('p=mes&d=2026-10-01&local=nosara')
    await screen.findByRole('table', { name: 'Mix por categoría' })
    expect(screen.getByLabelText('Local')).toBeTruthy()
    expect(api.getVentasProductos).toHaveBeenCalledWith('nosara', '2026-10-01', '2026-10-31')
  })

  // Rediseño dic-2026, PR 6.
  it('a la vista: el canal, la bajada, el mix y «Suben y bajan»; lo demás cerrado, y cerrado no lee nada', async () => {
    mix.getVentasMix.mockClear()
    abrir('p=mes&d=2026-10-01')
    await screen.findByRole('table', { name: 'Mix por categoría' })
    expect([...document.querySelectorAll('.vt-titulo-bloque')].map(e => e.textContent)).toEqual(['Mix por categoría', 'Suben y bajan'])
    const b = [...document.querySelectorAll('.vt-seccion-cab button')]
    expect(b.map(x => x.getAttribute('aria-label'))).toEqual(['Mix por persona', 'Ingeniería de menú', 'Los más vendidos', 'Sin ventas en el período', 'Últimos 12 meses por categoría'])
    expect(b.every(x => x.getAttribute('aria-expanded') === 'false')).toBe(true)
    expect(api.getVentasProductos).toHaveBeenCalledTimes(3)   // el período y sus dos bases
    expect(mix.getVentasMix).not.toHaveBeenCalled()
    await abrirSeccion('Los más vendidos')
    await abrirSeccion('Sin ventas en el período')
    expect(api.getVentasProductos).toHaveBeenCalledTimes(3)
    await abrirSeccion('Mix por persona')
    await vi.waitFor(() => expect(mix.getVentasMix).toHaveBeenCalled())
    expect(api.getVentasProductos).toHaveBeenCalledTimes(3)
    await abrirSeccion('Últimos 12 meses por categoría')
    await vi.waitFor(() => expect(api.getVentasProductos).toHaveBeenCalledTimes(4))
  })

  describe('en el celular', () => {
    beforeEach(() => pantallaDe(390))
    afterEach(() => { cleanup(); pantallaDe(1024) })
    /** Rótulo → valor de un renglón ya abierto (solo lo suyo, no lo de los renglones de adentro). */
    const leer = (li: Element) => ({
      [li.querySelector('.v .rotulo')!.textContent!]: li.querySelector('.v b')!.textContent!,
      ...Object.fromEntries([...li.querySelectorAll(':scope > .vt-lista-mas > dl > div')].map(d => [d.querySelector('dt')!.textContent!, d.querySelector('dd')!.textContent!])),
    })
    it('mix por categoría: categoría → familia → producto al tocar, con los rótulos y valores de la tabla', async () => {
      pantallaDe(1280)
      abrir('p=mes&d=2026-10-01')
      const tabla = await screen.findByRole('table', { name: 'Mix por categoría' })
      const cab = [...tabla.querySelectorAll('thead th')].map(t => t.textContent!)
      const comida = [...tabla.querySelector('tr[data-categoria="comida"]')!.querySelectorAll('td')].map(t => t.textContent!)
      cleanup(); pantallaDe(390)
      abrir('p=mes&d=2026-10-01')
      const lista = await screen.findByRole('list', { name: 'Mix por categoría' })
      expect(screen.queryByRole('table', { name: 'Mix por categoría' })).toBeNull()
      expect([...lista.querySelectorAll('li[data-categoria]')].map(x => x.getAttribute('data-categoria'))).toEqual(['comida', 'bebida', 'total'])
      const li = lista.querySelector('li[data-categoria="comida"]')!
      expect(li.querySelector('.t small')!.textContent).toMatch(new RegExp(`^${comida[1]} de la venta · [+−]?\\d+,\\d pts anterior$`))
      fireEvent.click(li.querySelector('button')!)
      expect(leer(li)).toEqual(Object.fromEntries(cab.slice(1).map((c, i) => [c, comida[i + 1]])))
      const fam = li.querySelector('li[data-familia]')!
      fireEvent.click(fam.querySelector('button')!)
      const prod = fam.querySelector('li[data-producto="10"]')!
      fireEvent.click(prod.querySelector('button')!)
      expect(prod.querySelector('.t b')!.textContent).toBe('GYOZA')
      expect(leer(prod)).toEqual({
        Venta: fi(100_000), '% de la venta': comida[1], Unidades: '10', 'Precio por ítem': fi(10_000),
        // PR 9: su parte de la sección, y contra las mismas bases de arriba.
        '% de Comida': '100,0 %', ...Object.fromEntries(cab.slice(2, 4).map(c => [`% de Comida ${c}`, '0,0 pts'])),
      })
      expect(screen.getByTestId('productos-neta').textContent).toBe(fi(140_000))
    })
    it('«Los más vendidos», «Suben y bajan» y «Sin ventas», también en lista', async () => {
      abrir('p=mes&d=2026-10-01')
      await abrirSeccion('Los más vendidos')
      await abrirSeccion('Sin ventas en el período')
      const top = screen.getByRole('list', { name: 'Los más vendidos' }).querySelector('li')!
      fireEvent.click(top.querySelector('button')!)
      expect(leer(top)).toEqual({ Venta: fi(100_000), Unidades: '10', 'Precio por ítem': fi(10_000) })
      expect(within(screen.getByRole('list', { name: 'Sin ventas en el período' })).getByText('TEMPURA')).toBeTruthy()
      expect(screen.getByRole('list', { name: 'Los que más ganaron' }).textContent).toContain('antes ₡')
      expect(document.querySelectorAll('.vt-section table')).toHaveLength(0)
    })
  })
})
