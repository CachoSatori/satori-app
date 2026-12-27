// @vitest-environment happy-dom
// «Listo ›» sin haber tecleado nunca borra lo anotado; al entrar a un lugar el teclado muestra el número que ya tiene. Ficticio.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import './sinFrenoToques.testutil'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenMemoria, type ItemCola } from './colaConteo'
import { guardarBorrador, leerBorrador } from './almacenAparato'
import { NO_ESTA, parsearCatalogo, VACIO, type ValorLinea } from './conteoLogica'

const prod = (id: string, nombre: string, orden: number, unidad = 'botella') => ({ id, nombre, unidad, orden })
const CRUDO = {
  local: 'local-ficticio', area: 'barra', hoy: '2026-12-07', fecha_conteo: '2026-12-07', abierta: true, acepta_no_esta: true,
  empleados: [{ id: 'e1', nombre: 'Ana P.' }],
  lugares: [
    { id: 'L1', nombre: 'Estante', orden: 1, envio: null, productos: [prod('a', 'Ron ficticio', 1), prod('b', 'Vino ficticio', 2), prod('g', 'Azúcar ficticia', 3, 'g')] },
    { id: 'L2', nombre: 'Bodega', orden: 2, envio: null, productos: [prod('c', 'Agua ficticia', 1)] }],
}
let enviados: ItemCola[]
let envioL1: unknown = null
let vez: FuenteConteo['vezPasada']
const fuente = (): FuenteConteo => ({
  modo: 'aparato', local: 'local-ficticio', areas: ['barra'], almacen: almacenMemoria(), cadaMs: 0,
  catalogo: async () => ({ ok: true, data: parsearCatalogo({ ...CRUDO, lugares: [{ ...CRUDO.lugares[0], envio: envioL1 }, CRUDO.lugares[1]] })! }),
  vezPasada: (l, p, v) => vez(l, p, v),
  enviar: async i => { enviados.push(i); return { tipo: 'ok', repetido: false, tipo_guardado: 'parcial' } },
  nuevoId: () => crypto.randomUUID(), ahora: () => new Date('2026-12-07T13:00:00Z'),
})
const n = (cantidad: number, extra: Partial<ValorLinea> = {}): ValorLinea => ({ ...VACIO, cantidad, ...extra })
const entrar = async (valores: Record<string, ValorLinea>) => {
  guardarBorrador('aparato', 'local-ficticio', 'L1', '2026-12-07', { empleado_id: 'e1', valores, actualizado: '2026-12-07T12:00:00Z', v: 2 })
  const u = userEvent.setup()
  render(<ConteoFlujo fuente={fuente()} />)
  await u.click(await screen.findByRole('button', { name: 'Ana P.' }))
  await u.click(screen.getByRole('button', { name: /^Estante/ })); await screen.findByTestId('pantalla-lugar')
  return u
}
const boton = (name: string) => screen.getByRole('button', { name })
const pantalla = () => screen.getByTestId('tecleado').textContent
const valor = (id: string) => screen.getByTestId(`valor-${id}`).textContent
const activo = () => document.querySelector('.cnt-producto.activo')?.getAttribute('data-testid')
const guardado = () => leerBorrador('aparato', 'local-ficticio', 'L1', '2026-12-07')?.valores

beforeEach(() => { enviados = []; envioL1 = null; vez = async () => ({ ok: true, data: { fuera: false, fecha: null, cantidad: null } }); localStorage.clear() })
afterEach(cleanup)

describe('«Listo ›» sin teclear', () => {
  it('al entrar, el teclado muestra el número del primer producto; «Listo» lo deja igual y pasa al siguiente', async () => {
    const u = await entrar({ a: n(12) })
    expect(pantalla()).toBe('12')
    await u.click(boton('Listo ›'))
    expect(valor('a')).toMatch(/^12 /)
    expect(guardado()?.a).toEqual(n(12))
    expect(activo()).toBe('prod-b')
  })

  it('también con botella abierta, y con «no está en este lugar»', async () => {
    const u = await entrar({ a: n(3.5, { cerradas: 3, fraccion: 0.5 }), b: NO_ESTA })
    expect(pantalla()).toBe('3 ½')
    await u.click(boton('Listo ›'))
    expect(valor('a')).toMatch(/^3 ½/)
    await u.click(screen.getByTestId('prod-b'))
    await u.click(boton('Listo ›'))
    expect(valor('b')).toContain('No está acá')
  })

  it('volver de otro lugar: el primer producto sigue con su número', async () => {
    const u = await entrar({ a: n(12) })
    await u.click(boton('‹ Lugares'))
    await u.click(screen.getByRole('button', { name: /^Bodega/ })); await screen.findByTestId('pantalla-lugar')
    expect(pantalla()).toBe('—')
    await u.click(boton('‹ Lugares'))
    await u.click(screen.getByRole('button', { name: /^Estante/ })); await screen.findByTestId('pantalla-lugar')
    expect(pantalla()).toBe('12')
    await u.click(boton('Listo ›'))
    expect(valor('a')).toMatch(/^12 /)
  })

  it('desde el buscador: muestra el número y «Listo» no lo borra', async () => {
    const u = await entrar({ b: n(7) })
    await u.click(screen.getByRole('button', { name: /Buscar producto/ }))
    await u.type(screen.getByRole('searchbox'), 'vino')
    await u.click(screen.getByTestId('prod-b'))
    expect(pantalla()).toBe('7')
    await u.click(boton('Listo ›'))
    expect(valor('b')).toMatch(/^7 /)
  })

  it('con una pregunta sin responder, «Listo» la vuelve a hacer; «Corregir» sin teclear tampoco borra', async () => {
    const u = await entrar({ a: n(40, { fuera: true }), g: n(2) })
    await u.click(boton('Listo ›'))
    await u.click(boton('Corregir'))
    expect(pantalla()).toBe('40')
    await u.click(boton('Listo ›'))
    expect(screen.getByRole('dialog', { name: 'Muy distinto' })).toBeTruthy()
    expect(valor('a')).toMatch(/^40 /)
    await u.click(screen.getByTestId('prod-g'))
    await u.click(boton('Listo ›'))
    expect(screen.getByRole('dialog', { name: '¿Son gramos?' })).toBeTruthy()
  })
})

describe('borrar a propósito sigue igual', () => {
  it('⌫ hasta vaciar y «Listo»: queda sin número', async () => {
    const u = await entrar({ a: n(12), b: n(4) })
    await u.click(boton('borrar')); await u.click(boton('borrar'))
    await u.click(boton('Listo ›'))
    expect(valor('a')).toMatch(/^— /)
    expect(guardado()?.a?.cantidad ?? null).toBeNull()
  })
  it('«Dejar vacío»: queda sin número, y «Listo» después no lo trae de vuelta', async () => {
    const u = await entrar({ a: n(12), b: n(4) })
    await u.click(boton('Dejar vacío'))
    expect(valor('a')).toMatch(/^— /)
    await u.click(boton('Listo ›'))
    expect(valor('a')).toMatch(/^— /)
  })
})

describe('la primera tecla de número reemplaza lo que ya estaba', () => {
  const teclas = async (u: ReturnType<typeof userEvent.setup>, ...ts: string[]) => { for (const t of ts) await u.click(boton(t)) }
  const marcado = () => screen.getByTestId('tecleado').classList.contains('cnt-cargado')

  it.each([
    ['12 y «5»', ['5'], '5'], ['12, «5», «0»', ['5', '0'], '50'], ['12 y borrar', ['borrar'], '1'],
    ['12 y ½', ['½'], '12 ½'], ['12, coma, «5»', ['coma', '5'], '0,5'],
    ['12, «½», «5»', ['½', '5'], '5 ½'], ['12, «½», «5», «0»', ['½', '5', '0'], '50 ½'], ['12, «½» y borrar', ['½', 'borrar'], '1 ½'], ['12 y nada', [], '12'],
  ])('al entrar: %s', async (_n, ts, queda) => {
    const u = await entrar({ a: n(12) })
    expect(marcado()).toBe(true)
    await teclas(u, ...ts)
    expect(pantalla()).toBe(queda)
    expect(marcado()).toBe(ts.length === 0)
    await u.click(boton('Listo ›'))
    expect(valor('a')).toContain(`${queda} botella`)
  })

  it('al tocar la fila: 9 y «9» → 9', async () => {
    const u = await entrar({ b: n(9) })
    expect(marcado()).toBe(false)          // «—»: nada que reemplazar
    await u.click(screen.getByTestId('prod-b'))
    await teclas(u, '9')
    expect(pantalla()).toBe('9')
  })

  it('al pasar al siguiente, y con botella abierta: 3 ½ y «5» → 5', async () => {
    const u = await entrar({ a: n(1), b: n(3.5, { cerradas: 3, fraccion: 0.5 }), g: n(100) })
    await teclas(u, 'Listo ›')
    expect(pantalla()).toBe('3 ½')
    await teclas(u, '5')
    expect(pantalla()).toBe('5')
  })

  it('«Corregir»: se ve el número y la primera tecla lo reemplaza', async () => {
    const u = await entrar({ a: n(40, { fuera: true }) })
    await teclas(u, 'Listo ›', 'Corregir', '4')
    expect(pantalla()).toBe('4')
  })

  it('«+ Sumar» no cambia: 12 y «5», «0» → 62', async () => {
    const u = await entrar({ a: n(12) })
    await u.click(screen.getByTestId('sumar-a'))
    await teclas(u, '5', '0', 'Listo ›')
    expect(valor('a')).toMatch(/^62 /)
  })
})

describe('la coma sola no borra', () => {
  it('12, coma y «Listo»: queda 12', async () => {
    const u = await entrar({ a: n(12) })
    await u.click(boton('coma'))
    expect(pantalla()).toBe('0,')
    await u.click(boton('Listo ›'))
    expect(valor('a')).toMatch(/^12 /)
  })
  it('un decimal ya anotado y ½: saca los decimales; la tecla siguiente reemplaza el entero', async () => {
    const u = await entrar({ a: n(3.2) })
    await u.click(boton('½'))
    expect(pantalla()).toBe('3 ½')
    await u.click(boton('5'))
    expect(pantalla()).toBe('5 ½')
  })
})

describe('«Listo» sin teclear y lo que se manda', () => {
  const linea = (producto_id: string, cantidad: number) => ({ producto_id, cantidad, cerradas: null, fraccion: null, gramos_confirmado: false, fuera_confirmado: false })
  const enBase = (reconteo: boolean) => ({ tipo: 'completo', aprobado: false, reconteo, reconteo_motivo: reconteo ? 'número raro' : null, lineas: [linea('a', 12), linea('b', 4), linea('g', 500)] })
  const mandadas = () => enviados.map(e => [e.envio.tipo, e.envio.lineas.map(l => [l.producto_id, l.cantidad])])

  it('sin reconteo: no marca nada como tocado, así que no se vuelve a mandar', async () => {
    envioL1 = { ...enBase(false), tipo: 'parcial' }
    const u = await entrar({})
    for (let i = 0; i < 3; i++) await u.click(boton('Listo ›'))
    expect(guardado()).toBeUndefined()
    await u.click(screen.getByTestId('guardar-seguir'))
    expect(enviados).toEqual([])
  })

  it('con reconteo pedido: confirma el número y «Guardar y seguir» lo manda', async () => {
    envioL1 = enBase(true)
    const u = await entrar({})
    await u.click(boton('Listo ›'))
    expect(guardado()?.a?.cantidad).toBe(12)
    await u.click(screen.getByTestId('guardar-seguir'))
    expect(mandadas()).toEqual([['parcial', [['a', 12]]]])
  })

  it('con reconteo pedido, confirmado con «Listo» y «Sí, terminé»: el lugar sale completo', async () => {
    envioL1 = enBase(true)
    const u = await entrar({})
    for (let i = 0; i < 3; i++) await u.click(boton('Listo ›'))
    await u.click(boton('‹ Lugares'))
    await u.click(screen.getByRole('button', { name: /^Terminar conteo/ }))
    await u.click(screen.getByRole('button', { name: /^(Sí, terminé|Terminar igual|Todavía no terminé)/ }))
    expect(mandadas()[0][1]).toEqual([['a', 12], ['b', 4], ['g', 500]])
  })
})

describe('«Guardar y seguir» guarda lo que se ve en el teclado, aunque falte «Listo»', () => {
  const guardar = (u: ReturnType<typeof userEvent.setup>) => u.click(screen.getByTestId('guardar-seguir'))
  const LLENO = { a: n(12), b: n(4), g: n(500) }
  const cantidades = () => Object.fromEntries(enviados.flatMap(e => e.envio.lineas.map(l => [l.producto_id, l.cantidad])))

  it('12 y «5»: manda 5, una sola vez', async () => {
    const u = await entrar(LLENO)
    await u.click(boton('5')); await guardar(u)
    await vi.waitFor(() => expect(enviados).toHaveLength(1))
    expect(cantidades()).toEqual({ a: 5, b: 4, g: 500 })
  })
  it('con la coma sola: manda lo anotado', async () => {
    const u = await entrar(LLENO)
    await u.click(boton('coma')); await guardar(u)
    expect(cantidades()).toEqual({ a: 12, b: 4, g: 500 })
  })
  it('«+ Sumar» 3: manda 15', async () => {
    const u = await entrar(LLENO)
    await u.click(screen.getByTestId('sumar-a')); await u.click(boton('3')); await guardar(u)
    await vi.waitFor(() => expect(cantidades()).toEqual({ a: 15, b: 4, g: 500 }))
  })
  it('12, «+ Sumar» 3 y «No hay» en OTRA fila: manda 15 (y el 0 de la otra)', async () => {
    const u = await entrar({ a: n(12), g: n(500) })
    await u.click(screen.getByTestId('sumar-a')); await u.click(boton('3'))
    await u.click(screen.getByTestId('no-hay-b')); await guardar(u)
    await vi.waitFor(() => expect(cantidades()).toEqual({ a: 15, b: 0, g: 500 }))
  })
  it('«+ Sumar», «Dejar vacío» y 3: queda 3, no 15', async () => {
    const u = await entrar(LLENO)
    await u.click(screen.getByTestId('sumar-a')); await u.click(boton('Dejar vacío')); await u.click(boton('3'))
    expect(screen.queryByTestId('suma-vista')).toBeNull()
    await guardar(u)
    await vi.waitFor(() => expect(cantidades()).toEqual({ a: 3, b: 4, g: 500 }))
  })
  it('coma sola en un producto vacío: queda sin respuesta, no en 0', async () => {
    const u = await entrar({ b: n(4), g: n(500) })
    await u.click(boton('coma')); await guardar(u)
    expect(enviados).toEqual([])
    expect(screen.getByTestId('falta-a')).toBeTruthy()
  })
  it('tecleado sin «Listo» y tocar otra fila, o salir del lugar: no se pierde', async () => {
    const u = await entrar(LLENO)
    await u.click(boton('5')); await u.click(screen.getByTestId('prod-b')); await u.click(boton('6'))
    await u.click(boton('‹ Lugares')); await u.click(screen.getByRole('button', { name: /^Estante/ })); await screen.findByTestId('pantalla-lugar')
    expect([valor('a'), valor('b')].map(x => x?.split(' ')[0])).toEqual(['5', '6'])
  })
  it('después de guardar con algo sin responder y volver al lugar: la suma no se repite', async () => {
    const u = await entrar({ a: n(12), g: n(500) })
    await u.click(screen.getByTestId('sumar-a')); await u.click(boton('3')); await guardar(u)
    await u.click(await screen.findByRole('button', { name: 'Volver al lugar' }))
    expect(valor('a')).toMatch(/^15 /)
    await u.click(boton('Listo ›'))
    expect(valor('a')).toMatch(/^15 /)
    expect(guardado()?.a?.cantidad).toBe(15)
  })
  it('reconteo de un aprobado: borrar y «Guardar y seguir» deja el borrador del aparato sin el número viejo', async () => {
    envioL1 = { tipo: 'completo', aprobado: true, reconteo: true, reconteo_motivo: 'ficticio', lineas: [] }
    const u = await entrar({ a: n(12) })
    await u.click(boton('borrar')); await u.click(boton('borrar')); await guardar(u)
    expect(enviados).toEqual([])
    expect(guardado()?.a?.cantidad ?? null).toBeNull()
  })
  it('borrado con ⌫: no manda el viejo; pide responder ese producto', async () => {
    const u = await entrar(LLENO)
    await u.click(boton('borrar')); await u.click(boton('borrar')); await guardar(u)
    expect(enviados).toEqual([])
    expect(screen.getByTestId('falta-a')).toBeTruthy()
    expect(guardado()?.a?.cantidad ?? null).toBeNull()
  })
  it('hace las mismas preguntas que «Listo» y no guarda hasta que se responda', async () => {
    vez = async (_l, p) => ({ ok: true, data: p === 'a' ? { fuera: true, fecha: '2026-11-30', cantidad: 12 } : { fuera: false, fecha: null, cantidad: null } })
    const u = await entrar(LLENO)
    await u.click(boton('5')); await guardar(u)
    expect(await screen.findByRole('dialog', { name: 'Muy distinto' })).toBeTruthy()
    expect(enviados).toEqual([])
    await u.click(boton('Sí, son 5')); await guardar(u)
    expect(cantidades()).toEqual({ a: 5, b: 4, g: 500 })
  })
  it('un segundo toque mientras revisa no manda dos veces; salir del lugar tampoco manda', async () => {
    let soltar: () => void = () => {}
    vez = () => new Promise(ok => { soltar = () => ok({ ok: true, data: { fuera: false, fecha: null, cantidad: null } }) })
    const u = await entrar(LLENO)
    await u.click(boton('5')); await guardar(u); await guardar(u)
    soltar(); await new Promise(r => setTimeout(r, 20))
    expect(enviados).toHaveLength(1)
    expect(cantidades()).toEqual({ a: 5, b: 4, g: 500 })
    await screen.findByText('Bodega', { selector: '.cnt-area' }); await u.click(boton('‹ Lugares')); await u.click(screen.getByRole('button', { name: /^Estante/ })); await screen.findByTestId('pantalla-lugar')
    await u.click(boton('7')); await guardar(u)
    if (screen.queryByRole('button', { name: '‹ Lugares' })) await u.click(boton('‹ Lugares'))
    soltar(); await new Promise(r => setTimeout(r, 20))
    expect(enviados).toHaveLength(1)
    expect(guardado()?.a?.cantidad).toBe(7)          // quedó en el borrador del aparato
  })
})
