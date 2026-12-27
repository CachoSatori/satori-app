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
    expect(plano(g.getByTestId('renglon-personal'))).toMatch(/^Comida del personal 5 anotacionesal menos ₡ 39 106/)
    expect(plano(g.getByTestId('renglon-cortesia_comida'))).toMatch(/^Cortesías · comida 3 anotacionesal menos ₡ 9 262/)
    expect(plano(g.getByTestId('renglon-cortesia_bebida'))).toMatch(/^Cortesías · bebida 5 anotacionesal menos ₡ 6 400/)
  })
  it('cada fila dice qué, cuánto, quién la anotó y de dónde vino; avisa el posible repetido', async () => {
    const t = plano((await abrir()).getByTestId('renglon-cortesia_comida'))
    expect(t).toContain('mié 4-nov, mediodía · «Ficha Ficticia T3 322» · 1 porción · ₡ 1 544cortesía: un error o una demora · anotó Jefa Ficticia desde Tablet ficticia')
    expect(t).toContain('el PoS la marcó «VENTA»; dijo qué fue Jefa Ficticia'); expect(t).toContain('Posible repetido'); expect(t).toContain('la marcó el PoS')
  })
  it('lo que falta, a la vista: sin costo con su motivo, sin detalle, días sin anotar y anuladas', async () => {
    const g = await abrir()
    expect(plano(g.getByTestId('fuera-sin-costo'))).toMatch(/^Sin costo todavía: 2 (?=.*la ficha no está publicada\.).*falta ligar un ingrediente: Ingrediente Ficticio ISP 322\./)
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

describe('lo que no se sabe nunca es ₡ 0 ni un total firme (RC-5, RC-12)', () => {
  it('dos tablets con la misma comida: avisa en las dos filas, y solo en esas', async () => {
    const t = plano((await abrir()).getByTestId('renglon-personal')); expect(t.match(/Posible repetido: lo mismo, en el mismo turno, anotado desde dos aparatos/g)).toHaveLength(2)
  })
  it('un renglón del que no se sabe nada dice «—» y por qué, no ₡ 0', async () => {
    const nada = { crc: 0, al_menos: true, anotaciones: 0, sin_costo: 0 }; F.fueraCosto.mockResolvedValue({ ok: true, data: parsearCosto({ ...COSTO_326, filas: [], renglones: { personal: nada, cortesia_comida: { ...nada, crc: 0.4 }, cortesia_bebida: { ...nada, crc: null } } }) })
    const g = await abrir(); for (const r of ['personal', 'cortesia_comida', 'cortesia_bebida']) expect(plano(g.getByTestId(`renglon-${r}`))).not.toContain('₡')
    expect(plano(g.getByTestId('renglon-personal'))).toContain('Nadie anotó nada en este mes: no se sabe cuánto fue.')
  })
  it('un cero de verdad sí se dice', async () => {
    F.fueraCosto.mockResolvedValue({ ok: true, data: parsearCosto({ ...COSTO_326, filas: [], renglones: { ...COSTO_326.renglones, cortesia_comida: { crc: 0, al_menos: false, anotaciones: 0, sin_costo: 0 } } }) })
    expect(plano((await abrir()).getByTestId('renglon-cortesia_comida'))).toMatch(/₡ 0Nada en este mes\./)
  })
  it.each([[true, true, 'por ahora ₡ 100'], [true, false, 'hasta ₡ 100'], [false, true, 'al menos ₡ 100'], [false, false, '₡ 100']])('costo del área: techo %s, piso %s → %s', async (techo, piso, dice) => {
    const nada = { personal: 0, cortesia: 0, genericas: 0, dias: 0 }
    H.consumoProductoLeer.mockResolvedValue({ ok: true, data: parsearConsumo({ ...BARRA_326, teorico: { ...BARRA_326.teorico, anotado: { ...BARRA_326.teorico.anotado, por_saber: techo ? { ...nada, dias: 1 } : nada }, costo_area: { ...BARRA_326.teorico.costo_area, crc: 100, techo, piso } } }) })
    await abrir(); const t = plano(screen.getByTestId('consumo-costo-area')); expect(t).toContain(`: ${dice}`); expect(t.includes('Falta')).toBe(techo || piso)
  })
  it('costo del área sin ningún dato: «—»', async () => {
    H.consumoProductoLeer.mockResolvedValue({ ok: true, data: parsearConsumo({ ...BARRA_326, teorico: { ...BARRA_326.teorico, costo_area: { ...BARRA_326.teorico.costo_area, crc: null } } }) })
    await abrir(); expect(plano(screen.getByTestId('consumo-costo-area'))).toMatch(/: — · Falta/)
  })
})

describe('la diferencia de arriba', () => {
  it('el costo del área sale sin lo que se fue aparte (RC-14), y «debió gastarse» dice sus tres partes', async () => {
    await abrir()
    expect(plano(screen.getByTestId('consumo-costo-area'))).toBe('Costo de Barra, sin cortesías ni comida del personal: por ahora ₡ 199 500 · Falta la comida del personal de 6 días, 1 cortesía sin decir qué fue y 2 anotaciones o cortesías con la ficha sin terminar; contar o costear algún producto.')
    expect(plano(screen.getByTestId('consumo-como'))).toMatch(/lo vendido ₡ 167 760 \+ cortesías al menos ₡ 5 400 \+ comida del personal al menos ₡ 9 600\)\. Falta la comida del personal de 6 días/)
  })
  it('un producto anotado que ninguna ficha lleva lo dice en su fila; el detalle dice qué se anotó, sin nombres', async () => {
    await abrir()
    expect(plano(screen.getByTestId('seccion-sin_ficha'))).toContain('de eso, anotado aparte (cortesía o comida del personal): 1 botella')
    const id = BARRA_326.detalle.producto_id; await userEvent.setup().click(within(screen.getByTestId(`consumo-${id}`)).getByRole('button', { name: /›/ }))
    const t = plano(await screen.findByTestId('detalle-anotado')); expect(t).toContain('Ficha Ficticia TA 322: 0,4 botella para el personal'); expect(t).toContain('Ficha Ficticia TB 322: 0,12 botella de cortesía'); expect(t).not.toMatch(/Jef[ea] /)
  })
})
