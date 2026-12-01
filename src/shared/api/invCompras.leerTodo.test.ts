// Ronda 2 (hallazgo 6): las lecturas de líneas y reglas se piden de a FILAS_POR_PEDIDO hasta que vuelva menos; un
// error o pasar el tope da null (la pantalla avisa en vez de dibujar una factura incompleta).
import { describe, expect, it, vi } from 'vitest'
vi.mock('./supabase', () => ({ supabase: {} }))
import { FILAS_POR_PEDIDO, leerTodo, MAX_PEDIDOS } from './invCompras'

const filas = (n: number) => Array.from({ length: n }, (_, i) => ({ i }))

describe('leerTodo', () => {
  it('sigue pidiendo mientras la página venga llena, con el rango correcto', async () => {
    const armar = vi.fn(async (desde: number) => ({ data: filas(desde === 0 ? FILAS_POR_PEDIDO : 7), error: null }))
    const r = await leerTodo(armar)
    expect(r?.length).toBe(FILAS_POR_PEDIDO + 7)
    expect(armar.mock.calls).toEqual([[0, FILAS_POR_PEDIDO - 1], [FILAS_POR_PEDIDO, 2 * FILAS_POR_PEDIDO - 1]])
  })
  it('una página exacta de 1000 no se toma como final', async () => {
    const armar = vi.fn(async (desde: number) => ({ data: filas(desde === 0 ? FILAS_POR_PEDIDO : 0), error: null }))
    expect((await leerTodo(armar))?.length).toBe(FILAS_POR_PEDIDO)
    expect(armar).toHaveBeenCalledTimes(2)
  })
  it('error en cualquier página → null', async () => {
    const armar = vi.fn(async (desde: number) => (desde === 0 ? { data: filas(FILAS_POR_PEDIDO), error: null } : { data: null, error: { code: '500' } }))
    expect(await leerTodo(armar)).toBeNull()
  })
  it('pasar el tope de pedidos → null (no se muestra algo cortado)', async () => {
    const armar = vi.fn(async () => ({ data: filas(FILAS_POR_PEDIDO), error: null }))
    expect(await leerTodo(armar)).toBeNull()
    expect(armar).toHaveBeenCalledTimes(MAX_PEDIDOS)
  })
})
