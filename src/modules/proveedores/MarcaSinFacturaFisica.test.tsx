// @vitest-environment happy-dom
// (22-dic, mig 308) Ficha del proveedor → «Se paga sin factura física». Solo el dueño la cambia y elige los días. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const m = vi.hoisted(() => ({ leer: vi.fn(), cambiar: vi.fn() }))
vi.mock('./sinFacturaFisica', async (orig) => {
  const actual = await orig<typeof import('./sinFacturaFisica')>()
  return { ...actual, leerMarcaSinPapel: m.leer, cambiarMarcaSinPapel: m.cambiar }
})
import MarcaSinFacturaFisica from './MarcaSinFacturaFisica'
import { guardarPaso, leerComprasGuardadas } from '../../shared/fe/comprasInicio'

const casilla = () => screen.getByRole('checkbox', { name: 'Se paga sin factura física' }) as HTMLInputElement
const dias = () => screen.getByRole('combobox', { name: 'Días de espera' }) as HTMLSelectElement

beforeEach(() => { m.leer.mockResolvedValue({ estado: 'ok', marca: { activo: false, dias: null, desde: null } }); window.confirm = vi.fn(() => true) })
afterEach(() => { vi.clearAllMocks() })

describe('MarcaSinFacturaFisica', () => {
  it('owner: marca con 30 días y confirmación; queda marcada y dice cuándo avisa', async () => {
    m.cambiar.mockResolvedValue({ activo: true, dias: 30, desde: '2026-12-22T15:00:00Z' })
    render(<MarcaSinFacturaFisica supplierId="p1" rol="owner" />)
    await waitFor(() => expect(casilla().disabled).toBe(false))
    expect(screen.queryByRole('combobox', { name: 'Días de espera' })).toBeNull()
    fireEvent.click(casilla())
    await waitFor(() => expect(m.cambiar).toHaveBeenCalledWith('p1', true, 30))
    expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/30 días desde la emisión sin un pago unido/))
    await waitFor(() => expect(casilla().checked).toBe(true))
    expect(dias().value).toBe('30')
    expect(screen.getByText(/avisa solo si pasan 30 días sin pago unido \(marcado el 2026-12-22\)/)).toBeTruthy()
  })
  it('owner: cambia los días con confirmación', async () => {
    m.leer.mockResolvedValue({ estado: 'ok', marca: { activo: true, dias: 30, desde: '2026-12-22T15:00:00Z' } })
    m.cambiar.mockResolvedValue({ activo: true, dias: 45, desde: '2026-12-23T15:00:00Z' })
    render(<MarcaSinFacturaFisica supplierId="p1" rol="owner" />)
    await waitFor(() => expect(dias().disabled).toBe(false))
    fireEvent.change(dias(), { target: { value: '45' } })
    await waitFor(() => expect(m.cambiar).toHaveBeenCalledWith('p1', true, 45))
    expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/esperar 45 días/))
    await waitFor(() => expect(dias().value).toBe('45'))
  })
  it('owner: sacar la marca avisa que vuelven a los 3 días', async () => {
    m.leer.mockResolvedValue({ estado: 'ok', marca: { activo: true, dias: 20, desde: '2026-12-22T15:00:00Z' } })
    m.cambiar.mockResolvedValue({ activo: false, dias: null, desde: null })
    render(<MarcaSinFacturaFisica supplierId="p1" rol="owner" />)
    await waitFor(() => expect(casilla().checked).toBe(true))
    fireEvent.click(casilla())
    await waitFor(() => expect(m.cambiar).toHaveBeenCalledWith('p1', false, 20))
    expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/a los 3 días/))
    await waitFor(() => expect(casilla().checked).toBe(false))
  })
  it('owner: si cancela la confirmación no se guarda nada', async () => {
    window.confirm = vi.fn(() => false)
    render(<MarcaSinFacturaFisica supplierId="p1" rol="owner" />)
    await waitFor(() => expect(casilla().disabled).toBe(false))
    fireEvent.click(casilla())
    expect(m.cambiar).not.toHaveBeenCalled()
  })
  it.each(['manager', 'cajero', 'contador'])('%s: la ve con sus días pero no la cambia', async (rol) => {
    m.leer.mockResolvedValue({ estado: 'ok', marca: { activo: true, dias: 30, desde: '2026-12-22T15:00:00Z' } })
    render(<MarcaSinFacturaFisica supplierId="p1" rol={rol} />)
    await waitFor(() => expect(casilla().checked).toBe(true))
    expect(casilla().disabled).toBe(true)
    expect(dias().disabled).toBe(true)
    expect(screen.getByText(/La marca la pone o la saca el dueño/)).toBeTruthy()
  })
  it('salonero (u otro rol): no se muestra ni se pregunta a la base', () => {
    const { container } = render(<MarcaSinFacturaFisica supplierId="p1" rol="salonero" />)
    expect(container.textContent).toBe('')
    expect(m.leer).not.toHaveBeenCalled()
  })
  it('si la base rechaza, avisa y la casilla vuelve a como estaba', async () => {
    m.cambiar.mockRejectedValue(new Error('la marca «se paga sin factura física» la pone o la saca el dueño'))
    render(<MarcaSinFacturaFisica supplierId="p1" rol="owner" />)
    await waitFor(() => expect(casilla().disabled).toBe(false))
    fireEvent.click(casilla())
    expect((await screen.findByRole('alert')).textContent).toMatch(/la pone o la saca el dueño/)
    expect(casilla().checked).toBe(false)
  })
  it('si no se pudo leer: lo dice, no hay casilla para tocar, y con «Reintentar» aparece la marca real', async () => {
    m.leer.mockResolvedValueOnce({ estado: 'error' })
    m.leer.mockResolvedValue({ estado: 'ok', marca: { activo: true, dias: 45, desde: '2026-12-22T15:00:00Z' } })
    render(<MarcaSinFacturaFisica supplierId="p1" rol="owner" />)
    expect(await screen.findByText(/No se pudo leer si este proveedor tiene la marca/)).toBeTruthy()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByRole('combobox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await waitFor(() => expect(casilla().checked).toBe(true))
    expect(dias().value).toBe('45')
    expect(m.cambiar).not.toHaveBeenCalled()
  })
  it('base todavía sin la 308: lo dice en español y no hay casilla', async () => {
    m.leer.mockResolvedValue({ estado: 'no_disponible' })
    render(<MarcaSinFacturaFisica supplierId="p1" rol="owner" />)
    expect(await screen.findByText(/todavía no se puede usar: falta una actualización de la base/)).toBeTruthy()
    expect(screen.queryByRole('checkbox')).toBeNull()
  })
  it('al guardar se olvida la cuenta de compras del Inicio (si no, queda viejo hasta 5 minutos)', async () => {
    guardarPaso('u1', 'owner', 'vencidas', { en: Date.now(), renglones: [] })
    m.cambiar.mockResolvedValue({ activo: true, dias: 30, desde: null })
    render(<MarcaSinFacturaFisica supplierId="p1" rol="owner" />)
    await waitFor(() => expect(casilla().disabled).toBe(false))
    expect(leerComprasGuardadas('u1', 'owner', Date.now()).vencidas).toBeTruthy()
    fireEvent.click(casilla())
    await waitFor(() => expect(casilla().checked).toBe(true))
    expect(leerComprasGuardadas('u1', 'owner', Date.now()).vencidas).toBeUndefined()
  })
})
