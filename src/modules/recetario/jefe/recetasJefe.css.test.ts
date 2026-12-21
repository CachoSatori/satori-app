// Recetario PR 4 · §2.8: en la tablet de la cocina todo lo que se toca mide 56 px o más (medido además en navegador).
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const css = readFileSync('src/modules/recetario/jefe/recetasJefe.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
/** Alto mínimo que le queda a un selector (la última regla sin @media que lo nombra). */
const alto = (sel: string) => {
  const reglas = [...css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(m => m[1].split(',').some(s => s.trim() === sel)).map(m => /min-height:\s*(\d+)px/.exec(m[2])?.[1]).filter(Boolean)
  return Number(reglas.at(-1) ?? 0)
}
it.each(['.rj .cnt-link', '.rj .cnt-tecla', '.rj .cnt-buscar-campo', '.rj .cnt-accion', '.rj .cnt-opcion', '.rj-pestana', '.rj-fila', '.rj-linea', '.rj summary.rj-etq'])(
  '%s mide 56 px o más', sel => { expect(alto(sel)).toBeGreaterThanOrEqual(56) })
