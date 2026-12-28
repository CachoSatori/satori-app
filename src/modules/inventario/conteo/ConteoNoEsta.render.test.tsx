// @vitest-environment happy-dom
// 302 · «No está en este lugar» al contar. Render real con la «base» en memoria. Lo que se cuida: no es un 0 ni una línea; se
// puede cambiar de idea; al guardar o terminar se pide elegir uno por uno (nada marcado, sin «todos en 0»); a medias se puede;
// sin señal no se pierde; con una base vieja no se ofrece. Datos e ids ficticios.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import './sinFrenoToques.testutil'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenMemoria, vaciar, type AlmacenCola } from './colaConteo'
import { NO_ESTA, VACIO, ajustarALista, armarCierre, armarEnvio, parsearCatalogo } from './conteoLogica'
import { servidorFalso } from './servidorFalso.testutil'

const CRUDO = {
  local: 'local-ficticio', area: 'barra', hoy: '2026-12-21', fecha_conteo: '2026-12-21', abierta: true, acepta_no_esta: true,
  empleados: [{ id: 'e1', nombre: 'Ana P.' }],
  lugares: [
    { id: 'L1', nombre: 'Heladera ficticia', orden: 1, envio: null, productos: [
      { id: 'p1', nombre: 'Ron ficticio', unidad: 'botella', orden: 1 },
      { id: 'p2', nombre: 'Vino ficticio', unidad: 'botella', orden: 2 },
      { id: 'p3', nombre: 'Jugo ficticio', unidad: 'botella', orden: 3 }] },
    { id: 'L2', nombre: 'Bodega ficticia', orden: 2, envio: null, productos: [{ id: 'p4', nombre: 'Agua ficticia', unidad: 'botella', orden: 1 }] },
  ],
}
let srv: ReturnType<typeof servidorFalso>
let n: number
let reloj: number
const fuente = (almacen: AlmacenCola = almacenMemoria()): FuenteConteo => ({
  modo: 'aparato', local: 'local-ficticio', areas: ['barra'], almacen, cadaMs: 0,
  catalogo: () => srv.catalogo(),
  vezPasada: async () => ({ ok: true, data: { fuera: false, fecha: null, cantidad: null } }),
  enviar: i => srv.enviar(i),
  nuevoId: () => `00000000-0000-4000-8302-${String(++n).padStart(12, '0')}`,
  ahora: () => new Date(Date.UTC(2026, 11, 21, 19, reloj++)),
})
type U = ReturnType<typeof userEvent.setup>
async function entrar(u: U, lugar = /Heladera ficticia/) {
  const ana = await screen.findByRole('button', { name: 'Ana P.' }).catch(() => null)
  if (ana) await u.click(ana)
  await u.click(await screen.findByRole('button', { name: lugar }))
}
async function numero(u: U, d: string) {
  await u.click(screen.getByRole('button', { name: d }))
  await u.click(screen.getByRole('button', { name: 'Listo ›' }))
}
const valor = (p: string) => screen.getByTestId(`valor-${p}`).textContent ?? ''
beforeEach(() => { srv = servidorFalso(CRUDO); n = 0; reloj = 0; localStorage.clear() })
afterEach(() => cleanup())

/** «No está en este lugar» pide un segundo toque, en otra parte de la pantalla. */
async function noEsta(u: ReturnType<typeof userEvent.setup>, boton: string, doble = false) {
  await (doble ? u.dblClick : u.click)(screen.getByTestId(boton))
  await u.click(screen.getByRole('button', { name: 'Sí, no está acá' }))
}

describe('302 · «No está en este lugar»', () => {
  it('cada producto sin número muestra las dos salidas; un toque contesta; se puede cambiar de idea; NO viaja como 0', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    for (const p of ['p1', 'p2', 'p3']) { expect(screen.getByTestId(`no-hay-${p}`)).toBeTruthy(); expect(screen.getByTestId(`no-esta-${p}`)).toBeTruthy() }
    await numero(u, '4')                                        // p1
    expect(screen.queryByTestId('no-esta-p1')).toBeNull()        // con un número mayor que 0, no se ofrece
    await noEsta(u, 'no-esta-p2')
    expect(valor('p2')).toMatch(/^No está acá/)
    await noEsta(u, 'no-esta-p3')
    await u.click(screen.getByTestId('prod-p3'))                 // cambio de idea
    await numero(u, '7')
    expect(valor('p3')).toMatch(/^7/)
    await u.click(screen.getByTestId('guardar-seguir'))
    await waitFor(() => expect(srv.recibidos).toHaveLength(1))
    expect(srv.recibidos[0].envio.no_esta).toEqual(['p2'])
    expect(srv.recibidos[0].envio.lineas.map(l => [l.producto_id, l.cantidad])).toEqual([['p1', 4], ['p3', 7]])
  })

  it('«Guardar» con productos sin responder los lista y pide elegir; nada marcado, sin «todos en 0»; al resolverlos, guarda', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await numero(u, '4')
    await u.click(screen.getByTestId('guardar-seguir'))
    const lista = screen.getByTestId('sin-responder')
    expect(within(lista).getAllByRole('listitem').map(x => x.getAttribute('data-testid'))).toEqual(['falta-p2', 'falta-p3'])
    expect(screen.queryByRole('button', { name: /todos/i })).toBeNull()
    expect(srv.recibidos).toHaveLength(0)
    expect(screen.queryByTestId('guardar-seguir')).toBeNull()    // no hay «guardar» completo mientras falte algo
    await u.click(screen.getByTestId('no-hay-p2'))
    await noEsta(u, 'no-esta-p3')
    await u.click(screen.getByTestId('guardar-seguir'))
    await waitFor(() => expect(srv.recibidos).toHaveLength(1))
    expect(srv.recibidos[0].envio).toMatchObject({ no_esta: ['p3'] })
    expect(srv.recibidos[0].envio.lineas.map(l => [l.producto_id, l.cantidad])).toEqual([['p1', 4], ['p2', 0]])
  })

  it('«Todavía no terminé: guardar a medias» guarda lo contado y sigue; «Poner número» abre ese producto; sin tocar nada, solo pasa', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await numero(u, '4')
    await u.click(screen.getByTestId('guardar-seguir'))
    await u.click(screen.getByRole('button', { name: 'Poner número: Jugo ficticio' }))
    await numero(u, '9')
    expect(valor('p3')).toMatch(/^9/)
    await u.click(screen.getByTestId('guardar-seguir'))
    await u.click(screen.getByTestId('guardar-a-medias'))
    await waitFor(() => expect(srv.recibidos).toHaveLength(1))
    expect(srv.recibidos[0].envio.tipo).toBe('parcial')
    expect(srv.recibidos[0].envio.no_esta).toBeUndefined()
    expect(await screen.findByText('Bodega ficticia', { selector: '.cnt-area' })).toBeTruthy()
    await u.click(screen.getByTestId('guardar-seguir'))          // Bodega sin tocar
    expect(await screen.findByRole('button', { name: 'Terminar conteo de Barra' })).toBeTruthy()
    expect(srv.recibidos).toHaveLength(1)
  })

  it('«Terminar conteo»: no deja «Sí, terminé» hasta responder; se responde ahí mismo y el lugar queda COMPLETO', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await numero(u, '4')
    await u.click(screen.getByRole('button', { name: '‹ Lugares' }))
    await u.click(await screen.findByRole('button', { name: 'Terminar conteo de Barra' }))
    const si = () => screen.getByRole('button', { name: 'Sí, terminé' }) as HTMLButtonElement
    expect(si().disabled).toBe(true)
    expect(screen.getByTestId('sin-responder').textContent).toMatch(/^Heladera ficticiaFalta responder 2\./)
    await u.click(screen.getByTestId('no-hay-p2'))
    await noEsta(u, 'no-esta-p3')
    expect(si().disabled).toBe(false)
    await u.click(si())
    await waitFor(() => expect(srv.recibidos).toHaveLength(1))
    expect(srv.recibidos[0].envio).toMatchObject({ tipo: 'completo', no_esta: ['p3'] })
    expect(srv.vigentes.get('L1')!.tipo).toBe('completo')
  })

  it('«Terminar conteo» → «Todavía no: guardar a medias»: sale parcial y el área NO queda terminada', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await numero(u, '4')
    await u.click(screen.getByRole('button', { name: '‹ Lugares' }))
    await u.click(await screen.findByRole('button', { name: 'Terminar conteo de Barra' }))
    await u.click(screen.getByRole('button', { name: 'Todavía no: guardar a medias' }))
    await waitFor(() => expect(srv.recibidos).toHaveLength(1))
    expect(srv.recibidos[0].envio.tipo).toBe('parcial')
    expect(await screen.findByRole('button', { name: 'Terminar conteo de Barra' })).toBeTruthy()
    expect((screen.getByRole('button', { name: /Heladera ficticia/ }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('sin señal: la respuesta queda en la cola, se ve al cerrar y abrir la app, y sale al terminar', async () => {
    const u = userEvent.setup()
    const alm = almacenMemoria()
    render(<ConteoFlujo fuente={fuente(alm)} />)
    await entrar(u)
    srv.senal(false)
    await noEsta(u, 'no-esta-p1')
    await u.click(screen.getByTestId('guardar-seguir'))
    await u.click(screen.getByTestId('guardar-a-medias'))
    await waitFor(() => expect(alm.leer()).toHaveLength(1))
    cleanup()
    render(<ConteoFlujo fuente={fuente(alm)} />)
    await entrar(u)
    expect(valor('p1')).toMatch(/^No está acá/)
    srv.senal(true)
    await vaciar(alm, i => srv.enviar(i))
    expect([...srv.vigentes.get('L1')!.noEsta!.keys()]).toEqual(['p1'])
  })

  it('al volver a entrar, lo que la base ya sabe se ve y no se reenvía', async () => {
    const u = userEvent.setup()
    srv.vigentes.set('L1', { tipo: 'parcial', lineas: new Map(), noEsta: new Map([['p2', '2026-12-21T18:00:00Z']]) })
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    expect(valor('p2')).toMatch(/^No está acá/)
    await numero(u, '4')
    await u.click(screen.getByTestId('no-hay-p3'))
    await u.click(screen.getByTestId('guardar-seguir'))
    await waitFor(() => expect(srv.recibidos).toHaveLength(1))
    expect(srv.recibidos[0].envio.no_esta).toBeUndefined()
  })

  it('si cambia la respuesta de otra persona, avisa qué había (nunca callado)', async () => {
    const u = userEvent.setup()
    const f = { ...fuente(), enviar: async () => ({ tipo: 'ok' as const, repetido: false, tipo_guardado: 'parcial',
      cambiadas: [{ producto_id: 'p1', nombre: 'Ron ficticio', antes: 5 }] }) }
    render(<ConteoFlujo fuente={f} />)
    await entrar(u)
    await noEsta(u, 'no-esta-p1')
    await u.click(screen.getByTestId('guardar-seguir'))
    await u.click(screen.getByTestId('guardar-a-medias'))
    expect(await screen.findByText(/habían contado 5; quedó «No está en este lugar»/)).toBeTruthy()
  })

  it('CON UNA BASE VIEJA (sin acepta_no_esta) no se ofrece: la respuesta se perdería callada', async () => {
    srv = servidorFalso({ ...CRUDO, acepta_no_esta: undefined })
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    expect(screen.queryByTestId('no-esta-p1')).toBeNull()
    await numero(u, '4')
    await u.click(screen.getByTestId('guardar-seguir'))
    await waitFor(() => expect(srv.recibidos).toHaveLength(1))
  })
})

describe('302 · doble toque: el segundo nunca contesta otro producto', () => {
  // la fila contestada no se va: los botones de cada producto son los MISMOS nodos en el mismo orden antes y después
  const botones = () => screen.getAllByRole('button', { name: /^(No hay \(0\)|No está en este lugar): / })
  it('en «falta responder»: la fila queda con su respuesta y «cambiar»; el mismo toque repetido no cambia nada', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    await numero(u, '4')
    await u.click(screen.getByTestId('guardar-seguir'))
    const antes = botones()
    await u.dblClick(screen.getByTestId('no-hay-p2'))
    expect(botones()).toEqual(antes)
    expect(screen.getByTestId('respuesta-p2').textContent).toMatch(/✓ No hay \(0\).*cambiar/)
    expect(screen.getByTestId('respuesta-p3').textContent).toBe('Sin responder')
    await u.click(screen.getByRole('button', { name: 'Cambiar: Vino ficticio' }))
    expect(screen.getByTestId('respuesta-p2').textContent).toBe('Sin responder')
    await noEsta(u, 'no-esta-p2')
    await u.click(screen.getByTestId('no-hay-p3'))
    expect(botones()).toEqual(antes)
    await u.click(screen.getByTestId('guardar-seguir'))
    await waitFor(() => expect(srv.recibidos).toHaveLength(1))
    expect(srv.recibidos[0].envio.no_esta).toEqual(['p2'])
  })
  it('en «Terminar conteo», igual; y en el lugar, contestar no pasa al siguiente ni saca los botones', async () => {
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await entrar(u)
    const enLugar = botones()
    await u.dblClick(screen.getByTestId('no-hay-p1'))
    expect(botones()).toEqual(enLugar)
    expect([valor('p1'), valor('p2'), valor('p3')].map(x => x[0])).toEqual(['0', '—', '—'])
    await u.click(screen.getByRole('button', { name: '‹ Lugares' }))
    await u.click(await screen.findByRole('button', { name: 'Terminar conteo de Barra' }))
    const antes = botones()
    await noEsta(u, 'no-esta-p2', true)
    expect(botones()).toEqual(antes)
    expect(screen.getByTestId('respuesta-p3').textContent).toBe('Sin responder')
  })
  // el doble toque del teclado («No hay (0)», «Listo») y entre pantallas se prueba con el freno real y reloj simulado:
  // ConteoTecladoFijo.render.test.tsx y ConteoDobleToque.render.test.tsx
  it('ronda 3: la tablet que terminó entra al lugar que quedó a medias en la base, lo completa y vuelve a terminar (no queda trabado)', async () => {
    localStorage.setItem('inv.conteo.terminada:aparato:local-ficticio:barra:2026-12-21', JSON.stringify({ en: 'x' }))
    const l = (p: string, c: number) => ({ producto_id: p, cantidad: c, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false, en: '2026-12-21T18:00:00Z' })
    srv.vigentes.set('L1', { tipo: 'parcial', lineas: new Map([['p1', l('p1', 1)], ['p2', l('p2', 2)]]) })
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await u.click(await screen.findByRole('button', { name: 'Ana P.' }))
    expect(screen.getByTestId('quedaron-sin').parentElement?.textContent).toMatch(/entrá, completalo y volvé a terminar/)
    expect((screen.getByRole('button', { name: /Bodega ficticia/ }) as HTMLButtonElement).disabled).toBe(true)   // sin empezar: sigue cerrado
    await entrar(u)
    await u.click(screen.getByTestId('prod-p3'))
    await numero(u, '3')
    await u.click(screen.getByTestId('guardar-seguir'))
    await waitFor(() => expect(srv.recibidos).toHaveLength(1))
    await u.click(await screen.findByRole('button', { name: 'Terminar conteo de Barra' }))
    await u.click(screen.getByRole('button', { name: 'Sí, terminé' }))
    await waitFor(() => expect(srv.recibidos.at(-1)?.envio).toMatchObject({ lugar_id: 'L1', tipo: 'completo' }))
    expect(srv.vigentes.get('L1')?.tipo).toBe('completo')
  })
  it('la tablet que terminó dice cómo reabrir un lugar que quedó a medias', async () => {
    localStorage.setItem('inv.conteo.terminada:aparato:local-ficticio:barra:2026-12-21', JSON.stringify({ en: 'x' }))
    srv.vigentes.set('L1', { tipo: 'parcial', lineas: new Map() })
    const u = userEvent.setup()
    render(<ConteoFlujo fuente={fuente()} />)
    await u.click(await screen.findByRole('button', { name: 'Ana P.' }))
    expect(screen.getByTestId('quedaron-sin').textContent).toContain('Heladera ficticia')
    expect(screen.getByText(/toca «Pedir reconteo» en «Ver conteos»/)).toBeTruthy()
  })
})

describe('302 · lo que viaja', () => {
  const lugar = parsearCatalogo(CRUDO)!.lugares[0]
  const base = { id: 'x', lugar, empleado_id: 'e1', enviado_en: '2026-12-21T18:00:00Z' }
  it('un completo con todo resuelto sale; con uno vacío, no; solo «no está» también es un envío', () => {
    const dos = { p1: { ...VACIO, cantidad: 0 }, p2: NO_ESTA }
    expect(armarEnvio({ ...base, tipo: 'completo', valores: dos })).toMatchObject({ ok: false, motivo: 'faltan', productos: ['p3'] })
    expect(armarEnvio({ ...base, tipo: 'completo', valores: { ...dos, p3: NO_ESTA } })).toMatchObject({ ok: true, envio: { no_esta: ['p2', 'p3'], lineas: [{ producto_id: 'p1', cantidad: 0 }] } })
    expect(armarEnvio({ ...base, tipo: 'parcial', valores: { p2: NO_ESTA } })).toMatchObject({ ok: true, envio: { lineas: [], no_esta: ['p2'] } })
    expect(armarCierre({ ...base, valores: { p2: NO_ESTA } })).toMatchObject({ ok: true, envio: { lineas: [], no_esta: ['p2'] } })
  })
  it('si el lugar cambió, se queda con las respuestas de lo que sigue en el lugar', () => {
    const e = { id: 'x', lugar_id: 'L1', empleado_id: 'e1', tipo: 'parcial' as const, enviado_en: '', lineas: [], no_esta: ['p2', 'fuera'] }
    expect(ajustarALista(e, lugar)?.no_esta).toEqual(['p2'])
    expect(ajustarALista({ ...e, no_esta: ['fuera'] }, lugar)).toBeNull()
  })
})
