/**
 * R3 — lector de UNA ficha técnica 2027 (un archivo de Drive, pestaña «Ficha»). Lógica PURA sobre la grilla.
 *
 * La ficha no tiene celdas fijas entre tipos (plato, combo, sub-receta, base y trago corren el bloque de montaje una
 * fila): todo se ubica por su ETIQUETA. Columnas: A etiqueta, B valor; ingredientes B texto · C unidad · D cantidad ·
 * J insumo del catálogo; control en P/Q; rinde en J/N. Los costos (J–N de costeo, precio) NO se leen (§8.3: el costo
 * sale de las facturas).
 */
import { buscarFila, buscarFilaPrefijo, celda, clave, texto, cantidad } from './celdas'
import type { Grilla } from './tipos'

const A = 0, B = 1, C = 2, D = 3, J = 9, N = 13, P = 15, Q = 16

export interface LineaLeida {
  orden: number
  texto: string
  unidadTexto: string | null
  cantidadCruda: unknown
  catalogo: string | null
}

export interface FichaLeida {
  titulo: string | null
  nombre: string | null
  area: string | null          // «Cocina» | «Barra»
  tipo: string | null          // «Plato» | «Combo» | «Sub-receta» | «Base» | «Trago»
  estacion: string | null
  categoria: string | null
  alergenosRevisados: string | null
  estado: string | null
  porcion: string | null
  rindeCantidadCruda: unknown
  rindeUnidadTexto: string | null
  lineas: LineaLeida[]
  pasos: { texto: string; minutos: unknown }[]
  pcc: string[]
  notas: string | null
  presentacion: string | null
  decoracion: string | null
  /** Texto de las casillas de alérgenos («☑ Soya ☐ Leche …»), tal cual. */
  alergenosTexto: string | null
}

function valorDe(g: Grilla, etiquetas: string[]): string | null {
  for (const e of etiquetas) {
    const f = buscarFila(g, A, e)
    if (f >= 0) return texto(celda(g, f, B))
  }
  return null
}

function control(g: Grilla, etiqueta: string): string | null {
  const f = buscarFila(g, P, etiqueta)
  return f >= 0 ? texto(celda(g, f, Q)) : null
}

/** Lee la grilla de una ficha. No decide nada: eso lo hace `armarLote`. */
export function leerFicha(g: Grilla): FichaLeida {
  const encab = buscarFila(g, A, 'Nº')
  const proc = buscarFila(g, A, 'PROCEDIMIENTO')
  const lineas: LineaLeida[] = []
  if (encab >= 0) {
    const fin = proc > encab ? proc : g.length
    for (let f = encab + 1; f < fin; f++) {
      const t = texto(celda(g, f, B)), cat = texto(celda(g, f, J))
      const u = texto(celda(g, f, C)), cant = celda(g, f, D)
      if (t == null && cat == null && u == null && (cant == null || cant === '')) continue
      if (clave(celda(g, f, J)).startsWith('costo total') || clave(celda(g, f, J)).startsWith('lineas sin precio')) {
        if (t == null) continue
      }
      lineas.push({ orden: lineas.length, texto: t ?? '', unidadTexto: u, cantidadCruda: cant, catalogo: cat })
    }
  }

  const pasos: { texto: string; minutos: unknown }[] = []
  const encPasos = proc >= 0 ? buscarFila(g, A, 'Paso', proc) : -1
  const montaje = buscarFilaPrefijo(g, A, 'MONTAJE')
  if (encPasos >= 0) {
    const fin = montaje > encPasos ? montaje : g.length
    for (let f = encPasos + 1; f < fin; f++) {
      const t = texto(celda(g, f, B))
      if (t) pasos.push({ texto: t, minutos: celda(g, f, D) })
    }
  }

  const pcc: string[] = []
  const fPcc = buscarFila(g, A, 'Puntos Críticos de Control')
  const fNotas = buscarFila(g, A, 'Notas / Técnica clave')
  if (fPcc >= 0) {
    const fin = fNotas > fPcc ? fNotas : g.length
    for (let f = fPcc + 1; f < fin; f++) {
      const t = texto(celda(g, f, A))?.replace(/^[•·\-\s]+/, '').trim()
      if (t && !t.startsWith('—')) pcc.push(t)
    }
  }
  let notas: string | null = null
  if (fNotas >= 0) {
    const partes: string[] = []
    for (let f = fNotas + 1; f < g.length; f++) { const t = texto(celda(g, f, A)); if (t) partes.push(t) }
    notas = partes.length ? partes.join('\n') : null
  }

  // Alérgenos: la celda a la derecha de «Alérgenos» o la de abajo (según el tipo de ficha), la que tenga casillas.
  let alergenosTexto: string | null = null
  for (let f = 0; f < g.length && alergenosTexto == null; f++) {
    for (let c = 0; c < (g[f]?.length ?? 0); c++) {
      if (clave(celda(g, f, c)) !== 'alergenos') continue
      for (const v of [celda(g, f, c + 1), celda(g, f + 1, c)]) {
        const t = texto(v)
        if (t && /[☐☑☒✓✔]/.test(t)) { alergenosTexto = t; break }
      }
      if (alergenosTexto) break
    }
  }

  const fRinde = buscarFilaPrefijo(g, J, 'Rinde')
  const fRindeU = buscarFilaPrefijo(g, J, 'Unidad del rinde')

  return {
    titulo: texto(celda(g, 0, A)),
    nombre: valorDe(g, ['Nombre de receta']),
    area: control(g, 'Área'),
    tipo: control(g, 'Tipo'),
    estacion: valorDe(g, ['Estación/Sección']),
    categoria: valorDe(g, ['Categoría']),
    alergenosRevisados: control(g, 'Alérgenos revisados'),
    estado: control(g, 'Estado'),
    porcion: valorDe(g, ['Tamaño porción (g/ml/u)']),
    rindeCantidadCruda: fRinde >= 0 ? celda(g, fRinde, N) : null,
    rindeUnidadTexto: fRindeU >= 0 ? texto(celda(g, fRindeU, N)) : null,
    lineas,
    pasos,
    pcc,
    notas,
    presentacion: valorDe(g, ['Vajilla / Montaje', 'Vaso / Montaje', 'Envase']),
    decoracion: valorDe(g, ['Garnish']),
    alergenosTexto,
  }
}

/** Cantidad del rinde (número > 0) o null. */
export const rindeCantidad = (f: FichaLeida): number | null => cantidad(f.rindeCantidadCruda)
