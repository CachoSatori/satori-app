// @vitest-environment happy-dom
// «Se compra y no se cuenta» en pantalla: total, lista, filtros, adónde lleva y qué se ve cuando la lectura falla. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const H = vi.hoisted(() => ({ sinContarLeer: vi.fn() }))
vi.mock('../../../shared/api/invSinContar', () => H)
import { SinContar } from './SinContar'
import type { DatosSinContar } from './sinContarLogica'

const p = (id: string, nombre: string) => ({ id, nombre, unidad: 'kg', area: 'cocina', activo: true, inventariable: true })
const c = (producto_id: string, costo_crc: number | null) => ({ producto_id, cantidad: 1, costo_crc, estado: 'vigente', fecha: '2026-12-10' })
const DATOS: DatosSinContar = { compras: [c('a', 750), c('b', 50), c('d', 200)], productos: [p('a', 'Arroz ficticio'), p('b', 'Sal ficticia'), p('d', 'Pan ficticio')],
  lugares: [{ id: 'C1', nombre: 'Cámara', area: 'cocina' }], ubicaciones: [{ producto_id: 'a', lugar_id: 'C1', desde: null }, { producto_id: 'd', lugar_id: 'C1', desde: null }],
  ultimo: { barra: null, cocina: '2026-12-21' }, contados: ['a'] }
const responde = (x: Partial<DatosSinContar> = {}) => H.sinContarLeer.mockResolvedValue({ ok: true, data: { ...DATOS, ...x } })
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T05:30:00Z') }) })   // 23:30 del 22-dic en Costa Rica
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks() })

describe('SinContar', () => {
  it('total y porcentaje a la vista; la lista se abre, ordenada por gasto, y se filtra', async () => {
    responde(); const u = userEvent.setup()
    render(<SinContar local="l" />)
    expect((await screen.findByTestId('sin-contar-total')).textContent).toMatch(/2 productos · ₡ 250 · 25 % de lo comprado/)
    expect(H.sinContarLeer).toHaveBeenCalledWith('l', '2026-11-23')
    expect(screen.queryByTestId('sin-contar-lista')).toBeNull()
    await u.click(screen.getByRole('button', { name: 'Ver la lista' }))
    const filas = () => within(screen.getByTestId('sin-contar-lista')).getAllByRole('listitem').map(x => x.textContent)
    expect(filas()[0]).toMatch(/Pan ficticio.*₡ 200.*Tiene lugar y no se contó: Cámara \(Cocina\)/)
    expect(filas()[1]).toMatch(/Sal ficticia.*₡ 50.*Sin lugar de conteo/)
    await u.click(screen.getByRole('button', { name: 'Sin lugar · 1' }))
    expect(filas()).toHaveLength(1)
    expect(filas()[0]).toMatch(/Sal ficticia/)
  })
  it('una lectura que falla se dice, sin total ni «todo se contó», y se puede reintentar', async () => {
    H.sinContarLeer.mockResolvedValueOnce({ ok: false, error: 'No se pudo leer.' }); const u = userEvent.setup()
    render(<SinContar local="l" />)
    expect(await screen.findByText('No se pudo leer.')).toBeTruthy()
    expect(screen.getByTestId('sin-contar').textContent).not.toMatch(/Todo lo que se compró|No hay compras|0 productos/)
    responde()
    await u.click(screen.getByRole('button', { name: 'Probar de nuevo' }))
    expect(await screen.findByTestId('sin-contar-total')).toBeTruthy()
  })
  it('sin compras y «todo contado» son dos mensajes distintos', async () => {
    responde({ compras: [] }); render(<SinContar local="l" />)
    expect(await screen.findByText(/No hay compras/)).toBeTruthy()
    cleanup(); responde({ contados: ['a', 'd'], compras: [c('a', 1), c('d', 1)] }); render(<SinContar local="l" />)
    expect(await screen.findByText(/Todo lo que se compró en esos días se contó/)).toBeTruthy()
  })
  it('337: dice cuántos no se cuentan a propósito y dónde están', async () => {
    responde({ frecuencias: new Map([['b', 'nunca'], ['d', 'mensual']]) }); render(<SinContar local="l" />)
    expect(await screen.findByText('Todo lo que tocaba contar de lo que se compró en esos días se contó en el último conteo.')).toBeTruthy()
    expect(screen.getByTestId('sin-contar-pie').textContent).toMatch(/1 no se cuenta a propósito: está abajo, en «Se gasta al comprar».*1 se cuenta solo el día 1 y no tocaba\./)
  })
  it('ninguna compra con costo: «—», nunca ₡ 0', async () => {
    responde({ compras: [c('b', null)] }); render(<SinContar local="l" />)
    expect((await screen.findByTestId('sin-contar-total')).textContent).toBe('1 producto · —')
    expect(screen.getByTestId('sin-contar-pie').textContent).toMatch(/1 compra sin costo: no suma/)
  })
  it('lleva a donde se arregla si la persona llega; si no, dice dónde', async () => {
    responde(); const u = userEvent.setup(); const irALugares = vi.fn(); const irACostos = vi.fn()
    render(<SinContar local="l" irALugares={irALugares} irACostos={irACostos} />)
    await u.click(await screen.findByRole('button', { name: 'Ver la lista' }))
    await u.click(screen.getByRole('button', { name: 'Ubicar productos' })); await u.click(screen.getByRole('button', { name: 'Líneas y costos' }))
    expect([irALugares.mock.calls.length, irACostos.mock.calls.length]).toEqual([1, 1])
    cleanup(); render(<SinContar local="l" />)
    await u.click(await screen.findByRole('button', { name: 'Ver la lista' }))
    expect(screen.queryByRole('button', { name: 'Ubicar productos' })).toBeNull()
    expect(screen.getByTestId('sin-contar-arreglo').textContent).toMatch(/en la tablet al contar.*owner o el contador lo pone en «No se cuenta»/)
  })
  it('cambiar el período vuelve a leer desde otra fecha', async () => {
    responde(); const u = userEvent.setup(); render(<SinContar local="l" />)
    await screen.findByTestId('sin-contar-total')
    await u.selectOptions(screen.getByLabelText('Período de compras'), '90')
    await screen.findByTestId('sin-contar-total')
    expect(H.sinContarLeer).toHaveBeenLastCalledWith('l', '2026-09-24')
  })
})
