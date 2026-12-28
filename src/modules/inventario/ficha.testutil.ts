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

/** «¿Qué producto es?»: toca el producto si está entre los parecidos; si no, lo busca por `buscar`. */
export function elegirProducto(linea: string, id: string, buscar = ''): void {
  const caja = document.querySelector(`[aria-label="Producto para ${linea}"]`) as HTMLElement
  if (!caja.querySelector(`[data-producto="${id}"]`)) fireEvent.change(caja.querySelector('input') as HTMLInputElement, { target: { value: buscar } })
  fireEvent.click(caja.querySelector(`[data-producto="${id}"]`) as HTMLElement)
}
/** «Es un gasto» · «Es un producto nuevo» · «Es un producto que ya existe» en el editor de una línea. */
export const queEs = (linea: string, que: 'producto' | 'nuevo' | 'cuenta') => fireEvent.click(document.querySelector(`[data-editor="${linea}"] [data-que="${que}"]`) as HTMLElement)
