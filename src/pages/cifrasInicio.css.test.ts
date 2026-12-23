// 23-dic: en el iPhone los montos del Inicio salían «₡…». Con `align-items: baseline`, Safari no vuelve a medir la columna `auto`
// cuando el monto reemplaza al «…» de la carga. happy-dom no mide: esta guarda mira la regla; las medidas (WebKit y Chrome) están en el PR.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'

it('en el teléfono, la fila de cada cifra no se alinea por la línea de base', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8')
  const fila = css.match(/\.inicio-cifra \{[^}]*display: grid[^}]*\}/)?.[0] ?? ''
  expect(fila).toMatch(/grid-template-columns: 1fr auto/)
  expect(fila).toMatch(/align-items: start/)
})
