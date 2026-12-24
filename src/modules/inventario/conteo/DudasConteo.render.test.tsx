// @vitest-environment happy-dom
// 314 · «Para mirar antes de cerrar», de punta a punta en la tablet: solo el jefe, contestar en 2 toques, recontar y volver, sin señal, y
// el cierre que no espera a nadie. La «base» de acá sigue las reglas de la 314 que importan a la pantalla. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import './sinFrenoToques.testutil'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenMemoria } from './colaConteo'
import { servidorFalso } from './servidorFalso.testutil'
import { parsearVer, type Cierre } from './cierreLogica'
import { parsearDudas, type VerDudas } from './dudasLogica'
import type { RespuestaDuda, ResultadoRespuesta } from './colaDudas'
import type { PedidoCierre, ResultadoCierre } from '../../../shared/api/invCierre'

const HOY = '2026-12-28'
const CRUDO = { local: 'l', area: 'barra', hoy: HOY, fecha_conteo: HOY, abierta: true, acepta_no_esta: true, empleados: [{ id: 'e1', nombre: 'Ana P.' }, { id: 'e2', nombre: 'Jefa F.' }],
  lugares: [
    { id: 'L1', nombre: 'Heladera', orden: 1, envio: null, productos: [{ id: 'p1', nombre: 'Cerveza B', unidad: 'botella', orden: 1 }, { id: 'p2', nombre: 'Sake A', unidad: 'botella', orden: 2 }, { id: 'p4', nombre: 'Agua D', unidad: 'botella', orden: 3 }] },
    { id: 'L2', nombre: 'Estante', orden: 2, envio: null, productos: [{ id: 'p3', nombre: 'Vino C', unidad: 'botella', orden: 1 }] },
  ] }
const linea = (producto_id: string, cantidad: number) => [producto_id, { producto_id, cantidad, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false, en: '2026-12-28T14:00:00Z' }] as const

function armar() {
  const srv = servidorFalso(structuredClone(CRUDO))
  srv.vigentes.set('L1', { tipo: 'parcial', lineas: new Map([linea('p1', 65)]) })
  srv.vigentes.set('L2', { tipo: 'completo', lineas: new Map([linea('p3', 2)]) })
  const b = { red: true, dudas: 'ok' as 'ok' | 'falla' | 'cuelga' | 'falta' | 'red', cierres: [] as Record<string, unknown>[], contable: true, dadas: new Map<string, RespuestaDuda>() }
  const q = (l: string, p: string) => srv.vigentes.get(l)?.lineas.get(p)?.cantidad
  const dudas = (): VerDudas => {
    const base = { unidad: 'botella', entro: 0, serie: [['2026-12-07', 44], ['2026-12-21', 43]], compra_antes: null }
    const xs: Record<string, unknown>[] = []
    if (q('L1', 'p2') === undefined && !srv.vigentes.get('L1')?.noEsta?.has('p2')) xs.push({ ...base, id: 'd2', clase: 'lugar_sin_numero', huella: 'h2', producto_id: 'p2', nombre: 'Sake A', lugar_id: 'L1', lugar: 'Heladera', en_lugar: true, habia: 4, serie: null })
    if ((q('L1', 'p1') ?? 0) > 45) xs.push({ ...base, id: 'd1', clase: 'subio', huella: `h1-${q('L1', 'p1')}`, producto_id: 'p1', nombre: 'Cerveza B', habia: 43, quedo: q('L1', 'p1'), lugares: ['L1'] })
    if (q('L2', 'p3') === 2) xs.push({ ...base, id: 'd3', clase: 'bajo', huella: 'h3', producto_id: 'p3', nombre: 'Vino C', habia: 22, quedo: 2, lugares: ['L2'], serie: [['2026-12-21', 22]] })
    return parsearDudas({ disponible: true, fecha: HOY, anterior: '2026-12-21', ceros: 1, dudas: xs.map(x => { const r = b.dadas.get(String(x.id)); return r && r.huella === x.huella ? { ...x, causa: r.causa, cantidad: r.cantidad, otro_producto: r.otro?.nombre, contesto: r.quien, contestada_en: '2026-12-28T19:52:00Z' } : x }) })
  }
  const pedir = vi.fn((_a: string, empleado: string): Promise<ResultadoCierre<VerDudas>> => {
    if (b.dudas === 'cuelga') return new Promise(() => {})
    if (b.dudas === 'falla') return Promise.resolve({ ok: false, error: 'No se pudieron ver los avisos.' })
    if (b.dudas === 'falta') return Promise.resolve({ ok: false, falta: true, error: 'x' })
    if (!b.red || b.dudas === 'red') return Promise.resolve({ ok: false, red: true, error: 'Sin señal' })
    if (empleado !== 'e2') return Promise.resolve({ ok: false, error: 'solo el jefe' })
    return Promise.resolve({ ok: true, data: dudas() })
  })
  const responder = vi.fn(async (r: RespuestaDuda): Promise<ResultadoRespuesta> => {
    if (!b.red) return { tipo: 'red' }
    const d = dudas().dudas.find(x => x.id === r.duda)
    if (!d || d.huella !== r.huella) return { tipo: 'cambio' }
    b.dadas.set(r.duda, r); return { tipo: 'ok' }
  })
  const crudoVer = (fecha?: string) => {
    const lugares = CRUDO.lugares.map(l => { const v = srv.vigentes.get(l.id); const faltan = l.productos.filter(p => !v?.lineas.has(p.id) && !v?.noEsta?.has(p.id)).map(p => p.nombre)
      return { id: l.id, nombre: l.nombre, total: l.productos.length, contados: l.productos.length - faltan.length, faltan, salen: [], quedan: [], distintos: [], estado: faltan.length === 0 ? 'listo' : 'a_medias', reconteo_motivo: null } })
    const r = { total: 4, contados: lugares.reduce((n, l) => n + l.contados, 0), lugares_total: 2, lugares_contados: 2, lugares, aparte: [] }
    return { disponible: true, fecha: fecha ?? HOY, anterior: null, huella: JSON.stringify([...srv.vigentes].map(([k, v]) => [k, [...v.lineas], [...v.noEsta ?? []]])), se_puede_contar: b.contable, resumen: r, cierre: b.cierres.at(-1) ?? null, jefes: [{ id: 'e2', nombre: 'Jefa F.' }] }
  }
  const cerrar = vi.fn(async (_a: string, p: PedidoCierre) => {
    b.cierres.push({ id: p.id, n: 1, tipo: 'a_medias', tardio: false, cerrado_en: '2026-12-28T19:55:00Z', quien: 'Jefa F.', contados: 2, total: 4, reabierto: null, correo: { estado: 'enviado', contador: true } })
    return { ok: true as const, data: parsearVer({ cierre: b.cierres.at(-1) }).cierre as Cierre }
  })
  let n = 0
  const fuente: FuenteConteo = { modo: 'aparato', local: 'l', areas: ['barra'], almacen: almacenMemoria(), cadaMs: 0, catalogo: srv.catalogo, enviar: srv.enviar,
    vezPasada: async () => ({ ok: true, data: { fuera: false, fecha: null, cantidad: null } }), nuevoId: () => `id-${++n}`, ahora: () => new Date('2026-12-28T19:50:00Z'),
    productosArea: async () => ({ ok: true, data: [{ id: 'p1', nombre: 'Cerveza B', unidad: 'botella', lugares: [] }, { id: 'p9', nombre: 'Cerveza ficticia Z', unidad: 'botella', lugares: [] }] }),
    cierre: { ver: vi.fn(async (_a: string, f?: string) => (b.red ? { ok: true as const, data: parsearVer(crudoVer(f)) } : { ok: false as const, red: true, error: 'Sin señal' })), cerrar, correo: vi.fn(async () => true), dudas: pedir, dudaResponder: responder } }
  const senal = (hay: boolean) => { b.red = hay; srv.senal(hay) }
  return { srv, b, fuente, cerrar, pedir, responder, senal }
}
async function entrar(s: ReturnType<typeof armar>, quien = 'Jefa F.') {
  const u = userEvent.setup()
  const v = render(<ConteoFlujo fuente={s.fuente} />)
  await u.click(await screen.findByRole('button', { name: quien }))
  await u.click(await screen.findByTestId('cerrar-conteo-boton'))
  return { u, v }
}
const tarjeta = (id: string) => screen.findByTestId(`duda-${id}`)
const boton = (en: HTMLElement, name: string | RegExp) => within(en).getByRole('button', { name })
const cerrarYa = async (u: ReturnType<typeof userEvent.setup>) => { await u.click(await screen.findByRole('button', { name: 'Cerrar a medias' })) }

beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T19:50:00Z') }) })
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('lo ve solo el jefe', () => {
  it('a quien cuenta no le aparece ni se piden; al elegir al jefe, sí', async () => {
    const s = armar(); const { u } = await entrar(s, 'Ana P.')
    await screen.findByTestId('cierre-cuenta')
    expect(screen.queryByTestId('dudas')).toBeNull(); expect(s.pedir).not.toHaveBeenCalled()
    await u.click(screen.getByRole('button', { name: 'Jefa F.' }))
    const d = await screen.findByTestId('dudas')
    expect(d.textContent).toContain('Para mirar antes de cerrar · 3')
    expect(screen.getByTestId('dudas-ceros').textContent).toBe('1 producto que la vez pasada estaba en cero sigue sin número.')
    expect((await tarjeta('d1')).textContent).toContain('Pasó de 43 a 65 botellas. No encontramos compras entre el lun 21 y hoy.Últimos conteos: 44 · 43 · hoy 65')
  })
  it('sin dudas no hay bloque; con una base sin la 314 tampoco, y no molesta', async () => {
    const s = armar(); s.b.dudas = 'falta'; await entrar(s)
    await waitFor(() => expect(s.pedir).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByText(/Buscando avisos/)).toBeNull())
    expect(screen.queryByTestId('dudas')).toBeNull(); expect(screen.queryByTestId('dudas-error')).toBeNull()
  })
})

describe('contestar', () => {
  it('dos toques: queda plegada con quién y a qué hora, y se puede cambiar', async () => {
    const s = armar(); const { u } = await entrar(s)
    await u.click(boton(await tarjeta('d1'), 'Está bien: ¿qué pasó?'))
    await u.click(boton(await tarjeta('d1'), 'Llegó mercadería'))
    await waitFor(async () => expect((await tarjeta('d1')).textContent).toBe('Cerveza B · Llegó mercadería · Jefa F., 13:50 · Cambiar'))
    expect(s.responder).toHaveBeenCalledTimes(1)
    await u.click(boton(await tarjeta('d1'), 'Cambiar: Cerveza B')); await u.click(boton(await tarjeta('d1'), 'No sé'))
    await waitFor(() => expect(s.b.dadas.get('d1')?.causa).toBe('no_se'))
  })
  it('«Se rompió o se tiró» pide la cantidad; «Es otro producto», buscarlo', async () => {
    const s = armar(); const { u } = await entrar(s)
    await u.click(boton(await tarjeta('d3'), 'Está bien: ¿qué pasó?'))
    expect(within(await tarjeta('d3')).getAllByRole('button').slice(0, 2).map(x => x.textContent)).toEqual(['Se usó o se vendió', 'Se rompió o se tiró'])
    await u.click(boton(await tarjeta('d3'), 'Se rompió o se tiró'))
    await u.click(boton(await tarjeta('d3'), 'Listo ›')); expect(s.responder).not.toHaveBeenCalled()      // sin número no va
    await u.click(boton(await tarjeta('d3'), '1')); await u.click(boton(await tarjeta('d3'), '2')); await u.click(boton(await tarjeta('d3'), 'Listo ›'))
    await waitFor(() => expect(s.b.dadas.get('d3')).toMatchObject({ causa: 'se_rompio', cantidad: 12 }))
    expect((await tarjeta('d3')).textContent).toContain('Se rompió o se tiró: 12')
    await u.click(boton(await tarjeta('d1'), 'Está bien: ¿qué pasó?')); await u.click(boton(await tarjeta('d1'), 'Es otro producto'))
    await u.type(await screen.findByRole('searchbox', { name: '¿Cuál es el producto?' }), 'cerveza')
    expect(within(await tarjeta('d1')).queryByRole('button', { name: 'Cerveza B' })).toBeNull()                 // él mismo no
    await u.click(await screen.findByRole('button', { name: 'Cerveza ficticia Z' }))
    await waitFor(() => expect(s.b.dadas.get('d1')).toMatchObject({ causa: 'otro_producto', otro: { id: 'p9' } }))
  })
  it('contestar no manda ningún conteo ni cambia un número', async () => {
    const s = armar(); const { u } = await entrar(s)
    await u.click(boton(await tarjeta('d1'), 'Está bien: ¿qué pasó?')); await u.click(boton(await tarjeta('d1'), 'El número de antes estaba mal'))
    await waitFor(() => expect(s.b.dadas.size).toBe(1))
    expect(s.srv.recibidos).toEqual([]); expect(s.srv.vigentes.get('L1')?.lineas.get('p1')?.cantidad).toBe(65)
  })
})

describe('recontar', () => {
  it('un toque abre el lugar con el producto enfocado; al guardar vuelve a «Cerrar conteo» y la duda se fue', async () => {
    const s = armar(); const { u } = await entrar(s, 'Ana P.')
    await u.click(await screen.findByRole('button', { name: 'Jefa F.' }))
    await u.click(boton(await tarjeta('d1'), 'Contarlo de nuevo'))
    expect((await screen.findByTestId('teclado-caja')).textContent).toContain('Cerveza B')
    await u.click(screen.getByRole('button', { name: '4' })); await u.click(screen.getByRole('button', { name: '5' }))
    await u.click(screen.getByRole('button', { name: 'Guardar y volver a Cerrar conteo' }))      // sin pedir el resto del lugar
    await screen.findByTestId('cierre-cuenta')
    await waitFor(() => expect(screen.queryByTestId('duda-d1')).toBeNull())
    expect(await tarjeta('d3')).toBeTruthy()                                                       // sigue elegida la jefa
    expect(s.srv.recibidos.at(-1)?.envio).toMatchObject({ empleado_id: 'e2', tipo: 'parcial', lineas: [{ producto_id: 'p1', cantidad: 45 }] })
  })
  it.each([['Hay cero', { lineas: [{ producto_id: 'p2', cantidad: 0, fuera_confirmado: true }] }], ['No está acá', { lineas: [], no_esta: ['p2'] }]])('«%s»: una línea del conteo, a nombre de la jefa', async (texto, envio) => {
    const s = armar(); const { u } = await entrar(s, 'Ana P.')
    await u.click(await screen.findByRole('button', { name: 'Jefa F.' }))
    expect((await tarjeta('d2')).textContent).toContain('Sake A · HeladeraEl lun 21 había 4 acá. Hoy este lugar no tiene número.')
    await u.click(boton(await tarjeta('d2'), texto))
    await waitFor(() => expect(screen.queryByTestId('duda-d2')).toBeNull())
    expect(s.srv.recibidos).toHaveLength(1)
    expect(s.srv.recibidos[0].envio).toMatchObject({ empleado_id: 'e2', lugar_id: 'L1', tipo: 'parcial', ...envio })
    expect(s.responder).not.toHaveBeenCalled()
  })
  it('si el producto ya no está en ese lugar, no ofrece contarlo: pregunta qué pasó', async () => {
    const s = armar(); const orig = s.pedir.getMockImplementation()!
    s.pedir.mockImplementation(async (a, e) => { const r = await orig(a, e); if (r.ok) r.data.dudas.forEach(d => { d.productoId = 'otro' }); return r })
    const { u } = await entrar(s)
    expect(within(await tarjeta('d2')).queryByRole('button', { name: 'Contarlo' })).toBeNull()
    expect(within(await tarjeta('d1')).queryByRole('button', { name: 'Contarlo de nuevo' })).toBeNull()
    await u.click(boton(await tarjeta('d2'), '¿Qué pasó?')); await u.click(boton(await tarjeta('d2'), 'No está acá'))
    await waitFor(() => expect(s.b.dadas.get('d2')?.causa).toBe('no_esta'))
    expect(s.srv.recibidos).toEqual([])
  })
})

describe('el cierre no espera a las dudas', () => {
  it('avisa una vez cuántas quedan y cierra igual; con todo contestado, no avisa', async () => {
    const s = armar(); const { u } = await entrar(s); await tarjeta('d1')
    await cerrarYa(u)
    expect(screen.getByText('Quedan 3 sin contestar. Se cierra igual y te quedan en Pendientes del jefe.')).toBeTruthy()
    await u.click(screen.getByRole('button', { name: 'Todavía no' }))
    for (const [d, r] of [['d1', 'No sé'], ['d3', 'No sé']]) { await u.click(boton(await tarjeta(d), 'Está bien: ¿qué pasó?')); await u.click(boton(await tarjeta(d), r)) }
    await u.click(boton(await tarjeta('d2'), 'No está acá')); await waitFor(() => expect(screen.queryByTestId('duda-d2')).toBeNull())
    await cerrarYa(u)
    expect(screen.queryByText(/sin contestar/)).toBeNull()
    await u.click(screen.getByRole('button', { name: 'Sí, cerrar a medias' }))
    expect(await screen.findByTestId('cierre-hecho')).toBeTruthy()
  })
  it.each([['falla', 'No se pudieron ver los avisos. Se puede cerrar igual.'], ['red', 'Sin señal: todavía no se pueden ver los avisos. Lo contado está guardado.'], ['cuelga', 'Buscando avisos… Se puede cerrar sin esperar.']] as const)('si el cálculo %s, se dice y se cierra', async (como, texto) => {
    const s = armar(); s.b.dudas = como; const { u } = await entrar(s)
    expect(await screen.findByText(texto)).toBeTruthy()
    await cerrarYa(u); await u.click(screen.getByRole('button', { name: 'Sí, cerrar a medias' }))
    expect(await screen.findByTestId('cierre-hecho')).toBeTruthy()
    expect(s.cerrar).toHaveBeenCalledTimes(1)
  })
})

describe('sin señal', () => {
  it('la respuesta queda en el aparato, lo dice, sobrevive a cerrar la app y al cierre, y sale sola una vez', async () => {
    const s = armar(); const { u, v } = await entrar(s); await tarjeta('d1')
    s.responder.mockResolvedValue({ tipo: 'red' })
    await u.click(boton(await tarjeta('d1'), 'Está bien: ¿qué pasó?')); await u.click(boton(await tarjeta('d1'), 'Llegó mercadería'))
    await waitFor(async () => expect((await tarjeta('d1')).textContent).toBe('Cerveza B · Llegó mercadería · guardada acá, falta mandar · Cambiar'))
    await cerrarYa(u)
    expect(screen.getByText(/Quedan 2 sin contestar/)).toBeTruthy()                                 // la que está en el aparato ya cuenta como contestada
    await u.click(screen.getByRole('button', { name: 'Sí, cerrar a medias' })); await screen.findByTestId('cierre-hecho')
    v.unmount()
    s.responder.mockReset().mockImplementation(async r => { s.b.dadas.set(r.duda, r); return { tipo: 'ok' } })
    render(<ConteoFlujo fuente={s.fuente} />)
    await waitFor(() => expect(s.b.dadas.get('d1')).toMatchObject({ causa: 'llego', empleado: 'e2', huella: 'h1-65' }))
    act(() => { window.dispatchEvent(new Event('online')) })
    await screen.findByRole('button', { name: 'Jefa F.' })
    expect(s.responder).toHaveBeenCalledTimes(1)
  })
  it('sin señal al entrar: dice las dos cosas', async () => {
    const s = armar(); const u = userEvent.setup(); render(<ConteoFlujo fuente={s.fuente} />)
    await u.click(await screen.findByRole('button', { name: 'Jefa F.' })); const b = await screen.findByTestId('cerrar-conteo-boton')
    s.senal(false); await u.click(b)
    expect(await screen.findByText('Sin señal: todavía no se puede cerrar.')).toBeTruthy()
    expect(screen.getByText('Sin señal: todavía no se pueden ver los avisos. Lo contado está guardado.')).toBeTruthy()
  })
  it('una respuesta que todavía no salió no vale para un número que cambió', async () => {
    const s = armar(); const { u } = await entrar(s); await tarjeta('d1')
    s.responder.mockResolvedValue({ tipo: 'red' })
    await u.click(boton(await tarjeta('d1'), 'Está bien: ¿qué pasó?')); await u.click(boton(await tarjeta('d1'), 'No sé'))
    await waitFor(async () => expect((await tarjeta('d1')).textContent).toMatch(/falta mandar/))
    s.srv.corregirDesdeOtro('L1', 'p1', 70)
    await u.click(screen.getByRole('button', { name: 'Mirar de nuevo' }))
    await waitFor(async () => expect((await tarjeta('d1')).textContent).toContain('Pasó de 43 a 70 botellas'))
    expect((await tarjeta('d1')).textContent).not.toMatch(/falta mandar/)
  })
  it('si mientras tanto se recontó en otra tablet, se vuelve a preguntar con el número nuevo', async () => {
    const s = armar(); const { u } = await entrar(s); await tarjeta('d1')
    s.srv.corregirDesdeOtro('L1', 'p1', 70)
    await u.click(boton(await tarjeta('d1'), 'Está bien: ¿qué pasó?')); await u.click(boton(await tarjeta('d1'), 'Llegó mercadería'))
    await waitFor(async () => expect((await tarjeta('d1')).textContent).toContain('Pasó de 43 a 70 botellas'))
    expect(boton(await tarjeta('d1'), 'Está bien: ¿qué pasó?')).toBeTruthy()
  })
})
