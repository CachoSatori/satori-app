// Gestos y lecturas sobre la pantalla del turno, para las pruebas que montan TipsModule con servidorTurno.testutil.ts.
import { act, fireEvent, within } from '@testing-library/react'

export type Pantalla = ReturnType<typeof within>
/** Los cuadros de una persona: [horas, electrónico ₡, electrónico $]. */
export const cuadros = (p: Pantalla, nombre: string) =>
  [...(p.getByText(nombre).closest('.tips-emp-row') as HTMLElement).querySelectorAll('input[type="number"]')] as HTMLInputElement[]
/** Los cuadros del pozo: [efectivo ₡, efectivo $, barra efectivo, barra electrónico]. */
export const cuadrosPozo = (p: Pantalla) => (p.getAllByRole('spinbutton') as HTMLInputElement[]).filter(i => i.classList.contains('tips-money-input'))
export const escribir = (el: HTMLElement, value: string, salir = true) => { fireEvent.change(el, { target: { value } }); if (salir) fireEvent.blur(el) }
export const cerrar = (p: Pantalla) => p.findByRole('button', { name: /Cerrar turno y guardar payouts/ }) as Promise<HTMLButtonElement>
export const casilla = (p: Pantalla, n: RegExp) => p.getByRole('checkbox', { name: n }) as HTMLInputElement
export const tocar = (donde: HTMLElement, name: RegExp) => fireEvent.click(within(donde).getByRole('button', { name }))
export const quieto = (ms = 60) => act(async () => { await new Promise(r => setTimeout(r, ms)) })
export const conSenal = (si: boolean) => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => si })
export const vuelveLaSenal = () => act(async () => { conSenal(true); window.dispatchEvent(new Event('online')); await new Promise(r => setTimeout(r, 60)) })
export const CAIDA = { message: 'TypeError: Failed to fetch', status: 0 }
