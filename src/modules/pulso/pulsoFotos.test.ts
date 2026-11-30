// Pulso · fotos de fondo: set fijo local, elegido al azar de forma ESTABLE por tarjeta + fecha; respaldo con la paleta.
import { describe, it, expect } from 'vitest'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { FOTOS, NOMBRES_FOTOS } from './fotos'
import { elegirFoto, fondoRespaldo, FONDOS_RESPALDO, hashTexto, semillaPost } from './pulsoFotos'

describe('Pulso · fotos', () => {
  it('el set sale de la carpeta fotos/, ordenado por nombre (hoy: 3 imágenes neutras de prueba)', () => {
    const enDisco = readdirSync(join(process.cwd(), 'src/modules/pulso/fotos')).filter(f => /\.(jpe?g|webp|png|svg)$/.test(f)).sort()
    expect(FOTOS).toHaveLength(enDisco.length)
    expect(FOTOS.length).toBeGreaterThanOrEqual(1)
    expect(NOMBRES_FOTOS.map(n => n.replace('./', ''))).toEqual(enDisco)
    for (const u of FOTOS) expect(u.length).toBeGreaterThan(0)
  })
  it('misma tarjeta y misma fecha → misma foto (al volver a abrir no cambia)', () => {
    const set = ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg', 'e.jpg']
    expect(elegirFoto(set, semillaPost('2026-11-27', 'G1'))).toBe(elegirFoto([...set], semillaPost('2026-11-27', 'G1')))
    expect(hashTexto('2026-11-27|G1')).toBe(hashTexto('2026-11-27|G1'))
  })
  it('reparte: en un día de 12 tarjetas con 28 fotos, casi todas distintas; y cambia de un día a otro', () => {
    const set = Array.from({ length: 28 }, (_, i) => `f${i}.jpg`)
    const ids = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'G10', 'G13', 'G12']
    const hoy = ids.map(id => elegirFoto(set, semillaPost('2026-11-27', id)))
    expect(new Set(hoy).size).toBeGreaterThanOrEqual(8)
    const ayer = ids.map(id => elegirFoto(set, semillaPost('2026-11-26', id)))
    expect(ayer).not.toEqual(hoy)
  })
  it('sin fotos: null (la pantalla usa el fondo de respaldo de la paleta, también estable)', () => {
    expect(elegirFoto([], 'x')).toBeNull()
    const f = fondoRespaldo(semillaPost('2026-11-27', 'G1'))
    expect(FONDOS_RESPALDO).toContain(f)
    expect(fondoRespaldo(semillaPost('2026-11-27', 'G1'))).toBe(f)
    expect(FONDOS_RESPALDO).not.toContain('var(--c-laca)')
  })
})
