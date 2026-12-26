// Para las pruebas: manejar el filtro de período como lo haría una persona (no se importa desde la app).
import { fireEvent, screen, within } from '@testing-library/react'

const barra = () => screen.getByRole('group', { name: 'Período y comparación' })
/** El botón de período que está puesto a la vista («Más» toma el nombre del suyo: «Temporada»). */
export const periodoPuesto = () => within(barra()).queryAllByRole('button', { pressed: true }).map(b => b.textContent!.replace(' ▾', ''))
export const cajon = () => within(screen.getByRole('dialog', { name: 'Período' }))
/** Abre el cajón desde el renglón de fechas. */
export function abrirCajon() {
  fireEvent.click(within(barra()).getByRole('button', { name: /cambiar$/ }))
  return cajon()
}
export const cerrarCajon = () => fireEvent.click(cajon().getByRole('button', { name: 'Listo' }))
export const opcionesDePeriodo = () => within(cajon().getByRole('group', { name: 'Tipo de período' })).getAllByRole('button').map(b => b.textContent)
const opciones = () => within(cajon().getByRole('group', { name: 'Comparar con' })).getAllByRole('button')
const nombre = (b: HTMLElement) => b.querySelector('span')!.firstChild!.textContent!.trim()
export const opcionesDeComparar = () => opciones().map(nombre)
export const comparacionPuesta = () => opciones().filter(b => b.getAttribute('aria-pressed') === 'true').map(nombre)
/** Elige contra qué comparar y cierra el cajón. */
export function compararCon(que: string) {
  abrirCajon()
  fireEvent.click(opciones().find(b => nombre(b) === que)!)
  cerrarCajon()
}
