// 22-dic: en el teléfono, el encabezado del Inicio bajaba la ✕ (salir) a otro renglón. happy-dom no mide, así que esta guarda
// mira las reglas que lo sostienen; las medidas reales (Chrome, 320 a 1280 px, seis roles) están en el PR.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'

const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8')
const regla = (texto: string, sel: string) => { const i = texto.indexOf(`${sel} {`); return i < 0 ? '' : texto.slice(i, texto.indexOf('}', i)) }

it('en el teléfono los dos botones quedan en la misma fila y lo que cede es el nombre', () => {
  const movil = css.slice(css.indexOf('@media (max-width: 480px) {', css.indexOf('.btn-cuenta:hover')))
  const usuario = regla(movil, '.header-user')
  expect(usuario).toMatch(/grid-template-columns: minmax\(0, 1fr\) auto auto/)
  expect(usuario).toMatch(/min-width: 0/)
  expect(usuario).not.toMatch(/flex-wrap/)
  expect(regla(movil, '.header-user > .btn-signout')).toMatch(/grid-row: 1 \/ span 2/)
  const nombre = regla(css, '\n.user-name')
  for (const r of [/white-space: nowrap/, /text-overflow: ellipsis/, /overflow: hidden/]) expect(nombre).toMatch(r)
})
