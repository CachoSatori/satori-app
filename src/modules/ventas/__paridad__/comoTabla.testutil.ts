// Para `cifrasEnPantalla.render.test.tsx`: el rediseño parte una tabla en grupos de columnas (compu) o la muestra como lista y
// fichas (celular). Acá se vuelve a armar LA MISMA tabla de antes con los pedazos que se ven en pantalla, y la lee el lector de
// siempre: cada valor queda con la fila y el rótulo que tiene EN PANTALLA. No conoce ningún valor ni traduce ningún rótulo; si
// un pedazo falta, se repite distinto o cambia de rótulo, la comparación contra la foto lo dice.
import { expect } from 'vitest'
import { leerPantalla, type Pantalla } from './loQueSeLee.testutil'

type Tabla = Pantalla['tablas'][number]

/** Los grupos de columnas de una tabla, juntos: lo que se repite en todos (puesto, nombre) tiene que ser igual, y va una vez. */
export function unirGrupos(grupos: Pantalla[], fijas: number): Pantalla {
  const tablas = grupos.map(g => { expect(g.tablas).toHaveLength(1); return g.tablas[0] })
  const [una] = tablas
  const filas = new Map<string, string[]>()
  tablas.forEach((t, k) => {
    expect(t.nombre).toBe(una.nombre)
    expect(t.columnas.slice(0, fijas)).toEqual(una.columnas.slice(0, fijas))
    for (const f of t.filas) {
      // [nombre de la fila, una celda por columna]. La fila de totales une las fijas en una sola celda (colspan).
      const propias = f.length - 1 === t.columnas.length ? fijas : 1
      const antes = filas.get(f[0])
      if (antes) { expect(f.slice(0, propias + 1), f[0]).toEqual(antes.slice(0, propias + 1)); antes.push(...f.slice(propias + 1)) }
      else { expect(k, `la fila ${f[0]} no está en el primer grupo`).toBe(0); filas.set(f[0], [...f]) }
    }
  })
  const lineas: Pantalla['lineas'] = {}
  for (const g of grupos) for (const [k, v] of Object.entries(g.lineas)) (lineas[k] ??= []).push(...v)
  return { lineas, tablas: [{ nombre: una.nombre, columnas: [...una.columnas.slice(0, fijas), ...tablas.flatMap(t => t.columnas.slice(fijas))], filas: [...filas.values()] }] }
}

export interface FilaArmada { celdas: (Node[] | null)[]; colspanPrimera?: number }
/** Una tabla de verdad con copias de lo que está en pantalla, leída por el lector de siempre. */
export function leerComoTabla(nombre: string, columnas: string[], filas: FilaArmada[]): Pantalla {
  const t = document.createElement('table')
  t.setAttribute('aria-label', nombre)
  const cabeza = t.createTHead().insertRow()
  for (const c of columnas) { const th = document.createElement('th'); th.textContent = c; cabeza.append(th) }
  const cuerpo = t.createTBody()
  for (const f of filas) {
    const tr = cuerpo.insertRow()
    f.celdas.forEach((nodos, i) => {
      const td = tr.insertCell()
      if (i === 0 && f.colspanPrimera) td.colSpan = f.colspanPrimera
      for (const n of nodos ?? []) td.append(n.cloneNode(true))
    })
  }
  const caja = document.createElement('div')
  caja.append(t)
  return leerPantalla(caja, 'style')
}

export function juntar(...ps: Pantalla[]): Pantalla {
  const lineas: Pantalla['lineas'] = {}
  const tablas: Tabla[] = []
  for (const p of ps) {
    for (const [k, v] of Object.entries(p.lineas)) lineas[k] = [...(lineas[k] ?? []), ...v].sort()
    tablas.push(...p.tablas)
  }
  return { lineas, tablas }
}
