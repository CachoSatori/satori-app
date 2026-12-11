/**
 * R3 — lector del recetario de cócteles (pestañas de sección: una fila por trago, hasta 8 ingredientes en ternas
 * «Cant. · Unidad · Ingrediente»). Decisión del dueño (3-dic): cuando difiere de la ficha 2027, MANDA el recetario.
 * Lógica PURA.
 */
import { buscarFila, celda, clave, texto } from './celdas'
import type { Grilla } from './tipos'

export interface IngredienteCoctel { cantidadCruda: unknown; unidadTexto: string | null; ingrediente: string }
export interface CoctelLeido { nombre: string; activo: boolean; ingredientes: IngredienteCoctel[] }

/** Lee las pestañas de sección. Las que no tienen el encabezado «ID» · «Trago» se saltan (tablero, bases, guía). */
export function leerCocteles(pestanas: Grilla[]): CoctelLeido[] {
  const out: CoctelLeido[] = []
  for (const g of pestanas) {
    const enc = buscarFila(g, 0, 'ID')
    if (enc < 0) continue
    const cab = (g[enc] ?? []).map(clave)
    const cTrago = cab.indexOf('trago'), cActivo = cab.indexOf('activo'), cCant = cab.indexOf('cant.')
    if (cTrago < 0 || cCant < 0) continue
    for (let f = enc + 1; f < g.length; f++) {
      const nombre = texto(celda(g, f, cTrago))
      if (!nombre || !texto(celda(g, f, 0))) continue
      const ingredientes: IngredienteCoctel[] = []
      for (let k = 0; k < 8; k++) {
        const c = cCant + 3 * k
        if (clave(cab[c]) !== 'cant.') break
        const ing = texto(celda(g, f, c + 2)), cant = celda(g, f, c), u = texto(celda(g, f, c + 1))
        if (!ing && (cant == null || cant === '') && !u) continue
        ingredientes.push({ cantidadCruda: cant, unidadTexto: u, ingrediente: ing ?? '' })
      }
      out.push({ nombre, activo: clave(celda(g, f, cActivo)) === 'si', ingredientes })
    }
  }
  return out
}
