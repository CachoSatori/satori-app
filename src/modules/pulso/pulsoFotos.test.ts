// Pulso · fotos de fondo: set fijo local, elegido al azar de forma ESTABLE por tarjeta + fecha; respaldo con la paleta.
import { describe, it, expect } from 'vitest'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { FOTOS, NOMBRES_FOTOS } from './fotos'
import { fondoRespaldo, FONDOS_RESPALDO, fotoEnSecuencia, indiceEnSecuencia, LUGARES_POR_DIA, posicionInicial, semillaPost } from './pulsoFotos'

describe('Pulso · fotos', () => {
  it('el set sale de la carpeta fotos/, ordenado por nombre (hoy: 3 imágenes neutras de prueba)', () => {
    const enDisco = readdirSync(join(process.cwd(), 'src/modules/pulso/fotos')).filter(f => /\.(jpe?g|webp|png|svg)$/.test(f)).sort()
    expect(FOTOS).toHaveLength(enDisco.length)
    expect(FOTOS.length).toBeGreaterThanOrEqual(1)
    expect(NOMBRES_FOTOS.map(n => n.replace('./', ''))).toEqual(enDisco)
    for (const u of FOTOS) expect(u.length).toBeGreaterThan(0)
  })
  it('baraja: dentro de una vuelta no se repite ninguna, con cualquier cantidad de fotos', () => {
    for (const n of [1, 2, 3, 7, 20, 21, 57, 200]) {
      for (let v = 0; v < 6; v++) {
        const vuelta = Array.from({ length: n }, (_, i) => indiceEnSecuencia(n, v * n + i))
        expect(new Set(vuelta).size).toBe(n)
      }
    }
  })
  it('baraja: en el borde entre vueltas no se repite la foto (la vuelta nueva no empieza con la última usada)', () => {
    for (const n of [2, 3, 5, 20, 21, 57]) {
      for (let v = 1; v < 40; v++) {
        expect(indiceEnSecuencia(n, v * n)).not.toBe(indiceEnSecuencia(n, v * n - 1))
      }
    }
    // Y en general, nunca dos iguales seguidas en una secuencia larga.
    for (let k = 1; k < 2000; k++) expect(indiceEnSecuencia(20, k)).not.toBe(indiceEnSecuencia(20, k - 1))
  })
  it('baraja: es una mezcla (no el orden del nombre) y cada vuelta mezcla distinto', () => {
    const v0 = Array.from({ length: 20 }, (_, i) => indiceEnSecuencia(20, i))
    const v1 = Array.from({ length: 20 }, (_, i) => indiceEnSecuencia(20, 20 + i))
    expect(v0).not.toEqual(Array.from({ length: 20 }, (_, i) => i))
    expect(v1).not.toEqual(v0)
    const set = Array.from({ length: 20 }, (_, i) => `f${String(i).padStart(2, '0')}.jpg`)
    const fotos = Array.from({ length: 20 }, (_, k) => fotoEnSecuencia(set, k))
    expect(fotos).not.toEqual(set)
    expect([...fotos].sort()).toEqual(set)
  })
  it('estable: la misma posición da la misma foto; la posición inicial sale de la fecha', () => {
    const set = Array.from({ length: 20 }, (_, i) => `f${i}.jpg`)
    expect(fotoEnSecuencia(set, 37)).toBe(fotoEnSecuencia([...set], 37))
    expect(posicionInicial('2026-11-27')).toBe(posicionInicial('2026-11-27'))
    expect(posicionInicial('2026-11-28') - posicionInicial('2026-11-27')).toBe(LUGARES_POR_DIA)
    expect(fotoEnSecuencia([], 3)).toBeNull()
  })
  it('sin fotos: null (la pantalla usa el fondo de respaldo de la paleta, también estable)', () => {
    const f = fondoRespaldo(semillaPost('2026-11-27', 'G1'))
    expect(FONDOS_RESPALDO).toContain(f)
    expect(fondoRespaldo(semillaPost('2026-11-27', 'G1'))).toBe(f)
    expect(FONDOS_RESPALDO).not.toContain('var(--c-laca)')
  })
})
