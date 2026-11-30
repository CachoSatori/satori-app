// Pulso v2 · el formato de post estilo Instagram vive en el CSS (decisión del dueño del 30-nov): imagen cuadrada con la
// tarjeta encima (legible sobre cualquier foto), feed que se desplaza con la página (sin snap), zonas seguras.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = readFileSync(join(process.cwd(), 'src/modules/pulso/pulso.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const regla = (sel: string): string => {
  const m = css.match(new RegExp(`(^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`))
  return m ? m[2] : ''
}

describe('Pulso · CSS del post', () => {
  it('imagen 4:5 a todo el ancho; la foto llena sin deformarse y encuadra el plato (abajo-centro)', () => {
    expect(regla('.pulso-post-imagen')).toMatch(/aspect-ratio:\s*4 \/ 5/)
    expect(regla('.pulso-post-imagen')).toMatch(/width:\s*100%/)
    expect(regla('.pulso-post-foto')).toMatch(/object-fit:\s*cover/)
    expect(regla('.pulso-post-foto')).toMatch(/object-position:\s*50% 65%/)
    expect(regla('.pulso-post-foto')).toMatch(/width:\s*100%; height:\s*100%/)
  })
  it('la foto va sin filtros: nada de filter, opacity ni mezcla sobre la imagen', () => {
    for (const sel of ['.pulso-post-imagen', '.pulso-post-foto', '.pulso-velo']) {
      expect(regla(sel)).not.toMatch(/filter|opacity|mix-blend|backdrop/)
    }
    expect(css).not.toMatch(/filter\s*:|mix-blend-mode/)
  })
  it('velo corto solo detrás del texto: nada desde el 42 % del alto (no toca el plato), y no más de 0,6', () => {
    const velo = regla('.pulso-velo')
    const stops = [...velo.matchAll(/rgba\(0, 0, 0, ([\d.]+)\) (\d+)%/g)].map(m => [Number(m[1]), Number(m[2])])
    expect(stops.length).toBeGreaterThanOrEqual(3)
    expect(Math.max(...stops.map(s => s[0]))).toBeLessThanOrEqual(0.6)
    const ultimo = stops[stops.length - 1]
    expect(ultimo[0]).toBe(0)
    expect(ultimo[1]).toBeLessThanOrEqual(42)
  })
  it('sin recuadro blanco: texto blanco con sombra fuerte (halo) y la cifra en negrita', () => {
    const info = regla('.pulso-post-info')
    expect(info).not.toMatch(/background/)
    expect(info).not.toMatch(/border-radius/)
    expect(info).toMatch(/color:\s*#fff/)
    expect((info.match(/rgba\(0, 0, 0, 0\.\d+\)/g) ?? []).length).toBeGreaterThanOrEqual(3)
    expect(info).toMatch(/top:\s*0/)
    expect(regla('.pulso-cifra')).toMatch(/font:\s*700/)
  })
  it('el cambio en blanco (la flecha y la palabra dicen el sentido; el color solo acompaña)', () => {
    expect(regla('.pulso-cambio')).toMatch(/color:\s*#fff/)
    // Le gana a `.est [data-tono]` de estandar.css (0,2,0), que lo pintaba musgo o laca sobre la foto.
    expect(regla('.pulso-post-info .pulso-cambio[data-tono]')).toMatch(/color:\s*#fff/)
  })
  it('feed con la página: sin scroll-snap', () => {
    expect(css).not.toMatch(/scroll-snap-type/)
  })
  it('zonas seguras arriba (cabecera fija) y abajo', () => {
    expect(regla('.pulso-cab')).toMatch(/position:\s*sticky/)
    expect(regla('.pulso-cab')).toMatch(/env\(safe-area-inset-top/)
    expect(regla('.est.pulso')).toMatch(/env\(safe-area-inset-bottom/)
  })
  it('sin cortes: la cifra baja de 60 a 40 px y parte la palabra antes que truncar', () => {
    expect(regla('.pulso-cifra')).toMatch(/clamp\(40px, 13vw, 60px\)/)
    expect(regla('.pulso-cifra')).toMatch(/overflow-wrap:\s*anywhere/)
    expect(css).not.toMatch(/text-overflow:\s*ellipsis/)
  })
  it('acciones chicas a la vista con 44 px de área táctil', () => {
    expect(regla('.pulso-accion')).toMatch(/min-height:\s*44px;\s*min-width:\s*44px/)
  })
})
