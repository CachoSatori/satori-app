// Pruebas de la API de club-web (CLUB-AUD-06 y 14). Sin red: fetch y el binding se simulan.
//   npx vitest run club-web/functions/_lib/api.test.mjs   (desde la raíz del repo)
import { test } from 'vitest'
import assert from 'node:assert/strict'
import { manejar, limitar, prefijoRed } from './api.js'

const URL_SB = 'https://abcdefghijklmnopqrst.supabase.co'
const base = { SUPABASE_URL: URL_SB, SUPABASE_ANON_KEY: 'anon-de-prueba', CLUB_WEB_KEY: 'clave-de-prueba' }
const lim = exito => ({ limit: async () => ({ success: exito }) })
const conLimite = (exito = true) => ({ ...base, RL_CREAR: lim(exito), RL_LEER: lim(exito) })
const pedido = (ruta, metodo = 'GET', cuerpo) =>
  new Request(`https://club.ejemplo/api/${ruta}`, { method: metodo, headers: { 'CF-Connecting-IP': '203.0.113.7' }, body: cuerpo })

// Grok 24: pedir un cupón exige Turnstile (como el alta): cuerpo con token y env con el secreto
const CUPON = JSON.stringify({ referente: 'ABCDEFGH', turnstile: 'token-de-prueba-123' })
const conTs = (exito = true) => ({ ...conLimite(exito), TURNSTILE_SECRET: 's' })
const tsOk = url => String(url).includes('turnstile') && new Response(JSON.stringify({ success: true }), { status: 200 })

let llamadas = []
globalThis.fetch = async (url, init) => {
  if (tsOk(url)) return tsOk(url)
  llamadas.push({ url, init })
  return new Response(JSON.stringify([{ codigo: 'ABCDEFGH23', vence_en: '2026-11-12T00:00:00Z' }]), { status: 200 })
}

test('14: sin binding RATE_LIMITER (fuera de dev) → 503, falla cerrada, y no llama a la base', async () => {
  llamadas = []
  const r = await manejar(pedido('cupon', 'POST', JSON.stringify({ referente: 'ABCDEFGH' })), base, 'cupon')
  assert.equal(r.status, 503)
  assert.equal((await r.json()).error, 'servicio_no_disponible')
  assert.equal(llamadas.length, 0)
  assert.equal(await limitar(base, 'crear', 'x', 5, 60), null)
})

test('14: con el binding, respeta el tope (429) y deja pasar (200)', async () => {
  assert.equal((await manejar(pedido('cupon/ABCDEFGH23'), conLimite(false), 'cupon/ABCDEFGH23')).status, 429)
  assert.equal((await manejar(pedido('cupon/ABCDEFGH23'), conLimite(true), 'cupon/ABCDEFGH23')).status, 200)
})

test('14: el contador en memoria solo existe con CLUB_DEV=1 (servidor local)', async () => {
  const dev = { ...base, CLUB_DEV: '1' }
  for (let i = 0; i < 2; i++) assert.equal(await limitar(dev, 'crear', 'k-dev', 2, 600), true)
  assert.equal(await limitar(dev, 'crear', 'k-dev', 2, 600), false)
})

test('06: cada llamada a la base lleva el header x-club-web con CLUB_WEB_KEY', async () => {
  llamadas = []
  const r = await manejar(pedido('cupon', 'POST', CUPON), conTs(), 'cupon')
  assert.equal(r.status, 200)
  assert.equal(llamadas.length, 1)
  assert.equal(llamadas[0].init.headers['x-club-web'], 'clave-de-prueba')
})

test('06: sin CLUB_WEB_KEY → 503 y no llama a la base', async () => {
  llamadas = []
  const { CLUB_WEB_KEY, ...sinClave } = conLimite()
  void CLUB_WEB_KEY
  const r = await manejar(pedido('cupon/ABCDEFGH23'), sinClave, 'cupon/ABCDEFGH23')
  assert.equal(r.status, 503)
  assert.equal(llamadas.length, 0)
})

test('06: el tope global por minuto de la base se traduce a 429', async () => {
  globalThis.fetch = async url => tsOk(url) || new Response(JSON.stringify({ message: 'Demasiados cupones en este momento' }), { status: 400 })
  const r = await manejar(pedido('cupon', 'POST', CUPON), conTs(), 'cupon')
  assert.equal(r.status, 429)
  assert.equal((await r.json()).error, 'demasiados_pedidos')
})

test('R-01: POST /api/portal/:token/canje llama a club_canje_codigo_generar con el header; GET → 405; token malo → 404', async () => {
  llamadas = []
  globalThis.fetch = async (url, init) => {
    llamadas.push({ url, init })
    return new Response(JSON.stringify([{ codigo: 'ABCDEF', vence_en: '2026-11-07T18:00:00Z', url: 'https://club.ejemplo/k/ABCDEF' }]), { status: 200 })
  }
  const tok = 'a'.repeat(64)
  const r = await manejar(pedido(`portal/${tok}/canje`, 'POST'), conLimite(), `portal/${tok}/canje`)
  assert.equal(r.status, 200)
  assert.equal(llamadas.length, 1)
  assert.match(llamadas[0].url, /\/rest\/v1\/rpc\/club_canje_codigo_generar$/)
  assert.equal(llamadas[0].init.headers['x-club-web'], 'clave-de-prueba')
  assert.deepEqual(JSON.parse(llamadas[0].init.body), { p_token: tok })
  assert.equal((await manejar(pedido(`portal/${tok}/canje`), conLimite(), `portal/${tok}/canje`)).status, 405)
  assert.equal((await manejar(pedido('portal/xyz/canje', 'POST'), conLimite(), 'portal/xyz/canje')).status, 404)
})

test('283: POST /api/portal/:token/invitacion-codigo → club_invitacion_codigo_generar con el header; GET → 405; token malo → 404', async () => {
  llamadas = []
  globalThis.fetch = async (url, init) => {
    llamadas.push({ url, init })
    return new Response(JSON.stringify([{ codigo: 'ABCDEF', vence_en: '2026-11-07T18:00:00Z', url: 'https://club.ejemplo/k/ABCDEF' }]), { status: 200 })
  }
  const tok = 'a'.repeat(64)
  const r = await manejar(pedido(`portal/${tok}/invitacion-codigo`, 'POST'), conLimite(), `portal/${tok}/invitacion-codigo`)
  assert.equal(r.status, 200)
  assert.equal(llamadas.length, 1)
  assert.match(llamadas[0].url, /\/rest\/v1\/rpc\/club_invitacion_codigo_generar$/)
  assert.equal(llamadas[0].init.headers['x-club-web'], 'clave-de-prueba')
  assert.deepEqual(JSON.parse(llamadas[0].init.body), { p_token: tok })
  assert.equal((await manejar(pedido(`portal/${tok}/invitacion-codigo`), conLimite(), `portal/${tok}/invitacion-codigo`)).status, 405)
  assert.equal((await manejar(pedido('portal/xyz/invitacion-codigo', 'POST'), conLimite(), 'portal/xyz/invitacion-codigo')).status, 404)
})

test('R-01: tope de códigos y sin saldo se traducen a códigos fijos', async () => {
  const tok = 'b'.repeat(64)
  globalThis.fetch = async () => new Response(JSON.stringify({ message: 'Demasiados códigos de canje' }), { status: 400 })
  let r = await manejar(pedido(`portal/${tok}/canje`, 'POST'), conLimite(), `portal/${tok}/canje`)
  assert.equal(r.status, 429); assert.equal((await r.json()).error, 'tope_canje')
  globalThis.fetch = async () => new Response(JSON.stringify({ message: 'Todavía no te alcanza para canjear' }), { status: 400 })
  r = await manejar(pedido(`portal/${tok}/canje`, 'POST'), conLimite(), `portal/${tok}/canje`)
  assert.equal(r.status, 409); assert.equal((await r.json()).error, 'sin_saldo_canje')
  // D7 A (mig 157): la cuenta del equipo no canjea → código propio, no «servicio»
  globalThis.fetch = async () => new Response(JSON.stringify({ message: 'Las cuentas del equipo no canjean créditos' }), { status: 400 })
  r = await manejar(pedido(`portal/${tok}/canje`, 'POST'), conLimite(), `portal/${tok}/canje`)
  assert.equal(r.status, 409); assert.equal((await r.json()).error, 'equipo_sin_canje')
})

test('14/24: un binding por endpoint: crear usa RL_CREAR (5/60 s) y leer usa RL_LEER (60/60 s); falta uno → 503 solo ahí', async () => {
  const usados = []
  const env = { ...base, RL_CREAR: { limit: async ({ key }) => { usados.push(['crear', key]); return { success: false } } },
                         RL_LEER: { limit: async ({ key }) => { usados.push(['leer', key]); return { success: true } } } }
  globalThis.fetch = async () => new Response(JSON.stringify({ estado: 'vigente' }), { status: 200 })
  const r1 = await manejar(pedido('cupon', 'POST', JSON.stringify({ referente: 'ABCDEFGH' })), env, 'cupon')
  assert.equal(r1.status, 429)
  assert.equal((await r1.json()).error, 'demasiados_pedidos')   // el sitio lo muestra amable («Esperá unos minutos…»)
  assert.equal((await manejar(pedido('cupon/ABCDEFGH23'), env, 'cupon/ABCDEFGH23')).status, 200)
  assert.deepEqual(usados.map(u => u[0]), ['crear', 'leer'])
  const { RL_LEER, ...sinLeer } = env; void RL_LEER
  assert.equal((await manejar(pedido('cupon/ABCDEFGH23'), sinLeer, 'cupon/ABCDEFGH23')).status, 503)
})

test('salud: dice qué está configurado, sin valores', async () => {
  const r = await manejar(pedido('salud'), conLimite(), 'salud')
  const j = await r.json()
  // mig 279 (ronda 2): rl_equipo dice si el Worker ya tiene el tope propio del alta del equipo (sin él, usa RL_CREAR)
  assert.deepEqual(j, { rl_crear: true, rl_leer: true, rl_equipo: false, club_web_key: true, turnstile: false, supabase: true })
  assert.ok(!JSON.stringify(j).includes('clave-de-prueba'))
})

test('LC-DES-07: /api/alta sin TURNSTILE_SECRET → 503 y no llama a la base; Turnstile falla → 403', async () => {
  llamadas = []
  const cuerpo = JSON.stringify({ nombre: 'Ana Ficticia', whatsapp: '80000020', acepto: 'v1', turnstile: 'token-de-prueba-123' })
  assert.equal((await manejar(pedido('alta', 'POST', cuerpo), conLimite(), 'alta')).status, 503)
  assert.equal(llamadas.length, 0)
  const fetchViejo = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    llamadas.push({ url, init })
    if (String(url).includes('turnstile')) return new Response(JSON.stringify({ success: false }), { status: 200 })
    return new Response('{}', { status: 200 })
  }
  try {
    const r = await manejar(pedido('alta', 'POST', cuerpo), { ...conLimite(), TURNSTILE_SECRET: 's' }, 'alta')
    assert.equal(r.status, 403)
    assert.equal((await r.json()).error, 'verificacion')
    assert.ok(!llamadas.some(l => String(l.url).includes('/rest/v1/')))
  } finally { globalThis.fetch = fetchViejo }
})

test('LC-DES-07: /api/alta con Turnstile OK llama a club_socio_autoalta con datos mínimos; tope diario → 429', async () => {
  const fetchViejo = globalThis.fetch
  let respuestaBase = { status: 200, body: { ok: true } }
  llamadas = []
  globalThis.fetch = async (url, init) => {
    llamadas.push({ url, init })
    if (String(url).includes('turnstile')) return new Response(JSON.stringify({ success: true }), { status: 200 })
    return new Response(JSON.stringify(respuestaBase.body), { status: respuestaBase.status })
  }
  try {
    const env = { ...conLimite(), TURNSTILE_SECRET: 's' }
    const cuerpo = JSON.stringify({ nombre: ' Ana ', whatsapp: '80000020', acepto: 'v1', ref: 'abcdefgh', turnstile: 'token-de-prueba-123', cedula: '1', mayor_edad: true })
    const r = await manejar(pedido('alta', 'POST', cuerpo), env, 'alta')
    assert.equal(r.status, 200)
    const base = llamadas.find(l => String(l.url).endsWith('/rest/v1/rpc/club_socio_autoalta'))
    assert.ok(base)
    assert.equal(base.init.headers['x-club-web'], 'clave-de-prueba')
    assert.deepEqual(JSON.parse(base.init.body), { p_datos: { nombre: 'Ana', whatsapp: '80000020', acepto: 'v1', ref: 'ABCDEFGH', mayor_edad: true } })
    // LC-ML: el local viaja solo si es un id válido; con dos encendidos y sin local, la base pide elegir
    llamadas = []
    await manejar(pedido('alta', 'POST', JSON.stringify({ ...JSON.parse(cuerpo), local: 'local-prueba' })), env, 'alta')
    assert.equal(JSON.parse(llamadas.find(l => String(l.url).endsWith('/rest/v1/rpc/club_socio_autoalta')).init.body).p_datos.local, 'local-prueba')
    llamadas = []
    await manejar(pedido('alta', 'POST', JSON.stringify({ ...JSON.parse(cuerpo), local: 'Local; drop' })), env, 'alta')
    assert.equal(JSON.parse(llamadas.find(l => String(l.url).endsWith('/rest/v1/rpc/club_socio_autoalta')).init.body).p_datos.local, undefined)
    respuestaBase = { status: 400, body: { message: 'Hay más de un local con el Club activo: elegí el local' } }
    assert.equal((await manejar(pedido('alta', 'POST', cuerpo), env, 'alta')).status, 400)
    respuestaBase = { status: 400, body: { message: 'El Club no está activo en Local Prueba' } }
    assert.equal((await manejar(pedido('alta', 'POST', cuerpo), env, 'alta')).status, 409)
    respuestaBase = { status: 400, body: { message: 'Demasiadas altas hoy' } }
    assert.equal((await manejar(pedido('alta', 'POST', cuerpo), env, 'alta')).status, 429)
  } finally { globalThis.fetch = fetchViejo }
})

test('D6 A: /api/alta exige mayor_edad === true y filtra el cumpleaños (día/mes enteros válidos + permiso); si no, 400 sin llamar a la base', async () => {
  const fetchViejo = globalThis.fetch
  llamadas = []
  globalThis.fetch = async (url, init) => {
    llamadas.push({ url, init })
    if (String(url).includes('turnstile')) return new Response(JSON.stringify({ success: true }), { status: 200 })
    return new Response(JSON.stringify({ ok: true }), { status: 200 })
  }
  const datosBase = l => l.filter(x => String(x.url).endsWith('/rest/v1/rpc/club_socio_autoalta'))
  try {
    const env = { ...conLimite(), TURNSTILE_SECRET: 's' }
    const b0 = { nombre: 'Ana', whatsapp: '80000020', acepto: 'v1.2', turnstile: 'token-de-prueba-123' }
    const enviar = async extra => (await manejar(pedido('alta', 'POST', JSON.stringify({ ...b0, ...extra })), env, 'alta')).status
    // sin mayor de 18, o con algo que no es `true` literal → 400
    for (const extra of [{}, { mayor_edad: false }, { mayor_edad: 'true' }, { mayor_edad: 1 }]) {
      llamadas = []
      assert.equal(await enviar(extra), 400, JSON.stringify(extra))
      assert.equal(datosBase(llamadas).length, 0)
    }
    // cumpleaños mal formado → 400 (sin permiso, solo uno de los dos, fecha inexistente, texto)
    for (const extra of [{ cumple_dia: 3, cumple_mes: 4 }, { cumple_dia: 3, cumple_permiso: true }, { cumple_permiso: true },
      { cumple_dia: 31, cumple_mes: 4, cumple_permiso: true }, { cumple_dia: 30, cumple_mes: 2, cumple_permiso: true },
      { cumple_dia: '3', cumple_mes: 4, cumple_permiso: true }, { cumple_dia: 3, cumple_mes: 13, cumple_permiso: true }]) {
      llamadas = []
      assert.equal(await enviar({ mayor_edad: true, ...extra }), 400, JSON.stringify(extra))
      assert.equal(datosBase(llamadas).length, 0)
    }
    // 29-feb vale; viaja a la base tal cual
    llamadas = []
    assert.equal(await enviar({ mayor_edad: true, cumple_dia: 29, cumple_mes: 2, cumple_permiso: true }), 200)
    assert.deepEqual(JSON.parse(datosBase(llamadas)[0].init.body).p_datos,
      { nombre: 'Ana', whatsapp: '80000020', acepto: 'v1.2', ref: '', mayor_edad: true, cumple_dia: 29, cumple_mes: 2, cumple_permiso: true })
    // sin cumpleaños: no viaja ninguna clave de cumpleaños
    llamadas = []
    assert.equal(await enviar({ mayor_edad: true }), 200)
    assert.ok(!('cumple_dia' in JSON.parse(datosBase(llamadas)[0].init.body).p_datos))
  } finally { globalThis.fetch = fetchViejo }
})

test('AUD-69: /api/pase/:token/canje usa el token de pase; /api/portal/:token/baja; tokens malos → 404', async () => {
  const tok = 'a'.repeat(64)
  llamadas = []
  globalThis.fetch = async (url, init) => { llamadas.push({ url, init }); return new Response('true', { status: 200 }) }
  assert.equal((await manejar(pedido(`pase/${tok}/canje`, 'POST'), conLimite(), `pase/${tok}/canje`)).status, 200)
  assert.ok(String(llamadas.at(-1).url).endsWith('/rpc/club_canje_codigo_generar_pase'))
  assert.deepEqual(JSON.parse(llamadas.at(-1).init.body), { p_token_pase: tok })
  assert.equal((await manejar(pedido(`portal/${tok}/baja`, 'POST'), conLimite(), `portal/${tok}/baja`)).status, 200)
  assert.ok(String(llamadas.at(-1).url).endsWith('/rpc/club_socio_baja_portal'))
  assert.equal((await manejar(pedido('pase/xyz/canje', 'POST'), conLimite(), 'pase/xyz/canje')).status, 404)
  assert.equal((await manejar(pedido(`pase/${tok}/canje`), conLimite(), `pase/${tok}/canje`)).status, 405)
})

test('CLAUDE-HALL-04: prefijo de red /24 (IPv4) y /64 (IPv6); /api/alta pide el tope por IP y por prefijo', async () => {
  assert.equal(prefijoRed('203.0.113.7'), '203.0.113.0/24')
  assert.equal(prefijoRed('2001:db8:abcd:12:1:2:3:4'), '2001:db8:abcd:12::/64')
  assert.equal(prefijoRed('2001:db8::1'), '2001:db8:0:0::/64')
  assert.equal(prefijoRed('2001:DB8:0:0:ffff::9'), '2001:db8:0:0::/64')
  const claves = []
  const env = { ...base, RL_LEER: lim(true), RL_CREAR: { limit: async ({ key }) => { claves.push(key); return { success: !key.startsWith('alta-red:') } } } }
  const cuerpo = JSON.stringify({ nombre: 'Ana', whatsapp: '80000020', acepto: 'v1', turnstile: 'token-de-prueba-123' })
  const r = await manejar(pedido('alta', 'POST', cuerpo), env, 'alta')
  assert.equal(r.status, 429)
  assert.deepEqual(claves, ['alta:203.0.113.7', 'alta-red:203.0.113.0/24'])
})

test('B2: /api/portal/:token/wallet llama al Edge club-pase con x-club-web y devuelve solo el link de Google', async () => {
  const tok = 'e'.repeat(64)
  const fetchViejo = globalThis.fetch
  let respuesta = { status: 200, body: { url: 'https://pay.google.com/gp/v/save/aaa.bbb.ccc', object_id: 'x' } }
  llamadas = []
  globalThis.fetch = async (url, init) => { llamadas.push({ url, init }); return new Response(JSON.stringify(respuesta.body), { status: respuesta.status }) }
  try {
    const r = await manejar(pedido(`portal/${tok}/wallet`, 'POST'), conLimite(), `portal/${tok}/wallet`)
    assert.equal(r.status, 200)
    assert.deepEqual(await r.json(), { data: { url: 'https://pay.google.com/gp/v/save/aaa.bbb.ccc' } })
    assert.equal(String(llamadas[0].url), `${URL_SB}/functions/v1/club-pase/google`)
    assert.equal(llamadas[0].init.headers['x-club-web'], 'clave-de-prueba')
    assert.deepEqual(JSON.parse(llamadas[0].init.body), { token: tok })
    // un link que no es de Google Wallet no se reenvía
    respuesta = { status: 200, body: { url: 'https://malo.ejemplo/x' } }
    assert.equal((await manejar(pedido(`portal/${tok}/wallet`, 'POST'), conLimite(), `portal/${tok}/wallet`)).status, 502)
    // el 404 del Edge (token desconocido) se traduce; el 503 (sin secretos) también, sin mensaje crudo
    respuesta = { status: 404, body: { error: 'portal_invalido' } }
    assert.equal((await (await manejar(pedido(`portal/${tok}/wallet`, 'POST'), conLimite(), `portal/${tok}/wallet`)).json()).error, 'portal_invalido')
    respuesta = { status: 503, body: { error: 'detalle' } }
    assert.deepEqual(await (await manejar(pedido(`portal/${tok}/wallet`, 'POST'), conLimite(), `portal/${tok}/wallet`)).json(), { error: 'servicio_no_disponible' })
    // tope por IP, token malo y método
    assert.equal((await manejar(pedido(`portal/${tok}/wallet`, 'POST'), conLimite(false), `portal/${tok}/wallet`)).status, 429)
    assert.equal((await manejar(pedido('portal/xyz/wallet', 'POST'), conLimite(), 'portal/xyz/wallet')).status, 404)
    assert.equal((await manejar(pedido(`portal/${tok}/wallet`), conLimite(), `portal/${tok}/wallet`)).status, 405)
  } finally { globalThis.fetch = fetchViejo }
})
test('Grok 24: /api/cupon sin TURNSTILE_SECRET → 503; sin token o Turnstile falla → 403; nunca llama a la base', async () => {
  const fetchViejo = globalThis.fetch
  llamadas = []
  let ts = true
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('turnstile')) return new Response(JSON.stringify({ success: ts }), { status: 200 })
    llamadas.push({ url, init }); return new Response('[]', { status: 200 })
  }
  try {
    assert.equal((await manejar(pedido('cupon', 'POST', CUPON), conLimite(), 'cupon')).status, 503)
    const sinToken = await manejar(pedido('cupon', 'POST', JSON.stringify({ referente: 'ABCDEFGH' })), conTs(), 'cupon')
    assert.equal(sinToken.status, 403); assert.equal((await sinToken.json()).error, 'verificacion')
    ts = false
    assert.equal((await manejar(pedido('cupon', 'POST', CUPON), conTs(), 'cupon')).status, 403)
    assert.equal(llamadas.length, 0)
    ts = true
    assert.equal((await manejar(pedido('cupon', 'POST', CUPON), conTs(), 'cupon')).status, 200)
    assert.equal(llamadas.length, 1); assert.ok(String(llamadas[0].url).endsWith('/rpc/club_cupon_crear'))
  } finally { globalThis.fetch = fetchViejo }
})

test('Grok 24: /api/cupon pide el tope por IP y por prefijo de red (/24 y /64), antes de Turnstile', async () => {
  const claves = []
  const env = { ...conTs(), RL_CREAR: { limit: async ({ key }) => { claves.push(key); return { success: !key.startsWith('crear-red:') } } } }
  const r = await manejar(pedido('cupon', 'POST', CUPON), env, 'cupon')
  assert.equal(r.status, 429)
  assert.deepEqual(claves, ['crear:203.0.113.7', 'crear-red:203.0.113.0/24'])
  claves.length = 0
  const p6 = new Request('https://club.ejemplo/api/cupon', { method: 'POST', headers: { 'CF-Connecting-IP': '2001:db8:abcd:12:1:2:3:4' }, body: CUPON })
  await manejar(p6, env, 'cupon')
  assert.deepEqual(claves, ['crear:2001:db8:abcd:12:1:2:3:4', 'crear-red:2001:db8:abcd:12::/64'])
})

test('Grok 63: el opt-in del turista exige la versión del aviso; la base la recibe', async () => {
  llamadas = []
  const sin = JSON.stringify({ contacto: { whatsapp: '80000020', optin: true } })
  const r1 = await manejar(pedido('cupon/ABCDEFGH23/contacto', 'POST', sin), conLimite(), 'cupon/ABCDEFGH23/contacto')
  assert.equal(r1.status, 400); assert.equal(llamadas.length, 0)
  const mal = JSON.stringify({ contacto: { whatsapp: '80000020', optin: true, acepto: 'uno' } })
  assert.equal((await manejar(pedido('cupon/ABCDEFGH23/contacto', 'POST', mal), conLimite(), 'cupon/ABCDEFGH23/contacto')).status, 400)
  const con = JSON.stringify({ contacto: { whatsapp: '80000020', optin: true, acepto: 'v1', extra: 'x' } })
  const r2 = await manejar(pedido('cupon/ABCDEFGH23/contacto', 'POST', con), conLimite(), 'cupon/ABCDEFGH23/contacto')
  assert.equal(r2.status, 200)
  const args = JSON.parse(llamadas[0].init.body)
  assert.ok(String(llamadas[0].url).endsWith('/rpc/club_cupon_contacto'))
  assert.deepEqual(args.p_contacto, { nombre: '', whatsapp: '80000020', email: '', optin: true, acepto: 'v1' })
})

test('Grok 63 + 136 + 183: baja del turista → POST /api/baja con la llave en el CUERPO; en la ruta ya no; GET → 405; llave mala → 404; tope', async () => {
  llamadas = []
  const llave = '0123456789abcdef0123456789ABCDEF'
  const cuerpo = JSON.stringify({ llave })
  const r = await manejar(pedido('baja', 'POST', cuerpo), conLimite(), 'baja')
  assert.equal(r.status, 200)
  assert.ok(String(llamadas[0].url).endsWith('/rpc/club_cupon_contacto_baja'))
  assert.deepEqual(JSON.parse(llamadas[0].init.body), { p_token: llave.toLowerCase() })
  assert.equal((await manejar(pedido('baja'), conLimite(), 'baja')).status, 405)
  assert.equal((await manejar(pedido('baja', 'POST', JSON.stringify({ llave: 'ABCDEFGH23' })), conLimite(), 'baja')).status, 404)   // un código de cupón no sirve
  assert.equal((await manejar(pedido('baja', 'POST', '{}'), conLimite(), 'baja')).status, 404)
  assert.equal((await manejar(pedido(`baja/${llave}`, 'POST', '{}'), conLimite(), `baja/${llave}`)).status, 404)   // 183: la ruta vieja con la llave
  assert.equal((await manejar(pedido('baja', 'POST', cuerpo), conLimite(false), 'baja')).status, 429)
  assert.equal(llamadas.length, 1)
})

test('136: la ruta vieja POST /api/cupon/:codigo/baja ya no existe (con el código del cupón no se da de baja a nadie)', async () => {
  llamadas = []
  const r = await manejar(pedido('cupon/ABCDEFGH23/baja', 'POST', '{}'), conLimite(), 'cupon/ABCDEFGH23/baja')
  assert.equal(r.status, 404)
  assert.equal(llamadas.length, 0)
})

test('169: GET /api/portal/:token/retos llama a club_portal_retos con el header; POST → 405; token malo → 404; tope → 429', async () => {
  llamadas = []
  const tok = 'b'.repeat(64)
  const r = await manejar(pedido(`portal/${tok}/retos`), conLimite(), `portal/${tok}/retos`)
  assert.equal(r.status, 200)
  assert.ok(String(llamadas.at(-1).url).endsWith('/rpc/club_portal_retos'))
  assert.equal(JSON.parse(llamadas.at(-1).init.body).p_token, tok)
  assert.equal(llamadas.at(-1).init.headers['x-club-web'], 'clave-de-prueba')
  assert.equal((await manejar(pedido(`portal/${tok}/retos`, 'POST'), conLimite(), `portal/${tok}/retos`)).status, 405)
  assert.equal((await manejar(pedido('portal/xyz/retos'), conLimite(), 'portal/xyz/retos')).status, 404)
  assert.equal((await manejar(pedido(`portal/${tok}/retos`), conLimite(false), `portal/${tok}/retos`)).status, 429)
  assert.equal((await manejar(pedido(`portal/${tok}/retos`), base, `portal/${tok}/retos`)).status, 503)
})

test('283: GET /api/portal/:token/encargado llama a club_portal_encargado con el header; POST → 405; token malo → 404; tope → 429', async () => {
  llamadas = []
  const tok = 'c'.repeat(64)
  const r = await manejar(pedido(`portal/${tok}/encargado`), conLimite(), `portal/${tok}/encargado`)
  assert.equal(r.status, 200)
  assert.ok(String(llamadas.at(-1).url).endsWith('/rpc/club_portal_encargado'))
  assert.equal(JSON.parse(llamadas.at(-1).init.body).p_token, tok)
  assert.equal(llamadas.at(-1).init.headers['x-club-web'], 'clave-de-prueba')
  assert.equal((await manejar(pedido(`portal/${tok}/encargado`, 'POST'), conLimite(), `portal/${tok}/encargado`)).status, 405)
  assert.equal((await manejar(pedido('portal/xyz/encargado'), conLimite(), 'portal/xyz/encargado')).status, 404)
  assert.equal((await manejar(pedido(`portal/${tok}/encargado`), conLimite(false), `portal/${tok}/encargado`)).status, 429)
  assert.equal((await manejar(pedido(`portal/${tok}/encargado`), base, `portal/${tok}/encargado`)).status, 503)
})

test('(12-nov) /api/portal/:token/wallet/actualizar llama a la ruta «actualizar» del Edge y devuelve solo el resultado', async () => {
  const tok = 'e'.repeat(64)
  const ruta = `portal/${tok}/wallet/actualizar`
  const fetchViejo = globalThis.fetch
  let respuesta = { status: 200, body: { resultado: 'actualizado' } }
  llamadas = []
  globalThis.fetch = async (url, init) => { llamadas.push({ url, init }); return new Response(JSON.stringify(respuesta.body), { status: respuesta.status }) }
  try {
    const r = await manejar(pedido(ruta, 'POST'), conLimite(), ruta)
    assert.equal(r.status, 200)
    assert.deepEqual(await r.json(), { data: { resultado: 'actualizado' } })
    assert.equal(String(llamadas[0].url), `${URL_SB}/functions/v1/club-pase/actualizar`)
    assert.equal(llamadas[0].init.headers['x-club-web'], 'clave-de-prueba')
    assert.deepEqual(JSON.parse(llamadas[0].init.body), { token: tok })
    respuesta = { status: 200, body: { resultado: 'sin_pase' } }
    assert.deepEqual(await (await manejar(pedido(ruta, 'POST'), conLimite(), ruta)).json(), { data: { resultado: 'sin_pase' } })
    // un resultado desconocido no se reenvía; el 404 y el 503 del Edge se traducen sin mensaje crudo
    respuesta = { status: 200, body: { resultado: 'otra-cosa', detalle: 'x' } }
    assert.equal((await manejar(pedido(ruta, 'POST'), conLimite(), ruta)).status, 502)
    respuesta = { status: 404, body: { error: 'portal_invalido' } }
    assert.equal((await (await manejar(pedido(ruta, 'POST'), conLimite(), ruta)).json()).error, 'portal_invalido')
    respuesta = { status: 503, body: { error: 'detalle' } }
    assert.deepEqual(await (await manejar(pedido(ruta, 'POST'), conLimite(), ruta)).json(), { error: 'servicio_no_disponible' })
    // tope por IP, token malo y método
    assert.equal((await manejar(pedido(ruta, 'POST'), conLimite(false), ruta)).status, 429)
    assert.equal((await manejar(pedido('portal/xyz/wallet/actualizar', 'POST'), conLimite(), 'portal/xyz/wallet/actualizar')).status, 404)
    assert.equal((await manejar(pedido(ruta), conLimite(), ruta)).status, 405)
  } finally { globalThis.fetch = fetchViejo }
})

test('168: GET /api/portal/:token/avance llama a club_portal_avance con el header; POST → 405; token malo → 404; tope → 429', async () => {
  llamadas = []
  const tok = 'a'.repeat(64)
  const r = await manejar(pedido(`portal/${tok}/avance`), conLimite(), `portal/${tok}/avance`)
  assert.equal(r.status, 200)
  assert.ok(String(llamadas.at(-1).url).endsWith('/rpc/club_portal_avance'))
  assert.equal(JSON.parse(llamadas.at(-1).init.body).p_token, tok)
  assert.equal(llamadas.at(-1).init.headers['x-club-web'], 'clave-de-prueba')
  assert.equal((await manejar(pedido(`portal/${tok}/avance`, 'POST'), conLimite(), `portal/${tok}/avance`)).status, 405)
  assert.equal((await manejar(pedido('portal/xyz/avance'), conLimite(), 'portal/xyz/avance')).status, 404)
  assert.equal((await manejar(pedido(`portal/${tok}/avance`), conLimite(false), `portal/${tok}/avance`)).status, 429)
  assert.equal((await manejar(pedido(`portal/${tok}/avance`), base, `portal/${tok}/avance`)).status, 503)
})

// 158: POST /api/cupon/:codigo/resena → club_cupon_resena_clic (la marca de clic, sin datos personales)
test('158: /api/cupon/:codigo/resena llama a club_cupon_resena_clic con el código y nada más', async () => {
  llamadas = []
  const r = await manejar(pedido('cupon/abcdefgh23/resena', 'POST'), conLimite(), 'cupon/abcdefgh23/resena')
  assert.equal(r.status, 200)
  assert.equal(llamadas.length, 1)
  assert.ok(String(llamadas[0].url).endsWith('/rpc/club_cupon_resena_clic'))
  assert.deepEqual(JSON.parse(llamadas[0].init.body), { p_codigo: 'ABCDEFGH23' })
  assert.equal(llamadas[0].init.headers['x-club-web'], 'clave-de-prueba')
})

test('158: /resena solo con POST, con código válido y con el tope por IP (falla cerrada sin binding)', async () => {
  llamadas = []
  assert.equal((await manejar(pedido('cupon/ABCDEFGH23/resena'), conLimite(), 'cupon/ABCDEFGH23/resena')).status, 405)
  assert.equal((await manejar(pedido('cupon/ABCDEFGH1O/resena', 'POST'), conLimite(), 'cupon/ABCDEFGH1O/resena')).status, 404)
  assert.equal((await manejar(pedido('cupon/ABCDEFGH23/resena', 'POST'), conLimite(false), 'cupon/ABCDEFGH23/resena')).status, 429)
  assert.equal((await manejar(pedido('cupon/ABCDEFGH23/resena', 'POST'), base, 'cupon/ABCDEFGH23/resena')).status, 503)
  assert.equal(llamadas.length, 0)
})

// Verificador, menor a: el sondeo de la página del cupón no comparte el tope de lectura con el portal
test('158: GET /api/cupon/:codigo?sondeo=1 usa RL_LEER con la clave «sondeo:»; sin el parámetro, «leer:»', async () => {
  const claves = []
  const env = { ...base, RL_CREAR: lim(true), RL_LEER: { limit: async ({ key }) => { claves.push(key); return { success: true } } } }
  globalThis.fetch = async () => new Response(JSON.stringify({ estado: 'vigente' }), { status: 200 })
  const sondeo = new Request('https://club.ejemplo/api/cupon/ABCDEFGH23?sondeo=1', { headers: { 'CF-Connecting-IP': '203.0.113.7' } })
  assert.equal((await manejar(sondeo, env, 'cupon/ABCDEFGH23')).status, 200)
  assert.equal((await manejar(pedido('cupon/ABCDEFGH23'), env, 'cupon/ABCDEFGH23')).status, 200)
  assert.deepEqual(claves, ['sondeo:203.0.113.7', 'leer:203.0.113.7'])
})

test('158: con la lectura de la IP agotada (portal), el sondeo sigue pasando, y al revés', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ estado: 'vigente' }), { status: 200 })
  const env = { ...base, CLUB_DEV: '1', RL_LECTURA_MAX: '2', RL_LECTURA_VENTANA_S: '600' }
  const ip = '198.51.100.158'
  const leer = () => manejar(new Request('https://club.ejemplo/api/cupon/ABCDEFGH23', { headers: { 'CF-Connecting-IP': ip } }), env, 'cupon/ABCDEFGH23')
  const sondear = () => manejar(new Request('https://club.ejemplo/api/cupon/ABCDEFGH23?sondeo=1', { headers: { 'CF-Connecting-IP': ip } }), env, 'cupon/ABCDEFGH23')
  assert.equal((await leer()).status, 200); assert.equal((await leer()).status, 200)
  assert.equal((await leer()).status, 429)                      // la lectura de esta IP, agotada
  assert.equal((await sondear()).status, 200); assert.equal((await sondear()).status, 200)
  assert.equal((await sondear()).status, 429)                   // el sondeo tiene su propio tope
  assert.equal((await leer()).status, 429)                      // y no le devolvió nada a la lectura
})

// Verificador, menor b: la marca del clic usa el tope holgado de lectura, con clave propia, no el de crear (5/60 s)
test('158: /resena cuenta en RL_LEER con «resena:»; RL_CREAR agotado no la frena', async () => {
  llamadas = []
  globalThis.fetch = async (url, init) => { llamadas.push({ url, init }); return new Response('{"ok":true}', { status: 200 }) }
  const claves = []
  const env = { ...base, RL_CREAR: lim(false), RL_LEER: { limit: async ({ key }) => { claves.push(key); return { success: true } } } }
  assert.equal((await manejar(pedido('cupon/ABCDEFGH23/resena', 'POST'), env, 'cupon/ABCDEFGH23/resena')).status, 200)
  assert.deepEqual(claves, ['resena:203.0.113.7'])
  assert.equal(llamadas.length, 1)
})

test('158: /resena con IP compartida: 6 clics seguidos de la misma IP se cuentan todos (antes, el 6.º daba 429)', async () => {
  globalThis.fetch = async () => new Response('{"ok":true}', { status: 200 })
  const env = { ...base, CLUB_DEV: '1' }   // topes por defecto: crear 5/60 s, leer 60/60 s
  const ip = '192.0.2.158'
  const estados = []
  for (let i = 0; i < 6; i++) {
    const r = await manejar(new Request('https://club.ejemplo/api/cupon/ABCDEFGH23/resena', { method: 'POST', headers: { 'CF-Connecting-IP': ip } }), env, 'cupon/ABCDEFGH23/resena')
    estados.push(r.status)
  }
  assert.deepEqual(estados, [200, 200, 200, 200, 200, 200])
})

// 167: POST /api/portal/:token/resena {accion} → club_portal_resena (marcas de la tarjeta del socio, sin datos personales)
const TOK167 = 'ab'.repeat(32)
test('167: /api/portal/:token/resena llama a club_portal_resena con el token y la acción, y nada más', async () => {
  for (const accion of ['mostrada', 'cerrada', 'clic']) {
    llamadas = []
    globalThis.fetch = async (url, init) => { llamadas.push({ url, init }); return new Response('{"ok":true}', { status: 200 }) }
    const r = await manejar(pedido(`portal/${TOK167.toUpperCase()}/resena`, 'POST', JSON.stringify({ accion, nombre: 'x' })), conLimite(), `portal/${TOK167.toUpperCase()}/resena`)
    assert.equal(r.status, 200)
    assert.equal(llamadas.length, 1)
    assert.ok(String(llamadas[0].url).endsWith('/rpc/club_portal_resena'))
    assert.deepEqual(JSON.parse(llamadas[0].init.body), { p_token: TOK167, p_accion: accion })
    assert.equal(llamadas[0].init.headers['x-club-web'], 'clave-de-prueba')
  }
})

test('167: /resena del portal: solo POST, token válido, acción conocida y tope por IP (falla cerrada sin binding)', async () => {
  llamadas = []
  const ruta = `portal/${TOK167}/resena`
  const cuerpo = JSON.stringify({ accion: 'cerrada' })
  assert.equal((await manejar(pedido(ruta), conLimite(), ruta)).status, 405)
  assert.equal((await manejar(pedido('portal/xyz/resena', 'POST', cuerpo), conLimite(), 'portal/xyz/resena')).status, 404)
  assert.equal((await manejar(pedido(ruta, 'POST', JSON.stringify({ accion: 'borrar' })), conLimite(), ruta)).status, 400)
  assert.equal((await manejar(pedido(ruta, 'POST', '{no json'), conLimite(), ruta)).status, 400)
  assert.equal((await manejar(pedido(ruta, 'POST'), conLimite(), ruta)).status, 400)
  assert.equal((await manejar(pedido(ruta, 'POST', cuerpo), conLimite(false), ruta)).status, 429)
  assert.equal((await manejar(pedido(ruta, 'POST', cuerpo), base, ruta)).status, 503)
  assert.equal(llamadas.length, 0)
})

test('167: /resena del portal cuenta en RL_LEER con «resena-socio:»; RL_CREAR agotado no la frena', async () => {
  llamadas = []
  globalThis.fetch = async (url, init) => { llamadas.push({ url, init }); return new Response('{"ok":true}', { status: 200 }) }
  const claves = []
  const env = { ...base, RL_CREAR: lim(false), RL_LEER: { limit: async ({ key }) => { claves.push(key); return { success: true } } } }
  const ruta = `portal/${TOK167}/resena`
  assert.equal((await manejar(pedido(ruta, 'POST', JSON.stringify({ accion: 'clic' })), env, ruta)).status, 200)
  assert.deepEqual(claves, ['resena-socio:203.0.113.7'])
  assert.equal(llamadas.length, 1)
})

// 173 (D-cumple-1 A): el socio agrega su cumpleaños UNA vez desde el portal
test('173: GET /api/portal/:token/cumple → club_portal_cumple; POST con día/mes/permiso → club_portal_cumple_agregar; datos malos → 400 sin llamar', async () => {
  llamadas = []
  const tok = 'b'.repeat(64)
  const ruta = `portal/${tok}/cumple`
  assert.equal((await manejar(pedido(ruta), conLimite(), ruta)).status, 200)
  assert.ok(String(llamadas.at(-1).url).endsWith('/rpc/club_portal_cumple'))
  assert.deepEqual(JSON.parse(llamadas.at(-1).init.body), { p_token: tok })
  assert.equal(llamadas.at(-1).init.headers['x-club-web'], 'clave-de-prueba')
  const r = await manejar(pedido(ruta, 'POST', JSON.stringify({ dia: 29, mes: 2, permiso: true })), conLimite(), ruta)
  assert.equal(r.status, 200)
  assert.ok(String(llamadas.at(-1).url).endsWith('/rpc/club_portal_cumple_agregar'))
  assert.deepEqual(JSON.parse(llamadas.at(-1).init.body), { p_token: tok, p_dia: 29, p_mes: 2, p_permiso: true })
  const n = llamadas.length
  for (const malo of [{ dia: 3, mes: 4 }, { dia: 3, mes: 4, permiso: 'true' }, { dia: 31, mes: 4, permiso: true },
                      { dia: '3', mes: 4, permiso: true }, { dia: 1, mes: 13, permiso: true }, {}]) {
    assert.equal((await manejar(pedido(ruta, 'POST', JSON.stringify(malo)), conLimite(), ruta)).status, 400)
  }
  assert.equal(llamadas.length, n)
  assert.equal((await manejar(pedido(ruta, 'PUT'), conLimite(), ruta)).status, 405)
  assert.equal((await manejar(pedido('portal/xyz/cumple'), conLimite(), 'portal/xyz/cumple')).status, 404)
  assert.equal((await manejar(pedido(ruta), conLimite(false), ruta)).status, 429)
  assert.equal((await manejar(pedido(ruta, 'POST', '{}'), base, ruta)).status, 503)
})

test('173: «Cumpleaños ya cargado» de la base → 409 cumple_ya_cargado (sin el mensaje crudo)', async () => {
  const antes = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({ message: 'Cumpleaños ya cargado' }), { status: 400 })
  try {
    const tok = 'c'.repeat(64)
    const r = await manejar(pedido(`portal/${tok}/cumple`, 'POST', JSON.stringify({ dia: 1, mes: 1, permiso: true })), conLimite(), `portal/${tok}/cumple`)
    assert.equal(r.status, 409)
    assert.deepEqual(await r.json(), { error: 'cumple_ya_cargado' })
  } finally { globalThis.fetch = antes }
})

// ── mig 279 · /api/equipo/:token (inscripción del equipo de un negocio) ──────────────────────────
const TOK_E = '0123456789abcdef0123456789abcdef'
const ALTA_E = { nombre: '  Empleado Prueba ', whatsapp: '80000020', email: 'empleado@ejemplo.test', acepto: 'v1.2',
                 optin_whatsapp: true, optin_email: 'si', mayor_edad: true, turnstile: 'token-de-prueba-123', extra: 'no va' }
const rpcE = fn => llamadas.find(l => String(l.url).endsWith(`/rest/v1/rpc/${fn}`))
// las pruebas de arriba cambian globalThis.fetch: cada una de estas pone el suyo (Turnstile OK; la base responde ok)
const fetchE = () => { globalThis.fetch = async (url, init) => {
  if (tsOk(url)) return tsOk(url)
  llamadas.push({ url, init })
  return new Response(JSON.stringify({ ok: true }), { status: 200 })
} }

test('279: GET /api/equipo/:token llama a club_negocio_inscripcion_ver; token mal formado → 404 sin llamar', async () => {
  fetchE(); llamadas = []
  assert.equal((await manejar(pedido(`equipo/${TOK_E}`), conLimite(), `equipo/${TOK_E}`)).status, 200)
  assert.deepEqual(JSON.parse(rpcE('club_negocio_inscripcion_ver').init.body), { p_token: TOK_E })
  llamadas = []
  for (const malo of ['abc', TOK_E + '0', 'G'.repeat(32)]) {
    const r = await manejar(pedido(`equipo/${malo}`), conLimite(), `equipo/${malo}`)
    assert.equal(r.status, 404)
    assert.equal((await r.json()).error, 'portal_invalido')
  }
  assert.equal(llamadas.length, 0)
  assert.equal((await manejar(pedido(`equipo/${TOK_E}`), conLimite(false), `equipo/${TOK_E}`)).status, 429)
})

test('279: POST /api/equipo/:token exige Turnstile (sin secreto 503, falla 403) y el tope de alta', async () => {
  fetchE(); llamadas = []
  const cuerpo = JSON.stringify(ALTA_E)
  assert.equal((await manejar(pedido(`equipo/${TOK_E}`, 'POST', cuerpo), conLimite(), `equipo/${TOK_E}`)).status, 503)
  assert.equal((await manejar(pedido(`equipo/${TOK_E}`, 'POST', cuerpo), conTs(false), `equipo/${TOK_E}`)).status, 429)
  const f0 = globalThis.fetch
  globalThis.fetch = async (url, init) => String(url).includes('turnstile')
    ? new Response(JSON.stringify({ success: false }), { status: 200 }) : f0(url, init)
  try {
    assert.equal((await manejar(pedido(`equipo/${TOK_E}`, 'POST', cuerpo), conTs(), `equipo/${TOK_E}`)).status, 403)
  } finally { globalThis.fetch = f0 }
  assert.equal(llamadas.length, 0)
})

test('279: POST /api/equipo/:token manda solo los campos del alta, recortados, y los permisos solo si son true', async () => {
  fetchE(); llamadas = []
  const r = await manejar(pedido(`equipo/${TOK_E}`, 'POST', JSON.stringify({ ...ALTA_E, cumple_dia: 29, cumple_mes: 2, cumple_permiso: true })), conTs(), `equipo/${TOK_E}`)
  assert.equal(r.status, 200)
  const b = JSON.parse(rpcE('club_referente_autoalta_negocio').init.body)
  assert.equal(b.p_token, TOK_E)
  assert.deepEqual(b.p_datos, { nombre: 'Empleado Prueba', whatsapp: '80000020', email: 'empleado@ejemplo.test', acepto: 'v1.2',
    optin_whatsapp: true, optin_email: false, mayor_edad: true, cumple_dia: 29, cumple_mes: 2, cumple_permiso: true })
})

test('279: POST /api/equipo/:token rechaza sin llamar: nombre corto, sin aviso, 31-abr, cumpleaños sin permiso', async () => {
  fetchE(); llamadas = []
  for (const malo of [{ nombre: 'A' }, { acepto: '' }, { cumple_dia: 31, cumple_mes: 4, cumple_permiso: true }, { cumple_dia: 3, cumple_mes: 4 },
                      { mayor_edad: false }, { mayor_edad: 'true' }]) {
    const r = await manejar(pedido(`equipo/${TOK_E}`, 'POST', JSON.stringify({ ...ALTA_E, ...malo })), conTs(), `equipo/${TOK_E}`)
    assert.equal(r.status, 400, JSON.stringify(malo))
  }
  assert.equal(llamadas.length, 0)
})

test('279 ronda 2: el alta del equipo usa su propio tope RL_EQUIPO (15/min) y, sin ese binding, cae en RL_CREAR', async () => {
  fetchE(); llamadas = []
  const claves = []
  const espia = exito => ({ limit: async ({ key }) => { claves.push(key); return { success: exito } } })
  const cuerpo = JSON.stringify(ALTA_E)
  // RL_EQUIPO dice que no (aunque RL_CREAR deje pasar): 429 y no llama a la base
  let r = await manejar(pedido(`equipo/${TOK_E}`, 'POST', cuerpo), { ...conTs(), RL_EQUIPO: espia(false) }, `equipo/${TOK_E}`)
  assert.equal(r.status, 429)
  assert.ok(claves[0].startsWith('equipo-alta:'))
  assert.equal(llamadas.length, 0)
  // con RL_EQUIPO que deja pasar: por IP y por red, y llega a la base
  claves.length = 0
  r = await manejar(pedido(`equipo/${TOK_E}`, 'POST', cuerpo), { ...conTs(), RL_CREAR: lim(false), RL_EQUIPO: espia(true) }, `equipo/${TOK_E}`)
  assert.equal(r.status, 200)
  assert.deepEqual(claves.map(k => k.split(':')[0]), ['equipo-alta', 'equipo-alta-red'])
  // sin RL_EQUIPO: usa RL_CREAR (más estricto), nunca queda abierto
  assert.equal((await manejar(pedido(`equipo/${TOK_E}`, 'POST', cuerpo), conTs(false), `equipo/${TOK_E}`)).status, 429)
  assert.equal(await limitar({ ...base }, 'equipo', 'x', 15, 60), null)
})

test('(28-dic) Apple Wallet · estado: solo «true» de verdad enciende el botón; cualquier otra cosa es apagado', async () => {
  const tok = 'a'.repeat(64), ruta = `portal/${tok}/wallet/apple/estado`, viejo = globalThis.fetch
  const con = async (resp, env = conLimite()) => {
    globalThis.fetch = async (url, init) => { llamadas.push({ url, init }); return resp() }
    const r = await manejar(pedido(ruta), env, ruta)
    return [r.status, (await r.json()).data]
  }
  try {
    llamadas = []
    assert.deepEqual(await con(() => new Response('{"activo":true}')), [200, { activo: true }])
    assert.equal(llamadas[0].url, `${URL_SB}/functions/v1/club-pase/apple-estado`)
    assert.equal(llamadas[0].init.headers['x-club-web'], base.CLUB_WEB_KEY)
    assert.deepEqual(JSON.parse(llamadas[0].init.body), { token: tok })
    for (const f of [() => new Response('{"activo":false}'), () => new Response('{"activo":"true"}'), () => new Response('{"activo":true}', { status: 503 }), () => new Response('no json'), () => { throw new TypeError('red') }]) {
      assert.deepEqual(await con(f), [200, { activo: false }])
    }
    assert.deepEqual(await con(() => new Response('{"activo":true}'), { ...conLimite(), CLUB_WEB_KEY: '' }), [200, { activo: false }])
    assert.equal((await manejar(pedido(ruta), conLimite(false), ruta)).status, 429)
    assert.equal((await manejar(pedido(ruta), base, ruta)).status, 503)
    assert.equal((await manejar(pedido(ruta, 'POST'), conLimite(), ruta)).status, 405)
  } finally { globalThis.fetch = viejo }
})

test('(28-dic) Apple Wallet · la tarjeta: pasa el .pkpass byte por byte; un error es una página en «usted», nunca otra cosa', async () => {
  const tok = 'a'.repeat(64), ruta = `portal/${tok}/wallet/apple`, viejo = globalThis.fetch
  const pk = Uint8Array.of(0x50, 0x4b, 3, 4, 0xff, 0xfe, 0, 0x80), tipo = { 'Content-Type': 'application/vnd.apple.pkpass' }
  const con = resp => { globalThis.fetch = async (url, init) => { llamadas.push({ url, init }); return resp() }; return manejar(pedido(ruta), conLimite(), ruta) }
  try {
    llamadas = []
    const r = await con(() => new Response(pk, { headers: tipo }))
    assert.equal(r.status, 200)
    assert.equal(r.headers.get('Content-Type'), 'application/vnd.apple.pkpass')
    assert.equal(r.headers.get('Cache-Control'), 'no-store')
    assert.deepEqual(new Uint8Array(await r.arrayBuffer()), pk)
    assert.equal(llamadas[0].url, `${URL_SB}/functions/v1/club-pase/apple`)
    const casos = [[() => new Response('{"error":"portal_invalido"}', { status: 404 }), 404], [() => new Response('{}', { status: 503 }), 503], [() => new Response('detalle interno', { status: 500 }), 502],
      [() => new Response(pk), 502], [() => new Response('<html>', { headers: tipo }), 502], [() => { throw new TypeError('red') }, 502]]
    for (const [f, st] of casos) {
      const x = await con(f), t = await x.text()
      assert.equal(x.status, st)
      assert.match(x.headers.get('Content-Type'), /^text\/html/)
      assert.match(t, /Pruebe de nuevo/)
      assert.doesNotMatch(t, /detalle interno|a{64}/)
    }
    llamadas = []
    assert.equal((await manejar(pedido('portal/xyz/wallet/apple'), conLimite(), 'portal/xyz/wallet/apple')).status, 404)
    for (const [env, st] of [[conLimite(false), 429], [base, 503]]) {   // tope o sin topes: también la página, nunca JSON crudo
      const x = await manejar(pedido(ruta), env, ruta)
      assert.equal(x.status, st)
      assert.match(x.headers.get('Content-Type'), /^text\/html/)
      assert.match(await x.text(), /Pruebe de nuevo/)
    }
    assert.equal(llamadas.length, 0)
  } finally { globalThis.fetch = viejo }
})
