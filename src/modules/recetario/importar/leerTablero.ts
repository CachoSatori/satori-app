/**
 * R3 — lector del tablero único de fichas («Dashboard»): el glosario (pestañas «Insumos cocina» / «Insumos barra») y
 * el conteo de fichas (pestaña «Fichas»), para controlar que no se pierda ninguna. Lógica PURA.
 *
 * Del glosario se toma SOLO nombre y unidad base: los precios, proveedores y mermas no se importan (§8.3). Las filas
 * «EJEMPLO ·» (ficticias) y «SUB ·» (sub-recetas, no insumos) se saltan.
 */
import { buscarFila, celda, clave, texto } from './celdas'
import { normalizarUnidad, type BaseInsumo } from '../logica/unidades'
import type { Duda, Grilla, InsumoLote } from './tipos'

export interface GlosarioLeido {
  insumos: InsumoLote[]
  dudas: Duda[]
}

/** Lee una o más pestañas de insumos (encabezado «Insumo» · «Unidad base»). Un nombre repetido con otra base = duda. */
export function leerGlosario(pestanas: Grilla[]): GlosarioLeido {
  const porClave = new Map<string, InsumoLote>()
  const enConflicto = new Set<string>()
  const dudas: Duda[] = []
  for (const g of pestanas) {
    const enc = buscarFila(g, 0, 'Insumo')
    if (enc < 0) continue
    for (let f = enc + 1; f < g.length; f++) {
      const nombre = texto(celda(g, f, 0))
      if (!nombre || /^(EJEMPLO|SUB)\s*·/i.test(nombre)) continue
      const u = normalizarUnidad(texto(celda(g, f, 1)))
      const base: BaseInsumo | null = u === 'g' || u === 'ml' || u === 'ud' ? u : null
      if (!base) {
        dudas.push({ tipo: 'unidad_desconocida', detalle: `glosario: insumo sin unidad base válida (fila ${f + 1})` })
        continue
      }
      const k = clave(nombre)
      const ya = porClave.get(k)
      if (ya && ya.unidad_base !== base) {
        // El mismo insumo con dos bases: no se adivina cuál vale; las líneas que lo usan quedan dudosas.
        dudas.push({ tipo: 'glosario_base_distinta', detalle: `glosario: el mismo insumo con dos unidades base (fila ${f + 1})` })
        enConflicto.add(k)
        continue
      }
      if (!ya) porClave.set(k, { nombre, unidad_base: base })
    }
  }
  return { insumos: [...porClave.entries()].filter(([k]) => !enConflicto.has(k)).map(([, v]) => v), dudas }
}

/** Filas de la pestaña «Fichas» (encabezado «Área» … «Ficha»): cuántas fichas dice el tablero que hay. */
export function contarFichasTablero(g: Grilla): number {
  const enc = buscarFila(g, 0, 'Área')
  if (enc < 0) return 0
  let n = 0
  for (let f = enc + 1; f < g.length; f++) if (texto(celda(g, f, 0)) && texto(celda(g, f, 3))) n++
  return n
}
