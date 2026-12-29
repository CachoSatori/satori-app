// @vitest-environment happy-dom
// Seguir tocando el mismo punto: qué toques valen, cuándo vuelve a valer y qué se dice mientras.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useMismoPunto } from './useMismoPunto'

const toco = vi.fn()
let empezar: 'trasCero' | 'alConfirmar' = 'trasCero'
function Pantalla() { const m = useMismoPunto(); return <><button onClick={() => m[empezar]()}>0</button><button onClick={toco}>abajo</button>{m.espera}</> }
const aca = { clientX: 100, clientY: 700 }
const pasa = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })
const abajo = (en = aca) => fireEvent.click(screen.getByText('abajo'), en)
const dice = () => screen.getByTestId('espera-punto').textContent
beforeEach(() => { vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] }); toco.mockClear(); empezar = 'trasCero' })
afterEach(() => { cleanup(); vi.useRealTimers() })
const poner = () => { render(<Pantalla />); fireEvent.click(screen.getByText('0'), aca) }

describe('tras un 0', () => {
  it('un toque por segundo: a los 3 s del 0 vale, y mientras dice que espere', () => {
    poner(); expect(dice()).toBe('')
    for (let i = 0; i < 2; i++) { pasa(1000); abajo(); expect(toco).not.toHaveBeenCalled(); expect(dice()).toBe('Esperá un momento') }
    pasa(999); expect(dice()).toBe('Esperá un momento'); pasa(1); expect(dice()).toBe('')      // se va justo cuando vuelve a valer
    abajo(); expect(toco).toHaveBeenCalledTimes(1)
  })
  it('con una pausa vale antes del tope; en otro lado, enseguida', () => {
    poner(); pasa(300); abajo(); pasa(1499); expect(dice()).not.toBe(''); pasa(1); expect(dice()).toBe(''); abajo(); expect(toco).toHaveBeenCalledTimes(1)
    cleanup(); toco.mockClear(); poner(); pasa(300); abajo({ clientX: 100, clientY: 300 }); expect(toco).toHaveBeenCalledTimes(1)
  })
})
it('en la confirmación no hay tope: hace falta la pausa', () => {
  empezar = 'alConfirmar'; poner()
  for (let i = 0; i < 9; i++) { pasa(1000); abajo() }
  expect(toco).not.toHaveBeenCalled(); pasa(1500); abajo(); expect(toco).toHaveBeenCalledTimes(1)
})
