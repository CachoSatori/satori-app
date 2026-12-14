// @vitest-environment happy-dom
// (14-dic) «Posible pago repetido» en Caja → Pendientes y en la ficha del proveedor (mig 266). Datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { ParRepetido } from './pagoRepetido'

const m = vi.hoisted(() => ({ leer: vi.fn(), confirmar: vi.fn() }))
vi.mock('./pagoRepetido', async (orig) => {
  const actual = await orig<typeof import('./pagoRepetido')>()
  return { ...actual, getPagosRepetidos: m.leer, confirmarPagoRepetido: m.confirmar }
})
import PagosRepetidos from './PagosRepetidos'

const par = (over: Partial<ParRepetido> = {}): ParRepetido => ({
  mov_a: 'a1', mov_b: 'b1', supplier_id: 'p1', proveedor: 'Proveedor de prueba 2', location_id: 'local-a', dia: '2026-12-14',
  amount_crc: 125000, amount_usd: 0,
  a: { hora: '2026-12-14T15:05:00Z', referencia: 'Ref ficticia 77', metodo: 'Transferencia', estado: 'aprobado', quien: 'Cajera Ficticia' },
  b: { hora: '2026-12-14T15:40:00Z', referencia: 'Ref ficticia 77', metodo: 'Transferencia', estado: 'aprobado', quien: 'Cajero Ficticio' },
  ...over,
})

beforeEach(() => { m.leer.mockReset(); m.confirmar.mockReset() })

describe('PagosRepetidos', () => {
  it('Pendientes: muestra el par con proveedor, día, monto, hora, referencia y quién', async () => {
    m.leer.mockResolvedValue([par()])
    render(<PagosRepetidos rol="cajero" />)
    const r = await screen.findByRole('region', { name: 'Posibles pagos repetidos' })
    expect(r.textContent).toMatch(/Posible pago repetido \(1\)/)
    expect(r.textContent).toMatch(/Proveedor de prueba 2 · 2026-12-14 · ₡125\.000|Proveedor de prueba 2 · 2026-12-14 · ₡\s?125/)
    expect(r.textContent).toMatch(/09:05 · ref\. «Ref ficticia 77» · Cajera Ficticia · aprobado/)
    expect(r.textContent).toMatch(/09:40 · ref\. «Ref ficticia 77» · Cajero Ficticio/)
  })

  it('«Es otro pago»: guarda la marca y el par sale de la lista', async () => {
    m.leer.mockResolvedValue([par()]); m.confirmar.mockResolvedValue(true)
    render(<PagosRepetidos rol="manager" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Es otro pago' }))
    await waitFor(() => expect(m.confirmar).toHaveBeenCalledWith('b1', ['a1'], expect.any(String)))
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Posibles pagos repetidos' })).toBeNull())
  })

  it('si no se pudo guardar, el par queda y avisa', async () => {
    m.leer.mockResolvedValue([par()]); m.confirmar.mockResolvedValue(false)
    render(<PagosRepetidos rol="owner" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Es otro pago' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getAllByTestId('par-repetido')).toHaveLength(1)
  })

  it('ficha del proveedor: solo los de ese proveedor', async () => {
    m.leer.mockResolvedValue([par(), par({ mov_a: 'a2', mov_b: 'b2', supplier_id: 'p9', proveedor: 'Otro de prueba' })])
    render(<PagosRepetidos rol="contador" supplierId="p9" />)
    await waitFor(() => expect(screen.getAllByTestId('par-repetido')).toHaveLength(1))
    expect(screen.getByRole('region').textContent).not.toMatch(/Ref ficticia 77 · Cajera/)
  })

  it('salonero (u otro rol) ni pregunta a la base', async () => {
    m.leer.mockResolvedValue([par()])
    render(<PagosRepetidos rol="salonero" />)
    await new Promise(r => setTimeout(r, 10))
    expect(m.leer).not.toHaveBeenCalled()
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('sin pares (o sin la 266) no muestra nada', async () => {
    m.leer.mockResolvedValue([])
    render(<PagosRepetidos rol="cajero" />)
    await waitFor(() => expect(m.leer).toHaveBeenCalled())
    expect(screen.queryByRole('region')).toBeNull()
  })
})
