// Con letra grande en un teléfono de 360 px, la barra de abajo tapaba «Confirmar». El botón queda pegado arriba de ella.
// (La prueba de verdad es en el navegador; esto cuida que nadie saque la regla o la clase.)
import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

it('«Confirmar» queda pegado arriba de la barra del teléfono, en las dos confirmaciones', () => {
  const css = readFileSync(join(__dirname, 'escanear.css'), 'utf8')
  expect(css).toMatch(/\.club-confirma-pie \{ position: sticky;/)
  expect(css).toMatch(/max-width: 1023px\) \{\s*\.shell-contenido \.club-confirma-pie \{ bottom: calc\(var\(--shell-barra-alto\)/)
  expect(css).toMatch(/\.club-confirma-texto \{ white-space: nowrap;[^}]*font-size: min\(1em, 7\.8cqw\)/)
  expect(readFileSync(join(__dirname, 'ConfirmarRegistro.tsx'), 'utf8').match(/className="club-confirma-pie"><BotonConfirmar/g)).toHaveLength(2)
})
