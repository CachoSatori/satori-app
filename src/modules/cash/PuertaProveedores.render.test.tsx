// @vitest-environment happy-dom
// Proveedores PR 5: Caja → «Proveedores» es la puerta al módulo. El cajero ve solo la puerta (D-7 a: la lista vieja muestra
// saldos); owner, contador y manager conservan la lista de siempre detrás de «Ver la lista anterior» (D-9 a: no se borra).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import PuertaProveedores, { TEXTO_PUERTA } from './PuertaProveedores'

afterEach(cleanup)
const pintar = (rol: string, ir = vi.fn()) => {
  render(<PuertaProveedores rol={rol} irAlModulo={ir}><div data-testid="lista-vieja">Pendiente de cobro</div></PuertaProveedores>)
  return ir
}

describe('Caja → Proveedores: puerta al módulo', () => {
  it('cajero: solo la puerta; la lista vieja (con saldos) no se dibuja ni se puede abrir', () => {
    const ir = pintar('cajero')
    expect(screen.getByText(TEXTO_PUERTA)).toBeTruthy()
    expect(screen.queryByTestId('lista-vieja')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Ver la lista anterior' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Abrir Proveedores →' }))
    expect(ir).toHaveBeenCalledTimes(1)
  })
  for (const rol of ['owner', 'contador', 'manager']) {
    it(`${rol}: puerta y, a un toque, la lista de siempre`, () => {
      pintar(rol)
      expect(screen.queryByTestId('lista-vieja')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Ver la lista anterior' }))
      expect(screen.getByTestId('lista-vieja')).toBeTruthy()
    })
  }
})
