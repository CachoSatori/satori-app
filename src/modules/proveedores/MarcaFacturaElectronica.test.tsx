// @vitest-environment happy-dom
// (16-dic, mig 272) Ficha del proveedor → «Factura solo electrónica: genera su pendiente». Solo el dueño la cambia.
// Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const m = vi.hoisted(() => ({ leer: vi.fn(), cambiar: vi.fn() }))
vi.mock('./marcaFacturaElectronica', async (orig) => {
  const actual = await orig<typeof import('./marcaFacturaElectronica')>()
  return { ...actual, leerMarcaFe: m.leer, cambiarMarcaFe: m.cambiar }
})
import MarcaFacturaElectronica from './MarcaFacturaElectronica'

const casilla = () => screen.getByRole('checkbox', { name: 'Factura solo electrónica: genera su pendiente' }) as HTMLInputElement

beforeEach(() => { m.leer.mockResolvedValue({ activo: false, desde: null }); window.confirm = vi.fn(() => true) })
afterEach(() => { vi.clearAllMocks() })

describe('MarcaFacturaElectronica', () => {
  it('owner: marca con confirmación y queda marcada con su fecha', async () => {
    m.cambiar.mockResolvedValue({ activo: true, desde: '2026-12-16T15:00:00Z' })
    render(<MarcaFacturaElectronica supplierId="p1" rol="owner" />)
    await waitFor(() => expect(casilla().disabled).toBe(false))
    fireEvent.click(casilla())
    await waitFor(() => expect(m.cambiar).toHaveBeenCalledWith('p1', true))
    expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/Las facturas anteriores no/))
    await waitFor(() => expect(casilla().checked).toBe(true))
    expect(screen.getByText(/desde el 2026-12-16/)).toBeTruthy()
  })
  it('owner: si cancela la confirmación no se guarda nada', async () => {
    window.confirm = vi.fn(() => false)
    render(<MarcaFacturaElectronica supplierId="p1" rol="owner" />)
    await waitFor(() => expect(casilla().disabled).toBe(false))
    fireEvent.click(casilla())
    expect(m.cambiar).not.toHaveBeenCalled()
  })
  it.each(['manager', 'cajero', 'contador'])('%s: la ve pero no la cambia', async (rol) => {
    m.leer.mockResolvedValue({ activo: true, desde: '2026-12-16T15:00:00Z' })
    render(<MarcaFacturaElectronica supplierId="p1" rol={rol} />)
    await waitFor(() => expect(casilla().checked).toBe(true))
    expect(casilla().disabled).toBe(true)
    expect(screen.getByText(/La marca la pone o la saca el dueño/)).toBeTruthy()
  })
  it('salonero (u otro rol): no se muestra ni se pregunta a la base', () => {
    const { container } = render(<MarcaFacturaElectronica supplierId="p1" rol="salonero" />)
    expect(container.textContent).toBe('')
    expect(m.leer).not.toHaveBeenCalled()
  })
  it('si la base rechaza, avisa y la casilla vuelve a como estaba', async () => {
    m.cambiar.mockRejectedValue(new Error('la marca «factura solo electrónica» la pone o la saca el dueño'))
    render(<MarcaFacturaElectronica supplierId="p1" rol="owner" />)
    await waitFor(() => expect(casilla().disabled).toBe(false))
    fireEvent.click(casilla())
    expect((await screen.findByRole('alert')).textContent).toMatch(/la pone o la saca el dueño/)
    expect(casilla().checked).toBe(false)
  })
})
