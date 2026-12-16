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
import { efectoRegla, leerRespuesta, TEXTO_CONFIRMAR_CUENTA } from './cuentasReceptor'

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
  it('owner: «Agregar» no trae destino preseleccionado; agrega la cuenta normalizada con el destino elegido', async () => {
    render(<CuentasReceptor supplierId="p1" rol="owner" />)
    await waitFor(() => expect(selector('CUENTA A').disabled).toBe(false))
    fireEvent.change(screen.getByRole('textbox', { name: 'Cuenta nueva' }), { target: { value: '  cuenta   c ' } })
    const agregar = screen.getByRole('button', { name: 'Agregar' }) as HTMLButtonElement
    expect((screen.getByRole('combobox', { name: 'Qué hacer con la cuenta nueva' }) as HTMLSelectElement).value).toBe('')
    expect(agregar.disabled).toBe(true)
    fireEvent.click(agregar)
    expect(m.guardar).not.toHaveBeenCalled()
    fireEvent.change(screen.getByRole('combobox', { name: 'Qué hacer con la cuenta nueva' }), { target: { value: 'otra_empresa' } })
    expect(agregar.disabled).toBe(false)
    fireEvent.click(agregar)
    await waitFor(() => expect(m.guardar).toHaveBeenCalledWith('p1', 'CUENTA C', 'otra_empresa'))
  })
  it('V2: la primera regla «Normal» de un proveedor con la marca avisa que las cuentas sin regla dejan de generar pendiente', async () => {
    m.leer.mockResolvedValue({ reglas: [], vistas: [{ cuenta: 'CUENTA A', n: 5, ultima: null }, { cuenta: 'CUENTA B', n: 2, ultima: null }] })
    render(<CuentasReceptor supplierId="p1" rol="owner" />)
    await waitFor(() => expect(selector('CUENTA A').disabled).toBe(false))
    fireEvent.change(selector('CUENTA A'), { target: { value: 'normal' } })
    await waitFor(() => expect(m.guardar).toHaveBeenCalledWith('p1', 'CUENTA A', 'normal'))
    const texto = (window.confirm as ReturnType<typeof vi.fn>).mock.calls[0][0] as string
    expect(texto).toMatch(/las cuentas SIN regla y las facturas sin cuenta no generan pendiente/)
    expect(texto).toMatch(/ninguna de sus facturas va a generar pendiente/)
  })
})

describe('TEXTO_CONFIRMAR_CUENTA / efectoRegla', () => {
  const R = [{ cuenta: 'CUENTA A', destino: 'pendiente' as const, desde: null }]
  it('con una cuenta «pendiente» que queda: avisa de las cuentas sin regla, sin el ⚠ de ninguna', () => {
    const t = TEXTO_CONFIRMAR_CUENTA('CUENTA B', 'normal', efectoRegla(R, 'CUENTA B', 'normal', true))
    expect(t).toMatch(/cuentas SIN regla/)
    expect(t).not.toMatch(/ninguna de sus facturas/)
  })
  it('quitar la única regla «pendiente» con la marca puesta: vuelve todo a como antes', () => {
    const ef = efectoRegla(R, 'CUENTA A', null, true)
    expect(ef).toEqual({ reglasDespues: 0, pendienteDespues: false, marcaPendiente: true })
    const t = TEXTO_CONFIRMAR_CUENTA('CUENTA A', null, ef)
    expect(t).toMatch(/vuelven a funcionar como antes/)
    expect(t).not.toMatch(/SIN regla/)
  })
  it('cambiar la única «pendiente» a «Normal» con la marca: ⚠ ninguna genera', () => {
    expect(TEXTO_CONFIRMAR_CUENTA('CUENTA A', 'normal', efectoRegla(R, 'CUENTA A', 'normal', true))).toMatch(/ninguna de sus facturas/)
    expect(TEXTO_CONFIRMAR_CUENTA('CUENTA A', 'normal', efectoRegla(R, 'CUENTA A', 'normal', false))).not.toMatch(/ninguna de sus facturas/)
  })
})

describe('leerRespuesta', () => {
  it('descarta lo malformado y destinos desconocidos', () => {
    expect(leerRespuesta({ reglas: [{ cuenta: 'X', destino: 'gasto' }, { cuenta: 'Y', destino: 'normal' }], vistas: [{ cuenta: 'Y' }] }))
      .toEqual({ reglas: [{ cuenta: 'Y', destino: 'normal', desde: null }], vistas: [] })
    expect(leerRespuesta(null)).toEqual({ reglas: [], vistas: [] })
  })
})
