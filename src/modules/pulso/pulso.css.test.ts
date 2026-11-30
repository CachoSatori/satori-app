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
  it('imagen cuadrada con la foto cubriendo y la tarjeta encima, sobre un panel crema y un velo', () => {
    expect(regla('.pulso-post-imagen')).toMatch(/aspect-ratio:\s*1 \/ 1/)
    expect(regla('.pulso-post-imagen')).toMatch(/background-size:\s*cover/)
    expect(regla('.pulso-post-imagen::before')).toMatch(/linear-gradient/)
    expect(regla('.pulso-post-info')).toMatch(/background:\s*rgba\(250, 248, 244, 0\.9\d\)/)
  })
  it('feed con la página: sin scroll-snap', () => {
    expect(css).not.toMatch(/scroll-snap-type/)
  })
  it('zonas seguras arriba (cabecera fija) y abajo', () => {
    expect(regla('.pulso-cab')).toMatch(/position:\s*sticky/)
    expect(regla('.pulso-cab')).toMatch(/env\(safe-area-inset-top/)
    expect(regla('.est.pulso')).toMatch(/env\(safe-area-inset-bottom/)
  })
  it('sin cortes: la cifra baja de 48 a 32 px y parte la palabra antes que truncar', () => {
    expect(regla('.pulso-cifra')).toMatch(/clamp\(32px, 11vw, 48px\)/)
    expect(regla('.pulso-cifra')).toMatch(/overflow-wrap:\s*anywhere/)
    expect(css).not.toMatch(/text-overflow:\s*ellipsis/)
  })
  it('acciones chicas a la vista con 44 px de área táctil', () => {
    expect(regla('.pulso-accion')).toMatch(/min-height:\s*44px;\s*min-width:\s*44px/)
  })
})
