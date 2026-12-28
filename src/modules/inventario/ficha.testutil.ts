// Apoyo de las pruebas de la ficha del producto: las lecturas de shared/api/fichaProducto.ts en falso y abrir una sección.
import { fireEvent } from '@testing-library/react'

const vacio = { compras: { compras: [], cortada: false, aConfirmar: 0, habia: false }, conteo: { hay: null, pendiente: null, periodo: null, sinPeriodo: 'Todavía no se contó.' } }
export const lecturasFalsas = () => ({
  leerCompras: async () => ({ ok: true, data: vacio.compras }), leerLugares: async () => ({ ok: true, data: [] }), leerSeCuenta: async () => ({ ok: true, data: true }),
  leerConteo: async () => ({ ok: true, data: vacio.conteo }), leerContados: async () => ({ ok: true, data: [] }),
  leerUsos: async () => ({ ok: true, data: { ingredientes: [], recetas: [] } }),
})
export const seccion = (clave: string) => document.querySelector(`[data-seccion="${clave}"]`) as HTMLElement
export const encabezado = (clave: string) => seccion(clave).querySelector('button') as HTMLButtonElement
/** Abre la sección si está cerrada. */
export function abrirSeccion(clave: string): HTMLElement {
  if (encabezado(clave).getAttribute('aria-expanded') === 'false') fireEvent.click(encabezado(clave))
  return seccion(clave)
}
