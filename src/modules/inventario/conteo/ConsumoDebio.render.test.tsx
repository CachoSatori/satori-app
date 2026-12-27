// @vitest-environment happy-dom
// Recetario PR 10 · «Consumo» con lo que debió gastarse, con la respuesta real de la 322 (siembra ficticia de su batería).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const H = vi.hoisted(() => { const f = vi.fn(); return { consumoLeer: f, consumoProductoLeer: f } })
const A = vi.hoisted(() => ({ angosto: false }))
vi.mock('../../../shared/api/invConsumo', () => H)
vi.mock('../../../shared/api/recetarioVinculos', () => ({ leerCandidatos: vi.fn(), ligarVenta: vi.fn() }))
vi.mock('../../../shared/api/invFuera', () => { const no = async () => ({ ok: false, falta: true, error: '' }); return { fueraCosto: no, fueraAparato: (_c: string, local: string, areas: string[]) => ({ modo: 'aparato', local, areas, leer: no, anotar: no, anular: no, comidaNueva: no }) } })   // base sin la 326: no se ofrece nada
vi.mock('../useAngosto', () => ({ useAngosto: () => A.angosto }))
import { ConsumoArea } from './ConsumoArea'
import { parsearConsumo } from './consumoLogica'
import { BARRA_322, COCINA_322 } from './respuesta322.testutil'

const plano = (e: HTMLElement) => (e.textContent ?? '').replace(/\s/g, ' ')
beforeEach(() => { A.angosto = false; H.consumoProductoLeer.mockResolvedValue({ ok: true, data: parsearConsumo(BARRA_322) }) })
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('Consumo · debió gastarse', () => {
  it('arriba: una sola franja, de más y de menos por separado, qué parte se compara y cuánta plata queda afuera', async () => {
    render(<ConsumoArea local="l" area="barra" />)
    const c = plano(await screen.findByTestId('consumo-comparacion'))
    expect(c).toMatch(/De más sin confirmar, hasta\+₡ 28 580De menos, al menos−₡ 2 400/)
    expect(c).toMatch(/Se compara el 91 % de lo gastado: ₡ 196 100 de ₡ 215 500\. Queda afuera: sin ficha ₡ 3 000 · con ficha y sin poder comparar ₡ 15 000/)
    expect(screen.getAllByText(/^Parcial/i, { selector: '.cons-franja strong, .est-aviso strong' }).map(x => x.textContent)).toEqual(['Parcial: las fichas cubren el 91 % de la bebida vendida.'])
    expect(screen.getByTestId('consumo-totales').textContent).toMatch(/1 de 9 productos sin los dos conteos/)
    expect((screen.getByTestId('consumo-como') as HTMLDetailsElement).open).toBe(false)
  })
  it('abierto solo lo seguro; lo que «todavía no se sabe» se ve sin confirmar, sin acusar ni descartar una falta; lo demás, plegado con su plata', async () => {
    render(<ConsumoArea local="l" area="barra" />)
    const m = within(await screen.findByTestId('seccion-mirar'))
    expect(m.getAllByTestId(/^consumo-id\d+$/).map(x => x.dataset.testid)).toEqual(['consumo-id15'])
    const f = screen.getByTestId('seccion-faltan')
    expect(f.closest('details')).toBeNull()
    expect(plano(f)).toMatch(/^Todavía no se sabe: faltan fichas \(1\) hasta \+₡ 27 480Se gastó más de lo que piden las fichas\. Puede ser una ficha sin cargar o una falta real: todavía no se puede afirmar\./)
    expect(plano(f)).toMatch(/ningún borrador de ficha lo lleva/)
    expect(plano(f)).toMatch(/De más, sin confirmar, hasta/)
    expect(plano(f)).not.toMatch(/no es un faltante|puede no faltar nada|sin ligar a un producto/i)
    expect(screen.queryByTestId('seccion-faltan-resto')).toBeNull()
    const x = within(within(f).getByTestId('consumo-id14'))
    expect([x.getByTestId('consumo-se-gasto').textContent, x.getByTestId('consumo-debio').textContent, plano(x.getByTestId('consumo-diferencia')), plano(x.getByTestId('consumo-diferencia-crc'))]).toEqual(['7,5', '5,973', '+1,53 botella', '+₡ 27 480'])
    const s = screen.getByTestId('seccion-sin_ficha') as HTMLDetailsElement
    expect(s.open).toBe(false)
    expect(plano(s)).toMatch(/^Sin ficha \(1\)₡ 3 000/)
    expect(within(s).queryByTestId('consumo-diferencia')).toBeNull()
  })
  it.each([false, true])('a la vista, tres: primero los que ningún borrador lleva; el resto, plegado con su plata (celular: %s)', async angosto => {
    A.angosto = angosto
    // cinco como X: a, b, c, d y e, con cada vez menos plata; a, b y d están en un borrador
    const p = BARRA_322.productos[0]; const g = BARRA_322.grupos[0]
    const xs = ['a', 'b', 'c', 'd', 'e'].map((id, i) => ({ id, crc: 5000 - i * 1000, en: 'abd'.includes(id) }))
    H.consumoProductoLeer.mockResolvedValue({ ok: true, data: parsearConsumo({ ...BARRA_322, teorico: { ...BARRA_322.teorico, borradores_sin_ligar: 2 },
      productos: xs.map(x => ({ ...p, producto_id: x.id, nombre: x.id })), grupos: xs.map(x => ({ ...g, id: x.id, productos: [x.id], diferencia_crc: x.crc, en_borrador: x.en })) }) })
    render(<ConsumoArea local="l" area="barra" />)
    const s = await screen.findByTestId('seccion-faltan'); const resto = screen.getByTestId('seccion-faltan-resto') as HTMLDetailsElement
    const ids = (e: HTMLElement) => within(e).getAllByTestId(/^consumo-[a-e]$/).map(x => x.dataset.testid)
    expect(ids(s)).toEqual(['c', 'e', 'a', 'b', 'd'].map(x => `consumo-${x}`))
    expect(ids(resto)).toEqual(['consumo-b', 'consumo-d'])
    expect(resto.open).toBe(false)
    expect(plano(resto)).toMatch(/^Los otros 2, sin confirmarhasta \+₡ 6 000/)
    expect(plano(s)).toMatch(/\(5\) hasta \+₡ 15 000.*En los borradores hay 2 ingredientes sin ligar a un producto: alguno podría ser de estos\./)
    expect(within(s).getAllByTestId('consumo-borrador').map(x => x.textContent)).toEqual([...Array(2).fill('ningún borrador de ficha lo lleva'), ...Array(3).fill('un borrador de ficha lo lleva')])
  })
  it('con todo ligado no hay franja ni «hasta»; los que salen de varios productos, en un renglón', async () => {
    H.consumoProductoLeer.mockResolvedValue({ ok: true, data: parsearConsumo(COCINA_322) })
    render(<ConsumoArea local="l" area="cocina" />)
    expect(plano(await screen.findByTestId('consumo-comparacion'))).not.toMatch(/al menos|hasta|Queda afuera/)
    expect(screen.queryByTestId('consumo-franja')).toBeNull()
    expect(within(screen.getByTestId('seccion-mirar')).getAllByTestId(/^consumo-id\d+$/).map(x => x.dataset.testid)).toEqual(['consumo-id19', 'consumo-id25'])
    expect(plano(within(screen.getByTestId('seccion-bien')).getByTestId('consumo-id17'))).toMatch(/«Ingrediente Ficticio I3 322» sale de Producto Ficticio P3 y Producto Ficticio P3B.*\+₡ 2 624\+340 g8 940 g₡ 69 0008 6002 productos/)
  })
  it('con días sin ventas cargadas, todo ligado: parcial arriba, en el total y en cada fila, y dice cuántos faltan', async () => {
    const r = { ...COCINA_322, grupos: COCINA_322.grupos.map(g => ({ ...g, parcial: true })), teorico: { ...COCINA_322.teorico, parcial: true, dias_con_venta: 4, dias_sin_venta: 3, comparados: { ...COCINA_322.teorico.comparados, parcial: true } } }
    H.consumoProductoLeer.mockResolvedValue({ ok: true, data: parsearConsumo(r) })
    render(<ConsumoArea local="l" area="cocina" />)
    expect((await screen.findByTestId('consumo-franja')).textContent).toMatch(/^Parcial: faltan las ventas de 3 de los 7 días\./)
    expect(plano(screen.getByTestId('consumo-comparacion'))).toMatch(/De más sin confirmar, hasta/)
    expect(screen.getByTestId('seccion-mirar').textContent).toMatch(/Para mirar \(0\)Nada seguro para mirar: faltan ventas de 3 días/)
    expect(within(screen.getByTestId('seccion-faltan')).getByTestId('consumo-id19').textContent).toMatch(/De más, sin confirmar, hasta/)
  })
  it('un toque en el producto abre los cuatro bloques', async () => {
    render(<ConsumoArea local="l" area="barra" />)
    await userEvent.click(within(await screen.findByTestId('consumo-id14')).getByRole('button', { name: /Producto Ficticio X/, hidden: true }))
    const d = plano(await screen.findByTestId('detalle-id14'))
    expect(H.consumoProductoLeer).toHaveBeenLastCalledWith('l', 'barra', '2026-11-02', '2026-11-09', 'id14')
    expect(d).toMatch(/debió gastarse al menos 5,973 · diferencia hasta \+1,53.*puede errar hasta 0,5 botella/)
    expect(d).toMatch(/1 · Conteos.*Había.*Depósito 322 8 · Frente 322 4,5.*Quedó.*2 · Compras.*a confirmar: no está sumada.*3 · Lo vendido.*VENTA FICTICIA TB × 30 \+ 2 de cortesía = 1,92.*4 · Sin ligar1 código vendido sin ficha podría llevarlo \(3 vendidos\)/)
  })
  it('un código que cambió de ficha sale una vez por ficha, con las unidades de cada una y sin repetir la clave', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const v = { codigo: 'TB', nombre: 'VENTA FICTICIA TB', cortesia: 0, uds_cero: 0, publicada: null, incompleta: false }
    H.consumoProductoLeer.mockResolvedValue({ ok: true, data: parsearConsumo({ ...BARRA_322, detalle: { ...BARRA_322.detalle, vendido: [{ ...v, ficha_id: 'f1', ficha: 'Vieja', uds: 10, vendido: 0.6 }, { ...v, ficha_id: 'f2', ficha: 'Nueva', uds: 20, vendido: 2.4 }] } }) })
    render(<ConsumoArea local="l" area="barra" />)
    await userEvent.click(within(await screen.findByTestId('consumo-id14')).getByRole('button', { name: /Producto Ficticio X/, hidden: true }))
    expect(plano(await screen.findByTestId('detalle-id14'))).toMatch(/TB \(ficha «Vieja»\) × 10 = 0,6 botella.*TB \(ficha «Nueva»\) × 20 = 2,4 botella/)
    expect(error.mock.calls.filter(x => String(x[0]).includes('same key'))).toEqual([])
    error.mockRestore()
  })
  it('en el celular, el número grande es la diferencia, con su rótulo; lo gastado va abajo, con el suyo', async () => {
    A.angosto = true
    render(<ConsumoArea local="l" area="barra" />)
    const t = await screen.findByTestId('consumo-id15')
    expect(plano(t.querySelector('.cons-tarjeta-cab strong') as HTMLElement)).toBe('−₡ 2 400')
    expect(plano(t)).toMatch(/Se gastó de menos, al menos−₡ 2 400−3 udSe gastó42 ₡ 33 600Debió gastarse, al menos45Había \+ entró − quedó48 \+ 24 − 30/)
    expect(plano(screen.getByTestId('consumo-id20'))).toMatch(/Se gastó₡ 3 000/)
  })
  it('sin la 322 en la base se ve como antes, y lo dice', async () => {
    H.consumoProductoLeer.mockResolvedValue({ ok: true, data: parsearConsumo({ ...BARRA_322, teorico: undefined }) })
    render(<ConsumoArea local="l" area="barra" />)
    expect((await screen.findByTestId('consumo-totales')).textContent).toMatch(/debió gastarse — \(todavía no está en la base\)/)
    expect(screen.queryByTestId('consumo-comparacion')).toBeNull()
    expect(screen.queryByRole('columnheader', { name: /Diferencia/ })).toBeNull()
  })
})
