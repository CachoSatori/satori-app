// @vitest-environment happy-dom
// Conteo · el teclado no se va mientras revisa y un toque que venía en camino no contesta ni abre otra cosa. Reloj
// simulado (también `performance`): los toques son `fireEvent.click` sobre lo que haya en ese lugar. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ConteoFlujo, type FuenteConteo } from './ConteoFlujo'
import { almacenMemoria, type ItemCola } from './colaConteo'
import { parsearCatalogo } from './conteoLogica'

const productos = (l: string) => [1, 2, 3, 4].map(i => ({ id: `${l}${i}`, nombre: `Producto ${l}${i}`, unidad: i === 4 ? 'g' : 'botella', orden: i }))
const CRUDO = {
  local: 'local-ficticio', area: 'barra', hoy: '2026-12-21', fecha_conteo: '2026-12-21', abierta: true,
  empleados: [{ id: 'e1', nombre: 'Ana P.' }],
  lugares: [{ id: 'A', nombre: 'Heladera', orden: 1, envio: null, productos: productos('a') },
    { id: 'B', nombre: 'Bodega', orden: 2, envio: null, productos: productos('b') }],
}
let enviados: ItemCola[]
/** `lat`: demora de «la vez pasada»; de 30 para arriba es «muy distinto». */
function abrir(lat: number) {
  const fuente: FuenteConteo = {
    modo: 'aparato', local: 'local-ficticio', areas: ['barra'], almacen: almacenMemoria(), cadaMs: 0,
    catalogo: async () => ({ ok: true, data: parsearCatalogo(CRUDO)! }),
    vezPasada: async (_l, _p, v) => {
      if (lat > 0) await new Promise(r => setTimeout(r, lat))
      return { ok: true, data: v >= 30 ? { fuera: true, fecha: '2026-12-14', cantidad: 6 } : { fuera: false, fecha: null, cantidad: null } }
    },
    enviar: async i => { enviados.push(i); return { tipo: 'ok', repetido: false, tipo_guardado: 'parcial' } },
  }
  render(<ConteoFlujo fuente={fuente} />)
}
// 323: al abrir un lugar primero se lee la lista: esas vueltas se dan antes de que corra el tiempo
const pasa = async (ms: number) => { for (const x of [0, 0, 0, ms]) await act(async () => { await vi.advanceTimersByTimeAsync(x) }) }
const boton = (n: string | RegExp) => screen.getByRole('button', { name: n })
const toca = async (n: string | RegExp, despues = 0) => { fireEvent.click(boton(n)); await pasa(despues) }
const valor = (id: string) => screen.getByTestId(`valor-${id}`).textContent
const activo = () => document.querySelector('.cnt-producto.activo')?.getAttribute('data-testid')
const tecleado = () => screen.getByTestId('tecleado').textContent
async function entrar(lat: number) {
  abrir(lat)
  await pasa(0)
  await toca('Ana P.', 500)
  await toca(/Heladera/, 500)
}

beforeEach(() => {
  enviados = []; localStorage.clear()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'] })
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('Conteo · el teclado queda fijo mientras revisa', () => {
  it('sigue en su lugar con el producto y el número que se revisan, ocupado, y sus toques no hacen nada ni quedan en cola', async () => {
    await entrar(300)
    await toca('5')
    const caja = screen.getByTestId('teclado-caja')
    await toca('Listo ›', 200)
    expect(screen.getByTestId('teclado-caja')).toBe(caja)            // el mismo nodo: nunca se desmontó
    expect(caja.getAttribute('aria-busy')).toBe('true')
    expect(caja.textContent).toContain('Producto a1')
    expect(tecleado()).toBe('5')
    expect(screen.getByRole('status').textContent).toBe('Revisando…')
    await toca('7'); await toca('No hay (0)'); await toca('Dejar vacío')
    expect([tecleado(), valor('a1'), activo()]).toEqual(['5', '5 botella', 'prod-a1'])
    await pasa(1000)
    expect(caja.getAttribute('aria-busy')).toBe('false')
    expect([activo(), tecleado(), valor('a1'), valor('a2')]).toEqual(['prod-a2', '—', '5 botella', '— botella'])
  })

  it('una ráfaga que arrancó mientras revisaba no deja medio número: del «12» no entra solo el «2»', async () => {
    await entrar(300)
    await toca('5'); await toca('Listo ›', 200)
    await toca('1', 200)                                             // tragado: todavía revisa
    expect(activo()).toBe('prod-a2')                                 // ya libre
    await toca('2')
    expect(tecleado()).toBe('—')
    expect(screen.getByRole('status').textContent).toBe('Muy rápido: tecleá de nuevo')
    await toca('Listo ›', 650)                                       // la ráfaga entera; después, una pausa
    expect(activo()).toBe('prod-a2')
    expect(screen.getByRole('status').textContent).toBe('')
    await toca('1'); await toca('2'); await toca('Listo ›', 350)
    expect([valor('a2'), activo()]).toEqual(['12 botella', 'prod-a3'])
  })

  it('el dedo que se apoyó mientras revisaba y se levantó después no teclea en el producto siguiente', async () => {
    await entrar(300)
    await toca('5'); await toca('Listo ›', 200)
    fireEvent.pointerDown(boton('7')); await pasa(200)
    expect(activo()).toBe('prod-a2')
    await toca('7')
    expect(tecleado()).toBe('—')
  })

  it('con buena señal el tecleo corrido no pierde ni un toque', async () => {
    await entrar(0)
    for (const [i, n] of ['1', '2', '3'].entries()) {
      await toca(n, 60); await toca('Listo ›', 60)
      expect(valor(`a${i + 1}`)).toBe(`${n} botella`)
    }
    expect(activo()).toBe('prod-a4')
  })

  it('al sumar, la cuenta sigue a la vista mientras revisa (el teclado no cambia de alto)', async () => {
    await entrar(300)
    await toca('5'); await toca('Listo ›', 1000)
    fireEvent.click(screen.getByTestId('sumar-a1')); await pasa(500)
    await toca('3'); await toca('Listo ›', 100)
    expect(screen.getByTestId('teclado-caja').getAttribute('aria-busy')).toBe('true')
    expect(screen.getByTestId('suma-vista').textContent).toContain('= 8')
    await pasa(1000)
    expect([valor('a1'), screen.queryByTestId('suma-vista')]).toEqual(['8 botella', null])
  })
})

describe('Conteo · un toque en camino no contesta ni abre otra cosa', () => {
  it('«Muy distinto»: apenas aparece no se contesta sola; leída, «Sí, son N» anda al primer toque', async () => {
    await entrar(300)
    await toca('4'); await toca('0'); await toca('Listo ›', 350)
    await toca('Sí, son 40', 500)
    expect(screen.getByRole('dialog', { name: 'Muy distinto' })).toBeTruthy()
    await pasa(200)
    await toca('Sí, son 40')
    expect([screen.queryByRole('dialog'), activo()]).toEqual([null, 'prod-a2'])
  })

  it('«Muy distinto»: la lista que asoma arriba de la pregunta tampoco abre otro producto', async () => {
    await entrar(300)
    await toca('4'); await toca('0'); await toca('Listo ›', 350)
    fireEvent.click(screen.getByTestId('prod-a3')); await pasa(0)
    expect([activo(), !!screen.queryByRole('dialog')]).toEqual(['prod-a1', true])
  })

  it('«¿Son gramos?» no se contesta con el segundo toque de «Listo»', async () => {
    await entrar(0)
    fireEvent.click(screen.getByTestId('prod-a4')); await pasa(500)
    await toca('5'); await toca('Listo ›', 120)
    await toca(/No, eran kilos/, 700)
    expect(screen.getByRole('dialog', { name: '¿Son gramos?' })).toBeTruthy()
    await toca('Sí, son 5 g', 10)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('«No, eran kilos»: mientras revisa, el teclado muestra el número nuevo', async () => {
    await entrar(300)
    fireEvent.click(screen.getByTestId('prod-a4')); await pasa(500)
    await toca('0'); await toca('coma'); await toca('0'); await toca('0'); await toca('5'); await toca('Listo ›', 500)
    await toca(/No, eran kilos/, 100)
    expect(screen.getByRole('status').textContent).toBe('Revisando…')
    expect(tecleado()).toBe('5')
  })

  it.each([['No hay (0)', 0], ['Listo ›', 0], ['No hay (0)', 100], ['Listo ›', 100]])('doble toque en «%s» (red %i ms): el segundo no toca el producto siguiente', async (b, lat) => {
    await entrar(lat)
    if (b === 'Listo ›') await toca('5')
    await toca(b, 150); await toca(b, 400)
    expect([activo(), valor('a2')]).toEqual(['prod-a2', '— botella'])
    await toca('7')                                                  // y lo que sigue entra
    expect(tecleado()).toBe('7')
  })

  it('doble toque al abrir un lugar: el segundo no teclea, no abre otro producto ni guarda', async () => {
    abrir(0)
    await pasa(0)
    await toca('Ana P.', 500)
    await toca(/Heladera/, 200)
    await toca('No hay (0)')
    fireEvent.click(screen.getByTestId('prod-a3'))
    fireEvent.click(screen.getByTestId('guardar-seguir')); await pasa(0)
    expect(screen.getByText('Heladera')).toBeTruthy()
    expect([activo(), valor('a1'), enviados.length]).toEqual(['prod-a1', '— botella', 0])
  })
})
