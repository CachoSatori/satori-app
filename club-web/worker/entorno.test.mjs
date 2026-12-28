// (28-dic) El portal de PRUEBA no puede terminar en prod, ni el de verdad en staging: la configuración, el Worker, la Pages Function y el build.
//   npx vitest run club-web/worker/entorno.test.mjs   (desde la raíz del repo)
import { test, expect, vi, beforeEach } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import worker from './index.js'
import { baseCorrecta, ENCABEZADO_ENTORNO, entornoDe, esSitioDePrueba, REF_STAGING } from './entorno.js'
import { onRequest } from '../functions/api/[[path]].js'
import { errorDeSitio, esUrlDePrueba, marcarPrueba } from '../src/clubUrl.ts'

const leer = ruta => readFileSync(new URL(ruta, import.meta.url), 'utf8')
const STG = leer('../worker-staging/wrangler.toml'), PROD = leer('./wrangler.toml')
const valor = (t, k) => new RegExp(`^${k} = "([^"]*)"`, 'm').exec(t)?.[1]
const PRUEBA = 'https://satori-club-staging.pages.dev', VERDAD = 'https://club.ejemplo.test'
const tope = { limit: async () => ({ success: true }) }
const comun = { SUPABASE_ANON_KEY: 'anon', CLUB_WEB_KEY: 'k'.repeat(40), CLUB_PASE_SYNC_KEY: 's'.repeat(40), TURNSTILE_SECRET: 't', RL_CREAR: tope, RL_LEER: tope, RL_EQUIPO: tope }
const URL_PROD = 'https://abcdefghijklmnopqrst.supabase.co'
/** El Worker de prueba con lo que dice SU archivo; el de verdad, como está en el panel. */
const envStg = { ...comun, CLUB_ENTORNO: valor(STG, 'CLUB_ENTORNO'), SUPABASE_URL: valor(STG, 'SUPABASE_URL') }
const envProd = { ...comun, SUPABASE_URL: URL_PROD }

let salidas = []
beforeEach(() => {
  salidas = []
  vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'log').mockImplementation(() => {})
  globalThis.fetch = vi.fn(async u => { salidas.push(new URL(String(u)).hostname); return new Response('{}') })
})
const pedir = (sitio, env, h = {}) => onRequest({ request: new Request(`${sitio}/api/portal/${'a'.repeat(64)}`, { headers: { 'CF-Connecting-IP': '198.51.100.23', ...h } }), params: { path: [] },
  env: env && { CLUB_API: { fetch: r => worker.fetch(r, env) } } })
const ACCESO = { 'Cf-Access-Jwt-Assertion': 'x' }

test('la configuración de prueba: otro nombre, base de staging escrita en el archivo, sin URL pública y con topes propios', () => {
  expect(valor(STG, 'name')).toBe('satori-club-api-staging')
  expect(valor(PROD, 'name')).toBe('satori-club-api')
  expect(valor(STG, 'CLUB_ENTORNO')).toBe('staging')
  expect(valor(STG, 'SUPABASE_URL')).toBe(`https://${REF_STAGING}.supabase.co`)
  expect(PROD).not.toMatch(/CLUB_ENTORNO|SUPABASE_URL\s*=/)
  for (const linea of [/^workers_dev = false/m, /^preview_urls = false/m, /^keep_vars = true/m]) expect(STG).toMatch(linea)
  expect(STG).not.toMatch(/^\s*(routes|route|\[env)/m)
  expect(existsSync(new URL(valor(STG, 'main'), new URL('../worker-staging/', import.meta.url)))).toBe(true)
  // namespace_id es de toda la cuenta: repetido, comparten contador
  const ids = t => [...t.matchAll(/namespace_id = "(\d+)"/g)].map(m => m[1])
  expect(ids(STG)).toHaveLength(3)
  expect(ids(STG).filter(i => ids(PROD).includes(i))).toEqual([])
  // mismos topes que el de verdad
  const limites = t => [...t.matchAll(/name = "(RL_\w+)"[\s\S]*?limit = (\d+), period = (\d+)/g)].map(m => m.slice(1).join(' '))
  expect(limites(STG)).toEqual(limites(PROD))
})

test('ninguna clave de verdad en los archivos: solo la de prueba pública de Turnstile', () => {
  for (const n of readdirSync(new URL('../worker-staging/', import.meta.url)).filter(x => x !== '.wrangler')) expect(n).toBe('wrangler.toml')
  expect([...STG.matchAll(/^([A-Z_]+) = /gm)].map(m => m[1])).toEqual(['CLUB_ENTORNO', 'SUPABASE_URL', 'TURNSTILE_SECRET'])
  expect(valor(STG, 'TURNSTILE_SECRET')).toMatch(/^1x0+AA$/)
})

test('cada base con su entorno; cualquier cosa rara es que no', () => {
  expect(baseCorrecta(envStg)).toBe(true)
  expect(baseCorrecta(envProd)).toBe(true)
  for (const mal of [{ ...envStg, SUPABASE_URL: URL_PROD }, { ...envStg, SUPABASE_URL: '' }, { ...envStg, SUPABASE_URL: `${envStg.SUPABASE_URL}.otro.test` },
    { ...envProd, SUPABASE_URL: envStg.SUPABASE_URL }, { ...envProd, SUPABASE_URL: ` ${envStg.SUPABASE_URL.toUpperCase()}/ ` }, { ...envStg, CLUB_ENTORNO: 'stg' }]) expect(baseCorrecta(mal), JSON.stringify([mal.CLUB_ENTORNO, mal.SUPABASE_URL])).toBe(false)
  expect(entornoDe({ CLUB_ENTORNO: 'Staging' })).toBeNull()
})

test('cada sitio llega a SU base', async () => {
  expect((await pedir(PRUEBA, envStg, ACCESO)).status).toBe(200)
  expect(salidas).toEqual([`${REF_STAGING}.supabase.co`])
  salidas = []
  const r = await pedir(VERDAD, envProd)
  expect(r.status).toBe(200)
  expect(salidas).toEqual([new URL(URL_PROD).hostname])
})

test('todo cruce por error del panel responde 503 y no sale a ninguna base', async () => {
  const casos = {
    'sitio de prueba con el Worker de verdad': [PRUEBA, envProd, ACCESO],
    'sitio de verdad con el Worker de prueba': [VERDAD, envStg],
    'Worker de prueba con la base de prod': [PRUEBA, { ...envStg, SUPABASE_URL: URL_PROD }, ACCESO],
    'Worker de verdad con la base de staging': [VERDAD, { ...envProd, SUPABASE_URL: envStg.SUPABASE_URL }],
    'Worker de prueba sin CLUB_ENTORNO': [PRUEBA, { ...envStg, CLUB_ENTORNO: undefined }, ACCESO],
    'el cliente dice ser de prueba en el sitio de verdad, con el Worker de prueba': [VERDAD, envStg, { [ENCABEZADO_ENTORNO]: 'staging' }],
  }
  for (const [n, [sitio, env, h]] of Object.entries(casos)) {
    const r = await pedir(sitio, env, h)
    expect([r.status, await r.json()], n).toEqual([503, { error: 'entorno_equivocado' }])
  }
  // sin el binding, el sitio de prueba no usa las variables del panel de Pages
  const r = await onRequest({ request: new Request(`${PRUEBA}/api/locales`, { headers: ACCESO }), params: { path: ['locales'] }, env: envProd })
  expect(r.status).toBe(503)
  expect(salidas).toEqual([])
})

test('el sitio de verdad ignora el encabezado del cliente y sigue igual', async () => {
  expect((await pedir(VERDAD, envProd, { [ENCABEZADO_ENTORNO]: 'staging' })).status).toBe(200)
})

test('sin Cloudflare Access, el sitio de prueba no entrega ningún dato', async () => {
  const r = await pedir(PRUEBA, envStg)
  expect([r.status, await r.json()]).toEqual([403, { error: 'falta_cloudflare_access' }])
  expect(r.headers.get('X-Robots-Tag')).toContain('noindex')
  expect(salidas).toEqual([])
})

test('cron: con la base equivocada no llama a nadie', async () => {
  for (const [env, n] of [[envStg, 1], [envProd, 1], [{ ...envStg, SUPABASE_URL: URL_PROD }, 0], [{ ...envProd, SUPABASE_URL: envStg.SUPABASE_URL }, 0]]) {
    salidas = []
    const p = []
    await worker.scheduled({}, env, { waitUntil: x => p.push(x) }); await Promise.all(p)
    expect(salidas.length > 0).toBe(n === 1)
    for (const h of salidas) expect(h).toBe(new URL(env.SUPABASE_URL).hostname)
  }
})

test('la dirección de prueba: con sufijo y vistas previas sí; parecidas no; y el build usa la misma regla', () => {
  const casos = { 'satori-club-staging.pages.dev': true, 'satori-club-staging-a1b.pages.dev': true, '1f2e3d.satori-club-staging.pages.dev': true,
    'satori-club.pages.dev': false, 'rama.satori-club.pages.dev': false, 'club.ejemplo.test': false, 'satori-club-staging.pages.dev.ejemplo.test': false, 'xsatori-club-staging.pages.dev': false, 'main.satori-staging.pages.dev': false }
  for (const [h, v] of Object.entries(casos)) { expect(esSitioDePrueba(h), h).toBe(v); expect(esUrlDePrueba(`https://${h}`), h).toBe(v) }
})

test('build: se frena si el proyecto de Pages y VITE_CLUB_URL no son del mismo sitio', () => {
  expect(errorDeSitio(PRUEBA, 'https://1f2e3d.satori-club-staging.pages.dev')).toBeNull()
  expect(errorDeSitio(VERDAD, 'https://1f2e3d.satori-club.pages.dev')).toBeNull()
  expect(errorDeSitio(VERDAD, undefined)).toBeNull()                        // en la computadora o en el CI
  expect(errorDeSitio(VERDAD, 'https://1f2e3d.satori-club-staging.pages.dev')).toMatch(/proyecto de PRUEBA/)
  expect(errorDeSitio(PRUEBA, 'https://1f2e3d.satori-club.pages.dev')).toMatch(/Los QR de los clientes/)
  expect(leer('../vite.config.ts')).toMatch(/errorDeSitio\(env\.VITE_CLUB_URL, env\.CF_PAGES_URL\)\s+if \(mal\) throw/)
})

test('se ve que es de prueba, y el de verdad no cambia', () => {
  const html = leer('../index.html')
  expect(marcarPrueba(html, VERDAD)).toBe(html)
  const p = marcarPrueba(html, PRUEBA)
  expect(p).toContain('<title>PRUEBA · Club Satori</title>')
  expect(p).toContain('SITIO DE PRUEBA')
})

test('ningún buscador lo indexa: en la página y en cada archivo', () => {
  expect(leer('../index.html')).toContain('<meta name="robots" content="noindex, nofollow" />')
  expect(leer('../public/_headers')).toMatch(/^\/\*\n(?: {2}.*\n)*? {2}X-Robots-Tag: noindex, nofollow$/m)
})
