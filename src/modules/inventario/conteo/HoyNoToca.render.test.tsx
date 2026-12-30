// @vitest-environment happy-dom
// 339 · la tablet pide solo lo que toca: lunes, día 1, sin reglas, sin señal, regla que cambia con algo tecleado y reconteo a ciegas. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import './sinFrenoToques.testutil'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenMemoria } from './colaConteo'
import { guardarBorrador, guardarCatalogo, leerBorrador } from './almacenAparato'
import { NO_HAY, parsearCatalogo, VACIO } from './conteoLogica'
import { servidorFalso } from './servidorFalso.testutil'
import { parsearVer } from './cierreLogica'
import { CerrarConteo } from './CerrarConteo'

const F1 = '2027-02-01'
const no = (id: string, nunca = false, proxima: string | null = nunca ? null : F1) => ({ id, nunca, proxima })
const p = (id: string, orden: number) => ({ id, nombre: `Prod ${id}`, unidad: 'botella', orden })
const LUNES = [{ fecha: '2027-01-04', productos: [no('m'), no('m2'), no('b'), no('n', true)] }, { fecha: '2027-01-11', productos: [no('m'), no('m2'), no('b'), no('n', true)] }]
const crudo = (extra: Record<string, unknown> = {}) => ({
  local: 'l', area: 'cocina', hoy: '2027-01-04', fecha_conteo: '2027-01-04', abierta: true, acepta_no_esta: true, empleados: [{ id: 'e', nombre: 'Ana P.' }], no_tocan: LUNES as unknown,
  lugares: [{ id: 'A', nombre: 'Mesada', orden: 1, envio: null, productos: [p('p', 1), p('m', 2), p('n', 3), p('q', 4), p('m2', 5)] }, { id: 'B', nombre: 'Bodega', orden: 2, envio: null, productos: [p('b', 1)] },
    { id: 'C', nombre: 'Cámara', orden: 3, envio: null, productos: [p('s', 1)] }], ...extra })
type U = ReturnType<typeof userEvent.setup>
function montar(extra: Record<string, unknown> = {}, masFuente: Partial<FuenteConteo> = {}) {
  const c = crudo(extra), srv = servidorFalso(c as never)
  let n = 0
  const u = userEvent.setup()
  const fuente: FuenteConteo = { modo: 'aparato', local: 'l', areas: ['cocina'], almacen: almacenMemoria(), cadaMs: 0, esperaListaMs: 50, catalogo: srv.catalogo, enviar: srv.enviar,
    vezPasada: async () => ({ ok: true, data: { fuera: false, fecha: null, cantidad: null } }), nuevoId: () => `id${++n}`, ahora: () => new Date(), ...masFuente }
  return { u, srv, c, ...render(<ConteoFlujo fuente={fuente} />) }
}
const releer = async () => { await act(async () => { window.dispatchEvent(new Event('online')); await new Promise(r => setTimeout(r, 20)) }) }
const boton = (name: string | RegExp) => screen.getByRole('button', { name })
const entrar = async (u: U) => { await u.click(await screen.findByRole('button', { name: 'Ana P.' })) }
const abrir = async (u: U, lugar: RegExp) => { await u.click(boton(lugar)); await screen.findByTestId('pantalla-lugar') }
const teclear = async (u: U, x: string) => { for (const d of x) await u.click(boton(d)) }
const renglones = () => [...document.querySelectorAll('[data-testid^="renglon-"]')].map(x => x.getAttribute('data-testid')!.slice(8))
const titulo = () => screen.getByTestId('titulo-conteo').textContent
const lineas = (srv: ReturnType<typeof servidorFalso>) => srv.recibidos.map(i => [i.envio.lugar_id, i.envio.tipo, ...i.envio.lineas.map(l => `${l.producto_id}=${l.cantidad}`)].join(' '))

beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-04T14:00:00Z') }) })
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('un lunes', () => {
  it('título, solo lo que toca, y lo demás plegado con la fecha en que toca', async () => {
    const { u } = montar(); await entrar(u)
    expect(titulo()).toBe('Conteo del lunes · 3 productos'); expect(screen.getByText('Lunes 4 de enero')).toBeTruthy()
    await abrir(u, /Mesada/)
    expect(renglones()).toEqual(['p', 'q'])
    expect(screen.getByTestId('hoy-no').textContent).toContain('Hoy no se cuentan 2: tocan el lunes 1 de febrero.')
    await u.click(boton(/Hoy no se cuentan 2/)); expect(renglones()).toEqual(['p', 'q', 'm', 'm2'])
    expect(within(screen.getByTestId('hoy-no')).queryByRole('button', { name: /No hay|No está/ })).toBeNull()      // vacío no falta: no pide respuesta
    expect(document.body.textContent).not.toMatch(/Prod n|frecuencia|ancla|parcial/i)
  })
  it('se termina sin lo que no toca, y eso no viaja (ni como 0)', async () => {
    const { u, srv } = montar(); await entrar(u); await abrir(u, /Mesada/)
    await teclear(u, '5'); await u.click(boton('Listo ›')); await teclear(u, '3'); await u.click(boton('Listo ›'))
    expect(boton(/Guardar y seguir → Cámara/)).toBeTruthy()      // Bodega no tiene nada hoy: no se pasa por ahí
    await u.click(screen.getByTestId('guardar-seguir')); await waitFor(() => expect(screen.getByText('Cámara')).toBeTruthy()); await screen.findByTestId('prod-s')
    await teclear(u, '1'); await u.click(screen.getByTestId('guardar-seguir'))
    expect((await screen.findByTestId('estado-A')).textContent).toBe('Guardado (2 de 2)')
    await u.click(boton(/^Terminar conteo/)); expect(screen.getByTestId('terminar-resumen').textContent).toBe('Contados 2 de 2 lugares.')
    expect(screen.getByTestId('terminar-libres').textContent).toBe('Hoy no toca nada en Bodega: no falta.'); expect(screen.queryByTestId('sin-responder')).toBeNull()
    expect(document.body.textContent).not.toMatch(/sin contar|sin cantidad/)
    await u.click(boton('Sí, terminé')); await waitFor(() => expect(srv.vigentes.get('A')?.tipo).toBe('completo'))
    expect(lineas(srv)).toEqual(['A parcial p=5 q=3', 'C parcial s=1', 'A completo', 'C completo'])
  })
  it('contar uno que hoy no tocaba vale: suma en el lugar y en el título, y sale', async () => {
    const { u, srv } = montar(); await entrar(u); await abrir(u, /Mesada/)
    await u.click(boton(/Hoy no se cuentan 2/)); await u.click(screen.getByTestId('prod-m')); await teclear(u, '7'); await u.click(boton('Listo ›'))
    expect(screen.getByTestId('hoy-no').textContent).toContain('Hoy no se cuenta 1: toca el lunes 1 de febrero.'); expect(screen.getByTestId('hoy-no').textContent).toContain('1 que no tocaba ya está anotado.')
    await u.click(screen.getByTestId('guardar-seguir'))      // empezó el lugar: pide lo que toca, nunca m2 ni n
    expect([...document.querySelectorAll('[data-testid^="falta-"]')].map(x => x.getAttribute('data-testid'))).toEqual(['falta-p', 'falta-q'])
    await u.click(boton(/guardar a medias/)); await screen.findByTestId('prod-s'); await u.click(boton('‹ Lugares'))
    expect((await screen.findByTestId('estado-A')).textContent).toBe('Guardado (1 de 3)'); expect(titulo()).toBe('Conteo del lunes · 4 productos'); expect(lineas(srv)).toEqual(['A parcial m=7'])
  })
  it('un lugar donde hoy no toca nada se nombra en una línea y se puede contar igual', async () => {
    const { u, srv } = montar(); await entrar(u)
    expect(screen.queryByTestId('estado-B')).toBeNull(); await u.click(boton(/Hoy no toca nada en Bodega\./)); await abrir(u, /Bodega.*Contar igual/)
    expect(screen.getByTestId('nada-hoy').textContent).toContain('Hoy no toca contar nada acá'); expect(renglones()).toEqual(['b'])
    await u.click(screen.getByTestId('prod-b')); await teclear(u, '2'); await u.click(screen.getByTestId('guardar-seguir')); await waitFor(() => expect(lineas(srv)).toEqual(['B parcial b=2']))
    await screen.findByTestId('prod-s'); await u.click(boton('‹ Lugares')); expect((await screen.findByTestId('estado-B')).textContent).toBe('Guardado (1 de 1)')
  })
  it('al terminar con algo sin responder, pide solo lo que toca', async () => {
    const { u } = montar(); await entrar(u); await abrir(u, /Mesada/); await teclear(u, '5'); await u.click(screen.getByTestId('guardar-seguir')); await u.click(boton(/guardar a medias/)); await screen.findByTestId('prod-s'); await u.click(boton('‹ Lugares'))
    await u.click(await screen.findByRole('button', { name: /^Terminar conteo/ })); expect([...document.querySelectorAll('[data-testid^="falta-"]')].map(x => x.getAttribute('data-testid'))).toEqual(['falta-q'])
    expect(screen.getByTestId('terminar-A').textContent).toBe('Mesada: Guardado (1 de 2) · 1 sin cantidad'); expect((boton('Sí, terminé') as HTMLButtonElement).disabled).toBe(true)
  })
  it('«guardar a medias» con un lugar ya completo: ese sale completo y solo el otro a medias', async () => {
    const { u, srv } = montar({ lugares: [{ id: 'A', nombre: 'Mesada', orden: 1, envio: null, productos: [p('p', 1), p('m', 2), p('q', 4)] }, { id: 'C', nombre: 'Cámara', orden: 3, envio: null, productos: [p('s', 1), p('t', 2)] }] }); await entrar(u); await abrir(u, /Mesada/)
    for (const x of ['p', 'q']) { await u.click(screen.getByTestId(`prod-${x}`)); await teclear(u, '5') } await u.click(boton('‹ Lugares')); await abrir(u, /Cámara/); await teclear(u, '1'); await u.click(boton('‹ Lugares'))
    await u.click(await screen.findByRole('button', { name: /^Terminar conteo/ })); await u.click(boton('Todavía no: guardar a medias')); await waitFor(() => expect(lineas(srv)).toEqual(['A completo p=5 q=5', 'C parcial s=1']))
  })
  it('el buscador abierto y vacío lista lo que toca y lo ya anotado que hoy no toca', async () => {
    const { u } = montar(); await entrar(u); await abrir(u, /Mesada/); await u.click(boton(/Hoy no se cuentan 2/)); await u.click(screen.getByTestId('prod-m')); await teclear(u, '7'); await u.click(boton(/Buscar producto/))
    expect(renglones()).toEqual(['p', 'm', 'q']); expect(screen.getByTestId('prod-m').textContent).toContain('hoy no toca')
  })
  it('con un lugar ya aprobado no se dice un total que podría no ser el del cierre', async () => {
    const { u, srv } = montar(); await entrar(u); expect(titulo()).toBe('Conteo del lunes · 3 productos')
    srv.vigentes.set('A', { tipo: 'completo', lineas: new Map(), aprobado: true }); await releer()
    await waitFor(() => expect(titulo()).toBe('Conteo del lunes')); expect(boton(/Mesada/).textContent).toBe('MesadaAprobado: no se vuelve a contar')
  })
  it('buscando: lo de otro día sale marcado y se abre; lo que no se cuenta lo dice', async () => {
    const { u } = montar(); await entrar(u); await abrir(u, /Mesada/); await u.click(boton(/Buscar producto/))
    await u.type(screen.getByRole('searchbox'), 'prod n'); expect(screen.getByTestId('buscador-resumen').textContent).toBe('Prod n: no se cuenta.')
    await u.clear(screen.getByRole('searchbox')); await u.type(screen.getByRole('searchbox'), 'm2'); expect(screen.getByTestId('prod-m2').textContent).toContain('hoy no toca')
    await u.click(screen.getByTestId('prod-m2')); expect(renglones()).toEqual(['p', 'q', 'm', 'm2'])      // se abrió lo plegado, con el producto a la vista
  })
})

describe('el día 1', () => {
  it('toca todo menos lo que no se cuenta, en su orden y sin nada plegado', async () => {
    const { u } = montar({ hoy: F1, fecha_conteo: F1, no_tocan: [{ fecha: F1, productos: [no('n', true)] }, { fecha: '2027-02-08', productos: LUNES[1].productos }] }); await entrar(u)
    expect(titulo()).toBe('Conteo de fin de mes · 6 productos'); expect(screen.queryByTestId('lugares-no-tocan')).toBeNull(); expect(screen.getByTestId('estado-B').textContent).toBe('Sin contar')
    await abrir(u, /Mesada/); expect(renglones()).toEqual(['p', 'm', 'q', 'm2']); expect(screen.queryByTestId('hoy-no')).toBeNull()
  })
})

describe('sin reglas o con una base vieja', () => {
  it('nada de lo nuevo aparece y se pide todo', async () => {
    const { u } = montar({ no_tocan: undefined }); await entrar(u)
    expect(screen.getByText('Conteo de apertura · Lunes 4 de enero')).toBeTruthy(); expect(screen.queryByTestId('titulo-conteo')).toBeNull()
    expect(document.body.textContent).toContain('1 productos'); await abrir(u, /Mesada/); expect(renglones()).toEqual(['p', 'm', 'n', 'q', 'm2']); expect(document.body.textContent).not.toMatch(/hoy no/i)
  })
})

describe('sin señal', () => {
  const lunes31 = { hoy: '2027-05-31', fecha_conteo: '2027-05-31', no_tocan: [{ fecha: '2027-05-31', productos: [no('m', false, '2027-06-01'), no('m2', false, '2027-06-01'), no('b', false, '2027-06-01'), no('n', true)] }, { fecha: '2027-06-01', productos: [no('n', true)] }] }
  it('con la lista del lunes 31, el martes 1 pide también los de una vez al mes', async () => {
    vi.setSystemTime(new Date('2027-05-31T14:00:00Z')); guardarCatalogo('aparato', parsearCatalogo(crudo(lunes31))!); vi.setSystemTime(new Date('2027-06-01T12:00:00Z'))
    const m = montar(lunes31); m.srv.senal(false); await entrar(m.u)
    expect(titulo()).toBe('Conteo de fin de mes · 6 productos'); await abrir(m.u, /Mesada/); expect(renglones()).toEqual(['p', 'm', 'q', 'm2']); expect(screen.getByText('Cocina · Martes 1 de junio')).toBeTruthy()
  })
  it.each([['con reglas', LUNES], ['sin reglas', undefined]])('con la lista del domingo (cerrada), el lunes abre y lo contado sale: %s', async (_n, no_tocan) => {
    const domingo = { hoy: '2027-01-10', abierta: false, no_tocan }; vi.setSystemTime(new Date('2027-01-10T20:00:00Z')); guardarCatalogo('aparato', parsearCatalogo(crudo(domingo))!)
    vi.setSystemTime(new Date('2027-01-11T12:00:00Z')); const { u, srv, c } = montar(domingo); srv.senal(false); await entrar(u)
    expect(screen.queryByText('Este conteo no está abierto.')).toBeNull(); await abrir(u, /Mesada/); await teclear(u, '5'); expect(leerBorrador('aparato', 'l', 'A', '2027-01-11')?.valores.p.cantidad).toBe(5)
    Object.assign(c, { hoy: '2027-01-11', fecha_conteo: '2027-01-11', abierta: true, ...(no_tocan ? { no_tocan: [LUNES[1]] } : {}) }); srv.senal(true); await releer()      // vuelve la señal con el lugar abierto
    expect(screen.getByTestId('valor-p').textContent).toContain('5'); await u.click(screen.getByTestId('guardar-seguir')); await u.click(boton(/guardar a medias/)); await waitFor(() => expect(lineas(srv)).toEqual(['A parcial p=5'])); expect(srv.recibidos[0].fecha_catalogo).toBe('2027-01-11')
  })
  it('un borrador del conteo anterior no se borra al cambiar la fecha', async () => {
    const v = { empleado_id: 'e', valores: { m: { ...VACIO, cantidad: 4 } }, actualizado: '', v: 2 as const }; guardarBorrador('aparato', 'l', 'A', '2026-12-28', v)
    const { u } = montar(); await entrar(u); await abrir(u, /Mesada/); await teclear(u, '5'); await u.click(screen.getByTestId('guardar-seguir'))
    expect(leerBorrador('aparato', 'l', 'A', '2026-12-28')).toEqual(v); await u.click(boton(/guardar a medias/)); await screen.findByTestId('prod-s'); await u.click(boton('‹ Lugares'))
    const aviso = await screen.findByTestId('no-entraron-antes'); expect(aviso.textContent).toContain('Quedaron números sin mandar del conteo del lunes 28 de diciembre.'); expect(aviso.textContent).toContain('Mesada: Prod m: 4 botella')
    expect(titulo()).toBe('Conteo del lunes · 3 productos'); await u.click(within(aviso).getByRole('button', { name: /borrarlos/ })); await u.click(boton('Sí, borrar')); expect(leerBorrador('aparato', 'l', 'A', '2026-12-28')).toBeNull(); expect(screen.queryByTestId('no-entraron-antes')).toBeNull()
  })
})

describe('sin señal, con la lista de un conteo que ya pasó', () => {
  const reloj = (iso: string) => vi.setSystemTime(new Date(iso))
  const lunes24 = { hoy: '2027-05-24', fecha_conteo: '2027-05-24', no_tocan: [{ fecha: '2027-05-24', productos: [no('m', false, '2027-06-01'), no('m2', false, '2027-06-01'), no('b', false, '2027-06-01'), no('n', true)] },
    { fecha: '2027-05-31', productos: [no('m', false, '2027-06-01'), no('m2', false, '2027-06-01'), no('b', false, '2027-06-01'), no('n', true)] }] }
  const contarTodo = async (u: U) => { await abrir(u, /Mesada/); for (const x of ['p', 'q']) { await u.click(screen.getByTestId(`prod-${x}`)); await teclear(u, '5') } await u.click(screen.getByTestId('guardar-seguir')); await screen.findByTestId('prod-s'); await teclear(u, '1'); await u.click(screen.getByTestId('guardar-seguir')); await screen.findByTestId('estado-A') }
  it('el lunes siguiente arranca de cero: nada «Terminado» de la semana pasada, y terminar no manda completos vacíos', async () => {
    reloj('2027-05-24T14:00:00Z'); const a = montar(lunes24); await entrar(a.u); await contarTodo(a.u); await a.u.click(boton(/^Terminar conteo/)); await a.u.click(boton('Sí, terminé')); await waitFor(() => expect(a.srv.vigentes.get('A')?.tipo).toBe('completo')); await releer(); cleanup()
    reloj('2027-05-31T13:00:00Z'); const almacen = almacenMemoria(), b = montar(lunes24, { almacen }); b.srv.senal(false); await entrar(b.u)
    expect(screen.getByText('Lunes 31 de mayo')).toBeTruthy(); expect(titulo()).toBe('Conteo del lunes · 3 productos'); expect(screen.getByTestId('estado-A').textContent).toBe('Sin contar')
    await b.u.click(boton(/^Terminar conteo/)); await b.u.click(boton('Sí, terminé')); await releer(); expect(almacen.leer()).toEqual([])
  })
  it('y si sigue un día 1, se puede terminar: no pide completar lo de la fecha pasada', async () => {
    reloj('2027-05-31T14:00:00Z'); const l31 = { hoy: '2027-05-31', fecha_conteo: '2027-05-31', no_tocan: [lunes24.no_tocan[1], { fecha: '2027-06-01', productos: [no('n', true)] }] }
    const a = montar(l31); await entrar(a.u); await contarTodo(a.u); await a.u.click(boton(/^Terminar conteo/)); await a.u.click(boton('Sí, terminé')); await waitFor(() => expect(a.srv.vigentes.get('A')?.tipo).toBe('completo')); await releer()
    a.srv.senal(false); reloj('2027-06-01T13:00:00Z'); await releer()      // la misma tablet, sin cerrar la app
    expect(titulo()).toBe('Conteo de fin de mes · 6 productos'); expect(document.body.textContent).not.toMatch(/Terminado|falta contar/); expect(screen.getByTestId('estado-A').textContent).toBe('Sin contar')
    await a.u.click(boton(/^Terminar conteo/)); expect((boton('Sí, terminé') as HTMLButtonElement).disabled).toBe(false)
  })
  it('con el lugar abierto de un conteo al otro, lo tecleado y no guardado no pasa al nuevo: se avisa', async () => {
    reloj('2027-05-24T14:00:00Z'); const { u, srv } = montar(lunes24); await entrar(u); await abrir(u, /Mesada/); await teclear(u, '8'); srv.senal(false)
    reloj('2027-05-31T13:00:00Z'); await releer(); expect(screen.getByTestId('valor-p').textContent).toContain('—'); expect(leerBorrador('aparato', 'l', 'A', '2027-05-31')).toBeNull()
    await u.click(boton('‹ Lugares')); expect((await screen.findByTestId('no-entraron-antes')).textContent).toContain('Mesada: Prod p: 8 botella')
  })
  describe('el lugar quedó abierto desde el conteo anterior y la app no se refrescó', () => {
    const guardarAMedias = async (u: U) => { await u.click(screen.getByTestId('guardar-seguir')); await u.click(boton(/guardar a medias/)) }
    it('el primer toque pasa al conteo de hoy: lo que se teclea queda en su fecha y no hay que repetirlo', async () => {
      reloj('2027-05-24T14:00:00Z'); const { u, srv, c } = montar(lunes24); await entrar(u); await abrir(u, /Mesada/); srv.senal(false)
      reloj('2027-05-31T13:00:00Z'); await u.click(boton('8')); expect(screen.getByText('Cocina · Lunes 31 de mayo')).toBeTruthy(); expect(screen.getByTestId('valor-p').textContent).toContain('—')      // ese toque no entra
      await teclear(u, '12'); await releer(); expect(screen.getByTestId('valor-p').textContent).toContain('12')
      expect(leerBorrador('aparato', 'l', 'A', '2027-05-31')?.valores.p.cantidad).toBe(12); expect(leerBorrador('aparato', 'l', 'A', '2027-05-24')).toBeNull()
      Object.assign(c, { hoy: '2027-05-31', fecha_conteo: '2027-05-31' }); srv.senal(true); await guardarAMedias(u); await waitFor(() => expect(lineas(srv)).toEqual(['A parcial p=12'])); expect(srv.recibidos[0].fecha_catalogo).toBe('2027-05-31')
      await screen.findByTestId('prod-s'); await u.click(boton('‹ Lugares')); await screen.findByTestId('estado-A'); expect(screen.queryByTestId('no-entraron-antes')).toBeNull()
    })
    it('lo tecleado la semana pasada no sale en el de hoy con «Guardar y seguir»: queda en su fecha y se avisa', async () => {
      reloj('2027-05-24T14:00:00Z'); const { u, srv } = montar(lunes24); await entrar(u); await abrir(u, /Cámara/); await teclear(u, '8'); await u.click(boton('Listo ›')); srv.senal(false)
      reloj('2027-05-31T13:00:00Z'); await u.click(screen.getByTestId('guardar-seguir')); expect(screen.getByTestId('valor-s').textContent).toContain('—'); await teclear(u, '5')
      expect(leerBorrador('aparato', 'l', 'C', '2027-05-24')?.valores.s.cantidad).toBe(8); expect(leerBorrador('aparato', 'l', 'C', '2027-05-31')?.valores.s.cantidad).toBe(5)
      await u.click(boton('‹ Lugares')); expect((await screen.findByTestId('no-entraron-antes')).textContent).toContain('Cámara: Prod s: 8 botella'); srv.senal(true); await releer(); expect(lineas(srv)).toEqual([])
    })
    it('contando de corrido no cambia bajo el dedo: pasar la medianoche no borra lo tecleado', async () => {
      const l31 = { hoy: '2027-05-31', fecha_conteo: '2027-05-31', no_tocan: undefined }
      reloj('2027-06-01T05:10:00Z'); const { u, srv } = montar(l31); await entrar(u); await abrir(u, /Mesada/); srv.senal(false)
      reloj('2027-06-01T05:50:00Z'); await teclear(u, '5'); await u.click(boton('Listo ›')); reloj('2027-06-01T06:30:00Z'); await teclear(u, '3')      // 80 minutos desde que abrió, 40 desde el último toque
      expect(screen.getByTestId('valor-p').textContent).toContain('5'); expect(screen.getByTestId('valor-m').textContent).toContain('3'); expect(screen.getByText('Cocina · Lunes 31 de mayo')).toBeTruthy()
    })
    it('recién abierto antes de la medianoche, el primer toque de después entra', async () => {
      reloj('2027-06-01T05:55:00Z'); const { u, srv } = montar({ hoy: '2027-05-31', fecha_conteo: '2027-05-31', no_tocan: undefined }); await entrar(u); await abrir(u, /Mesada/); srv.senal(false)
      reloj('2027-06-01T06:05:00Z'); await teclear(u, '3'); expect(screen.getByTestId('valor-p').textContent).toContain('3')
    })
    it('con señal pero sin refrescar: después de ese toque manda la lista de la base', async () => {
      reloj('2027-05-24T14:00:00Z'); const { u, c } = montar(lunes24); await entrar(u); await abrir(u, /Mesada/); Object.assign(c, { hoy: '2027-05-31', fecha_conteo: '2027-05-31' })
      reloj('2027-05-31T13:00:00Z'); await u.click(boton('8')); expect(screen.getByText('Cocina · Lunes 31 de mayo')).toBeTruthy(); await waitFor(() => expect(screen.queryByTestId('sin-comprobar')).toBeNull())
    })
    it('un reconteo pedido es de su fecha: el toque entra ahí', async () => {
      reloj('2027-05-24T14:00:00Z'); const { u, srv } = montar(lunes24); srv.vigentes.set('A', { tipo: 'parcial', lineas: new Map() }); srv.pedir('A', ['p']); await releer(); await entrar(u); await abrir(u, /Mesada/); srv.senal(false)
      reloj('2027-05-31T13:00:00Z'); await teclear(u, '7'); expect(screen.getByTestId('reconteo-a-ciegas')).toBeTruthy(); expect(screen.getByTestId('valor-p').textContent).toContain('7')
    })
    it('el mismo conteo, después de un rato largo: el toque entra', async () => {
      reloj('2027-05-24T14:00:00Z'); const { u, srv } = montar(lunes24); await entrar(u); await abrir(u, /Mesada/); await teclear(u, '1'); srv.senal(false)
      reloj('2027-05-25T14:00:00Z'); await teclear(u, '2'); expect(screen.getByTestId('valor-p').textContent).toContain('12')
    })
  })
  it('lo que esperaba señal del conteo anterior sale igual, y no se ve en el nuevo', async () => {
    reloj('2027-05-31T20:00:00Z'); const { u, srv, c } = montar({ ...lunes24, hoy: '2027-05-31', fecha_conteo: '2027-05-31', no_tocan: undefined }); await entrar(u); srv.senal(false); await abrir(u, /Cámara/); await teclear(u, '8'); await u.click(screen.getByTestId('guardar-seguir')); await screen.findByTestId('estado-C')
    reloj('2027-06-01T13:00:00Z'); await releer(); await waitFor(() => expect(screen.getByTestId('estado-C').textContent).toBe('Sin contar')); expect(screen.getByText(/Un envío espera señal/)).toBeTruthy()
    Object.assign(c, { hoy: '2027-06-01', fecha_conteo: '2027-06-01' }); srv.senal(true); await releer(); const x = srv.recibidos.at(-1)!; expect([x.fecha_catalogo, x.envio.enviado_en.slice(0, 10)]).toEqual(['2027-05-31', '2027-05-31'])
  })
  it('el reloj saltó diez días sin señal: al volver, lo tecleado queda en la fecha que dice la base', async () => {
    reloj('2027-05-24T14:00:00Z'); guardarCatalogo('aparato', parsearCatalogo(crudo(lunes24))!); reloj('2027-06-01T15:00:00Z')
    const { u, srv } = montar(lunes24); srv.senal(false); await entrar(u); await abrir(u, /Mesada/); await teclear(u, '6'); expect(leerBorrador('aparato', 'l', 'A', '2027-06-01')).not.toBeNull()
    srv.senal(true); await releer(); expect(screen.getByText('Cocina · Lunes 24 de mayo')).toBeTruthy(); expect(screen.getByTestId('valor-p').textContent).toContain('6'); expect(leerBorrador('aparato', 'l', 'A', '2027-06-01')).toBeNull()
  })
  it('reloj adelantado: si la cola lee la lista primero, lo tecleado también pasa a la fecha de la base', async () => {
    reloj('2027-05-24T14:00:00Z'); const almacen = almacenMemoria(); const { u, srv } = montar(lunes24, { almacen }); await entrar(u); srv.senal(false); await abrir(u, /Cámara/); await teclear(u, '8'); await u.click(screen.getByTestId('guardar-seguir')); await screen.findByTestId('estado-C')
    guardarBorrador('aparato', 'l', 'A', '2027-06-01', { empleado_id: 'e', valores: { p: { ...VACIO, cantidad: 6 } }, actualizado: '2027-05-24T14:01:00Z', v: 2 })
    let listas = 0; cleanup(); srv.senal(true)
    const fuente: FuenteConteo = { modo: 'aparato', local: 'l', areas: ['barra', 'cocina'], almacen, cadaMs: 0, catalogo: async () => { listas++; return srv.catalogo() }, enviar: async i => (listas === 0 ? { tipo: 'lista_vieja' } : srv.enviar(i)), vezPasada: async () => ({ ok: true, data: { fuera: false, fecha: null, cantidad: null } }) }
    render(<ConteoFlujo fuente={fuente} />); await waitFor(() => expect(almacen.leer()).toEqual([])); expect(listas).toBeGreaterThan(0)      // sin elegir área, la única lista leída es la de la cola
    expect(leerBorrador('aparato', 'l', 'A', '2027-05-24')?.valores.p.cantidad).toBe(6); expect(leerBorrador('aparato', 'l', 'A', '2027-06-01')).toBeNull()
  })
  it('de lo que piden recontar, el aviso del conteo anterior no muestra ningún número', async () => {
    guardarBorrador('aparato', 'l', 'A', '2026-12-28', { empleado_id: 'e', valores: { p: { ...VACIO, cantidad: 77 }, q: { ...VACIO, cantidad: 4 } }, actualizado: '', v: 2 })
    const { u, srv } = montar(); srv.vigentes.set('A', { tipo: 'parcial', lineas: new Map() }); srv.pedir('A', ['p']); await releer(); await entrar(u)
    const t = (await screen.findByTestId('no-entraron-antes')).textContent; expect(t).toContain('Prod q: 4'); expect(t).not.toMatch(/77|borrarlos/)
  })
  it('cerrado por el jefe el lunes anterior: el nuevo se abre, y después de terminar se puede volver a entrar', async () => {
    reloj('2027-05-24T14:00:00Z'); const v = parsearVer({ disponible: true, fecha: '2027-05-24', huella: 'h', cierre: { id: 'c1', tipo: 'completo', cerrado_en: '2027-05-24T15:00:00Z', correo: { estado: 'enviado' } }, resumen: {} }); let hay = true
    const cierre = { ver: async () => (hay ? { ok: true as const, data: v } : { ok: false as const, red: true, error: 'x' }), cerrar: async () => ({ ok: false as const, error: '' }), correo: async () => true }
    const { u, srv } = montar(lunes24, { cierre }); await entrar(u); await screen.findByTestId('cierre-hecho'); hay = false; srv.senal(false); reloj('2027-05-31T13:00:00Z'); await releer()
    await waitFor(() => expect(screen.queryByTestId('cierre-hecho')).toBeNull()); await contarTodo(u); await u.click(boton(/^Terminar conteo/)); await u.click(boton('Sí, terminé')); await screen.findByTestId('estado-A'); expect((boton(/Mesada/) as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('la regla cambia con algo tecleado', () => {
  it('con el lugar abierto: el número sigue a la vista y sale, aunque ya no se cuente', async () => {
    const { u, c, srv } = montar(); await entrar(u); await abrir(u, /Mesada/); await teclear(u, '5')
    c.no_tocan = LUNES.map(f => ({ ...f, productos: [...f.productos, no('p', true)] })); await releer()
    await waitFor(() => expect(screen.getByTestId('sobran').textContent).toContain('Prod p')); expect(screen.getByTestId('valor-p').textContent).toContain('5')
    await u.click(screen.getByTestId('prod-q')); expect(screen.getByTestId('valor-p').textContent).toContain('5'); await teclear(u, '2')
    await u.click(screen.getByTestId('guardar-seguir')); await waitFor(() => expect(lineas(srv)).toEqual(['A parcial p=5 q=2']))
  })
  it('con la app cerrada: el borrador de un lugar donde ya no toca nada no se esconde', async () => {
    guardarBorrador('aparato', 'l', 'B', '2027-01-04', { empleado_id: 'e', valores: { b: NO_HAY }, actualizado: '', v: 2 })
    const { u } = montar({ no_tocan: LUNES.map(f => ({ ...f, productos: [no('b', true)] })) }); await entrar(u)
    expect(screen.getByTestId('estado-B').textContent).toBe('Hoy no toca nada'); await abrir(u, /Bodega/); expect(screen.getByTestId('valor-b').textContent).toContain('0')
  })
  it('un lugar terminado al que le vuelve a tocar algo lo dice y se puede completar', async () => {
    const { u, c, srv } = montar(); await srv.enviar({ id: 'z', envio: { id: 'z', lugar_id: 'A', empleado_id: 'e', tipo: 'completo', enviado_en: '2027-01-04T13:00:00Z', lineas: ['p', 'q'].map(x => ({ producto_id: x, cantidad: 1, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false })) } } as never)
    await entrar(u); await waitFor(() => expect(screen.getByTestId('estado-A').textContent).toBe('Terminado')); expect(screen.queryByTestId('volvio-A')).toBeNull()
    c.no_tocan = LUNES.map((f, i) => (i === 0 ? { ...f, productos: [no('m2'), no('b'), no('n', true)] } : f)); await releer()
    await waitFor(() => expect(screen.getByTestId('estado-A').textContent).toBe('Guardado (2 de 3)')); expect(screen.getByTestId('volvio-A').textContent).toBe('Cambió lo que se cuenta hoy: falta contar Prod m.')
    await abrir(u, /Mesada/); expect(renglones()).toContain('m')
  })
})

describe('reconteo a ciegas (323)', () => {
  it.each(['m', 'n'])('pedir recontar %s: la tablet ve lo mismo si antes hubo número, «no está» o nada', async q => {
    const fotos: string[] = []
    for (const como of ['num', 'no', 'nada']) {
      localStorage.clear()
      const { u, srv, container } = montar(), linea = (x: string, cantidad: number) => ({ producto_id: x, cantidad, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false })
      await srv.enviar({ id: 'z', envio: { id: 'z', lugar_id: 'A', empleado_id: 'e', tipo: 'completo', enviado_en: '2027-01-04T13:00:00Z', lineas: [linea('p', 1), linea('q', 2), ...(como === 'num' ? [linea(q, 77)] : [])], ...(como === 'no' ? { no_esta: [q] } : {}) } } as never)
      srv.pedir('A', [q]); await releer(); await entrar(u); await waitFor(() => expect(screen.getByTestId('estado-A').textContent).toBe('↺ Volver a contar')); let foto = container.innerHTML
      await abrir(u, /Mesada/); expect(renglones()).toEqual([q]); expect(screen.getByTestId('reconteo-a-ciegas')).toBeTruthy(); foto += container.innerHTML; await u.click(boton('‹ Lugares')); foto += container.innerHTML
      expect(foto).not.toMatch(/77|ya está anotado|ya no se cuenta/i); fotos.push(foto); cleanup()
    }
    expect(fotos[1]).toBe(fotos[0]); expect(fotos[2]).toBe(fotos[0])
  })
})

it('«Cerrar conteo» dice lo que no tocaba, con los números de la base', async () => {
  const ver = parsearVer({ disponible: true, fecha: '2027-01-04', huella: 'h', se_puede_contar: true, jefes: [{ id: 'e', nombre: 'Ana P.' }], resumen: { total: 66, contados: 66, lugares_total: 1, lugares_contados: 1, no_tocaban: 12, proximo_mensual: F1, lugares_no_tocan: ['Bodega'],
    aparte: [], lugares: [{ id: 'A', nombre: 'Mesada', estado: 'listo', total: 66, contados: 66, faltan: [] }] } })
  render(<CerrarConteo area="cocina" fuente={{ ver: async () => ({ ok: true, data: ver }), cerrar: async () => ({ ok: false, error: '' }), correo: async () => true }} empleado="e" nuevoId={() => 'i'} mandar={async () => ({ cola: [], rechazados: [], borradores: [] })} marcas={new Set()} onMarcas={() => {}} onCerrado={() => {}} onVolver={() => {}} />)
  expect((await screen.findByTestId('cierre-cuenta')).textContent).toContain('66 de 66 productos')
  expect(screen.getAllByTestId('cierre-no-tocaba').map(x => x.textContent)).toEqual(['12 productos no tocaban y no faltan: se cuentan el lunes 1 de febrero.', 'No había nada que contar en Bodega.'])
  expect(boton('Cerrar conteo')).toBeTruthy(); expect(screen.getByText('Está todo contado.')).toBeTruthy()
})
