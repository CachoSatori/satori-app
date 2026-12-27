// @vitest-environment happy-dom
// 326 · Lo que ve gerencia en «Consumo», con las respuestas reales de la base (siembra ficticia de su batería).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const H = vi.hoisted(() => { const f = vi.fn(); return { consumoLeer: f, consumoProductoLeer: f } })
const F = vi.hoisted(() => ({ fueraCosto: vi.fn(), anular: vi.fn(async () => ({ tipo: 'ok' })), leer: vi.fn(async () => ({ ok: true, data: { jefes: [], jefe: null, comidas: [], platos: [], productos: [], ultima: null, anotado: [], pos: [], sin_detalle: [] } })) }))
vi.mock('../../../shared/api/invConsumo', () => H)
vi.mock('../../../shared/api/invFuera', () => ({ fueraCosto: F.fueraCosto, fueraGerencia: (local: string, areas: string[]) => ({ modo: 'gerencia', local, areas, leer: F.leer, anotar: vi.fn(async () => ({ tipo: 'ok' })), anular: F.anular, comidaNueva: vi.fn() }) }))
vi.mock('../useAngosto', () => ({ useAngosto: () => false }))
import { ConsumoArea } from './ConsumoArea'
import { parsearConsumo } from './consumoLogica'
import { parsearCosto } from './fueraLogica'
import { BARRA_322 } from './respuesta322.testutil'
import { BARRA_326, COSTO_326 } from './respuesta326.testutil'

const plano = (e: HTMLElement) => (e.textContent ?? '').replace(/\s/g, ' ')
const abrir = async () => { render(<ConsumoArea local="l" area="barra" />); return screen.findByTestId('fuera-gerencia').then(async g => { await within(g).findByTestId('renglon-personal'); return within(g) }) }
beforeEach(() => { H.consumoProductoLeer.mockResolvedValue({ ok: true, data: parsearConsumo(BARRA_326) }); F.fueraCosto.mockResolvedValue({ ok: true, data: parsearCosto(COSTO_326) }) })
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('los tres renglones', () => {
  it('con su costo, «al menos» si falta algo, y cuántas anotaciones', async () => {
    const g = await abrir()
    expect(plano(g.getByTestId('renglon-personal'))).toMatch(/^Comida del personal 4 anotacionesal menos ₡ 25 844/)
    expect(plano(g.getByTestId('renglon-cortesia_comida'))).toMatch(/^Cortesías · comida 3 anotaciones₡ 9 262/)
    expect(plano(g.getByTestId('renglon-cortesia_bebida'))).toMatch(/^Cortesías · bebida 5 anotacionesal menos ₡ 6 400/)
  })
  it('cada fila dice qué, cuánto, quién la anotó y de dónde vino; avisa el posible repetido', async () => {
    const t = plano((await abrir()).getByTestId('renglon-cortesia_comida'))
    expect(t).toContain('mié 4-nov, mediodía · «Ficha Ficticia T3 322» · 1 porción · ₡ 1 544cortesía: un error o una demora · anotó Jefa Ficticia desde Tablet ficticia')
    expect(t).toContain('el PoS la marcó «VENTA»; dijo qué fue Jefa Ficticia'); expect(t).toContain('Posible repetido'); expect(t).toContain('la marcó el PoS')
  })
  it('lo que falta, a la vista: sin costo con su motivo, sin detalle, días sin anotar y anuladas', async () => {
    const g = await abrir()
    expect(plano(g.getByTestId('fuera-sin-costo'))).toMatch(/^Sin costo todavía: 2 .*la ficha no está publicada\..*falta ligar un ingrediente: Ingrediente Ficticio ISP 322\./)
    expect(plano(g.getByTestId('fuera-sin-costo'))).toContain('«Ficha Ficticia BOR 322» · 1 porción · —')      // nunca ₡ 0
    expect(plano(g.getByTestId('fuera-genericas'))).toMatch(/^Cortesías sin detalle: 2 .*«VENTA» × 2/); expect(plano(g.getByTestId('fuera-genericas'))).not.toContain('₡')
    expect(plano(g.getByTestId('fuera-dias'))).toMatch(/: 4 .*jue 5-nov · vie 6-nov · sáb 7-nov · dom 8-nov/)
    expect(plano(g.getByTestId('fuera-anuladas'))).toContain('Anotó Jefe Ficticio · anuló Ficticio MA')
  })
  it('anular pide confirmar, va con el área de la anotación y vuelve a leer el consumo', async () => {
    const g = await abrir(); const u = userEvent.setup(); const n = H.consumoProductoLeer.mock.calls.length; const fila = within(g.getByTestId('renglon-cortesia_bebida')).getAllByRole('button', { name: 'Anular' })
    await u.click(fila[0]); expect(F.anular).not.toHaveBeenCalled(); await u.click(within(g.getByTestId('renglon-cortesia_bebida')).getByRole('button', { name: 'Sí, anular' }))
    expect(F.anular).toHaveBeenCalledWith('barra', null, expect.stringMatching(/^id/)); expect(H.consumoProductoLeer.mock.calls.length).toBeGreaterThan(n)
  })
  it('nunca se anotó comida del personal: lo dice; no muestra un cero como si estuviera todo', async () => {
    F.fueraCosto.mockResolvedValue({ ok: true, data: parsearCosto({ ...COSTO_326, empezo: null, dias_sin_personal: [] }) })
    expect(plano((await abrir()).getByTestId('fuera-dias'))).toContain('Todavía no se anotó ninguna comida del personal')
  })
  it('«Decir qué fue» abre la pantalla en Cortesía, con día para elegir solo al anotar; sin ₡', async () => {
    const g = await abrir(); await userEvent.setup().click(g.getByRole('button', { name: 'Decir qué fue: un trago' }))
    const p = await screen.findByTestId('fuera'); expect(plano(p)).toContain('· Barra ·'); expect(within(p).getByRole('button', { name: 'Cortesía' }).getAttribute('aria-pressed')).toBe('true'); expect(plano(p)).not.toContain('₡')
  })
  it('base sin la 326: no se ofrece nada y «Consumo» sigue igual', async () => {
    F.fueraCosto.mockResolvedValue({ ok: false, falta: true, error: 'x' }); H.consumoProductoLeer.mockResolvedValue({ ok: true, data: parsearConsumo(BARRA_322) })
    render(<ConsumoArea local="l" area="barra" />); expect(plano(await screen.findByTestId('consumo-como'))).toContain('La comida del personal todavía no se anota (el PoS marcó 7): queda dentro de la diferencia.')
    expect(screen.queryByTestId('fuera-gerencia')).toBeNull(); expect(screen.queryByTestId('consumo-costo-area')).toBeNull()
  })
})

describe('la diferencia de arriba', () => {
  it('el costo del área sale sin lo que se fue aparte (RC-14), y «debió gastarse» dice sus tres partes', async () => {
    await abrir()
    expect(plano(screen.getByTestId('consumo-costo-area'))).toBe('Costo de Barra, sin cortesías ni comida del personal: ₡ 199 500')
    expect(plano(screen.getByTestId('consumo-como'))).toMatch(/lo vendido ₡ 167 760 \+ cortesías ₡ 5 400 \+ comida del personal ₡ 9 600\)\. 2 anotaciones tienen la ficha incompleta/)
  })
  it('un producto anotado que ninguna ficha lleva lo dice en su fila; el detalle dice qué se anotó, sin nombres', async () => {
    await abrir()
    expect(plano(screen.getByTestId('seccion-sin_ficha'))).toContain('de eso, anotado aparte (cortesía o comida del personal): 1 botella')
    const id = BARRA_326.detalle.producto_id; await userEvent.setup().click(within(screen.getByTestId(`consumo-${id}`)).getByRole('button', { name: /›/ }))
    const t = plano(await screen.findByTestId('detalle-anotado')); expect(t).toContain('Ficha Ficticia TA 322: 0,4 botella para el personal'); expect(t).toContain('Ficha Ficticia TB 322: 0,12 botella de cortesía'); expect(t).not.toMatch(/Jef[ea] /)
  })
})
