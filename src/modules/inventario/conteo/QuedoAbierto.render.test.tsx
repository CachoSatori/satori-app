// @vitest-environment happy-dom
// 339 · un lugar, «Terminar conteo» o «Cerrar conteo» que quedó abierto de un conteo anterior. Con el freno de doble toque de verdad y el reloj corriendo. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenMemoria } from './colaConteo'
import { leerBorrador } from './almacenAparato'
import { servidorFalso } from './servidorFalso.testutil'
import { parsearVer } from './cierreLogica'
import { parsearDudas } from './dudasLogica'

const V = '2027-05-24', H = '2027-05-31', AYER = `${V}T14:00:00Z`, HOY = `${H}T13:00:00Z`      // dos lunes
const P = (id: string, orden: number) => ({ id, nombre: `Prod ${id}`, unidad: 'botella', orden })
const crudo = () => ({ local: 'l', area: 'cocina', hoy: V, fecha_conteo: V, abierta: true, acepta_no_esta: true, empleados: [{ id: 'e', nombre: 'Ana P.' }],
  lugares: [{ id: 'A', nombre: 'Mesada', orden: 1, envio: null, productos: [P('p', 1), P('q', 2), P('r', 3)] }, { id: 'B', nombre: 'Bodega', orden: 2, envio: null, productos: [P('b', 1)] }] })
const reloj = (iso: string) => vi.setSystemTime(new Date(iso))
const pasa = async (ms: number) => { for (const x of [0, 0, 0, ms]) await act(async () => { await vi.advanceTimersByTimeAsync(x) }) }
const clic = async (el: Element, despues = 700) => { fireEvent.pointerDown(el); if (el.isConnected) fireEvent.click(el); await pasa(despues) }
const boton = (n: string | RegExp) => screen.getByRole('button', { name: n })
const t = (id: string) => screen.queryByTestId(id)?.textContent
const aviso = () => screen.queryByTestId('quedo-abierto')
const contarHoy = async () => { await pasa(700); await clic(boton('Contar el de hoy')) }
const borrador = (f: string, l = 'A') => { const b = leerBorrador('aparato', 'l', l, f); return b && Object.fromEntries(Object.entries(b.valores).map(([k, v]) => [k, v.cantidad])) }
let n = 0
function montar(extra: Partial<FuenteConteo> = {}, hoy = V) {
  const c = { ...crudo(), hoy }, srv = servidorFalso(c as never), almacen = almacenMemoria()
  render(<ConteoFlujo fuente={{ modo: 'aparato', local: 'l', areas: ['cocina'], almacen, cadaMs: 0, esperaListaMs: 50, catalogo: srv.catalogo, enviar: srv.enviar,
    vezPasada: async () => ({ ok: true, data: { fuera: false, fecha: null, cantidad: null } }), nuevoId: () => `id${++n}`, ahora: () => new Date(), ...extra }} />)
  /** Empieza el otro lunes. Con señal, la base ya lo sabe; la app no se refrescó. */
  const otroLunes = (senal: boolean) => { srv.senal(senal); if (senal) Object.assign(c, { hoy: H, fecha_conteo: H }); reloj(HOY) }
  return { c, srv, almacen, otroLunes }
}
const aLugares = async () => { await pasa(0); await clic(boton('Ana P.')) }
const abrir = async (l = /Mesada/) => { await aLugares(); await clic(boton(l)) }

beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ now: new Date(AYER), toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'] }) })
afterEach(() => { cleanup(); vi.useRealTimers() })

describe.each([['sin señal', false], ['con señal', true]])('un lugar abierto del lunes anterior, %s', (_n, senal) => {
  it.each([120, 420, 1000])('«12» a %i ms sobre el producto activo: sale el aviso y no se anota ni el 1 ni el 2, en ningún producto', async ms => {
    const { otroLunes, almacen } = montar(); await abrir(); await clic(screen.getByTestId('prod-q')); const uno = boton('1'), dos = boton('2'); otroLunes(senal)
    await clic(uno, ms); await clic(dos); expect(aviso()!.textContent).toBe('MesadaEste lugar quedó abierto del conteo del lunes 24 de mayo. Hoy es otro conteo.Contar el de hoy')
    expect(screen.queryByTestId('teclado-caja')).toBeNull(); expect([borrador(V), borrador(H), almacen.leer()]).toEqual([null, null, []])
    await contarHoy(); expect(screen.getByText('Cocina · Lunes 31 de mayo')).toBeTruthy(); expect([t('valor-p'), t('valor-q')]).toEqual(['— botella', '— botella'])
    await clic(screen.getByTestId('prod-q')); await clic(boton('1'), ms); await clic(boton('2')); expect(t('valor-q')).toBe('12 botella'); expect([borrador(V), borrador(H)]).toEqual([null, { q: 12 }])
  })
  it('sale solo, sin tocar nada', async () => {
    const { otroLunes } = montar(); await abrir(); otroLunes(senal); expect(aviso()).toBeNull(); await pasa(15_000); expect(aviso()).toBeTruthy()
  })
  it('sale al volver a la app, antes de leer la lista', async () => {
    const { otroLunes } = montar(); await abrir(); otroLunes(senal); act(() => { document.dispatchEvent(new Event('visibilitychange')) }); expect(aviso()).toBeTruthy()
    await pasa(1000); expect(aviso()!.textContent).toContain('lunes 24 de mayo')      // la lista de hoy ya llegó y el aviso sigue
  })
  it('lo no guardado queda en su fecha: el aviso lo dice, y no sale con el de hoy', async () => {
    const { otroLunes, srv, almacen } = montar(); await abrir(); await clic(boton('8')); await clic(boton('Listo ›')); const guardar = screen.getByTestId('guardar-seguir'); otroLunes(senal)
    await clic(guardar); expect(t('quedo-sin-guardar')).toBe('Lo que quedó sin guardar sigue en este aparato, con su fecha. No pasa al de hoy.')
    await contarHoy(); expect(t('valor-p')).toBe('— botella'); await clic(boton('5')); expect([borrador(V), borrador(H)]).toEqual([{ p: 8 }, { p: 5 }]); expect([srv.recibidos, almacen.leer()]).toEqual([[], []])
    await clic(boton('‹ Lugares')); expect(t('no-entraron-antes')).toContain('Mesada: Prod p: 8 botella')
  })
  it('«falta responder» abierto de antes: tampoco se contesta', async () => {
    const { otroLunes } = montar(); await abrir(); await clic(boton('8')); await clic(screen.getByTestId('guardar-seguir')); const no = boton('No hay (0): Prod q'); otroLunes(senal)
    await clic(no); expect(aviso()).toBeTruthy(); expect([borrador(V), borrador(H)]).toEqual([{ p: 8 }, null])
  })
  it('buscador: ni escribir ni Enter eligen, y el Enter que sigue no contesta el aviso', async () => {
    const { otroLunes } = montar(); await abrir(); await clic(boton(/Buscar producto/)); const campo = screen.getByRole('searchbox'); fireEvent.change(campo, { target: { value: 'Prod q' } }); otroLunes(senal)
    expect(fireEvent.keyDown(campo, { key: 'Enter' })).toBe(false); expect(aviso()).toBeTruthy(); expect(document.activeElement).toBe(aviso())
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' }); await pasa(700); expect(aviso()).toBeTruthy(); expect([borrador(V), borrador(H)]).toEqual([null, null])
  })
  it('buscador: la primera letra también lo muestra', async () => {
    const { otroLunes } = montar(); await abrir(); await clic(boton(/Buscar producto/)); otroLunes(senal); fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'P' } }); expect(aviso()).toBeTruthy()
  })
  it('«Terminar conteo» abierto de antes: no se contesta ni se manda nada de aquel día', async () => {
    const { otroLunes, srv, almacen } = montar(); await abrir(); for (const x of ['8', '3', '4']) { await clic(boton(x)); await clic(boton('Listo ›')) } await clic(boton('‹ Lugares')); await clic(boton(/^Terminar conteo/)); const si = boton('Sí, terminé') as HTMLButtonElement; expect(si.disabled).toBe(false); otroLunes(senal)
    await clic(si); expect(aviso()!.textContent).toContain('Terminar conteoEsta pantalla quedó abierta del conteo del lunes 24 de mayo.'); expect(t('quedo-sin-guardar')).toBeTruthy(); expect(screen.queryByRole('button', { name: /terminé|a medias/ })).toBeNull()
    await contarHoy(); expect(screen.getByText('Conteo de apertura · Lunes 31 de mayo')).toBeTruthy(); expect(t('estado-A')).toBe('Sin contar')
    await clic(boton(/^Terminar conteo/)); await clic(boton('Sí, terminé')); expect([srv.recibidos, almacen.leer()]).toEqual([[], []]); expect(borrador(V)).toEqual({ p: 8, q: 3, r: 4 })
  })
  it('la lista de Lugares de antes pasa sola a la de hoy: el toque en «Terminar conteo» no abre el viejo', async () => {
    const { otroLunes } = montar(); await aLugares(); const terminar = boton(/^Terminar conteo/); otroLunes(senal); await clic(terminar)
    expect(aviso()).toBeNull(); expect(screen.queryByTestId('confirmar-terminar')).toBeNull(); expect(screen.getByText('Conteo de apertura · Lunes 31 de mayo')).toBeTruthy()
  })
})

it('otra persona ya contó hoy ese lugar: se ve lo suyo, no se pide de nuevo y no se pisa', async () => {
  const { otroLunes, srv } = montar(); await abrir(); otroLunes(true); srv.corregirDesdeOtro('A', 'p', 10, `${H}T12:30:00Z`); srv.corregirDesdeOtro('A', 'q', 4, `${H}T12:30:00Z`)
  await pasa(15_000); await contarHoy(); expect([t('valor-p'), t('valor-q'), t('valor-r')]).toEqual(['10 botella', '4 botella', '— botella'])
  await clic(screen.getByTestId('prod-r')); await clic(boton('3')); await clic(screen.getByTestId('guardar-seguir')); expect(screen.queryByTestId('sin-responder')).toBeNull()
  expect(srv.recibidos.map(i => i.envio.lineas.map(l => [l.producto_id, l.cantidad]))).toEqual([[['r', 3]]]); expect(srv.vigentes.get('A')!.lineas.get('q')!.cantidad).toBe(4)
})
it('hoy ese lugar ya está aprobado: no se abre y se dice', async () => {
  const { otroLunes, srv } = montar(); await abrir(); otroLunes(true); srv.vigentes.set('A', { tipo: 'completo', aprobado: true, lineas: new Map() }); await pasa(15_000); await contarHoy()
  expect(screen.queryByTestId('pantalla-lugar')).toBeNull(); expect(document.body.textContent).toContain('Mesada cambió: mirá cómo está en la lista.')
})
it('un reconteo pedido que quedó abierto: también se avisa', async () => {
  const { otroLunes, srv } = montar(); srv.vigentes.set('A', { tipo: 'parcial', lineas: new Map() }); srv.pedir('A', ['p']); await abrir(); expect(screen.getByTestId('reconteo-a-ciegas')).toBeTruthy(); await clic(boton('7')); otroLunes(false)
  await pasa(15_000); expect(aviso()).toBeTruthy(); expect(t('quedo-sin-guardar')).toBeTruthy(); await contarHoy(); expect(screen.queryByTestId('reconteo-a-ciegas')).toBeNull(); expect(t('valor-p')).toBe('— botella')
})
it('con señal que no contesta, «Contar el de hoy» abre el de hoy igual', async () => {
  let cuelga = false; const m = montar({ catalogo: async () => (cuelga ? new Promise(() => {}) : m.srv.catalogo()) }); await abrir(); cuelga = true; m.otroLunes(true); await pasa(15_000); await contarHoy()
  await pasa(700); expect(screen.getByText('Cocina · Lunes 31 de mayo')).toBeTruthy(); await clic(boton('6')); expect([borrador(V), borrador(H)]).toEqual([null, { p: 6 }])
})
it('el dedo que bajó en la pantalla de antes no contesta el aviso al soltarse', async () => {
  const { otroLunes } = montar(); await abrir(); otroLunes(false); fireEvent.pointerDown(boton('1')); await pasa(1000); fireEvent.click(boton('Contar el de hoy')); await pasa(700); expect(aviso()).toBeTruthy()
  await contarHoy(); expect(aviso()).toBeNull()
})

it('un clic sin dedo (teclado o lector de pantalla) tampoco entra', async () => {
  const { otroLunes } = montar(); await abrir(); otroLunes(false); fireEvent.click(boton('1')); await pasa(700); expect(aviso()).toBeTruthy(); expect([borrador(V), borrador(H)]).toEqual([null, null])
})
it('recién aparecido, un toque que venía de antes no lo contesta', async () => {
  const { otroLunes } = montar(); await abrir(); otroLunes(false); await pasa(15_000); await clic(boton('Contar el de hoy'), 700); expect(aviso()).toBeTruthy(); await contarHoy(); expect(aviso()).toBeNull()
})

describe.each([['sin señal', false], ['con señal', true]])('«Cerrar conteo» abierto de antes, %s', (_n, senal) => {
  const cierre: FuenteConteo['cierre'] = { cerrar: async () => ({ ok: false, error: 'x' }), correo: async () => true,
    ver: async () => ({ ok: true, data: parsearVer({ disponible: true, fecha: V, huella: 'h', se_puede_contar: true, jefes: [{ id: 'e', nombre: 'Ana P.' }], resumen: { total: 4, contados: 0, lugares_total: 2, lugares_contados: 0, aparte: [], lugares: [{ id: 'A', nombre: 'Mesada', estado: 'sin_contar', total: 3, contados: 0, faltan: ['Prod q'] }] } }) }),
    dudas: async () => ({ ok: true, data: parsearDudas({ disponible: true, fecha: V, anterior: '2027-05-17', ceros: 0, dudas: [{ id: 'd', clase: 'lugar_sin_numero', huella: 'h', producto_id: 'q', nombre: 'Prod q', unidad: 'botella', lugar_id: 'A', lugar: 'Mesada', en_lugar: true, habia: 4, entro: 0 }] }) }) }
  const aCerrar = async () => { const m = montar({ cierre }); await abrir(); await clic(boton('8')); await clic(boton('Listo ›')); await clic(boton('‹ Lugares')); await clic(screen.getByTestId('cerrar-conteo-boton')); return m }
  it('se tapa solo; «Contar el de hoy» lleva a Lugares y «Terminar» desde ahí no manda lo viejo', async () => {
    const { otroLunes, srv, almacen } = await aCerrar(); otroLunes(senal); await pasa(15_000); expect(aviso()!.textContent).toContain('Cerrar conteoEsta pantalla quedó abierta del conteo del lunes 24 de mayo.'); expect(t('quedo-sin-guardar')).toBeTruthy()
    await contarHoy(); expect(screen.getByText('Conteo de apertura · Lunes 31 de mayo')).toBeTruthy(); await clic(boton(/^Terminar conteo/)); await clic(boton('Sí, terminé')); expect([srv.recibidos, almacen.leer(), borrador(V)]).toEqual([[], [], { p: 8 }])
  })
  it('«Volver» no lleva a la lista vieja', async () => {
    const { otroLunes } = await aCerrar(); const volver = boton('Volver'); otroLunes(senal); await clic(volver); expect(aviso()).toBeTruthy()
  })
  it.each(['Hay cero', 'No está acá'])('«%s» de una duda no sale con hora de hoy', async texto => {
    const { otroLunes, srv, almacen } = await aCerrar(); const b = boton(texto); otroLunes(senal); await clic(b); expect(aviso()).toBeTruthy(); expect([srv.recibidos, almacen.leer()]).toEqual([[], []])
  })
})
it('el control de lo de arriba: el mismo día, «Hay cero» sí sale', async () => {
  // con la misma pantalla y sin que empiece otro conteo; si no, los «no sale» podrían dar verde por otra cosa
  const { srv } = montar({ cierre: { cerrar: async () => ({ ok: false, error: 'x' }), correo: async () => true, ver: async () => ({ ok: true, data: parsearVer({ disponible: true, fecha: V, huella: 'h', se_puede_contar: true, jefes: [{ id: 'e', nombre: 'Ana P.' }], resumen: { total: 4, lugares: [{ id: 'A', nombre: 'Mesada', estado: 'sin_contar', total: 3, faltan: ['Prod q'] }] } }) }),
    dudas: async () => ({ ok: true, data: parsearDudas({ disponible: true, fecha: V, anterior: '2027-05-17', dudas: [{ id: 'd', clase: 'lugar_sin_numero', huella: 'h', producto_id: 'q', nombre: 'Prod q', unidad: 'botella', lugar_id: 'A', lugar: 'Mesada', en_lugar: true, habia: 4, entro: 0 }] }) }) } })
  await aLugares(); await clic(screen.getByTestId('cerrar-conteo-boton')); await clic(boton('Hay cero')); expect(srv.recibidos.map(i => i.envio.lineas.map(l => [l.producto_id, l.cantidad]))).toEqual([[['q', 0]]])
})
it('la regla vive en el envío: una revisión que termina cuando la tablet se despierta, sin ningún toque, no manda lo de antes', async () => {
  const { otroLunes, srv, almacen } = montar({ esperaVezMs: 2500, vezPasada: () => new Promise(() => {}) }); await abrir(/Bodega/); await clic(boton('8')); await clic(screen.getByTestId('guardar-seguir')); expect(screen.getByText('Revisando…')).toBeTruthy(); otroLunes(false)
  await pasa(2000); expect([srv.recibidos, almacen.leer(), borrador(V, 'B'), borrador(H, 'B')]).toEqual([[], [], { b: 8 }, null]); expect(aviso()).toBeTruthy()
})
it('la tablet se durmió mientras abría el lugar: se abre el de hoy, no el de antes', async () => {
  let cuelga = false; const m = montar({ esperaListaMs: 2500, catalogo: async () => (cuelga ? new Promise(() => {}) : m.srv.catalogo()) }); await aLugares(); cuelga = true; await clic(boton(/Mesada/)); expect(screen.getByTestId('abriendo')).toBeTruthy()
  m.otroLunes(true); act(() => { document.dispatchEvent(new Event('visibilitychange')) }); await pasa(2500); expect(screen.getByText('Cocina · Lunes 31 de mayo')).toBeTruthy(); expect(aviso()).toBeNull()
})

describe('cuándo no', () => {
  const DOMINGO = '2027-05-30', lunes = `${H}T06:00:00Z`, min = (m: number) => reloj(new Date(Date.parse(lunes) + m * 60_000).toISOString())      // minutos desde la medianoche del lunes
  it.each([['59 minutos', 29, false], ['61 minutos', 31, true]])('%s sin tocar y ya es otro conteo', async (_n, hasta, sale) => {
    min(-31); const { srv } = montar({}, DOMINGO); await abrir(); min(-30); await clic(boton('7'), 0); srv.senal(false); min(hasta); await pasa(15_000)
    expect(!!aviso()).toBe(sale); if (!sale) { await clic(boton('3')); expect(t('valor-p')).toBe('73 botella') } expect(borrador(V)).toEqual({ p: sale ? 7 : 73 })
  })
  it('contar de corrido pasando la medianoche, más de una hora: no se interrumpe', async () => {
    min(-50); const { srv } = montar({}, DOMINGO); await abrir(); srv.senal(false)
    for (const [m, x] of [[-20, '5'], [20, '3'], [70, '4']] as const) { min(m); await pasa(15_000); await clic(boton(x)); await clic(boton('Listo ›')); expect(aviso()).toBeNull() }
    expect([t('valor-p'), t('valor-q'), t('valor-r')]).toEqual(['5 botella', '3 botella', '4 botella'])
  })
  it('escribir en el buscador también es estar contando', async () => {
    min(-50); const { srv } = montar({}, DOMINGO); await abrir(); await clic(boton(/Buscar producto/)); srv.senal(false); min(5); fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Prod q' } })
    min(40); await pasa(15_000); expect(aviso()).toBeNull(); fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' }); await pasa(700); expect(document.querySelector('.cnt-teclado-producto')?.textContent).toBe('Prod q')
  })
  it('el mismo conteo, al día siguiente: se sigue donde estaba', async () => {
    const { srv } = montar(); await abrir(); await clic(boton('1')); srv.senal(false); reloj('2027-05-25T14:00:00Z'); await pasa(15_000); expect(aviso()).toBeNull(); await clic(boton('2')); expect(t('valor-p')).toBe('12 botella')
  })
})
