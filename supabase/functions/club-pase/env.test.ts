// (12-nov) El Edge lee del entorno TODAS las variables que espera la lógica (EnvPase). Si falta una, la lógica la ve
// vacía: con WALLET_ENTORNO, el Edge respondería 503 a todo aunque el secreto esté cargado en el panel.
import { test, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const leer = (ruta: string) => readFileSync(new URL(ruta, import.meta.url), 'utf8')

test('club-pase: cada variable de EnvPase se lee con Deno.env.get en index.ts', () => {
  const logica = leer('../../../src/shared/wallet/edgePase.ts')
  const ini = logica.indexOf('export interface EnvPase')
  const bloque = logica.slice(ini, logica.indexOf('\n}\n', ini))   // hasta la llave que cierra la interfaz (columna 0)
  const esperadas = [...bloque.matchAll(/^\s+([A-Z][A-Z0-9_]+)\?:/gm)].map(m => m[1])
  expect(esperadas).toEqual(expect.arrayContaining(['CLUB_WEB_KEY', 'GOOGLE_WALLET_ISSUER_ID', 'GOOGLE_WALLET_SA_KEY', 'CLUB_WEB_ORIGIN', 'WALLET_ENTORNO']))
  const indice = leer('./index.ts')
  for (const v of esperadas) expect(indice, v).toContain(`${v}: Deno.env.get('${v}')`)
})

test('club-pase: la red hacia Google solo va a la API de Wallet y al token OAuth', () => {
  const indice = leer('./index.ts')
  expect(indice).toMatch(/startsWith\('https:\/\/walletobjects\.googleapis\.com\/'\)/)
  expect(indice).toContain("url !== 'https://oauth2.googleapis.com/token'")
  expect(indice).toMatch(/manejarPase\(req, ruta, env, rpc, fetchGoogle\)/)
  // (12-nov, opción c) /vencer llega a manejarSync, como /sync y /actualizar
  expect(indice).toContain("if (ruta === 'sync' || ruta === 'vencer' || ruta === 'actualizar') return await manejarSync(req, ruta, env, rpc, fetchGoogle)")
})

test('club-pase: cada variable de Apple (EnvApple y SecretosApple) se lee en index.ts, y la red de avisos solo va a APNs con certificado por HTTP/2', () => {
  const de = (ruta: string, interfaz: string) => {
    const t = leer(ruta), ini = t.indexOf(`export interface ${interfaz}`)
    return [...t.slice(ini, t.indexOf('\n}\n', ini)).matchAll(/^\s+([A-Z][A-Z0-9_]+)\?:/gm)].map(m => m[1])
  }
  const esperadas = [...de('../../../src/shared/wallet/edgeApple.ts', 'EnvApple'), ...de('../../../src/shared/wallet/appleIdentidad.ts', 'SecretosApple')]
  expect(esperadas).toHaveLength(11)
  const indice = leer('./index.ts')
  const bloque = indice.slice(indice.indexOf('const envApple = {'), indice.indexOf('manejarApple(req'))
  for (const v of esperadas) expect(bloque, v).toContain(`${v}: Deno.env.get('${v}')`)
  expect(indice).toContain('Deno.createHttpClient({ cert, key, http1: false, http2: true })')
  expect(indice).toContain('if (!url.startsWith(`${HOST_APNS}/3/device/`)) throw')
})
