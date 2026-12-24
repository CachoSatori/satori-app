// @vitest-environment happy-dom
// (24-dic) Correo del comprobante a mano: un toque = un correo; una duda repite el MISMO pedido y un rechazo abre uno nuevo.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ResultadoCorreo } from '../../shared/api/cash'

type Marca = { reenvio?: string; intento?: string }
const H = vi.hoisted(() => ({ enviar: vi.fn<(id: string, marca: Marca) => Promise<ResultadoCorreo>>() }))
vi.mock('../../shared/api/cash', () => ({ enviarComprobanteAMano: H.enviar }))
import BotonCorreoPago from './BotonCorreoPago'

const marcas = () => H.enviar.mock.calls.map(c => c[1])
const contesta = (...r: ResultadoCorreo[]) => r.forEach(x => H.enviar.mockResolvedValueOnce(x))
const UUID = expect.stringMatching(/^[0-9a-f-]{36}$/)
let fin = vi.fn()
/** Toca y espera a que termine. */
async function tocar(nombre: 'Reenviar' | 'Enviar comprobante') {
  const n = fin.mock.calls.length
  fireEvent.click(screen.getByRole('button', { name: nombre }))
  await waitFor(() => expect(fin).toHaveBeenCalledTimes(n + 1))
}
beforeEach(() => { H.enviar.mockReset(); fin = vi.fn() })
afterEach(cleanup)

describe('«Reenviar» (ya avisado)', () => {
  beforeEach(() => { render(<BotonCorreoPago id="m1" avisado alTerminar={fin} />) })
  it('doble toque = una llamada, marcada; otro reenvío lleva otro uuid', async () => {
    contesta('salio', 'salio')
    const b = screen.getByRole('button', { name: 'Reenviar' })
    fireEvent.click(b); fireEvent.click(b)
    await waitFor(() => expect(fin).toHaveBeenCalledTimes(1))
    expect(H.enviar.mock.calls).toEqual([['m1', { reenvio: UUID }]])
    await tocar('Reenviar')
    expect(marcas()[1].reenvio).not.toBe(marcas()[0].reenvio)
    expect(screen.queryByRole('status')).toBeNull()
  })
  it('duda: lo dice y volver a tocar repite el mismo uuid, aunque en el medio contesten un rechazo', async () => {
    contesta('duda', 'rechazado', 'salio')
    await tocar('Reenviar')
    expect(screen.getByRole('status').textContent).toMatch(/No pudimos confirmar .*Preguntale al proveedor/)
    await tocar('Reenviar')
    expect(screen.getByRole('status').textContent).toMatch(/No pudimos confirmar .*Preguntale al proveedor/)
    await tocar('Reenviar')
    expect(new Set(marcas().map(m => m.reenvio)).size).toBe(1)
    expect(screen.queryByRole('status')).toBeNull()
  })
  it('rechazo: dice que no salió y el próximo toque es un pedido nuevo', async () => {
    contesta('rechazado', 'salio')
    await tocar('Reenviar')
    expect(screen.getByRole('status').textContent).toMatch(/fue rechazado: no salió/)
    await tocar('Reenviar')
    expect(marcas()[1].reenvio).not.toBe(marcas()[0].reenvio)
  })
})

describe('«Enviar comprobante» (sin avisar)', () => {
  beforeEach(() => { render(<BotonCorreoPago id="m1" avisado={false} alTerminar={fin} />) })
  it('sale: un pedido sin marca (el mismo que el automático)', async () => {
    contesta('salio')
    await tocar('Enviar comprobante')
    expect(marcas()).toEqual([{}])
  })
  it('contestan el rechazo guardado: el mismo toque prueba con marca nueva y sale', async () => {
    contesta('rechazado', 'salio')
    await tocar('Enviar comprobante')
    expect(marcas()).toEqual([{}, { intento: UUID }])
    expect(screen.queryByRole('status')).toBeNull()
  })
  it('rechazado las dos veces: lo dice, y el próximo toque vuelve a probar con otra marca', async () => {
    contesta('rechazado', 'rechazado', 'rechazado', 'salio')
    await tocar('Enviar comprobante')
    expect(screen.getByRole('status').textContent).toMatch(/fue rechazado: no salió/)
    await tocar('Enviar comprobante')
    expect(marcas()[3].intento).not.toBe(marcas()[1].intento)
  })
  it('duda: repite el mismo pedido y nunca abre uno nuevo', async () => {
    contesta('duda', 'rechazado', 'salio')
    await tocar('Enviar comprobante'); await tocar('Enviar comprobante'); await tocar('Enviar comprobante')
    expect(marcas()).toEqual([{}, {}, {}])
  })
  it('fallo: también avisa', async () => {
    contesta('fallo')
    await tocar('Enviar comprobante')
    expect(screen.getByRole('status').textContent).toMatch(/No salió/)
  })
})

describe('el pago queda avisado después de una falla (la función selló y se cortó la respuesta)', () => {
  it('el aviso viejo se borra, y «Reenviar» arranca de cero: marca propia y un rechazo se dice como rechazo', async () => {
    const { rerender } = render(<BotonCorreoPago id="m1" avisado={false} alTerminar={fin} />)
    contesta('duda', 'rechazado')
    await tocar('Enviar comprobante')
    expect(screen.getByRole('status').textContent).toMatch(/No pudimos confirmar/)
    rerender(<BotonCorreoPago id="m1" avisado alTerminar={fin} />)
    expect(screen.queryByRole('status')).toBeNull()
    await tocar('Reenviar')
    expect(marcas()).toEqual([{}, { reenvio: UUID }])
    expect(screen.getByRole('status').textContent).toMatch(/fue rechazado: no salió/)
  })
})
it('ningún aviso promete que no llega repetido', async () => {
  render(<BotonCorreoPago id="m1" avisado={false} alTerminar={fin} />)
  for (const r of ['duda', 'fallo'] as const) {
    contesta(r)
    await tocar('Enviar comprobante')
    expect(screen.getByRole('status').textContent).not.toMatch(/dos veces|no (le )?llega|una sola vez/)
  }
})
