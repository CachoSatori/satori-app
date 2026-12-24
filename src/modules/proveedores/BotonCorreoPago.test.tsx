// @vitest-environment happy-dom
// (24-dic) «Reenviar» por correo: un toque = un correo, y el reintento de un envío dudoso repite el MISMO pedido.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const H = vi.hoisted(() => ({ reenviar: vi.fn<(id: string, pedido: string) => Promise<boolean>>(), auto: vi.fn(async () => {}) }))
vi.mock('../../shared/api/cash', () => ({ sendPagoProveedorEmail: H.auto, reenviarComprobantePago: H.reenviar }))
import BotonCorreoPago from './BotonCorreoPago'

const pedidos = () => H.reenviar.mock.calls.map(c => c[1])
beforeEach(() => { H.reenviar.mockReset(); H.auto.mockClear() })
afterEach(cleanup)

describe('BotonCorreoPago', () => {
  it('ya avisado: «Reenviar» manda el pedido marcado; doble toque = una llamada; otro reenvío lleva otro uuid', async () => {
    H.reenviar.mockResolvedValue(true)
    const fin = vi.fn()
    render(<BotonCorreoPago id="m1" avisado alTerminar={fin} />)
    const b = screen.getByRole('button', { name: 'Reenviar' })
    fireEvent.click(b); fireEvent.click(b)
    await waitFor(() => expect(fin).toHaveBeenCalledTimes(1))
    expect(H.reenviar).toHaveBeenCalledTimes(1)
    expect(H.reenviar.mock.calls[0]).toEqual(['m1', expect.stringMatching(/^[0-9a-f-]{36}$/)])
    fireEvent.click(screen.getByRole('button', { name: 'Reenviar' }))
    await waitFor(() => expect(fin).toHaveBeenCalledTimes(2))
    expect(pedidos()[1]).not.toBe(pedidos()[0])
    expect(H.auto).not.toHaveBeenCalled()
  })
  it('se perdió la respuesta: lo dice, y volver a tocar repite el mismo uuid', async () => {
    H.reenviar.mockResolvedValueOnce(false).mockResolvedValue(true)
    render(<BotonCorreoPago id="m1" avisado alTerminar={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Reenviar' }))
    await screen.findByText(/No se pudo confirmar que saliera/)
    fireEvent.click(screen.getByRole('button', { name: 'Reenviar' }))
    await waitFor(() => expect(screen.queryByText(/No se pudo confirmar/)).toBeNull())
    expect(pedidos()).toHaveLength(2)
    expect(pedidos()[1]).toBe(pedidos()[0])
  })
  it('sin avisar: «Enviar comprobante» usa el envío de siempre, sin marcarlo como reenvío', async () => {
    const fin = vi.fn()
    render(<BotonCorreoPago id="m1" avisado={false} alTerminar={fin} />)
    fireEvent.click(screen.getByRole('button', { name: 'Enviar comprobante' }))
    await waitFor(() => expect(fin).toHaveBeenCalled())
    expect(H.auto).toHaveBeenCalledWith(['m1'])
    expect(H.reenviar).not.toHaveBeenCalled()
  })
})
