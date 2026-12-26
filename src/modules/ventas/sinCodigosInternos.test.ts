// Los textos de Ventas hablan en palabras simples: ni decisiones («D4»), ni fases («3.4»), ni migraciones, ni campos o artículos del
// PoS por su número. En los comentarios, sí. Lee el código sin comentarios, así que cubre también lo que solo sale en un caso raro.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const DIR = 'src/modules/ventas'
const CODIGO = /\(D\d+\b|\bD\d+[:),]|\bA-0\d+\b|\bfase \d|\bmig(?:raci[oó]n)?\.? ?\d|\bla \d\.\d[a-z]?\b|«?UsuarioRegistra»?\)|\bel 677\b|artículo 677|\bRPC\b/
const sinComentarios = (s: string) => s.replace(/\/\*[^]*?\*\//g, ' ').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
/** Lo que puede llegar a la pantalla: texto entre etiquetas y cadenas, no nombres del código. */
const conCodigo = (s: string) => sinComentarios(s).split('\n').filter(l => CODIGO.test(l))

describe('sin códigos internos a la vista', () => {
  it.each(readdirSync(DIR).filter(f => /\.tsx?$/.test(f) && !/test|fixture/.test(f)))('%s', f => {
    expect(conCodigo(readFileSync(join(DIR, f), 'utf8'))).toEqual([])
  })
  it('muerde con los que había', () => {
    for (const t of ['por el turno de la caja (D4).', 'siempre (D4: el día', 'llega con la 3.4', 'Llegan con la fase 3.4', 'del PoS con la 3.1c; las', '(<code>UsuarioRegistra</code>)', 'del artículo 677 que', 'registró el 677, y']) {
      expect(conCodigo(t.replace(/<\/?code>/g, '')), t).toHaveLength(1)
      expect(conCodigo(`// ${t}`), t).toEqual([])
    }
  })
})
