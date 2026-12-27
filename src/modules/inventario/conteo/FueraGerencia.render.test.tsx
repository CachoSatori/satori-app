// @vitest-environment happy-dom
// 326 · Lo que ve gerencia en «Consumo», con las respuestas reales de la base (siembra ficticia de su batería).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const H = vi.hoisted(() => { const f = vi.fn(); return { consumoLeer: f, consumoProductoLeer: f } })
const F = vi.hoisted(() => ({ fueraCosto: vi.fn(), anotar: vi.fn<(x: unknown, reloj: Date) => Promise<{ tipo: string }>>(async () => ({ tipo: 'ok' })), anular: vi.fn(async () => ({ tipo: 'ok' })), leer: vi.fn(async () => ({ ok: true, data: { jefes: [], jefe: null, comidas: [], platos: [], productos: [], ultima: null, anotado: [], pos: [], sin_detalle: [] } })) }))
vi.mock('../../../shared/api/invConsumo', () => H)
const V = vi.hoisted(() => ({ leerCandidatos: vi.fn(), ligarVenta: vi.fn() }))
vi.mock('../../../shared/api/recetarioVinculos', () => V)
vi.mock('../../../shared/api/invFuera', () => ({ fueraCosto: F.fueraCosto, fueraGerencia: (local: string, areas: string[]) => ({ modo: 'gerencia', local, areas, leer: F.leer, anotar: F.anotar, anular: F.anular, comidaNueva: vi.fn() }) }))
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
    expect(plano(g.getByTestId('renglon-cortesia_comida'))).toMatch(/^Cortesías · comida 4 anotacionesal menos ₡ 12 349/)
    expect(plano(g.getByTestId('renglon-cortesia_bebida'))).toMatch(/^Cortesías · bebida 6 anotacionesal menos ₡ 7 480/)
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
    expect(plano(g.getByTestId('fuera-dias'))).toMatch(/: 3 .*jue 5-novNo hubovie 6-novNo hubodom 8-novNo hubo$/)
    expect(plano(g.getByTestId('fuera-anuladas'))).toContain('Anotó Jefe Ficticio · anuló Ficticio MA')
  })
  it('anular pide confirmar, va con el área de la anotación y vuelve a leer el consumo', async () => {
    const g = await abrir(); const u = userEvent.setup(); const n = H.consumoProductoLeer.mock.calls.length; const fila = within(g.getByTestId('renglon-cortesia_bebida')).getAllByRole('button', { name: 'Anular' })
    await u.click(fila[0]); expect(F.anular).not.toHaveBeenCalled(); await u.click(within(g.getByTestId('renglon-cortesia_bebida')).getByRole('button', { name: 'Sí, anular' }))
    expect(F.anular).toHaveBeenCalledWith('barra', null, expect.stringMatching(/^id/)); expect(H.consumoProductoLeer.mock.calls.length).toBeGreaterThan(n)
  })
  it('nunca se anotó comida del personal: lo dice; no muestra un cero como si estuviera todo', async () => {
    F.fueraCosto.mockResolvedValue({ ok: true, data: parsearCosto({ ...COSTO_326, empezo: null, dias_sin_personal: [], dias_anotados: 0, dias_antes: 0 }) })
    expect(plano((await abrir()).getByTestId('fuera-dias-anotados'))).toBe('Comida del personal: 0 de 7 días anotados. Todavía no se anotó ninguna: está dentro de la diferencia.')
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

describe('ronda 3', () => {
  it('una factura entera sin cobrar sale marcada, con su número y cuántas son; un código ligado dice que se sumó solo', async () => {
    const g = await abrir(); const t = plano(g.getByTestId('renglon-cortesia_comida'))
    expect(t.match(/Factura F322-\d+: no se cobró entera/g)).toHaveLength(1); expect(plano(g.getByTestId('fuera-sin-cobrar'))).toMatch(/^1 factura entera no se cobró\. Lo que se sirvió cuenta como cortesía, no como venta/); expect(plano(g.getByTestId('fuera-sin-cobrar'))).toContain('Si se cobra después, acá sigue como cortesía')
    expect(plano(g.getByTestId('renglon-cortesia_bebida'))).toContain('el PoS la marcó «VENTA», ligada a esta ficha')
  })
  it('«N de M días anotados», y por qué dice «al menos»: los de antes de empezar, aparte de los que nadie anotó', async () => {
    F.fueraCosto.mockResolvedValue({ ok: true, data: parsearCosto({ ...COSTO_326, dias_sin_personal: ['2026-11-02', ...COSTO_326.dias_sin_personal] }) })
    const g = await abrir(); expect(plano(g.getByTestId('fuera-dias-anotados'))).toBe('Comida del personal: 2 de 7 días anotados. Por eso dice «al menos»: faltan 2 días de antes de empezar a anotar (mié 4-nov) y 3 días sin anotar.')
    expect(plano(g.getByTestId('fuera-dias'))).toContain('lun 2-novDe antes de empezar a anotar.')
  })
  it('«No hubo» en un día que falta: pide confirmar, va por Cocina con ese día y vuelve a leer; se puede sacar', async () => {
    const g = await abrir(); const u = userEvent.setup(); const d = within(g.getByTestId('fuera-dias')); const n = F.fueraCosto.mock.calls.length
    await u.click(d.getAllByRole('button', { name: 'No hubo' })[1]); expect(F.anotar).not.toHaveBeenCalled(); await u.click(d.getByRole('button', { name: 'Sí, no hubo comida' }))
    expect(F.anotar).toHaveBeenCalledTimes(1); expect(F.anotar.mock.calls[0][0]).toMatchObject({ motivo: 'sin_comida', area: 'cocina', dia: '2026-11-06', cantidad: 0, receta: null, producto: null }); expect(F.fueraCosto.mock.calls.length).toBeGreaterThan(n)
    await u.click(within(g.getByTestId('fuera-no-hubo')).getByRole('button', { name: 'Sacar' })); expect(F.anular).toHaveBeenCalledWith('cocina', null, COSTO_326.dias_sin_comida[0].id)
  })
  it('ligar un código: elige ficha y día; sin respuesta, el reintento va con el mismo lote; rechazado, lo dice', async () => {
    V.leerCandidatos.mockResolvedValue({ ok: true, dato: { fichas: [{ id: 'f1', nombre: 'Plato B', area: 'cocina', tipo: 'plato' }, { id: 'f2', nombre: 'Trago A', area: 'barra', tipo: 'plato' }], productos: [] } })
    const g = await abrir(); const u = userEvent.setup(); const c = within(g.getByTestId('fuera-codigos'))
    expect(plano(g.getByTestId('fuera-codigos'))).toMatch(/^Códigos de cortesía del PoS: 1 sin ligar .*→ Ficha Ficticia TB 322, desde el /)
    await u.click(c.getByRole('button', { name: 'Ligar a su ficha' })); expect((c.getByRole('button', { name: 'Ligar' }) as HTMLButtonElement).disabled).toBe(true)
    await u.selectOptions(await c.findByRole('combobox'), 'f1'); fireEvent.change(c.getByLabelText(/Desde el/), { target: { value: '2026-11-03' } })
    V.ligarVenta.mockResolvedValueOnce({ ok: false, error: 'Sin señal', red: true }); await u.click(c.getByRole('button', { name: 'Ligar' })); expect(plano(g.getByTestId('fuera-codigos'))).toContain('Sin señal')
    V.ligarVenta.mockResolvedValueOnce({ ok: true, dato: { ligados: 0, yaEstaban: 0, rechazados: 1, filas: [] } }); await u.click(c.getByRole('button', { name: 'Ligar' })); expect(plano(g.getByTestId('fuera-codigos'))).toContain('La base no lo aceptó')
    V.ligarVenta.mockResolvedValueOnce({ ok: true, dato: { ligados: 1, yaEstaban: 0, rechazados: 0, filas: [] } }); const n = F.fueraCosto.mock.calls.length; await u.click(c.getByRole('button', { name: 'Ligar' }))
    const [a, b, z] = V.ligarVenta.mock.calls; expect(a[0]).toBe(b[0]); expect(z[0]).not.toBe(a[0]); expect(z[2]).toEqual([{ codigo: 'CORT', destino: 'receta', receta_id: 'f1', porciones: 1, desde: '2026-11-03', sugerencia: 'manual' }])
    expect(plano(g.getByTestId('fuera-codigos'))).toContain('es «Plato B» desde el mar 3-nov.'); expect(F.fueraCosto.mock.calls.length).toBeGreaterThan(n)
  })
  it('lo que falta en Cocina no pone parcial a Barra: sin franja, y el costo del área sí lo dice', async () => {
    const t = BARRA_326.teorico; const nada = { personal: 0, cortesia: 0, genericas: 0, dias: 0 }; const firme = { crc: 0, al_menos: false }
    H.consumoProductoLeer.mockResolvedValue({ ok: true, data: parsearConsumo({ ...BARRA_326, grupos: BARRA_326.grupos.map(x => ({ ...x, parcial: false })), teorico: { ...t, parcial: false, cobertura: { ...t.cobertura, pct: 1 }, comparados: { ...t.comparados, parcial: false, personal: firme, cortesia: firme }, anotado: { ...t.anotado, por_saber: { ...nada, dias: 2 }, por_area: { barra: nada, cocina: { ...nada, dias: 2 } } } } }) })
    await abrir(); expect(screen.queryByTestId('consumo-franja')).toBeNull(); expect(plano(screen.getByTestId('seccion-mirar'))).toContain('Se gastó de más'); expect(plano(screen.getByTestId('consumo-como'))).not.toContain('sigue dentro de la diferencia'); expect(plano(screen.getByTestId('consumo-costo-area'))).toContain('Falta la comida del personal de 2 días')
  })
  it('lo anotado pasa lo gastado: el costo del área es «—», con el motivo; nunca negativo', async () => {
    H.consumoProductoLeer.mockResolvedValue({ ok: true, data: parsearConsumo({ ...BARRA_326, teorico: { ...BARRA_326.teorico, costo_area: { ...BARRA_326.teorico.costo_area, crc: null, pasado: true, firme: false } } }) })
    await abrir(); expect(plano(screen.getByTestId('consumo-costo-area'))).toMatch(/: — · Lo anotado aparte \(al menos ₡ 17 080\) pasa lo que se gastó/)
  })
  it('todo ligado y vendido, y falta un día de comida: «de más» no es firme, nada va a «Para mirar» por eso, y la franja lo dice', async () => {
    const t = BARRA_326.teorico; const nada = { personal: 0, cortesia: 0, genericas: 0, dias: 0 }
    const con = (dias: number) => ({ ok: true, data: parsearConsumo({ ...BARRA_326, grupos: BARRA_326.grupos.map(x => ({ ...x, parcial: dias > 0 })), teorico: { ...t, parcial: false, cobertura: { ...t.cobertura, pct: 1 }, dias_sin_venta: 0, comparados: { ...t.comparados, parcial: dias > 0 }, anotado: { ...t.anotado, por_saber: { ...nada, dias }, por_area: { barra: { ...nada, dias }, cocina: nada } } } }) })
    H.consumoProductoLeer.mockResolvedValue(con(1)); await abrir()
    expect(plano(screen.getByTestId('consumo-franja'))).toBe('Parcial: falta la comida del personal de 1 día. Lo que sale «de más» puede ser solo eso.'); expect(plano(screen.getByTestId('consumo-comparacion'))).toContain('De más sin confirmar, hasta')
    const mirar = plano(screen.getByTestId('seccion-mirar')); expect(mirar).not.toContain('Se gastó de más'); cleanup()
    H.consumoProductoLeer.mockResolvedValue(con(0)); await abrir(); expect(screen.queryByTestId('consumo-franja')).toBeNull(); expect(plano(screen.getByTestId('consumo-comparacion'))).not.toContain('sin confirmar')
  })
})

describe('la diferencia de arriba', () => {
  it('el costo del área sale sin lo que se fue aparte (RC-14), y «debió gastarse» dice sus tres partes', async () => {
    await abrir()
    expect(plano(screen.getByTestId('consumo-costo-area'))).toBe('Costo de Barra, sin cortesías ni comida del personal: por ahora ₡ 198 420 · Falta la comida del personal de 5 días, 1 cortesía sin decir qué fue y 2 anotaciones o cortesías con la ficha sin terminar; contar o costear algún producto. · Comida del personal anotada: 2 de 7 días. 8 de 9 productos con número.')
    expect(plano(screen.getByTestId('consumo-como'))).toMatch(/lo vendido ₡ 167 760 \+ cortesías al menos ₡ 6 480 \+ comida del personal ₡ 9 600\)\. Falta 1 cortesía sin decir qué fue y 1 anotación o cortesía con la ficha sin terminar: sigue dentro/)
    const f = plano(screen.getByTestId('consumo-franja')); expect(f).toContain('falta 1 cortesía sin decir qué fue y 1 anotación'); expect(f).not.toContain('la comida del personal')      // eso es de Cocina
  })
  it('un producto anotado que ninguna ficha lleva lo dice en su fila; el detalle dice qué se anotó, sin nombres', async () => {
    await abrir()
    expect(plano(screen.getByTestId('seccion-sin_ficha'))).toContain('de eso, anotado aparte (cortesía o comida del personal): 1 botella')
    const id = BARRA_326.detalle.producto_id; await userEvent.setup().click(within(screen.getByTestId(`consumo-${id}`)).getByRole('button', { name: /›/ }))
    const t = plano(await screen.findByTestId('detalle-anotado')); expect(t).toContain('Ficha Ficticia TA 322: 0,4 botella para el personal'); expect(t).toContain('Ficha Ficticia TB 322: 0,18 botella de cortesía'); expect(t).not.toMatch(/Jef[ea] /)
  })
})
