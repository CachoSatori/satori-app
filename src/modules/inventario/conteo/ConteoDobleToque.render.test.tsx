// @vitest-environment happy-dom
// 302 · ronda 3 · el segundo toque de un doble toque (a 120 o 250 ms) no contesta ni abre lo que apareció bajo el dedo:
// al abrir un lugar, en la lista «falta responder» (al abrirla y con «Poner número»), en «Terminar conteo» y su lista,
// en «Sí, terminé», al elegir quién cuenta y al volver a Lugares. Freno real, reloj simulado. Datos e ids ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenMemoria, type ItemCola } from './colaConteo'
import { parsearCatalogo } from './conteoLogica'

const productos = (l: string) => [1, 2, 3].map(i => ({ id: `${l}${i}`, nombre: `Producto ${l}${i}`, unidad: 'botella', orden: i }))
const CRUDO = {
  local: 'local-ficticio', area: 'barra', hoy: '2026-12-21', fecha_conteo: '2026-12-21', abierta: true, acepta_no_esta: true,
  empleados: [{ id: 'e1', nombre: 'Ana P.' }],
  lugares: [{ id: 'A', nombre: 'Heladera', orden: 1, envio: null, productos: productos('a') },
    { id: 'B', nombre: 'Bodega', orden: 2, envio: null, productos: productos('b') }],
}
let enviados: ItemCola[]
function abrir() {
  const fuente: FuenteConteo = {
    modo: 'aparato', local: 'local-ficticio', areas: ['barra'], almacen: almacenMemoria(), cadaMs: 0,
    catalogo: async () => ({ ok: true, data: parsearCatalogo(CRUDO)! }),
    vezPasada: async () => ({ ok: true, data: { fuera: false, fecha: null, cantidad: null } }),
    enviar: async i => { enviados.push(i); return { tipo: 'ok', repetido: false, tipo_guardado: i.envio.tipo } },
  }
  render(<ConteoFlujo fuente={fuente} />)
}
// 323: al abrir un lugar primero se lee la lista: esas vueltas se dan antes de que corra el tiempo
const pasa = async (ms: number) => { for (const x of [0, 0, 0, ms]) await act(async () => { await vi.advanceTimersByTimeAsync(x) }) }
const clic = async (el: Element, despues = 0) => { fireEvent.pointerDown(el); fireEvent.click(el); await pasa(0); await pasa(despues) }   // lo que responde enseguida, se pinta enseguida
const boton = (n: string | RegExp) => screen.getByRole('button', { name: n })
const id = (t: string) => screen.getByTestId(t)
const valor = (p: string) => id(`valor-${p}`).textContent
const respuesta = (p: string) => id(`respuesta-${p}`).textContent
async function entrar() {
  abrir(); await pasa(0)
  await clic(boton('Ana P.'), 500)
  await clic(boton(/Heladera/), 500)
}

beforeEach(() => {
  enviados = []; localStorage.clear()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'] })
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe.each([120, 250])('302 · doble toque a %i ms', ms => {
  it('al elegir quién cuenta: el segundo toque no abre un lugar', async () => {
    abrir(); await pasa(0)
    await clic(boton('Ana P.'), ms)
    await clic(boton(/Heladera/))
    expect(screen.queryByTestId('pantalla-lugar')).toBeNull()
    await pasa(700); await clic(boton(/Heladera/))
    expect(screen.getByTestId('pantalla-lugar')).toBeTruthy()
  })

  it('al abrir un lugar: el segundo toque no contesta la fila ni teclea', async () => {
    abrir(); await pasa(0)
    await clic(boton('Ana P.'), 500)
    await clic(boton(/Heladera/), ms)
    await clic(id('no-esta-a1')); await clic(boton('No hay (0)'))
    expect([valor('a1'), valor('a2')].map(v => v?.[0])).toEqual(['—', '—'])
  })

  it('«Guardar y seguir» que abre «falta responder»: el segundo toque no contesta un producto de la lista', async () => {
    await entrar()
    await clic(boton('No hay (0)'), 500)                     // a1 = 0: el lugar quedó empezado
    await clic(id('guardar-seguir'), ms)
    expect(screen.getByTestId('pantalla-responder')).toBeTruthy()
    await clic(id('no-hay-a2'))
    expect(respuesta('a2')).toBe('Sin responder')
    await pasa(700); await clic(id('no-hay-a2'))
    expect(respuesta('a2')).toMatch(/No hay \(0\)/)
  })

  it('«Poner número»: el segundo toque no teclea ni contesta en el lugar que se abre', async () => {
    await entrar()
    await clic(boton('No hay (0)'), 500)
    await clic(id('guardar-seguir'), 500)
    await clic(boton('Poner número: Producto a3'), ms)
    expect(screen.getByTestId('pantalla-lugar')).toBeTruthy()
    await clic(id('no-esta-a3')); await clic(boton('7')); await clic(boton('No hay (0)'))
    expect([valor('a2')?.[0], valor('a3')?.[0], screen.getByTestId('tecleado').textContent]).toEqual(['—', '—', '—'])
    expect(enviados).toHaveLength(0)
  })

  it('«Terminar conteo»: el segundo toque no contesta la lista; «Sí, terminé» no abre un lugar', async () => {
    await entrar()
    for (const t of ['No hay (0)', 'No hay (0)', 'No hay (0)']) await clic(boton(t), 500)
    await clic(boton('‹ Lugares'), ms)
    await clic(boton(/Bodega/))                               // el doble toque de «‹ Lugares» cae sobre un lugar
    expect(screen.queryByTestId('pantalla-lugar')).toBeNull()
    await pasa(700)                                           // tras un toque tragado, la ráfaga sigue frenada hasta una pausa
    await clic(boton('Terminar conteo de Barra'), ms)
    await clic(boton('Sí, terminé'))
    expect(enviados).toHaveLength(0)
    await pasa(700); await clic(boton('Sí, terminé'), ms)
    expect(enviados.map(e => e.envio.lugar_id)).toEqual(['A'])
  })
})
