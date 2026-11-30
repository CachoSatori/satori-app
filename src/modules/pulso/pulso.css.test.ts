// Pulso · el formato estilo Reels vive en el CSS (decisión del dueño del 29-nov, reemplaza D2). Esta prueba cuida que
// el feed siga siendo VERTICAL, una tarjeta por pantalla, y que respete las zonas seguras del teléfono.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = readFileSync(join(process.cwd(), 'src/modules/pulso/pulso.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const regla = (sel: string): string => {
  const m = css.match(new RegExp(`(^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`))
  return m ? m[2] : ''
}

describe('Pulso · CSS del feed vertical', () => {
  it('la pista se desplaza en vertical con scroll-snap obligatorio; nunca de costado', () => {
    expect(regla('.pulso-pista')).toMatch(/scroll-snap-type:\s*y mandatory/)
    expect(regla('.pulso-pista')).toMatch(/overflow-y:\s*auto/)
    expect(css).not.toMatch(/scroll-snap-type:\s*x/)
  })
  it('cada tarjeta mide el alto del visor y se detiene en cada una', () => {
    const t = regla('.pulso-tarjeta, .pulso-fin')
    expect(t).toMatch(/height:\s*100%/)
    expect(t).toMatch(/scroll-snap-align:\s*start/)
    expect(t).toMatch(/scroll-snap-stop:\s*always/)
  })
  it('zonas seguras: el alto descuenta la barra de la app y el borde inferior del teléfono; arriba, el notch', () => {
    const p = regla('.est.pulso')
    expect(p).toMatch(/--pulso-alto:\s*calc\(100vh - var\(--shell-barra-alto\) - env\(safe-area-inset-bottom/)
    expect(p).toMatch(/env\(safe-area-inset-top/)
    expect(css).toMatch(/100dvh - var\(--shell-barra-alto\) - env\(safe-area-inset-bottom/)
  })
  it('sin cortes: el cuerpo de la tarjeta se desplaza adentro y la cifra baja de 56 a 36 px sin truncar', () => {
    expect(regla('.pulso-cuerpo')).toMatch(/overflow-y:\s*auto/)
    expect(regla('.pulso-cifra')).toMatch(/clamp\(36px, 14vw, 56px\)/)
    expect(regla('.pulso-cifra')).toMatch(/overflow-wrap:\s*anywhere/)
    expect(css).not.toMatch(/text-overflow:\s*ellipsis/)
  })
  it('botones de navegación de 48 px y movimiento reducido sin desplazamiento suave', () => {
    expect(regla('.pulso-flecha')).toMatch(/width:\s*48px;\s*height:\s*48px/)
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*\.pulso-pista\s*\{\s*scroll-behavior:\s*auto/)
  })
})
