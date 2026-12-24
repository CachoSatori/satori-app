// Mejora 2 (24-dic) · Cada lectura del Club deja rastro: Resultados, el detalle y el reporte comparten la misma.
import { describe, it, expect, vi } from 'vitest'
import { crearMemoria, type LectoresClub } from './resultadosMemoria'
import { reporteDePrueba } from './reporteFixture.test-util'
import { tableroDePrueba } from './tableroFixture.test-util'

function armar() {
  const leer = {
    reporte: vi.fn(async () => reporteDePrueba()), tablero: vi.fn(async () => tableroDePrueba()),
    invitaciones: vi.fn(async () => ({}) as Awaited<ReturnType<LectoresClub['invitaciones']>>),
  }
  const reloj = { ahora: 1_000_000 }
  return { leer, reloj, m: crearMemoria(leer, () => reloj.ahora) }
}

describe('memoria de las lecturas auditadas', () => {
  it('dos pedidos a la vez de lo mismo son UNA lectura; otro mes u otro local, otra', async () => {
    const { leer, m } = armar()
    const [a, b] = await Promise.all([m.reporte('2026-12', 'a'), m.reporte('2026-12', 'a')])
    expect(a).toBe(b)
    expect(leer.reporte).toHaveBeenCalledTimes(1)
    await m.reporte('2026-11', 'a'); await m.reporte('2026-12', 'b')
    expect(leer.reporte).toHaveBeenCalledTimes(3)
    expect(leer.tablero).not.toHaveBeenCalled()
  })
  it('lo que falló no se guarda: «Reintentar» lo vuelve a pedir', async () => {
    const { leer, m } = armar()
    leer.tablero.mockRejectedValueOnce(new Error('se cortó'))
    await expect(m.tablero('2026-12', 'a')).rejects.toThrow('se cortó')
    await m.tablero('2026-12', 'a')
    expect(leer.tablero).toHaveBeenCalledTimes(2)
  })
  it('vale 5 minutos; «Actualizar» olvida todo el mes y el cambio del % olvida solo el tablero', async () => {
    const { leer, reloj, m } = armar()
    const leerTodo = async () => { await m.reporte('2026-12', 'a'); await m.tablero('2026-12', 'a') }
    await leerTodo(); reloj.ahora += 4 * 60_000; await leerTodo()
    expect([leer.reporte.mock.calls.length, leer.tablero.mock.calls.length]).toEqual([1, 1])
    reloj.ahora += 60_000; await leerTodo()
    expect([leer.reporte.mock.calls.length, leer.tablero.mock.calls.length]).toEqual([2, 2])
    m.olvidar('2026-12', 'a', 'tablero'); await leerTodo()
    expect([leer.reporte.mock.calls.length, leer.tablero.mock.calls.length]).toEqual([2, 3])
    m.olvidar('2026-12', 'a'); await leerTodo()
    expect([leer.reporte.mock.calls.length, leer.tablero.mock.calls.length]).toEqual([3, 4])
  })
  it('después de «Cerrar el mes» queda el reporte nuevo, sin leerlo otra vez', async () => {
    const { leer, m } = armar()
    await m.reporte('2026-11', 'a')
    const cerrado = reporteDePrueba({ mes: '2026-11', cerrado: true, version: 1 })
    m.ponerReporte('2026-11', 'a', cerrado)
    expect(await m.reporte('2026-11', 'a')).toBe(cerrado)
    expect(leer.reporte).toHaveBeenCalledTimes(1)
  })
})
