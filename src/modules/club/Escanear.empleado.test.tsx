// @vitest-environment happy-dom
// Mig 284 · el QR propio del empleado (SATORI-EMP:…) en el escáner de caja: abre «Descuento de empleado», pide el pedido
// y registra con el token (quién lo recibió) y ese pedido. Un QR revocado muestra el error de la base y no registra.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'

const club = vi.hoisted(() => ({ resolverQR: vi.fn(), getPedidosAbiertos: vi.fn(), getFacturasRecientes: vi.fn(), buscarFacturas: vi.fn() }))
const desc = vi.hoisted(() => ({ leerQrEmpleado: vi.fn(), registrarDescuentoEmpleado: vi.fn() }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'cajero', full_name: 'Prueba' } }) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/club', async orig => ({ ...(await orig<typeof import('../../shared/api/club')>()), ...club }))
vi.mock('../../shared/api/descuentos', async orig => ({ ...(await orig<typeof import('../../shared/api/descuentos')>()), ...desc }))

import Escanear from './Escanear'

const TOK = 'cd'.repeat(16)
function tipear(texto: string) {
  render(<Escanear />)
  fireEvent.change(screen.getByPlaceholderText('Cupón, canje, socio o pase'), { target: { value: texto } })
  fireEvent.click(screen.getByText('Ver'))
}

describe('Escanear · QR del empleado (mig 284)', () => {
  beforeEach(() => {
    Object.values(club).forEach(m => m.mockReset()); Object.values(desc).forEach(m => m.mockReset())
    club.getPedidosAbiertos.mockResolvedValue([{ pedido: '14', clave: 'pedido:2026-12-18:14', area: 'S', mesa: '9', salonero: null, total_crc: 9000, pax: 1, actualizado: '2026-12-18T19:00:00Z' }])
    club.getFacturasRecientes.mockResolvedValue([])
  })

  it('abre el descuento de empleado sin pasar por el Club, y registra con el token y el pedido elegido', async () => {
    desc.leerQrEmpleado.mockResolvedValue({ empleado_id: 'e1', nombre: 'Empleado Ficticio' })
    desc.registrarDescuentoEmpleado.mockResolvedValue({ id: 'u', repetido: false })
    tipear(`SATORI-EMP:${TOK}`)
    expect(await screen.findByText('Descuento de empleado (30 %)')).toBeTruthy()
    expect(club.resolverQR).not.toHaveBeenCalled()
    expect(screen.queryByText('Registrar descuento de empleado')).toBeNull()   // sin mesa no
    fireEvent.click(await screen.findByLabelText(/^Mesa 9, Área S, pedido 14/))
    const boton = screen.getByText('Registrar descuento de empleado') as HTMLButtonElement
    expect(boton.disabled).toBe(true)   // el segundo toque de un doble toque en la mesa no registra
    await waitFor(() => expect(boton.disabled).toBe(false))
    act(() => { boton.click(); boton.click() })
    await waitFor(() => expect(desc.registrarDescuentoEmpleado).toHaveBeenCalledTimes(1))
    expect(desc.registrarDescuentoEmpleado.mock.calls[0][0]).toMatchObject({ token: TOK, pos: { modo: 'pedido', pedido: '14' } })
    expect(await screen.findByText('Descuento de empleado registrado: Empleado Ficticio')).toBeTruthy()
  })

  it('QR revocado: el error de la base, sin panel ni registro', async () => {
    desc.leerQrEmpleado.mockRejectedValue(new Error('Ese QR ya no sirve (se renovó o se anuló): pedile al empleado que abra el suyo en la app'))
    tipear(`SATORI-EMP:${TOK}`)
    expect(await screen.findByText(/Ese QR ya no sirve/)).toBeTruthy()
    expect(screen.queryByText('Descuento de empleado (30 %)')).toBeNull()
    expect(desc.registrarDescuentoEmpleado).not.toHaveBeenCalled()
  })
})
