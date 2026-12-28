// (28-dic) Portal de PRUEBA: comprueba de verdad que el pedido pasó por Cloudflare Access. La base de staging tiene datos de personas, así que
// mirar que venga el encabezado no alcanza: cualquiera lo puede escribir. Se valida el token que firma Access (RS256):
//   firma con las claves públicas del equipo · emisor = el equipo · audiencia = ESTA aplicación · vencimiento.
// Corre en el Worker, que es el único que llega a la base: la Pages Function de prueba no contesta nada por su cuenta.
// Falla cerrada: sin TEAM_DOMAIN o POLICY_AUD (panel del Worker), o si las claves no se pueden leer, es que no.
// https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/
const RE_EQUIPO = /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/
const RE_AUD = /^[0-9a-f]{64}$/
const VIDA_CLAVES_MS = 10 * 60_000, ESPERA_MS = 5_000, HOLGURA_S = 60

const bytes = t => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
const parte = t => JSON.parse(new TextDecoder().decode(bytes(t)))

let guardadas = null   // { equipo, claves: Map(kid → jwk), en }
async function clavesDe(equipo, kid, ahora) {
  const g = guardadas?.equipo === equipo && ahora - guardadas.en < VIDA_CLAVES_MS ? guardadas : null
  // Una clave desconocida puede ser una rotación: se vuelven a leer, pero no más de una vez cada 30 segundos (un token inventado no hace trabajar)
  if (g && (g.claves.has(kid) || ahora - g.en < 30_000)) return g.claves
  const r = await fetch(`${equipo}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(ESPERA_MS) })
  if (r.status !== 200) throw new Error('claves')
  const j = await r.json()
  const claves = new Map((Array.isArray(j?.keys) ? j.keys : []).filter(k => k?.kty === 'RSA' && typeof k.kid === 'string').map(k => [k.kid, k]))
  guardadas = { equipo, claves, en: ahora }
  return claves
}

/** null = pasa. Si no, el motivo (código fijo; nunca el token). */
export async function motivoSinAcceso(request, env, ahora = Date.now()) {
  const equipo = String(env.TEAM_DOMAIN || '').trim().replace(/\/+$/, ''), aud = String(env.POLICY_AUD || '').trim()
  if (!RE_EQUIPO.test(equipo) || !RE_AUD.test(aud)) return 'falta_configurar_access'
  try {
    const partes = (request.headers.get('Cf-Access-Jwt-Assertion') || '').split('.')
    if (partes.length !== 3 || partes.join('').length > 8192) return 'sin_acceso'
    const cabeza = parte(partes[0]), datos = parte(partes[1])
    if (cabeza?.alg !== 'RS256' || typeof cabeza.kid !== 'string') return 'sin_acceso'
    const s = ahora / 1000
    if (datos?.iss !== equipo || !(Array.isArray(datos.aud) ? datos.aud : [datos.aud]).includes(aud)) return 'sin_acceso'
    if (typeof datos.exp !== 'number' || datos.exp <= s || (datos.nbf !== undefined && !(datos.nbf <= s + HOLGURA_S))) return 'sin_acceso'
    const jwk = (await clavesDe(equipo, cabeza.kid, ahora)).get(cabeza.kid)
    if (!jwk) return 'sin_acceso'
    const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
    const clave = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e }, RSA, false, ['verify'])
    return await crypto.subtle.verify(RSA, clave, bytes(partes[2]), new TextEncoder().encode(`${partes[0]}.${partes[1]}`)) ? null : 'sin_acceso'
  } catch { return 'sin_acceso' }
}
