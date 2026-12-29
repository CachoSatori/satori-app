// @vitest-environment happy-dom
// Contar más rápido (27-dic): «Listo» no espera a la base, «muy distinto» aparece después en su fila y sin confirmar no se manda, y
// «Guardar a medias» siempre a la vista con cuántos faltan. Con señal, sin señal y con respuesta tardía. Datos e ids ficticios.
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import './sinFrenoToques.testutil'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenMemoria, type ItemCola, type ResultadoEnvio } from './colaConteo'
import { parsearCatalogo } from './conteoLogica'
import { leerBorrador } from './almacenAparato'
import { CONSULTA_AL_LADO } from './useAlLado'

const HOY = '2026-12-28'
const productos = (l: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${l}${i + 1}`, nombre: `Producto ${l}${i + 1}`, unidad: 'botella', orden: i + 1 }))
type Vez = { fuera: boolean; fecha: string | null; cantidad: number | null }
type RVez = { ok: true; data: Vez } | { ok: false; error: string; red?: boolean }
let n: number
let envio: unknown
let enviados: ItemCola[]
let respuesta: (i: ItemCola) => ResultadoEnvio
let consultas: { producto: string; valor: number; contestar: (r: RVez) => Promise<void> }[]
let almacen: ReturnType<typeof almacenMemoria>
const FUERA: RVez = { ok: true, data: { fuera: true, fecha: '2026-12-21', cantidad: 6 } }
const BIEN: RVez = { ok: true, data: { fuera: false, fecha: null, cantidad: null } }

const fuente = (extra: Partial<FuenteConteo> = {}): FuenteConteo => ({
  modo: 'aparato', local: 'l', areas: ['barra'], almacen, cadaMs: 0,
  catalogo: async () => ({ ok: true, data: parsearCatalogo({ local: 'l', area: 'barra', hoy: HOY, fecha_conteo: HOY, abierta: true, acepta_no_esta: true, empleados: [{ id: 'e1', nombre: 'Ana P.' }],
    lugares: [{ id: 'A', nombre: 'Heladera', orden: 1, envio, productos: productos('a', n) }, { id: 'B', nombre: 'Bodega', orden: 2, envio: null, productos: productos('b', 2) }] })! }),
  vezPasada: (_l, producto, valor) => new Promise(ok => { consultas.push({ producto, valor, contestar: async r => { await act(async () => { ok(r) }) } }) }),
  enviar: async i => { enviados.push(structuredClone(i)); return respuesta(i) },
  nuevoId: () => crypto.randomUUID(), ahora: () => new Date('2026-12-28T13:00:00Z'), ...extra,
})
const pasa = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const toca = (e: Element | string) => { fireEvent.click(typeof e === 'string' ? screen.getByRole('button', { name: e }) : e) }
const id = (t: string) => screen.getByTestId(t)
const teclear = (t: string) => { for (const d of t) toca(d) }
const activo = () => document.querySelector('.cnt-producto.activo')?.getAttribute('data-testid')
const valor = (p: string) => id(`valor-${p}`).textContent
const marcadas = () => [...document.querySelectorAll('.cnt-revisar')].map(x => `${x.closest('button')!.getAttribute('data-testid')}: ${x.textContent}`)
const borrador = () => leerBorrador('aparato', 'l', 'A', HOY)?.valores
async function entrar(extra: Partial<FuenteConteo> = {}) {
  render(<ConteoFlujo fuente={fuente(extra)} />); await pasa(0)
  toca('Ana P.'); toca(screen.getByRole('button', { name: /^Heladera/ })); await pasa(0)
}
const cantidades = (i = 0) => Object.fromEntries(enviados[i].envio.lineas.map(l => [l.producto_id, l.cantidad]))

beforeEach(() => {
  n = 4; envio = null; enviados = []; consultas = []; almacen = almacenMemoria(); localStorage.clear()
  respuesta = () => ({ tipo: 'ok', repetido: false, tipo_guardado: 'parcial' })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] })
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('«Listo» no espera a la base', () => {
  it('sin ninguna respuesta: cuatro productos seguidos sin que pase un milisegundo, y todo queda en el aparato', async () => {
    await entrar()
    const antes = Date.now()
    for (const [i, x] of ['3', '12', '7', '5'].entries()) {
      expect(activo()).toBe(`prod-a${i + 1}`)
      teclear(x); toca('Listo ›')
    }
    expect(Date.now()).toBe(antes)
    expect(['a1', 'a2', 'a3', 'a4'].map(valor)).toEqual(['3 botella', '12 botella', '7 botella', '5 botella'])
    expect(consultas.map(c => [c.producto, c.valor])).toEqual([['a1', 3], ['a2', 12], ['a3', 7], ['a4', 5]])
    expect(Object.values(borrador()!).map(v => v.cantidad)).toEqual([3, 12, 7, 5])
  })

  it('tecleado y tocar otra fila sin «Listo»: también se pregunta, una sola vez por número', async () => {
    await entrar()
    teclear('40'); toca(id('prod-a3')); toca(id('prod-a1')); toca('Listo ›')
    expect(consultas.map(c => [c.producto, c.valor])).toEqual([['a1', 40]])
    await consultas[0].contestar(FUERA)
    expect(marcadas()).toEqual(['prod-a1: Muy distinto: mirar'])
  })

  it('sin señal no queda como preguntado: el mismo número se vuelve a consultar', async () => {
    await entrar()
    teclear('40'); toca('Listo ›'); await consultas[0].contestar({ ok: false, error: 'x', red: true })
    toca(id('prod-a1')); teclear('40'); toca('Listo ›')
    expect(consultas).toHaveLength(2)
  })
})

describe('«Muy distinto» llega después, en su fila', () => {
  it('marca solo su producto, sin mover a quien cuenta ni lo que está tecleando; al tocarla se pregunta con la vez pasada', async () => {
    await entrar()
    teclear('40'); toca('Listo ›'); teclear('8'); toca('Listo ›'); teclear('1')
    await consultas[0].contestar(FUERA); await consultas[1].contestar(BIEN)
    expect(marcadas()).toEqual(['prod-a1: Muy distinto: mirar'])
    expect([activo(), id('tecleado').textContent, screen.queryByRole('dialog')]).toEqual(['prod-a3', '1', null])
    teclear('2')
    expect(valor('a3')).toBe('12 botella')
    toca(id('prod-a1'))
    expect(screen.getByRole('dialog', { name: 'Muy distinto' }).textContent).toContain('Anotaste 40 botella de Producto a1')
    expect(id('vez-pasada').textContent).toContain('6 botella')
    toca('Sí, son 40')
    expect([marcadas(), activo()]).toEqual([[], 'prod-a4'])        // el primero que falta después de ese
  })

  it('una respuesta tardía no marca un número que ya cambió; si vuelve a ser ese número, sí', async () => {
    await entrar()
    teclear('40'); toca('Listo ›')
    toca(id('prod-a1')); teclear('4')
    await consultas[0].contestar(FUERA)
    expect([marcadas(), valor('a1')]).toEqual([[], '4 botella'])
    toca('Listo ›')
    expect(marcadas()).toEqual([])
    toca(id('prod-a1')); teclear('40'); toca(id('prod-a3'))
    expect(marcadas()).toEqual(['prod-a1: Muy distinto: mirar'])
  })

  it('respuestas en desorden para el mismo producto: vale la del número que quedó', async () => {
    await entrar()
    teclear('40'); toca('Listo ›'); toca(id('prod-a1')); teclear('6'); toca('Listo ›')
    await consultas[1].contestar(BIEN); await consultas[0].contestar(FUERA)
    expect(marcadas()).toEqual([])
  })

  it('la respuesta de un número viejo no borra la marca del actual: 40, después 50, y contestan 50 y 40', async () => {
    await entrar()
    teclear('40'); toca('Listo ›'); toca(id('prod-a1')); teclear('50'); toca('Listo ›')
    await consultas[1].contestar(FUERA); await consultas[0].contestar(FUERA)
    expect([marcadas(), valor('a1')]).toEqual([['prod-a1: Muy distinto: mirar'], '50 botella'])
    toca(id('guardar-a-medias-ya')); await pasa(3000)
    expect([enviados.length, screen.getByRole('dialog').textContent]).toEqual([0, expect.stringContaining('Anotaste 50 botella')])
  })

  it('salir del lugar y volver antes de que conteste: la marca llega igual, con la vez pasada', async () => {
    await entrar()
    teclear('40'); toca('Listo ›'); toca('‹ Lugares'); toca(screen.getByRole('button', { name: /^Heladera/ })); await pasa(0)
    await consultas[0].contestar(FUERA)
    expect([consultas.length, marcadas()]).toEqual([1, ['prod-a1: Muy distinto: mirar']])
    toca(id('prod-a1')); expect(id('vez-pasada').textContent).toContain('6 botella')
  })

  it('salir y volver con otro número en ese producto: la respuesta vieja no marca', async () => {
    await entrar()
    teclear('40'); toca('Listo ›'); toca(id('prod-a1')); teclear('5'); toca('‹ Lugares'); toca(screen.getByRole('button', { name: /^Heladera/ })); await pasa(0)
    await consultas[0].contestar(FUERA)
    expect(marcadas()).toEqual([])
  })

  it('salir con otro número en ese producto: la respuesta vieja tampoco marca lo guardado en el aparato', async () => {
    await entrar()
    teclear('40'); toca('Listo ›'); toca(id('prod-a1')); teclear('5'); toca('‹ Lugares')
    await consultas[0].contestar(FUERA)
    expect(borrador()!.a1).toMatchObject({ cantidad: 5, fuera: false })
  })

  it('40, 50 y otra vez 40, con la primera consulta fallida: la respuesta del 40 actual marca', async () => {
    await entrar()
    for (const x of ['40', '50', '40']) { toca(id('prod-a1')); teclear(x); toca('Listo ›') }
    await consultas[0].contestar({ ok: false, error: 'x', red: true }); await consultas[2].contestar(FUERA)
    expect([consultas.length, marcadas()]).toEqual([3, ['prod-a1: Muy distinto: mirar']])
  })

  it('desde el buscador, tocar uno marcado abre la pregunta', async () => {
    await entrar()
    teclear('40'); toca('Listo ›'); await consultas[0].contestar(FUERA)
    toca(screen.getByRole('button', { name: /Buscar producto/ })); fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'a1' } })
    toca(id('prod-a1'))
    expect([screen.queryByRole('searchbox'), !!screen.getByRole('dialog', { name: 'Muy distinto' })]).toEqual([null, true])
  })

  it('confirmado, no se vuelve a preguntar; «Corregir» lleva al teclado con el número', async () => {
    await entrar()
    teclear('40'); toca('Listo ›'); await consultas[0].contestar(FUERA)
    toca(id('prod-a1')); toca('Corregir')
    expect([activo(), id('tecleado').textContent]).toEqual(['prod-a1', '40'])
    toca('Listo ›'); toca('Sí, son 40'); toca(id('prod-a1')); toca('Listo ›')
    expect([consultas.length, marcadas(), screen.queryByRole('dialog')]).toEqual([1, [], null])
  })
})

describe('sin confirmar no se manda ni se termina', () => {
  it('«Guardar» espera lo que falta contestar; si es muy distinto no manda y abre la pregunta; confirmado, sale', async () => {
    n = 1; await entrar()
    teclear('40'); toca('Listo ›'); toca(id('guardar-seguir')); await pasa(500)
    expect([enviados.length, (id('guardar-seguir') as HTMLButtonElement).disabled]).toEqual([0, true])
    await consultas[0].contestar(FUERA); await pasa(0)
    expect(enviados).toEqual([])
    expect(screen.getByRole('dialog', { name: 'Muy distinto' })).toBeTruthy()
    toca('Sí, son 40'); toca(id('guardar-seguir')); await pasa(0)
    expect(enviados.map(e => e.envio.lineas[0])).toEqual([expect.objectContaining({ producto_id: 'a1', cantidad: 40, fuera_confirmado: true })])
  })

  it('«Guardar a medias» desde la lista de lo que falta: tampoco sale; vuelve al lugar con la pregunta abierta', async () => {
    await entrar()
    teclear('40'); toca('Listo ›'); toca(id('guardar-seguir')); await pasa(2500)
    toca(id('guardar-a-medias')); await pasa(0)
    expect(enviados).toHaveLength(1)                                // sin respuesta en 2,5 s: sale, y lo revisa el envío
    cleanup(); localStorage.clear(); enviados = []; consultas = []; almacen = almacenMemoria()
    await entrar()
    teclear('40'); toca('Listo ›'); toca(id('guardar-seguir')); await consultas[0].contestar(FUERA); await pasa(0)
    toca(id('guardar-a-medias')); await pasa(0)
    expect([enviados.length, !!screen.getByTestId('pantalla-lugar'), !!screen.getByRole('dialog', { name: 'Muy distinto' })]).toEqual([0, true, true])
  })

  it('la base no contesta: «Guardar» espera 2,5 s desde que se preguntó y manda; lo que el envío devuelve se pregunta y no vale sin confirmar', async () => {
    n = 1; respuesta = i => ({ tipo: 'ok', repetido: false, tipo_guardado: 'parcial', a_confirmar: i.envio.lineas.filter(l => !l.fuera_confirmado).map(l => ({ producto_id: l.producto_id, cantidad: l.cantidad, fecha: null, vez_pasada: 6 })) })
    await entrar()
    teclear('40'); toca('Listo ›'); await pasa(2000)
    toca(id('guardar-seguir')); await pasa(400)
    expect(enviados).toEqual([])
    await pasa(200)
    expect(enviados[0].envio.lineas[0]).toMatchObject({ cantidad: 40, fuera_confirmado: false })
    expect(almacen.leer()[0].estado).toBe('confirmar')
    expect(screen.getByText(/un número muy distinto a la vez pasada/)).toBeTruthy()
    // la respuesta que llega después de guardar no deja un borrador fantasma ni marca nada
    await consultas[0].contestar(FUERA)
    expect([borrador(), marcadas()]).toEqual([undefined, []])
    toca('Sí, están bien'); await pasa(0)
    expect(enviados[1].envio.lineas[0]).toMatchObject({ cantidad: 40, fuera_confirmado: true })
  })

  it('contesta después de salir del lugar: queda en lo guardado del aparato y «Terminar conteo» no lo deja pasar', async () => {
    n = 1; await entrar()
    teclear('40'); toca('Listo ›'); toca('‹ Lugares')
    await consultas[0].contestar(FUERA)
    expect(borrador()!.a1).toMatchObject({ cantidad: 40, fuera: true, fuera_confirmado: false })
    toca('Terminar conteo de Barra'); toca('Sí, terminé'); await pasa(0)
    expect(enviados).toEqual([])
    expect(screen.getByText(/Heladera: un número para revisar/)).toBeTruthy()
    toca('Volver'); toca(screen.getByRole('button', { name: /^Heladera/ })); await pasa(0)
    expect(marcadas()).toEqual(['prod-a1: Muy distinto: mirar'])
  })

  it('tocar otra fila mientras «Guardar» espera lo anula: sigue contando y no se manda', async () => {
    await entrar()
    teclear('5'); toca('Listo ›'); toca(id('guardar-a-medias-ya')); toca(id('prod-a3')); teclear('9')
    await consultas[0].contestar(BIEN); await pasa(3000)
    expect([enviados.length, activo(), valor('a3')]).toEqual([0, 'prod-a3', '9 botella'])
  })

  it.each([['abrir «Buscar»', () => toca(screen.getByRole('button', { name: /Buscar producto/ }))], ['abrir «No está en este lugar»', () => toca(id('no-esta-a3'))], ['contestar una fila', () => toca(id('no-hay-a3'))]])('%s mientras «Guardar» espera lo anula', async (_n, hacer) => {
    await entrar()
    teclear('5'); toca('Listo ›'); toca(id('guardar-a-medias-ya')); hacer()
    for (const c of consultas) await c.contestar(BIEN)
    await pasa(3000)
    expect([enviados.length, !!id('pantalla-lugar'), borrador()!.a1.cantidad]).toEqual([0, true, 5])
  })

  it('lo que se contesta mientras «Guardar» espera también viaja: se guarda lo que se ve', async () => {
    await entrar()
    for (const x of ['1', '2', '3', '4']) { teclear(x); toca('Listo ›') }
    toca(id('guardar-seguir')); for (const c of consultas) await c.contestar(BIEN)
    await pasa(0)
    expect(cantidades()).toEqual({ a1: 1, a2: 2, a3: 3, a4: 4 })
  })
})

describe('nada se pierde', () => {
  it('con la base muda, cerrar la app a mitad de un número y volver: todo sigue, también la marca', async () => {
    await entrar()
    teclear('40'); toca('Listo ›'); teclear('12'); toca('Listo ›'); teclear('7')
    await consultas[0].contestar(FUERA)
    cleanup(); await entrar()
    expect(['a1', 'a2', 'a3'].map(valor)).toEqual(['40 botella', '12 botella', '7 botella'])
    expect(marcadas()).toEqual(['prod-a1: Muy distinto: mirar'])
  })
  it('cerrar la app mientras «Guardar» espera: lo tecleado sigue en el aparato', async () => {
    await entrar()
    teclear('5'); toca('Listo ›'); toca(id('guardar-a-medias-ya')); await pasa(100); cleanup(); await pasa(5000)
    expect([enviados.length, borrador()!.a1.cantidad]).toEqual([0, 5])
  })
  it('sin señal: «Guardar a medias» deja todo en la cola y no hace esperar cuando la consulta ya falló', async () => {
    respuesta = () => ({ tipo: 'red' })
    await entrar({ vezPasada: async () => ({ ok: false, error: 'x', red: true }) })
    teclear('5'); toca('Listo ›'); teclear('6'); toca('Listo ›'); await pasa(0)
    toca(id('guardar-a-medias-ya')); await pasa(0)
    expect(almacen.leer().map(i => [i.estado, i.envio.lineas.map(l => l.cantidad)])).toEqual([['pendiente', [5, 6]]])
  })
})

describe('reconteo pedido: sin pistas', () => {
  it.each([['aprobado', true], ['sin aprobar', false]])('%s: no se consulta ni se dice «muy distinto» ni el número anterior', async (_n, aprobado) => {
    envio = { tipo: 'completo', aprobado, reconteo: true, reconteo_motivo: 'no cierra' }
    await entrar({ esperaVezMs: 0 })
    teclear('40'); toca('Listo ›'); toca(id('no-hay-a2')); toca(id('prod-a1')); toca('Listo ›'); toca(id('guardar-seguir')); await pasa(3000)
    expect(consultas).toEqual([])
    expect(document.body.textContent).not.toMatch(/Muy distinto|vez pasada/)
  })
})

describe('el reconteo se pide con el lugar abierto', () => {
  it('se van la marca, la pregunta y «la vez pasada»; tampoco aparece con una respuesta tardía ni al terminar', async () => {
    n = 2; await entrar()
    teclear('40'); toca('Listo ›'); teclear('41'); toca('Listo ›'); await consultas[0].contestar(FUERA)
    toca(id('prod-a1')); expect(id('vez-pasada')).toBeTruthy()
    // sale algo que estaba en la cola y baja la lista nueva, con el pedido
    envio = { tipo: 'parcial', aprobado: false, reconteo: true, reconteo_motivo: 'no cierra' }
    almacen.guardar([{ id: 'v0', modo: 'aparato', local: 'l', area: 'barra', fecha_catalogo: HOY, creado_en: 'x', intentos: 0, estado: 'pendiente',
      envio: { id: 'v0', lugar_id: 'B', empleado_id: 'e1', tipo: 'parcial', enviado_en: 'x', lineas: [{ producto_id: 'b1', cantidad: 1, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false }] } }])
    act(() => { window.dispatchEvent(new Event('online')) }); await pasa(0)
    const limpio = () => { expect(document.body.textContent).not.toMatch(/Muy distinto|vez pasada/); expect(marcadas()).toEqual([]) }
    limpio(); expect(screen.queryByRole('dialog')).toBeNull()
    await consultas[1].contestar(FUERA); limpio()
    expect([valor('a1'), valor('a2')]).toEqual(['40 botella', '41 botella'])
    toca('‹ Lugares'); toca('Terminar conteo de Barra')
    toca('Sí, terminé'); await pasa(0)
    expect(document.body.textContent).not.toMatch(/para revisar/)
    expect(enviados.at(-1)!.envio.lineas.map(l => l.cantidad)).toEqual([40, 41])
  })
  it('lo marcado quedó en el aparato y después piden el reconteo: «Terminar» no frena con «para revisar»', async () => {
    n = 1; await entrar()
    teclear('40'); toca('Listo ›'); toca('‹ Lugares'); await consultas[0].contestar(FUERA)
    expect(borrador()!.a1.fuera).toBe(true)
    envio = { tipo: 'parcial', aprobado: false, reconteo: true, reconteo_motivo: 'no cierra' }
    toca(screen.getByRole('button', { name: /^Bodega/ })); await pasa(0); toca('7'); toca(id('guardar-a-medias-ya')); await pasa(3000)
    toca('Terminar conteo de Barra'); toca('Sí, terminé'); await pasa(0)
    expect(document.body.textContent).not.toMatch(/para revisar/)
  })
})

describe('«Guardar a medias» a la vista, con cuántos faltan', () => {
  it.each([[2, '1', 'falta 1', 'Falta 1 producto'], [35, '34', 'faltan 34', 'Faltan 34 productos']])('de %i productos falta(n) %s: en el teclado, en «falta responder» y en «Terminar»', async (cuantos, _f, corto, largo) => {
    n = cuantos as number; await entrar({ vezPasada: async () => BIEN })
    expect(screen.queryByTestId('guardar-a-medias-ya')).toBeNull()          // sin empezar no hay nada para guardar
    teclear('5'); toca('Listo ›'); await pasa(0)
    const ya = id('guardar-a-medias-ya')
    expect(ya.textContent).toBe(`Guardar a medias ${corto}`)
    expect(id('hoja-conteo').contains(ya)).toBe(true)
    toca(id('guardar-seguir')); await pasa(0)
    const pie = id('pie-responder')
    expect(pie.className).toContain('cnt-pie-fijo')
    expect([within(pie).getByTestId('cuantos-faltan').textContent, !!within(pie).getByTestId('guardar-a-medias')]).toEqual([largo, true])
    toca('Volver al lugar'); toca('‹ Lugares'); toca('Terminar conteo de Barra')
    const fin = id('pie-terminar')
    expect(fin.className).toContain('cnt-pie-fijo')
    expect([within(fin).getByTestId('cuantos-faltan').textContent, !!within(fin).getByRole('button', { name: 'Todavía no: guardar a medias' })]).toEqual([largo, true])
  })
  it('desde el teclado: guarda lo contado como parcial y pasa al lugar que sigue, sin pasar por la lista', async () => {
    await entrar({ vezPasada: async () => BIEN })
    teclear('5'); toca(id('guardar-a-medias-ya')); await pasa(0)
    expect([enviados[0].envio.tipo, cantidades(), activo()]).toEqual(['parcial', { a1: 5 }, 'prod-b1'])
  })
})

describe('tablet horizontal: lista y teclado lado a lado', () => {
  let avisar: (() => void)[]
  const pantalla = (entra: boolean) => {
    const m = { matches: entra }
    avisar = []
    vi.stubGlobal('matchMedia', (q: string) => ({ get matches() { return q === CONSULTA_AL_LADO && m.matches }, addEventListener: (_e: string, f: () => void) => avisar.push(f), removeEventListener: () => {} }))
    return (x: boolean) => { m.matches = x; act(() => avisar.forEach(f => f())) }
  }
  const lado = () => id('pantalla-lugar').className.includes('cnt-al-lado')
  it('en el aparato sí; al girar la tablet cambia y lo tecleado sigue', async () => {
    const girar = pantalla(true); await entrar()
    teclear('12'); expect(lado()).toBe(true)
    girar(false); expect([lado(), id('tecleado').textContent, valor('a1')]).toEqual([false, '12', '12 botella'])
    girar(true); teclear('3'); expect([lado(), valor('a1')]).toEqual([true, '123 botella'])
  })
  it('al abrir arranca desde arriba, con los avisos a la vista; en vertical no se mueve', async () => {
    const subir = vi.fn(); vi.stubGlobal('scrollTo', subir)
    pantalla(true); await entrar(); expect(subir).toHaveBeenCalledWith(0, 0)
    cleanup(); subir.mockClear(); pantalla(false); await entrar(); expect(subir).not.toHaveBeenCalled()
  })
  it('lado a lado, ninguna fila muestra «No hay (0)» ni «No está», tampoco la que se acaba de tocar: van en el panel del teclado; en vertical, en las filas', async () => {
    const css = document.createElement('style'); css.textContent = readFileSync('src/modules/inventario/conteo/conteo.css', 'utf8'); document.head.append(css)
    const seVen = () => ['a1', 'a2', 'a3', 'a4'].filter(p => getComputedStyle(id(`no-esta-${p}`).parentElement!).display !== 'none')
    pantalla(true); await entrar()
    expect(seVen()).toEqual([])
    toca(id('prod-a3')); expect(seVen()).toEqual([])
    expect(id('hoja-conteo').contains(id('no-esta-teclado'))).toBe(true)
    cleanup(); pantalla(false); await entrar(); expect([seVen(), screen.queryByTestId('no-esta-teclado')]).toEqual([['a1', 'a2', 'a3', 'a4'], null])
    css.remove()
  })
  it('«No está en este lugar» del panel: vale para el producto activo, repetirlo no cambia nada, y no se ofrece con un número puesto', async () => {
    pantalla(true); await entrar()
    toca(id('prod-a3')); toca(id('no-esta-teclado'))
    expect(borrador()?.a3).toBeUndefined()                                  // el primer toque solo pregunta, con el producto y el lugar
    expect(screen.getByRole('dialog').textContent).toContain('¿Sacar Producto a3 de Heladera?')
    toca('No'); expect([screen.queryByRole('dialog'), borrador()?.a3]).toEqual([null, undefined])
    toca(id('no-esta-teclado')); toca('Sí, no está acá'); toca(id('no-esta-teclado'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect([activo(), borrador(), id('no-esta-teclado').getAttribute('aria-pressed')]).toEqual(['prod-a3', { a3: expect.objectContaining({ no_esta: true, cantidad: null }) }, 'true'])
    toca(id('prod-a1')); teclear('5'); expect((id('no-esta-teclado') as HTMLButtonElement).disabled).toBe(true)
  })
  it('en vertical o en el celular, y con sesión (tiene menú lateral), queda como estaba', async () => {
    pantalla(false); await entrar(); expect(lado()).toBe(false)
    cleanup(); pantalla(true); await entrar({ modo: 'sesion' }); expect(lado()).toBe(false)
  })
})
