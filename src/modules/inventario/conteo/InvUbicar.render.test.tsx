// @vitest-environment happy-dom
// Inventario · «Ubicar productos» (mig 251): ✓ Va acá manda EXACTAMENTE esa propuesta; Otro lugar solo ofrece lugares
// del área; ✗ saca del área; Deshacer manda la última acción; sin ubicar exige elegir lugar; buscar mueve y saca;
// el contador no ve botones; un 42501 de Cocina se muestra. Datos e ids ficticios.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const H = vi.hoisted(() => ({
  ubicarEstado: vi.fn(), ubicarDecidir: vi.fn(), ubicarProducto: vi.fn(), ubicarDeshacer: vi.fn(), lugarCatalogo: vi.fn(),
}))
vi.mock('../../../shared/api/invUbicar', () => ({
  ubicarEstado: H.ubicarEstado, ubicarDecidir: H.ubicarDecidir, ubicarProducto: H.ubicarProducto, ubicarDeshacer: H.ubicarDeshacer,
}))
vi.mock('../../../shared/api/invConteo', () => ({ lugarCatalogo: H.lugarCatalogo }))
import { InvUbicar } from './InvUbicar'

const LUGARES = [{ id: 'L1', nombre: 'Estante ficticio' }, { id: 'L2', nombre: 'Heladera ficticia' }]
const P = (n: number, lugar = 'L1') => ({ propuesta_id: `u${n}`, producto_id: `p${n}`, nombre: `Producto ficticio ${n}`, unidad: 'botella',
  lugar_id: lugar, lugar: LUGARES.find(l => l.id === lugar)!.nombre, lugar_activo: true, ya_en: [] as string[] })
const ESTADO = { puede: true, lugares: LUGARES, por_confirmar: [P(1), P(2, 'L2')], sin_ubicar: [{ producto_id: 'p9', nombre: 'Suelto ficticio', unidad: 'ud' }] }

afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('InvUbicar', () => {
  it('✓ VA ACÁ: decide EXACTAMENTE la propuesta que se ve, muestra «Deshacer» y Deshacer manda esa acción', async () => {
    H.ubicarEstado.mockResolvedValue({ ok: true, data: ESTADO })
    H.ubicarDecidir.mockResolvedValue({ ok: true, data: 'acc-1' })
    H.ubicarDeshacer.mockResolvedValue({ ok: true, data: true })
    const u = userEvent.setup()
    render(<InvUbicar local="local-ficticio" area="barra" onVolver={() => {}} />)
    expect(await screen.findByText('Faltan 2')).toBeTruthy()
    const ficha = screen.getByTestId('ubicar-actual')
    expect(within(ficha).getByText(/Producto ficticio 1/)).toBeTruthy()
    expect(within(ficha).getByText('Estante ficticio')).toBeTruthy()
    await u.click(within(ficha).getByRole('button', { name: '✓ Va acá' }))
    expect(H.ubicarDecidir).toHaveBeenCalledTimes(1)
    expect(H.ubicarDecidir).toHaveBeenCalledWith('u1', 'aca')
    await u.click(await screen.findByRole('button', { name: 'Deshacer' }))
    expect(H.ubicarDeshacer).toHaveBeenCalledWith('acc-1')
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Deshacer' })).toBeNull())
  })

  it('OTRO LUGAR: el selector ofrece solo los OTROS lugares del área y guarda el elegido', async () => {
    H.ubicarEstado.mockResolvedValue({ ok: true, data: ESTADO })
    H.ubicarDecidir.mockResolvedValue({ ok: true, data: 'acc-2' })
    const u = userEvent.setup()
    render(<InvUbicar local="local-ficticio" area="barra" onVolver={() => {}} />)
    await u.click(await screen.findByRole('button', { name: 'Otro lugar' }))
    const sel = screen.getByRole('combobox', { name: /Otro lugar para Producto ficticio 1/ }) as HTMLSelectElement
    expect([...sel.options].map(o => o.value)).toEqual(['', 'L2'])
    expect((screen.getByRole('button', { name: 'Guardar en ese lugar' }) as HTMLButtonElement).disabled).toBe(true)
    await u.selectOptions(sel, 'L2')
    await u.click(screen.getByRole('button', { name: 'Guardar en ese lugar' }))
    expect(H.ubicarDecidir).toHaveBeenCalledWith('u1', 'otro', 'L2')
  })

  it('✗ NO SE GUARDA EN ESTA ÁREA: manda «fuera» de esa propuesta', async () => {
    H.ubicarEstado.mockResolvedValue({ ok: true, data: ESTADO })
    H.ubicarDecidir.mockResolvedValue({ ok: true, data: 'acc-3' })
    const u = userEvent.setup()
    render(<InvUbicar local="local-ficticio" area="barra" onVolver={() => {}} />)
    await u.click(await screen.findByRole('button', { name: '✗ No se guarda en esta área' }))
    expect(H.ubicarDecidir).toHaveBeenCalledWith('u1', 'fuera')
    expect(await screen.findByText(/no se guarda en Barra/)).toBeTruthy()
  })

  it('SIN UBICAR: ✓ Va acá queda apagado hasta elegir lugar; después suma ese lugar', async () => {
    H.ubicarEstado.mockResolvedValue({ ok: true, data: ESTADO })
    H.ubicarProducto.mockResolvedValue({ ok: true, data: 'acc-4' })
    const u = userEvent.setup()
    render(<InvUbicar local="local-ficticio" area="barra" onVolver={() => {}} />)
    await u.click(await screen.findByRole('tab', { name: 'Sin ubicar (1)' }))
    const va = screen.getByRole('button', { name: '✓ Va acá' }) as HTMLButtonElement
    expect(va.disabled).toBe(true)
    await u.selectOptions(screen.getByRole('combobox', { name: /Lugar para Suelto ficticio/ }), 'L2')
    await u.click(va)
    expect(H.ubicarProducto).toHaveBeenCalledWith({ local: 'local-ficticio', area: 'barra', producto: 'p9', accion: 'sumar', lugar: 'L2' })
  })

  it('BUSCAR: muestra dónde está; Sacar y Mover mandan origen y destino; un producto de Cocina no se toca desde Barra', async () => {
    H.ubicarEstado.mockResolvedValue({ ok: true, data: ESTADO })
    H.ubicarProducto.mockResolvedValue({ ok: true, data: 'acc-5' })
    H.lugarCatalogo.mockResolvedValue({ ok: true, data: [
      { id: 'p1', nombre: 'Limón ficticio barra', unidad: 'ud', area: 'general', lugares: [{ id: 'L1', nombre: 'Estante ficticio', area: 'barra' }] },
      { id: 'p7', nombre: 'Limón ficticio cocina', unidad: 'ud', area: 'general', lugares: [{ id: 'LC', nombre: 'Cámara ficticia', area: 'cocina' }] },
    ] })
    const u = userEvent.setup()
    render(<InvUbicar local="local-ficticio" area="barra" onVolver={() => {}} />)
    await u.click(await screen.findByRole('tab', { name: 'Buscar producto' }))
    await u.type(screen.getByLabelText('Buscar producto'), 'limón')
    await u.click(await screen.findByRole('button', { name: /Limón ficticio cocina/ }))
    expect(screen.getByText(/Se cuenta en Cocina/)).toBeTruthy()
    await u.click(screen.getByRole('button', { name: /Limón ficticio barra/ }))
    await u.click(screen.getByRole('button', { name: 'Sacar' }))
    expect(H.ubicarProducto).toHaveBeenLastCalledWith({ local: 'local-ficticio', area: 'barra', producto: 'p1', accion: 'sacar', lugar: null, desde: 'L1' })
    await u.selectOptions(screen.getByRole('combobox', { name: /Lugar para Limón ficticio barra/ }), 'L2')
    await u.click(screen.getByRole('button', { name: /Mover a Heladera ficticia/ }))
    expect(H.ubicarProducto).toHaveBeenLastCalledWith({ local: 'local-ficticio', area: 'barra', producto: 'p1', accion: 'mover', lugar: 'L2', desde: 'L1' })
    await u.click(screen.getByRole('button', { name: 'Sumar a ese lugar' }))
    expect(H.ubicarProducto).toHaveBeenLastCalledWith({ local: 'local-ficticio', area: 'barra', producto: 'p1', accion: 'sumar', lugar: 'L2', desde: null })
  })

  it('CONTADOR (la base dice puede=false): ve la lista sin ningún botón de acción', async () => {
    H.ubicarEstado.mockResolvedValue({ ok: true, data: { ...ESTADO, puede: false } })
    const u = userEvent.setup()
    render(<InvUbicar local="local-ficticio" area="barra" onVolver={() => {}} />)
    expect(await screen.findByText('Faltan 2')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '✓ Va acá' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Otro lugar' })).toBeNull()
    await u.click(screen.getByRole('tab', { name: 'Buscar producto' }))
    expect(H.lugarCatalogo).not.toHaveBeenCalled()
  })

  it('JEFE DE BARRA EN COCINA: muestra el «no podés» de la base y nada más', async () => {
    H.ubicarEstado.mockResolvedValue({ ok: false, code: '42501', error: 'Sin acceso a los lugares de cocina en este local.' })
    render(<InvUbicar local="local-ficticio" area="cocina" onVolver={() => {}} />)
    expect(await screen.findByText(/Sin acceso a los lugares de cocina/)).toBeTruthy()
    expect(screen.queryByTestId('ubicar-actual')).toBeNull()
    expect(H.ubicarDecidir).not.toHaveBeenCalled()
  })
})
