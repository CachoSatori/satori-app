// Club Satori — API pública del mini-sitio (Pages Function). JS plano: lo usan la
// función de Cloudflare (functions/api/[[path]].js) y el servidor local (dev-server.mjs).
//
// · Llama a las RPC de Supabase con la anon key (variable de entorno, nunca en el repo).
// · Agrega el tope por IP (CF-Connecting-IP) con un binding por endpoint, RL_CREAR y RL_LEER (obligatorios: sin ellos, 503).
//   El tope por referente y por día y el global por minuto en SQL siguen siendo la red de seguridad.
// · Manda el header x-club-web con el secreto CLUB_WEB_KEY: la base solo responde con él (CLUB-AUD-06).
// · Nunca devuelve el mensaje crudo de la base: lo traduce a un código fijo.

const RE_REF = /^[A-HJ-NP-Z2-9]{8}$/
const RE_LOCAL = /^[a-z0-9-]{2,40}$/   // LC-ML: id de local de club_config
const RE_CUPON = /^[A-HJ-NP-Z2-9]{10}$/
const RE_TOKEN = /^[0-9a-f]{64}$/
const RE_TOKEN_EQUIPO = /^[0-9a-f]{32}$/   // mig 279: link de inscripción del equipo de un negocio
/** 167: marcas de la tarjeta de reseña del socio (portal, «Mi Club») */
const ACCIONES_RESENA = ['mostrada', 'cerrada', 'clic']
const RE_BAJA = /^[0-9a-f]{32}$/   // 136: la llave de baja del turista (128 bits), no el código del cupón
const RE_SUPABASE = /^https:\/\/[a-z0-9]{20}\.supabase\.co$/

const memoria = new Map() // SOLO para el servidor local (CLUB_DEV=1)

/**
 * Tope por endpoint y por IP (CLUB-AUD-14 y 24, ronda 3). Un binding de Rate Limiting por tipo de pedido:
 *   · RL_CREAR: crear cupón, opt-in, baja del turista, alta y código de canje → 5 por 60 s por IP (cupón y alta, también
 *     por prefijo de red /24 o /64).
 *   · RL_LEER:  ver cupón y portal → 60 por 60 s por IP. 158: el sondeo de la página del cupón (`sondeo:`) y la marca
 *     de clic de la reseña (`resena:`) usan este binding con su propia clave (60 por 60 s por IP cada una). 167: las
 *     marcas de la tarjeta de reseña del socio (`resena-socio:`), igual.
 * Si el binding no está, devuelve `null` y la API responde 503 (falla cerrada). El contador en memoria existe
 * solo en el servidor local (`CLUB_DEV=1`). `RATE_LIMITER` (un solo binding de antes) ya no se usa.
 * @param {'crear'|'leer'|'equipo'} tipo
 * @returns {Promise<boolean|null>} true = pasa · false = tope · null = sin limitador (fallar cerrado)
 */
export async function limitar(env, tipo, clave, max, ventanaS) {
  // mig 279 (ronda 2, el dueño): el alta del equipo de un negocio usa RL_EQUIPO (15 por 60 s: una reunión de personal con
  // el Wi-Fi del hotel). Si el Worker todavía no tiene ese binding, cae en RL_CREAR (5 por 60 s): más estricto, nunca abierto.
  const b = tipo === 'equipo' ? (env.RL_EQUIPO || env.RL_CREAR) : tipo === 'crear' ? env.RL_CREAR : env.RL_LEER
  if (b && typeof b.limit === 'function') {
    const { success } = await b.limit({ key: clave })
    if (!success) {
      // Alerta: queda en los logs de la función (Workers Logs). Se puede armar una notificación sobre este texto.
      console.warn(JSON.stringify({ alerta: 'club-web-tope', tipo, clave: clave.split(':')[0] }))
    }
    return success
  }
  if (env.CLUB_DEV !== '1') return null
  const k = `rl:${tipo}:${clave}:${Math.floor(Date.now() / 1000 / ventanaS)}`
  const n = memoria.get(k) || 0
  if (n >= max) return false
  memoria.set(k, n + 1)
  if (memoria.size > 5000) memoria.clear()
  return true
}

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  })

function traducirError(msg) {
  const m = String(msg || '')
  if (m === 'Código no válido') return [404, 'referente_invalido']
  if (m === 'No se pueden generar más cupones hoy') return [429, 'tope_referente']
  if (m === 'Demasiados cupones en este momento') return [429, 'demasiados_pedidos']
  if (m === 'Cupón no válido') return [404, 'cupon_invalido']
  if (m === 'Enlace no válido') return [404, 'portal_invalido']
  if (m === 'Demasiados códigos de canje') return [429, 'tope_canje']
  if (m === 'Todavía no te alcanza para canjear') return [409, 'sin_saldo_canje']
  // D7 A (mig 157): las cuentas del equipo registran personas pero no canjean créditos
  if (m === 'Las cuentas del equipo no canjean créditos') return [409, 'equipo_sin_canje']
  if (m === 'Demasiadas altas hoy') return [429, 'tope_altas']
  // 173: el cumpleaños se agrega una sola vez desde el portal
  if (m === 'Cumpleaños ya cargado') return [409, 'cumple_ya_cargado']
  // LC-ML: el local sale de datos; con dos o más encendidos, la persona elige
  if (/^Hay más de un local/.test(m)) return [400, 'elegir_local']
  if (/^El Club no está activo/.test(m) || m === 'Local no válido') return [409, 'local_no_disponible']
  if (/consentimiento|no válidos/i.test(m)) return [400, 'datos_invalidos']
  return [502, 'servicio']
}

async function rpc(env, fn, args) {
  const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '')
  // CLUB-AUD-06: sin la clave de club-web la base rechaza todo; sin ella, ni se intenta (falla cerrada).
  if (!RE_SUPABASE.test(url) || !env.SUPABASE_ANON_KEY || !env.CLUB_WEB_KEY) return json(503, { error: 'servicio_no_disponible' })
  let r
  try {
    r = await fetch(`${url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: {
        apikey: env.SUPABASE_ANON_KEY,
        Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
        'Content-Type': 'application/json',
        'x-club-web': env.CLUB_WEB_KEY,
      },
      body: JSON.stringify(args),
    })
  } catch {
    return json(502, { error: 'servicio' })
  }
  let data = null
  try { data = await r.json() } catch { /* cuerpo vacío */ }
  if (!r.ok) {
    const [st, code] = traducirError(data && data.message)
    return json(st, { error: code })
  }
  return json(200, { data })
}

async function leerCuerpo(request) {
  const txt = await request.text()
  if (txt.length > 2048) return null
  try { return JSON.parse(txt || '{}') } catch { return null }
}

function limpiarContacto(c) {
  if (!c || typeof c !== 'object') return null
  const s = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '')
  // LC-PRIV (Grok 63): la versión del aviso que vio el turista; la base exige que sea la vigente del local
  return { nombre: s(c.nombre, 80), whatsapp: s(c.whatsapp, 32), email: s(c.email, 254), optin: c.optin === true, acepto: s(c.acepto, 32).trim() }
}

/**
 * LC-DES-07: Turnstile (Cloudflare) en la autoalta y, desde Grok 24, en la creación del cupón. TURNSTILE_SECRET es secreto de Pages (en staging, la clave de
 * prueba de Cloudflare). Sin el secreto la autoalta responde 503 (falla cerrada). En el servidor local
 * (CLUB_DEV=1) se acepta el token «dev».
 * @returns {Promise<boolean|null>} true = humano · false = no · null = sin configurar
 */
export async function verificarTurnstile(env, token, ip) {
  if (env.CLUB_DEV === '1' && !env.TURNSTILE_SECRET) return token === 'dev'
  if (!env.TURNSTILE_SECRET) return null
  if (typeof token !== 'string' || token.length < 10 || token.length > 2048) return false
  try {
    const f = new FormData()
    f.append('secret', env.TURNSTILE_SECRET); f.append('response', token)
    if (ip && ip !== 'sin-ip') f.append('remoteip', ip)
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: f })
    const j = await r.json()
    return j && j.success === true
  } catch {
    return false
  }
}

const RE_AVISO = /^v[0-9A-Za-z.-]{1,30}$/

/**
 * CLAUDE-HALL-04: prefijo de red de la IP, para un tope además del de la IP (rotar IPs dentro de la misma red no lo
 * esquiva). IPv4 → /24 ("203.0.113.0/24"); IPv6 → /64 (los 4 primeros grupos, con «::» expandido). Otra cosa → la IP.
 */
export function prefijoRed(ip) {
  const s = String(ip || '').trim().toLowerCase()
  const v4 = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/)
  if (v4) return `${v4[1]}.${v4[2]}.${v4[3]}.0/24`
  if (s.includes(':') && /^[0-9a-f:]+$/.test(s)) {
    const [izq, der] = s.split('::')
    const a = izq ? izq.split(':') : []
    const b = der !== undefined && der !== '' ? der.split(':') : []
    const grupos = der === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b]
    if (grupos.length === 8) return `${grupos.slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':')}::/64`
  }
  return s || 'sin-ip'
}

/**
 * B2: «Agregar a Google Wallet». club-web llama al Edge `club-pase` (B1) con el mismo `x-club-web`; el Edge firma el
 * JWT. Devuelve solo `{ url }` y solo si es un link de Google Wallet. Errores con código fijo.
 */
async function walletGoogle(env, token) {
  const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '')
  if (!RE_SUPABASE.test(url) || !env.SUPABASE_ANON_KEY || !env.CLUB_WEB_KEY) return json(503, { error: 'servicio_no_disponible' })
  let r
  try {
    r = await fetch(`${url}/functions/v1/club-pase/google`, {
      method: 'POST',
      headers: { apikey: env.SUPABASE_ANON_KEY, 'Content-Type': 'application/json', 'x-club-web': env.CLUB_WEB_KEY },
      body: JSON.stringify({ token }),
    })
  } catch {
    return json(502, { error: 'servicio' })
  }
  let data = null
  try { data = await r.json() } catch { /* cuerpo vacío */ }
  if (r.status === 404) return json(404, { error: 'portal_invalido' })
  if (!r.ok) return json(r.status === 503 ? 503 : 502, { error: r.status === 503 ? 'servicio_no_disponible' : 'servicio' })
  const link = data && typeof data.url === 'string' ? data.url : ''
  if (!link.startsWith('https://pay.google.com/gp/v/save/')) return json(502, { error: 'servicio' })
  return json(200, { data: { url: link } })
}

/**
 * (12-nov) «Actualizar mi pase»: club-web llama a la ruta `actualizar` del Edge `club-pase` con el mismo `x-club-web`.
 * El Edge vuelve a escribir el pase de esa persona en Google con los datos de ahora. En el piloto no hay
 * sincronización automática: este botón es la única forma de poner el pase al día.
 * Devuelve `{ resultado }` ('actualizado' | 'sin_pase' | 'baja'); errores con código fijo.
 */
async function walletActualizar(env, token) {
  const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '')
  if (!RE_SUPABASE.test(url) || !env.SUPABASE_ANON_KEY || !env.CLUB_WEB_KEY) return json(503, { error: 'servicio_no_disponible' })
  let r
  try {
    r = await fetch(`${url}/functions/v1/club-pase/actualizar`, {
      method: 'POST',
      headers: { apikey: env.SUPABASE_ANON_KEY, 'Content-Type': 'application/json', 'x-club-web': env.CLUB_WEB_KEY },
      body: JSON.stringify({ token }),
    })
  } catch {
    return json(502, { error: 'servicio' })
  }
  let data = null
  try { data = await r.json() } catch { /* cuerpo vacío */ }
  if (r.status === 404) return json(404, { error: 'portal_invalido' })
  if (!r.ok) return json(r.status === 503 ? 503 : 502, { error: r.status === 503 ? 'servicio_no_disponible' : 'servicio' })
  const res = data && typeof data.resultado === 'string' ? data.resultado : ''
  if (!['actualizado', 'sin_pase', 'baja'].includes(res)) return json(502, { error: 'servicio' })
  return json(200, { data: { resultado: res } })
}

/** (28-dic) Pide algo al Edge `club-pase` con el token del portal. null = sin configurar; lanza si no hay red. */
function pedirPase(env, ruta, token) {
  const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '')
  if (!RE_SUPABASE.test(url) || !env.SUPABASE_ANON_KEY || !env.CLUB_WEB_KEY) return null
  return fetch(`${url}/functions/v1/club-pase/${ruta}`, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_ANON_KEY, 'Content-Type': 'application/json', 'x-club-web': env.CLUB_WEB_KEY },
    body: JSON.stringify({ token }),
  })
}

/** (28-dic) ¿El portal muestra «Agregar a Apple Wallet»? Cualquier duda (apagado, sin secretos, un error) es que no. */
async function walletAppleEstado(env, token) {
  let activo = false
  try {
    const r = await pedirPase(env, 'apple-estado', token)
    activo = !!r && r.status === 200 && (await r.json())?.activo === true
  } catch { /* no se muestra */ }
  return json(200, { data: { activo } })
}

/**
 * (28-dic) La tarjeta de Apple. El iPhone ABRE esta dirección (no la pide con fetch): por eso un error es una página corta y
 * no JSON. Solo pasa un .pkpass de verdad.
 */
const fallaApple = status => new Response(
    '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Club Satori</title>' +
    '<body style="font:18px system-ui;margin:3rem 1.5rem;text-align:center"><p>No pudimos preparar su tarjeta. Pruebe de nuevo en un rato.</p>' +
    '<p lang="en">We could not prepare your card. Please try again later.</p><p><a href="/p/">Volver · Back</a></p></body></html>',
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' } })
async function walletApple(env, token) {
  try {
    const r = await pedirPase(env, 'apple', token)
    if (!r) return fallaApple(503)
    if (r.status !== 200) return fallaApple([404, 503].includes(r.status) ? r.status : 502)
    const b = new Uint8Array(await r.arrayBuffer())
    if (r.headers.get('Content-Type') !== 'application/vnd.apple.pkpass' || b[0] !== 0x50 || b[1] !== 0x4b) return fallaApple(502)
    return new Response(b, { status: 200, headers: { 'Content-Type': 'application/vnd.apple.pkpass',
      'Content-Disposition': 'attachment; filename="club-satori.pkpass"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
  } catch { return fallaApple(502) }
}

/** Router de /api/*. `path` sin el prefijo /api/. */
export async function manejar(request, env, path) {
  const ip = request.headers.get('CF-Connecting-IP') || 'sin-ip'
  const n = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d)
  // Solo para el contador del servidor local; en Cloudflare los topes los fija cada binding (worker/wrangler.toml).
  const crearMax = n(env.RL_CREAR_MAX, 5), crearVent = n(env.RL_CREAR_VENTANA_S, 60)
  const leerMax = n(env.RL_LECTURA_MAX, 60), leerVent = n(env.RL_LECTURA_VENTANA_S, 60)
  const partes = String(path || '').split('/').filter(Boolean)
  const metodo = request.method

  // GET /api/salud → qué está configurado (sin valores): sirve para verificar los bindings en Pages.
  if (partes.length === 1 && partes[0] === 'salud') {
    if (metodo !== 'GET') return json(405, { error: 'metodo' })
    const ok = b => !!(b && typeof b.limit === 'function')
    return json(200, { rl_crear: ok(env.RL_CREAR), rl_leer: ok(env.RL_LEER), rl_equipo: ok(env.RL_EQUIPO), club_web_key: !!env.CLUB_WEB_KEY,
                       turnstile: !!env.TURNSTILE_SECRET,
                       supabase: RE_SUPABASE.test(String(env.SUPABASE_URL || '').replace(/\/+$/, '')) && !!env.SUPABASE_ANON_KEY })
  }

  // POST /api/cupon  {referente, turnstile}
  if (partes.length === 1 && partes[0] === 'cupon') {
    if (metodo !== 'POST') return json(405, { error: 'metodo' })
    { const ok = await limitar(env, 'crear', `crear:${ip}`, crearMax, crearVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
    // Grok 24: además, por prefijo de red (/24 o /64), como en el alta (rotar IPs dentro de la misma red no lo esquiva).
    { const ok = await limitar(env, 'crear', `crear-red:${prefijoRed(ip)}`, crearMax, crearVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
    const b = await leerCuerpo(request)
    const ref = typeof b?.referente === 'string' ? b.referente.trim().toUpperCase() : ''
    if (!RE_REF.test(ref)) return json(404, { error: 'referente_invalido' })
    // Grok 24: Turnstile también al crear el cupón (sin el secreto, 503: falla cerrada, como el alta).
    const humano = await verificarTurnstile(env, b?.turnstile, ip)
    if (humano === null) return json(503, { error: 'servicio_no_disponible' })
    if (!humano) return json(403, { error: 'verificacion' })
    return rpc(env, 'club_cupon_crear', { p_codigo_referente: ref, p_contacto: null })
  }

  // GET /api/locales  → locales con el Club encendido (LC-ML: la autoalta deja elegir si hay más de uno)
  if (partes.length === 1 && partes[0] === 'locales') {
    if (metodo !== 'GET') return json(405, { error: 'metodo' })
    { const ok = await limitar(env, 'leer', `leer:${ip}`, leerMax, leerVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
    return rpc(env, 'club_locales_activos', {})
  }

  // GET /api/cupon/:codigo  ·  POST /api/cupon/:codigo/contacto
  if (partes[0] === 'cupon' && partes.length >= 2) {
    const cod = String(partes[1]).toUpperCase()
    if (!RE_CUPON.test(cod)) return json(404, { error: 'cupon_invalido' })
    if (partes.length === 2) {
      if (metodo !== 'GET') return json(405, { error: 'metodo' })
      // 158 (verificador, menor a): el sondeo de la página del cupón abierta (`?sondeo=1`, ~3 por minuto y por pestaña) va
      // con su propia clave en RL_LEER: no le gasta el tope de lectura al portal ni a la primera carga de la misma IP
      // (hotel, wifi del local). Mismo binding y mismo tope (60/60 s) por clave: no hace falta tocar el Worker.
      const clave = new URL(request.url).searchParams.get('sondeo') === '1' ? `sondeo:${ip}` : `leer:${ip}`
      { const ok = await limitar(env, 'leer', clave, leerMax, leerVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
      return rpc(env, 'club_cupon_ver', { p_codigo: cod })
    }
    if (partes.length === 3 && partes[2] === 'contacto') {
      if (metodo !== 'POST') return json(405, { error: 'metodo' })
      { const ok = await limitar(env, 'crear', `contacto:${ip}`, crearMax, crearVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
      const b = await leerCuerpo(request)
      const c = limpiarContacto(b?.contacto)
      if (!c || !c.optin || !RE_AVISO.test(c.acepto)) return json(400, { error: 'datos_invalidos' })
      return rpc(env, 'club_cupon_contacto', { p_codigo: cod, p_contacto: c })
    }
    // 158: POST /api/cupon/:codigo/resena → marca (una sola vez, sin datos personales) que el turista tocó «Escribir una
    // reseña en Google». No lleva cuerpo. La base solo marca un cupón usado hace < 7 días de un local con link cargado.
    // Verificador, menor b: la marca es de mejor esfuerzo. El link a Google se abre en el navegador sin esperar esta
    // respuesta (un 429 acá no frena a nadie), y el tope va con el de lectura (60/60 s por IP, clave propia) y no con
    // el de crear (5/60 s): con IP compartida (hotel, wifi del local) no se pierden clics. Cada cupón se marca una sola
    // vez en la base, así que el tope holgado no abre nada.
    if (partes.length === 3 && partes[2] === 'resena') {
      if (metodo !== 'POST') return json(405, { error: 'metodo' })
      { const ok = await limitar(env, 'leer', `resena:${ip}`, leerMax, leerVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
      return rpc(env, 'club_cupon_resena_clic', { p_codigo: cod })
    }
  }

  // POST /api/baja  {llave}  → LC-PRIV (Grok 63) + 136 + 183: el turista borra su contacto con su llave de baja (128 bits).
  // 183 (10-nov): la llave viaja en el CUERPO, no en la ruta (no queda en los logs de acceso ni en un Referer). Ya no con
  // el código del cupón: ese código lo ve la caja y sirve para usar el cupón.
  if (partes.length === 1 && partes[0] === 'baja') {
    if (metodo !== 'POST') return json(405, { error: 'metodo' })
    const b = await leerCuerpo(request)
    const tok = typeof b?.llave === 'string' ? b.llave.trim().toLowerCase() : ''
    if (!RE_BAJA.test(tok)) return json(404, { error: 'baja_invalida' })
    { const ok = await limitar(env, 'crear', `baja-t:${ip}`, crearMax, crearVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
    return rpc(env, 'club_cupon_contacto_baja', { p_token: tok })
  }

  // POST /api/portal/:token/canje  → código de canje de un solo uso (R-01), 10 minutos
  if (partes.length === 3 && partes[0] === 'portal' && partes[2] === 'canje') {
    if (metodo !== 'POST') return json(405, { error: 'metodo' })
    { const ok = await limitar(env, 'crear', `canje:${ip}`, crearMax, crearVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
    const tok = String(partes[1]).toLowerCase()
    if (!RE_TOKEN.test(tok)) return json(404, { error: 'portal_invalido' })
    return rpc(env, 'club_canje_codigo_generar', { p_token: tok })
  }

  // POST /api/portal/:token/invitacion-codigo  → (mig 283) código /k/ del encargado para la invitación grupal, 10 minutos
  if (partes.length === 3 && partes[0] === 'portal' && partes[2] === 'invitacion-codigo') {
    if (metodo !== 'POST') return json(405, { error: 'metodo' })
    { const ok = await limitar(env, 'crear', `canje:${ip}`, crearMax, crearVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
    const tok = String(partes[1]).toLowerCase()
    if (!RE_TOKEN.test(tok)) return json(404, { error: 'portal_invalido' })
    return rpc(env, 'club_invitacion_codigo_generar', { p_token: tok })
  }

  // POST /api/alta  {nombre, whatsapp, acepto, mayor_edad, cumple_dia?, cumple_mes?, cumple_permiso?, ref?, turnstile}  → autoalta de socio (pendiente), LC-DES-07
  if (partes.length === 1 && partes[0] === 'alta') {
    if (metodo !== 'POST') return json(405, { error: 'metodo' })
    { const ok = await limitar(env, 'crear', `alta:${ip}`, crearMax, crearVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
    // CLAUDE-HALL-04: además, por prefijo de red (/24 o /64), con el mismo binding.
    { const ok = await limitar(env, 'crear', `alta-red:${prefijoRed(ip)}`, crearMax, crearVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
    const b = await leerCuerpo(request)
    if (!b || typeof b !== 'object') return json(400, { error: 'datos_invalidos' })
    const humano = await verificarTurnstile(env, b.turnstile, ip)
    if (humano === null) return json(503, { error: 'servicio_no_disponible' })
    if (!humano) return json(403, { error: 'verificacion' })
    const s = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '')
    const datos = { nombre: s(b.nombre, 80), whatsapp: s(b.whatsapp, 32), acepto: s(b.acepto, 32), ref: s(b.ref, 8).toUpperCase() }
    const local = s(b.local, 40)
    if (RE_LOCAL.test(local)) datos.local = local   // LC-ML: sin local válido, la base usa el único encendido
    if (datos.nombre.length < 2 || !datos.whatsapp || !RE_AVISO.test(datos.acepto)) return json(400, { error: 'datos_invalidos' })
    if (datos.ref && !RE_REF.test(datos.ref)) datos.ref = ''
    // D6 A (14-nov): mayor de 18 obligatorio (solo `true` literal); cumpleaños opcional, día y mes enteros y con el permiso.
    // La base valida lo mismo (159); acá solo se filtra la forma. Nunca se registra en logs.
    if (b.mayor_edad !== true) return json(400, { error: 'datos_invalidos' })
    datos.mayor_edad = true
    const cd = b.cumple_dia, cm = b.cumple_mes, cp = b.cumple_permiso
    if (cd !== undefined || cm !== undefined || cp !== undefined) {
      if (!Number.isInteger(cd) || !Number.isInteger(cm) || cp !== true) return json(400, { error: 'datos_invalidos' })
      if (cm < 1 || cm > 12 || cd < 1 || cd > [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][cm - 1]) return json(400, { error: 'datos_invalidos' })
      datos.cumple_dia = cd; datos.cumple_mes = cm; datos.cumple_permiso = true
    }
    return rpc(env, 'club_socio_autoalta', { p_datos: datos })
  }

  // mig 279 · /api/equipo/:token  (link de inscripción del equipo de un negocio)
  //   GET  → {negocio, local} para mostrar arriba (tope de lectura). Token viejo o negocio inactivo → 404 portal_invalido.
  //   POST {nombre, whatsapp, email?, optin_whatsapp?, optin_email?, mayor_edad, acepto, cumple_dia?, cumple_mes?, cumple_permiso?, turnstile}
  //        → el empleado queda como referente ACTIVO del negocio (D1). Tope propio de 15 por minuto por IP y por red y
  //        Turnstile; la base suma su tope por negocio y día y el dedup por WhatsApp. Nunca se registra en logs.
  if (partes.length === 2 && partes[0] === 'equipo') {
    const tok = String(partes[1]).toLowerCase()
    if (metodo === 'GET') {
      { const ok = await limitar(env, 'leer', `equipo:${ip}`, leerMax, leerVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
      if (!RE_TOKEN_EQUIPO.test(tok)) return json(404, { error: 'portal_invalido' })
      return rpc(env, 'club_negocio_inscripcion_ver', { p_token: tok })
    }
    if (metodo !== 'POST') return json(405, { error: 'metodo' })
    // ronda 2: 15 por minuto por IP y por red (RL_EQUIPO; en el servidor local, el mismo contador con tope 15)
    { const ok = await limitar(env, 'equipo', `equipo-alta:${ip}`, 15, 60); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
    { const ok = await limitar(env, 'equipo', `equipo-alta-red:${prefijoRed(ip)}`, 15, 60); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
    if (!RE_TOKEN_EQUIPO.test(tok)) return json(404, { error: 'portal_invalido' })
    const b = await leerCuerpo(request)
    if (!b || typeof b !== 'object') return json(400, { error: 'datos_invalidos' })
    const humano = await verificarTurnstile(env, b.turnstile, ip)
    if (humano === null) return json(503, { error: 'servicio_no_disponible' })
    if (!humano) return json(403, { error: 'verificacion' })
    const s = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '')
    const datos = { nombre: s(b.nombre, 80), whatsapp: s(b.whatsapp, 32), email: s(b.email, 254), acepto: s(b.acepto, 32),
                    optin_whatsapp: b.optin_whatsapp === true, optin_email: b.optin_email === true }
    if (datos.nombre.length < 2 || !datos.whatsapp || !RE_AVISO.test(datos.acepto)) return json(400, { error: 'datos_invalidos' })
    // ronda 2 (el dueño): mayor de 18 obligatorio, igual que el alta de socios (solo `true` literal)
    if (b.mayor_edad !== true) return json(400, { error: 'datos_invalidos' })
    datos.mayor_edad = true
    const cd = b.cumple_dia, cm = b.cumple_mes, cp = b.cumple_permiso
    if (cd !== undefined || cm !== undefined || cp !== undefined) {
      if (!Number.isInteger(cd) || !Number.isInteger(cm) || cp !== true) return json(400, { error: 'datos_invalidos' })
      if (cm < 1 || cm > 12 || cd < 1 || cd > [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][cm - 1]) return json(400, { error: 'datos_invalidos' })
      datos.cumple_dia = cd; datos.cumple_mes = cm; datos.cumple_permiso = true
    }
    return rpc(env, 'club_referente_autoalta_negocio', { p_token: tok, p_datos: datos })
  }

  // POST /api/pase/:token/canje  → código de canje desde el botón «Canjear» del pase (token de pase, CLUB-AUD-69)
  if (partes.length === 3 && partes[0] === 'pase' && partes[2] === 'canje') {
    if (metodo !== 'POST') return json(405, { error: 'metodo' })
    { const ok = await limitar(env, 'crear', `canje:${ip}`, crearMax, crearVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
    const tok = String(partes[1]).toLowerCase()
    if (!RE_TOKEN.test(tok)) return json(404, { error: 'portal_invalido' })
    return rpc(env, 'club_canje_codigo_generar_pase', { p_token_pase: tok })
  }

  // GET /api/portal/:token/retos  → retos de temporada baja con el avance del socio (mig 169). Mismo tope que leer el portal.
  if (partes.length === 3 && partes[0] === 'portal' && partes[2] === 'retos') {
    if (metodo !== 'GET') return json(405, { error: 'metodo' })
    { const ok = await limitar(env, 'leer', `retos:${ip}`, leerMax, leerVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
    const tok = String(partes[1]).toLowerCase()
    if (!RE_TOKEN.test(tok)) return json(404, { error: 'portal_invalido' })
    return rpc(env, 'club_portal_retos', { p_token: tok })
  }

  // GET /api/portal/:token/encargado  → portal del encargado de un negocio (mig 283). Mismo tope que leer el portal.
  if (partes.length === 3 && partes[0] === 'portal' && partes[2] === 'encargado') {
    if (metodo !== 'GET') return json(405, { error: 'metodo' })
    { const ok = await limitar(env, 'leer', `encargado:${ip}`, leerMax, leerVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
    const tok = String(partes[1]).toLowerCase()
    if (!RE_TOKEN.test(tok)) return json(404, { error: 'portal_invalido' })
    return rpc(env, 'club_portal_encargado', { p_token: tok })
  }

  // POST /api/portal/:token/baja  → baja del Local Club (link del aviso de privacidad)
  if (partes.length === 3 && partes[0] === 'portal' && partes[2] === 'baja') {
    if (metodo !== 'POST') return json(405, { error: 'metodo' })
    { const ok = await limitar(env, 'crear', `baja:${ip}`, crearMax, crearVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
    const tok = String(partes[1]).toLowerCase()
    if (!RE_TOKEN.test(tok)) return json(404, { error: 'portal_invalido' })
    return rpc(env, 'club_socio_baja_portal', { p_token: tok })
  }

  // POST /api/portal/:token/wallet  → link «Save to Google Wallet» (B2). Tope de «crear» por IP.
  if (partes.length === 3 && partes[0] === 'portal' && partes[2] === 'wallet') {
    if (metodo !== 'POST') return json(405, { error: 'metodo' })
    { const ok = await limitar(env, 'crear', `wallet:${ip}`, crearMax, crearVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
    const tok = String(partes[1]).toLowerCase()
    if (!RE_TOKEN.test(tok)) return json(404, { error: 'portal_invalido' })
    return walletGoogle(env, tok)
  }

  // POST /api/portal/:token/wallet/actualizar  → «Actualizar mi pase» (12-nov). Tope de «crear» por IP.
  if (partes.length === 4 && partes[0] === 'portal' && partes[2] === 'wallet' && partes[3] === 'actualizar') {
    if (metodo !== 'POST') return json(405, { error: 'metodo' })
    { const ok = await limitar(env, 'crear', `wallet-act:${ip}`, crearMax, crearVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
    const tok = String(partes[1]).toLowerCase()
    if (!RE_TOKEN.test(tok)) return json(404, { error: 'portal_invalido' })
    return walletActualizar(env, tok)
  }

  // (28-dic) GET /api/portal/:token/wallet/apple/estado → { activo } · GET /api/portal/:token/wallet/apple → el .pkpass
  if (partes[0] === 'portal' && partes[2] === 'wallet' && partes[3] === 'apple' && (partes.length === 4 || (partes.length === 5 && partes[4] === 'estado'))) {
    const estado = partes.length === 5
    if (metodo !== 'GET') return json(405, { error: 'metodo' })
    { const ok = estado ? await limitar(env, 'leer', `wallet-apple-estado:${ip}`, leerMax, leerVent) : await limitar(env, 'crear', `wallet-apple:${ip}`, crearMax, crearVent)
      // la tarjeta se ABRE en el navegador: el cliente nunca ve JSON
      if (ok === null) return estado ? json(503, { error: 'servicio_no_disponible' }) : fallaApple(503)
      if (!ok) return estado ? json(429, { error: 'demasiados_pedidos' }) : fallaApple(429) }
    const tok = String(partes[1]).toLowerCase()
    if (!RE_TOKEN.test(tok)) return estado ? json(404, { error: 'portal_invalido' }) : fallaApple(404)
    return estado ? walletAppleEstado(env, tok) : walletApple(env, tok)
  }

  // GET /api/portal/:token/avance  → «Visita 2 de 4» de los primeros 90 días (mig 168). Mismo tope que leer el portal.
  if (partes.length === 3 && partes[0] === 'portal' && partes[2] === 'avance') {
    if (metodo !== 'GET') return json(405, { error: 'metodo' })
    { const ok = await limitar(env, 'leer', `avance:${ip}`, leerMax, leerVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
    const tok = String(partes[1]).toLowerCase()
    if (!RE_TOKEN.test(tok)) return json(404, { error: 'portal_invalido' })
    return rpc(env, 'club_portal_avance', { p_token: tok })
  }

  // 167: POST /api/portal/:token/resena {accion}  → marca de la tarjeta «¿Nos cuenta cómo le fue?» del socio:
  // 'mostrada' | 'cerrada' | 'clic'. Sin datos personales (solo la hora en el pedido). La base solo marca el pedido que
  // toca (cada N visitas, máx. 1 cada X días) y responde {ok:true} siempre. De mejor esfuerzo, como el clic del cupón
  // (158): tope de lectura (60/60 s por IP) con clave propia, para no perder marcas con IP compartida.
  if (partes.length === 3 && partes[0] === 'portal' && partes[2] === 'resena') {
    if (metodo !== 'POST') return json(405, { error: 'metodo' })
    { const ok = await limitar(env, 'leer', `resena-socio:${ip}`, leerMax, leerVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
    const tok = String(partes[1]).toLowerCase()
    if (!RE_TOKEN.test(tok)) return json(404, { error: 'portal_invalido' })
    const b = await leerCuerpo(request)
    const accion = b && typeof b.accion === 'string' ? b.accion : ''
    if (!ACCIONES_RESENA.includes(accion)) return json(400, { error: 'datos_invalidos' })
    return rpc(env, 'club_portal_resena', { p_token: tok, p_accion: accion })
  }

  // 173 (D-cumple-1 A): /api/portal/:token/cumple
  //   GET  → {socio, tiene, puede_agregar} (nunca la fecha). Tope de lectura con clave propia.
  //   POST {dia, mes, permiso: true} → lo agrega UNA vez (la base rechaza la segunda: 409 cumple_ya_cargado). Tope de crear.
  //   El día y el mes nunca van a los logs.
  if (partes.length === 3 && partes[0] === 'portal' && partes[2] === 'cumple') {
    const tok = String(partes[1]).toLowerCase()
    if (metodo === 'GET') {
      { const ok = await limitar(env, 'leer', `cumple:${ip}`, leerMax, leerVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
      if (!RE_TOKEN.test(tok)) return json(404, { error: 'portal_invalido' })
      return rpc(env, 'club_portal_cumple', { p_token: tok })
    }
    if (metodo !== 'POST') return json(405, { error: 'metodo' })
    { const ok = await limitar(env, 'crear', `cumple:${ip}`, crearMax, crearVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
    if (!RE_TOKEN.test(tok)) return json(404, { error: 'portal_invalido' })
    const b = await leerCuerpo(request)
    const dia = b && b.dia, mes = b && b.mes
    if (!Number.isInteger(dia) || !Number.isInteger(mes) || b.permiso !== true) return json(400, { error: 'datos_invalidos' })
    if (mes < 1 || mes > 12 || dia < 1 || dia > [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mes - 1]) return json(400, { error: 'datos_invalidos' })
    return rpc(env, 'club_portal_cumple_agregar', { p_token: tok, p_dia: dia, p_mes: mes, p_permiso: true })
  }

  // GET /api/portal/:token
  if (partes.length === 2 && partes[0] === 'portal') {
    if (metodo !== 'GET') return json(405, { error: 'metodo' })
    { const ok = await limitar(env, 'leer', `leer:${ip}`, leerMax, leerVent); if (ok === null) return json(503, { error: 'servicio_no_disponible' }); if (!ok) return json(429, { error: 'demasiados_pedidos' }) }
    const tok = String(partes[1]).toLowerCase()
    if (!RE_TOKEN.test(tok)) return json(404, { error: 'portal_invalido' })
    return rpc(env, 'club_portal', { p_token: tok })
  }

  return json(404, { error: 'no_encontrado' })
}
