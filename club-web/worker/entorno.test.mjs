// (28-dic) El portal de PRUEBA no puede terminar en prod, ni el de verdad en staging: la configuración, el Worker, la Pages Function y el build.
//   npx vitest run club-web/worker/entorno.test.mjs   (desde la raíz del repo)
import { test, expect, vi, beforeAll, beforeEach } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import worker from './index.js'
import { baseCorrecta, CLAVES_STAGING, ENCABEZADO_ENTORNO, entornoDe, envDelEntorno, esSitioDePrueba, REF_STAGING } from './entorno.js'
import { motivoSinAcceso } from './acceso.js'
import { onRequest } from '../functions/api/[[path]].js'
import { errorDeSitio, esUrlDePrueba, marcarPrueba } from '../src/clubUrl.ts'

const leer = ruta => readFileSync(new URL(ruta, import.meta.url), 'utf8')
const STG = leer('../worker-staging/wrangler.toml'), PROD = leer('./wrangler.toml')
const valor = (t, k) => new RegExp(`^${k} = "([^"]*)"`, 'm').exec(t)?.[1]
const PRUEBA = 'https://satori-club-staging.pages.dev', VERDAD = 'https://club.ejemplo.test'
const tope = { limit: async () => ({ success: true }) }
const claves = (pre, x) => ({ [`${pre}SUPABASE_ANON_KEY`]: `anon-${x}`, [`${pre}CLUB_WEB_KEY`]: x.repeat(40), [`${pre}CLUB_PASE_SYNC_KEY`]: x.repeat(41) })
const comun = { TURNSTILE_SECRET: 't', RL_CREAR: tope, RL_LEER: tope, RL_EQUIPO: tope }
const URL_PROD = 'https://abcdefghijklmnopqrst.supabase.co'
/** El Worker de prueba con lo que dice SU archivo; el de verdad, como está en el panel. */
const EQUIPO = 'https://equipo-falso.cloudflareaccess.com', AUD = 'a1'.repeat(32)
const envStg = { ...comun, ...claves('STAGING_', 's'), TEAM_DOMAIN: EQUIPO, POLICY_AUD: AUD, CLUB_ENTORNO: valor(STG, 'CLUB_ENTORNO'), SUPABASE_URL: valor(STG, 'SUPABASE_URL') }
const envProd = { ...comun, ...claves('', 'p'), SUPABASE_URL: URL_PROD }

// Un equipo de Access FALSO: claves generadas acá, tokens firmados como los firma Cloudflare
const b64 = x => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url')
const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
const par = () => crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify'])
const S = () => Math.floor(Date.now() / 1000)
let suya, ajena, jwks, certs, ACCESO
async function token(datos = {}, { clave = suya, cabeza = {} } = {}) {
  const t = `${b64({ alg: 'RS256', kid: 'k1', typ: 'JWT', ...cabeza })}.${b64({ type: 'app', iss: EQUIPO, aud: [AUD], iat: S(), nbf: S(), exp: S() + 600, sub: 'persona', ...datos })}`
  return `${t}.${Buffer.from(await crypto.subtle.sign(RSA.name, clave.privateKey, new TextEncoder().encode(t))).toString('base64url')}`
}
const conToken = t => ({ 'Cf-Access-Jwt-Assertion': t })
beforeAll(async () => {
  suya = await par(); ajena = await par()
  jwks = async k => ({ keys: [{ ...await crypto.subtle.exportKey('jwk', k.publicKey), kid: 'k1' }] })
  ACCESO = conToken(await token())
})

let salidas = [], enviado = [], lecturas = 0
beforeEach(() => {
  salidas = []; enviado = []; lecturas = 0
  certs = async () => new Response(JSON.stringify(await jwks(suya)))
  vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'log').mockImplementation(() => {})
  globalThis.fetch = vi.fn(async (u, i) => {
    if (String(u) === `${EQUIPO}/cdn-cgi/access/certs`) { lecturas++; return certs() }
    salidas.push(new URL(String(u)).hostname); enviado.push(Object.fromEntries(new Headers(i?.headers))); return new Response('{}')
  })
})
const pedir = (sitio, env, h = {}) => onRequest({ request: new Request(`${sitio}/api/portal/${'a'.repeat(64)}`, { headers: { 'CF-Connecting-IP': '198.51.100.23', ...h } }), params: { path: [] },
  env: env ? { [sitio === PRUEBA ? 'CLUB_API_STAGING' : 'CLUB_API']: { fetch: r => worker.fetch(r, env) } } : {} })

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

// Cada caso usa un equipo o una hora distinta cuando le importa que las claves NO estén guardadas de antes.
const intento = async (h, env = envStg, ruta = 'locales') => {
  const r = await onRequest({ request: new Request(`${PRUEBA}/api/${ruta}`, { headers: { 'CF-Connecting-IP': '198.51.100.23', ...h } }), params: { path: [ruta] }, env: { CLUB_API_STAGING: { fetch: q => worker.fetch(q, env) } } })
  return [r.status, (await r.json()).error]
}
test('Access: un encabezado inventado no abre nada, en ninguna ruta', async () => {
  const [c, d, f] = (await token()).split('.')
  const malos = {
    'sin encabezado': {}, '«x»': conToken('x'), 'tres partes sin sentido': conToken('a.b.c'), 'sin firma': conToken(`${c}.${d}.`),
    'firmado por otro': conToken(await token({}, { clave: ajena })), 'datos cambiados': conToken(`${c}.${b64({ iss: EQUIPO, aud: [AUD], exp: S() + 600 })}.${f}`),
    'alg none': conToken(`${b64({ alg: 'none', kid: 'k1' })}.${d}.`), 'alg HS256': conToken(await token({}, { cabeza: { alg: 'HS256' } })),
    'clave desconocida': conToken(await token({}, { cabeza: { kid: 'otra' } })),
    'otro equipo': conToken(await token({ iss: 'https://otro.cloudflareaccess.com' })), 'otra aplicación': conToken(await token({ aud: ['b2'.repeat(32)] })), 'sin audiencia': conToken(await token({ aud: undefined })),
    'vencido': conToken(await token({ exp: S() - 1 })), 'sin vencimiento': conToken(await token({ exp: undefined })), 'todavía no vale': conToken(await token({ nbf: S() + 600 })),
  }
  for (const [n, h] of Object.entries(malos)) for (const ruta of ['locales', 'salud', `portal/${'a'.repeat(64)}`]) expect([n, ...await intento(h, envStg, ruta)]).toEqual([n, 403, 'sin_acceso'])
  expect(salidas).toEqual([])
  expect((await intento(ACCESO))[0]).toBe(200)
  expect((await intento(conToken(await token({ aud: AUD }))))[0]).toBe(200)   // audiencia como texto suelto
})
test('Access sin configurar o con algo raro en el panel: 403', async () => {
  for (const x of [{ TEAM_DOMAIN: undefined }, { POLICY_AUD: undefined }, { POLICY_AUD: 'corta' }, { TEAM_DOMAIN: 'https://ejemplo.test' }, { TEAM_DOMAIN: 'https://cloudflareaccess.com.ejemplo.test' }, { TEAM_DOMAIN: 'http://equipo-falso.cloudflareaccess.com' }]) {
    expect(await intento(ACCESO, { ...envStg, ...x }), JSON.stringify(x)).toEqual([403, 'falta_configurar_access'])
  }
  expect([salidas, lecturas]).toEqual([[], 0])
})
test('Access: si las claves del equipo no se pueden leer, 403; se guardan 10 minutos y una rotación se toma sola', async () => {
  const equipo = 'https://equipo-dos.cloudflareaccess.com', env = { ...envStg, TEAM_DOMAIN: equipo }
  let resp = () => { throw new TypeError('red') }, n = 0
  globalThis.fetch = vi.fn(async u => { expect(String(u)).toBe(`${equipo}/cdn-cgi/access/certs`); n++; return resp() })
  const t0 = Date.now(), ver = async (ms, h) => motivoSinAcceso(new Request('https://x.test', { headers: conToken(h) }), env, t0 + ms)
  const largo = { iss: equipo, exp: S() + 7200 }, t = await token(largo)
  for (const f of [() => { throw new TypeError('red') }, () => new Response('no', { status: 500 }), () => new Response('no json'), () => new Response('{}')]) {
    resp = f
    expect(await ver(n * 40_000, t)).toBe('sin_acceso')
  }
  const buenas = JSON.stringify(await jwks(suya)); resp = () => new Response(buenas); n = 0
  expect(await ver(200_000, t)).toBeNull(); expect(await ver(210_000, t)).toBeNull()
  expect(n).toBe(1)
  const otraClave = await token(largo, { cabeza: { kid: 'k2' } })
  for (let i = 0; i < 5; i++) expect(await ver(215_000, otraClave)).toBe('sin_acceso')   // una clave inventada no hace leer cada vez
  expect(n).toBe(1)
  resp = async () => new Response(JSON.stringify({ keys: [{ ...await crypto.subtle.exportKey('jwk', suya.publicKey), kid: 'k2' }] }))
  expect(await ver(240_000, otraClave)).toBeNull()
  resp = () => new Response(buenas)                                                      // retirada: a los 10 minutos deja de valer
  expect(await ver(839_000, otraClave)).toBeNull()
  expect(await ver(840_001, otraClave)).toBe('sin_acceso')
})
test('el sitio de verdad no pide Access ni lee claves', async () => {
  expect((await pedir(VERDAD, envProd)).status).toBe(200)
  expect(lecturas).toBe(0)
})
test('en el sitio de prueba, cada respuesta de la API dice «no me indexes»; la del de verdad no cambia', async () => {
  const con = (sitio, env, h) => pedir(sitio, env, h).then(r => r.headers.get('X-Robots-Tag'))
  expect([await con(PRUEBA, envStg, ACCESO), await con(PRUEBA, envStg), await con(PRUEBA, undefined)]).toEqual(Array(3).fill('noindex, nofollow'))
  expect(await con(VERDAD, envProd)).toBeNull()
})

test('claves: en el Worker de verdad, cada nombre de prueba se ignora; mandan las suyas', async () => {
  const conTodo = { ...envProd, ...claves('STAGING_', 's'), TEAM_DOMAIN: EQUIPO, POLICY_AUD: AUD }
  expect(envDelEntorno(conTodo)).toBe(conTodo)
  const lo = async env => { enviado = []; const r = await pedir(VERDAD, env); return [r.status, await r.text(), enviado] }
  const siempre = await lo(envProd)
  expect(siempre[2][0]).toMatchObject({ apikey: 'anon-p', 'x-club-web': 'p'.repeat(40) })
  for (const k of ['STAGING_SUPABASE_ANON_KEY', 'STAGING_CLUB_WEB_KEY', 'STAGING_CLUB_PASE_SYNC_KEY', 'TEAM_DOMAIN', 'POLICY_AUD']) {
    expect(await lo({ ...envProd, [k]: conTodo[k] }), k).toEqual(siempre)
    enviado = []
    const p = []
    await worker.scheduled({}, { ...envProd, [k]: conTodo[k] }, { waitUntil: x => p.push(x) }); await Promise.all(p)
    expect(enviado[0], k).toMatchObject({ apikey: 'anon-p', 'x-club-pase-sync': 'p'.repeat(41) })
  }
})
test('claves: en el Worker de prueba, el nombre viejo no alcanza y no tapa al nuevo', async () => {
  expect(CLAVES_STAGING).toEqual(['SUPABASE_ANON_KEY', 'CLUB_WEB_KEY', 'CLUB_PASE_SYNC_KEY'])
  const salud = async env => (await onRequest({ request: new Request(`${PRUEBA}/api/salud`, { headers: { 'CF-Connecting-IP': '198.51.100.23', ...ACCESO } }), params: { path: ['salud'] }, env: { CLUB_API_STAGING: { fetch: q => worker.fetch(q, env) } } })).json()
  const cron = async env => { enviado = []; const p = []; await worker.scheduled({}, env, { waitUntil: x => p.push(x) }); await Promise.all(p); return enviado }
  expect(await salud(envStg)).toMatchObject({ club_web_key: true, supabase: true })
  await pedir(PRUEBA, { ...envStg, ...claves('', 'p') }, ACCESO)
  expect(enviado[0]).toMatchObject({ apikey: 'anon-s', 'x-club-web': 's'.repeat(40) })
  expect((await cron({ ...envStg, ...claves('', 'p') }))[0]).toMatchObject({ apikey: 'anon-s', 'x-club-pase-sync': 's'.repeat(41) })
  const sin = k => ({ ...envStg, ...claves('', 'p'), [`STAGING_${k}`]: undefined })
  expect((await salud(sin('SUPABASE_ANON_KEY'))).supabase).toBe(false)
  expect((await salud(sin('CLUB_WEB_KEY'))).club_web_key).toBe(false)
  expect(await cron(sin('CLUB_PASE_SYNC_KEY'))).toEqual([])
})
test('binding: el sitio de verdad ignora CLUB_API_STAGING; al de prueba no le alcanza CLUB_API', async () => {
  const usados = []
  const a = n => ({ fetch: async () => { usados.push(n); return new Response('{}') } })
  const ir = async (sitio, env) => { usados.length = 0; const r = await onRequest({ request: new Request(`${sitio}/api/locales`), params: { path: ['locales'] }, env }); return [r.status, ...usados] }
  const dos = { CLUB_API: a('verdad'), CLUB_API_STAGING: a('prueba') }
  expect(await ir(VERDAD, dos)).toEqual([200, 'verdad'])
  expect(await ir(PRUEBA, dos)).toEqual([200, 'prueba'])
  expect(await ir(PRUEBA, { CLUB_API: dos.CLUB_API })).toEqual([503])
  // sin el suyo, el de verdad hace lo de siempre (contesta Pages): no pasa al de prueba
  expect(await ir(VERDAD, { CLUB_API_STAGING: dos.CLUB_API_STAGING })).toEqual(await ir(VERDAD, {}))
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
