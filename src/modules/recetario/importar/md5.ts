/**
 * MD5 (RFC 1321) de los BYTES de un archivo, en hex. Solo para identificar el `lote.json` en pantalla y poder
 * compararlo con `md5sum lote.json` en la máquina que lo armó. No es seguridad (MD5 no lo es) y no es la huella de la
 * base: la 248 guarda `md5(p_lote::text)` del jsonb normalizado, que no coincide con el archivo byte a byte.
 *
 * El navegador no trae MD5 en Web Crypto: esta implementación chica evita sumar una dependencia.
 */
const S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21]
const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0)

export function md5Hex(bytes: Uint8Array): string {
  const largo = bytes.length
  const total = (((largo + 8) >>> 6) + 1) * 64
  const m = new Uint8Array(total)
  m.set(bytes)
  m[largo] = 0x80
  const bits = largo * 8
  const dv = new DataView(m.buffer)
  dv.setUint32(total - 8, bits >>> 0, true)
  dv.setUint32(total - 4, Math.floor(bits / 2 ** 32) >>> 0, true)

  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476
  const w = new Uint32Array(16)
  for (let off = 0; off < total; off += 64) {
    for (let j = 0; j < 16; j++) w[j] = dv.getUint32(off + j * 4, true)
    let a = a0, b = b0, c = c0, d = d0
    for (let i = 0; i < 64; i++) {
      let f: number, g: number
      if (i < 16) { f = (b & c) | (~b & d); g = i }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16 }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16 }
      else { f = c ^ (b | ~d); g = (7 * i) % 16 }
      const t = d
      d = c
      c = b
      const x = (a + f + K[i] + w[g]) >>> 0
      b = (b + ((x << S[i]) | (x >>> (32 - S[i])))) >>> 0
      a = t
    }
    a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0; c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0
  }
  const out = new DataView(new ArrayBuffer(16))
  ;[a0, b0, c0, d0].forEach((v, i) => out.setUint32(i * 4, v, true))
  return Array.from(new Uint8Array(out.buffer), x => x.toString(16).padStart(2, '0')).join('')
}
