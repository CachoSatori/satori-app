import { createHash, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { md5Hex } from './md5'

const ref = (b: Uint8Array) => createHash('md5').update(b).digest('hex')

describe('md5Hex (archivo del lote)', () => {
  it('vectores del RFC 1321', () => {
    expect(md5Hex(new Uint8Array())).toBe('d41d8cd98f00b204e9800998ecf8427e')
    expect(md5Hex(new TextEncoder().encode('abc'))).toBe('900150983cd24fb0d6963f7d28e17f72')
    expect(md5Hex(new TextEncoder().encode('message digest'))).toBe('f96b697d7cb7938d525a2f31aaf161d0')
  })
  it('igual que node:crypto en los bordes de bloque, con acentos y en un archivo de 1 MB', () => {
    for (const n of [1, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000]) {
      const b = new Uint8Array(randomBytes(n))
      expect(md5Hex(b)).toBe(ref(b))
    }
    const t = new TextEncoder().encode('{"nombre":"Plato ficticio ñ á ☑"}')
    expect(md5Hex(t)).toBe(ref(t))
    const g = new Uint8Array(randomBytes(1024 * 1024))
    expect(md5Hex(g)).toBe(ref(g))
  })
})
