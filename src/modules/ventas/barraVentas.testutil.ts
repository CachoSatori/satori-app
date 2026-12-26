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
/** Abre una sección (rediseño dic-2026) si está cerrada; espera a que la pantalla la muestre. */
export async function abrirSeccion(nombre: string) {
  const b = await screen.findByRole('button', { name: nombre })
  if (b.getAttribute('aria-expanded') === 'false') fireEvent.click(b)
}
/** «Resumen» terminó de leer: abre «Detalle por día» y devuelve su tabla. */
export async function verDetallePorDia() {
  await abrirSeccion('Detalle por día')
  return screen.findByRole('table', { name: 'Detalle por día' })
}
/** Toca una cifra y devuelve su tarjeta, con las bases y las notas a la vista. */
export function tocarCifra(id: string) {
  const c = document.querySelector<HTMLElement>(`[data-cifra="${id}"]`)!
  const b = c.querySelector('button')!
  if (b.getAttribute('aria-expanded') === 'false') fireEvent.click(b)
  return c
}
/** Abre todas las secciones de la pantalla (espera a que esté la que se nombra). */
export async function abrirSecciones(una: string) {
  await screen.findByRole('button', { name: una })
  for (const b of document.querySelectorAll<HTMLButtonElement>('.vt-seccion-cab button[aria-expanded="false"]')) fireEvent.click(b)
}
/** «Tiempos» terminó de leer: abre sus secciones y devuelve la tabla del día de semana. */
export async function verTiempos() {
  await abrirSecciones('Día de semana')
  return screen.findByRole('table', { name: 'Día de semana' })
}
/** A lo ancho que se pide (el corte de listas y tablas es 900 px). */
export const pantallaDe = (width: number) =>
  (window as unknown as { happyDOM: { setViewport: (v: object) => void } }).happyDOM.setViewport({ width, height: 844 })
