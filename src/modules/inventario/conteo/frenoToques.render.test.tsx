// @vitest-environment happy-dom
// El freno de toques del conteo: al montarse una pantalla también se asienta (el segundo toque del que la abrió no cuenta).
// «Recetas por revisar» lo apaga con `alAbrir: false`; el conteo no lo pasa y depende del valor por defecto.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { FRENO, useFrenoToques } from './frenoToques'

let ahora = 1000
beforeEach(() => { ahora = 1000; vi.spyOn(performance, 'now').mockImplementation(() => ahora) })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

function Pantalla({ tocado, alAbrir }: { tocado: () => void; alAbrir?: boolean }) {
  const { toques } = useFrenoToques({ revisando: false, producto: null, forma: 'lugar:uno', ...(alAbrir === undefined ? {} : { alAbrir }) })
  return <div {...toques}><button type="button" onClick={tocado}>Tocar</button></div>
}
const tocar = () => fireEvent.click(screen.getByRole('button', { name: 'Tocar' }))

it('sin decir nada (el conteo): recién abierta, el toque no entra; pasada la pausa, sí', () => {
  const tocado = vi.fn()
  render(<Pantalla tocado={tocado} />)
  ahora += 120; tocar()
  expect(tocado).not.toHaveBeenCalled()
  ahora += FRENO.asentar + FRENO.pausa; tocar()
  expect(tocado).toHaveBeenCalledTimes(1)
})

it('con alAbrir: false, el primer toque entra enseguida', () => {
  const tocado = vi.fn()
  render(<Pantalla tocado={tocado} alAbrir={false} />)
  ahora += 120; tocar()
  expect(tocado).toHaveBeenCalledTimes(1)
})
