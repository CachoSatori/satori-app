// @vitest-environment happy-dom
// Teclado del conteo: orden de teléfono (1-2-3 arriba, «, 0 ⌫» abajo), no de calculadora. Pedido del dueño, 14-dic.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Teclado } from './Teclado'

afterEach(cleanup)

function montar(texto = '') {
  const onTexto = vi.fn()
  render(<Teclado texto={texto} fraccion={null} unidad="botellas" onTexto={onTexto} onFraccion={vi.fn()}
    onNoHay={vi.fn()} onListo={vi.fn()} onVaciar={vi.fn()} />)
  return { onTexto }
}

describe('Teclado del conteo', () => {
  it('las teclas salen en filas de teléfono: 1 2 3 / 4 5 6 / 7 8 9 / , 0 ⌫', () => {
    montar()
    const teclas = [...screen.getByTestId('teclado').querySelectorAll('.cnt-teclas > button')].map(b => b.textContent)
    const filas = [0, 3, 6, 9].map(i => teclas.slice(i, i + 3).join(' '))
    expect(filas).toEqual(['1 2 3', '4 5 6', '7 8 9', ', 0 ⌫'])
  })

  it('cada tecla sigue escribiendo su número (sin cambio de lógica)', async () => {
    const { onTexto } = montar('1')
    await userEvent.click(screen.getByRole('button', { name: '7' }))
    expect(onTexto).toHaveBeenLastCalledWith('17')
    await userEvent.click(screen.getByRole('button', { name: 'borrar' }))
    expect(onTexto).toHaveBeenLastCalledWith('')
  })

  it('lo demás queda igual: fracciones y acciones', () => {
    montar()
    for (const n of ['No hay (0)', 'Dejar vacío', 'Listo ›']) expect(screen.getByRole('button', { name: n })).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Botella abierta' }).querySelectorAll('button')).toHaveLength(3)
  })
})
