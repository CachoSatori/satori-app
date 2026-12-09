// (9-dic, auditoría del harness aprobada por el dueño) El tope de poda de 15 KB (`satori-estandar-pr` §10) era una regla
// escrita: esta prueba la vuelve guarda. ESTADO.md y PROMPT-CONTINUACION.md se leen en cada arranque; pasado el tope, la sesión
// de cierre mueve lo viejo TAL CUAL a docs/historico/ (con puntero) en el mismo PR. No se sube el tope para que pase.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const RAIZ = join(__dirname, '..', '..')
export const TOPE_BYTES = 15 * 1024
export const ARCHIVOS_CON_TOPE = ['ESTADO.md', 'PROMPT-CONTINUACION.md']

export function pasaElTope(bytes: number): boolean {
  return bytes > TOPE_BYTES
}

describe('tope de 15 KB de los documentos de arranque', () => {
  it.each(ARCHIVOS_CON_TOPE)('%s está dentro del tope (si no: podar al histórico tal cual, §10)', archivo => {
    const bytes = Buffer.byteLength(readFileSync(join(RAIZ, archivo)))
    expect(pasaElTope(bytes), `${archivo}: ${bytes} bytes > ${TOPE_BYTES}. Mové lo viejo tal cual a docs/historico/ (satori-estandar-pr §10)`).toBe(false)
  })

  it('control: el tope muerde en el borde', () => {
    expect(pasaElTope(TOPE_BYTES)).toBe(false)
    expect(pasaElTope(TOPE_BYTES + 1)).toBe(true)
  })
})
