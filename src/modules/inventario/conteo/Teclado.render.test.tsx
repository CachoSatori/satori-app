// @vitest-environment happy-dom
// Teclado del conteo: orden de teléfono (1-2-3 arriba, «, 0 ⌫» abajo), no de calculadora. Pedido del dueño, 14-dic.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Teclado } from './Teclado'

afterEach(cleanup)

function montar(texto = '', conFraccion = true) {
  const onTecla = vi.fn()
  render(<Teclado texto={texto} fraccion={null} conFraccion={conFraccion} unidad="botellas" onTecla={onTecla} onFraccion={vi.fn()}
    onNoHay={vi.fn()} onListo={vi.fn()} onVaciar={vi.fn()} />)
  return { onTecla }
}

describe('Teclado del conteo', () => {
  it('las teclas salen en filas de teléfono: 1 2 3 / 4 5 6 / 7 8 9 / , 0 ⌫', () => {
    montar()
    const teclas = [...screen.getByTestId('teclado').querySelectorAll('.cnt-teclas > button')].map(b => b.textContent)
    const filas = [0, 3, 6, 9].map(i => teclas.slice(i, i + 3).join(' '))
    expect(filas).toEqual(['1 2 3', '4 5 6', '7 8 9', ', 0 ⌫'])
  })

  it('cada tecla avisa cuál es', async () => {
    const { onTecla } = montar('1')
    await userEvent.click(screen.getByRole('button', { name: '7' }))
    expect(onTecla).toHaveBeenLastCalledWith('7')
    await userEvent.click(screen.getByRole('button', { name: 'borrar' }))
    expect(onTecla).toHaveBeenLastCalledWith('borrar')
  })

  it('lo demás queda igual: fracciones y acciones', () => {
    montar()
    for (const n of ['No hay (0)', 'Dejar vacío', 'Listo ›']) expect(screen.getByRole('button', { name: n })).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Botella abierta' }).querySelectorAll('button')).toHaveLength(3)
  })

  it('sin fracciones (peso): no está «Botella abierta»; la fila sigue ocupando su lugar y lo demás no cambia', () => {
    montar('', false)
    expect(screen.queryByRole('group', { name: 'Botella abierta' })).toBeNull()
    for (const f of ['¼', '½', '¾']) expect(screen.queryByRole('button', { name: f })).toBeNull()
    expect(screen.getByTestId('sin-fracciones').className).toBe('cnt-fila-fracciones')
    for (const n of ['coma', 'No hay (0)', 'Dejar vacío', 'Listo ›']) expect(screen.getByRole('button', { name: n })).toBeTruthy()
  })
})
