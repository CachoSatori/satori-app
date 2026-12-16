// @vitest-environment happy-dom
// (mig 275) Ficha del proveedor → «Cuentas del receptor». Solo el dueño cambia; el contador ve. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const m = vi.hoisted(() => ({ leer: vi.fn(), guardar: vi.fn(), marca: vi.fn() }))
vi.mock('./cuentasReceptor', async (orig) => {
  const actual = await orig<typeof import('./cuentasReceptor')>()
  return { ...actual, leerCuentas: m.leer, guardarRegla: m.guardar }
})
vi.mock('./marcaFacturaElectronica', async (orig) => {
  const actual = await orig<typeof import('./marcaFacturaElectronica')>()
  return { ...actual, leerMarcaFe: m.marca }
})
import CuentasReceptor from './CuentasReceptor'
import { leerRespuesta } from './cuentasReceptor'

const DATOS = {
  reglas: [{ cuenta: 'CUENTA A', destino: 'pendiente', desde: '2026-12-16T15:00:00Z' }],
  vistas: [{ cuenta: 'CUENTA A', n: 27, ultima: null }, { cuenta: 'CUENTA B', n: 3, ultima: null }, { cuenta: '', n: 2, ultima: null }],
}
const selector = (c: string) => screen.getByRole('combobox', { name: `Qué hacer con la cuenta ${c}` }) as HTMLSelectElement

beforeEach(() => {
  m.leer.mockResolvedValue(DATOS); m.guardar.mockResolvedValue(undefined); m.marca.mockResolvedValue({ activo: true, desde: null })
  window.confirm = vi.fn(() => true)
})
afterEach(() => { vi.clearAllMocks() })

describe('CuentasReceptor', () => {
  it('owner: lista las cuentas vistas con su regla y cambia una con confirmación', async () => {
    render(<CuentasReceptor supplierId="p1" rol="owner" />)
    await waitFor(() => expect(selector('CUENTA B').disabled).toBe(false))
    expect(selector('CUENTA A').value).toBe('pendiente')
    expect(selector('CUENTA B').value).toBe('')
    fireEvent.change(selector('CUENTA B'), { target: { value: 'otra_empresa' } })
    await waitFor(() => expect(m.guardar).toHaveBeenCalledWith('p1', 'CUENTA B', 'otra_empresa'))
    expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/las anteriores no cambian/))
    expect(screen.getByText(/2 factura\(s\) sin cuenta/)).toBeTruthy()
  })
  it('owner: «Sin regla» quita la regla (null); cancelar no guarda', async () => {
    render(<CuentasReceptor supplierId="p1" rol="owner" />)
    await waitFor(() => expect(selector('CUENTA A').disabled).toBe(false))
    window.confirm = vi.fn(() => false)
    fireEvent.change(selector('CUENTA A'), { target: { value: '' } })
    expect(m.guardar).not.toHaveBeenCalled()
    window.confirm = vi.fn(() => true)
    fireEvent.change(selector('CUENTA A'), { target: { value: '' } })
    await waitFor(() => expect(m.guardar).toHaveBeenCalledWith('p1', 'CUENTA A', null))
  })
  it('owner: avisa si hay una cuenta «pendiente» pero el proveedor no tiene la marca de la 272', async () => {
    m.marca.mockResolvedValue({ activo: false, desde: null })
    render(<CuentasReceptor supplierId="p1" rol="owner" />)
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/necesita también la marca/))
  })
  it('contador: ve pero no cambia', async () => {
    render(<CuentasReceptor supplierId="p1" rol="contador" />)
    await waitFor(() => expect(selector('CUENTA A').value).toBe('pendiente'))
    expect(selector('CUENTA A').disabled).toBe(true)
    expect(screen.queryByRole('textbox', { name: 'Cuenta nueva' })).toBeNull()
  })
  it.each(['manager', 'cajero', 'salonero'])('%s: no ve la sección ni consulta', (rol) => {
    const { container } = render(<CuentasReceptor supplierId="p1" rol={rol} />)
    expect(container.innerHTML).toBe('')
    expect(m.leer).not.toHaveBeenCalled()
  })
  it('owner: agrega una cuenta nueva normalizada (destino normal)', async () => {
    render(<CuentasReceptor supplierId="p1" rol="owner" />)
    await waitFor(() => expect(selector('CUENTA A')).toBeTruthy())
    fireEvent.change(screen.getByRole('textbox', { name: 'Cuenta nueva' }), { target: { value: '  cuenta   c ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Agregar' }))
    await waitFor(() => expect(m.guardar).toHaveBeenCalledWith('p1', 'CUENTA C', 'normal'))
  })
})

describe('leerRespuesta', () => {
  it('descarta lo malformado y destinos desconocidos', () => {
    expect(leerRespuesta({ reglas: [{ cuenta: 'X', destino: 'gasto' }, { cuenta: 'Y', destino: 'normal' }], vistas: [{ cuenta: 'Y' }] }))
      .toEqual({ reglas: [{ cuenta: 'Y', destino: 'normal', desde: null }], vistas: [] })
    expect(leerRespuesta(null)).toEqual({ reglas: [], vistas: [] })
  })
})
