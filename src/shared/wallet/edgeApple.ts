/**
 * Rutas de Apple Wallet del Edge `club-pase` (el de Google sigue en edgePase.ts, sin cambios). Módulo PURO.
 *
 *   POST /club-pase/apple          x-club-web        { token del portal } → el .pkpass
 *   POST /club-pase/apple-estado   x-club-web        { token del portal } → { activo }: si el portal muestra el botón
 *   POST /club-pase/apple-avisar   x-club-pase-sync  (cron del Worker) avisa a los iPhone con pases cambiados
 *   …    /club-pase/apple/v1/…     el servicio de actualización que llama el iPhone (Authorization: ApplePass <token del pase>)
 *
 * Apagado (ningún secreto cargado): el estado contesta «no» y el cron, que no hay nada que hacer; no es un error ni se registra.
 * Falla cerrada: con secretos a medias o que no sirven juntos (`cargarIdentidad`), 503 sin tocar la base, y se registra. La bandera
 * `club_config.wallet_apple_activo` del local de la persona apaga lo NUEVO (botón y emisión). El servicio y los avisos
 * siguen para los pases ya entregados: si no, al apagarla quedarían con créditos viejos y una baja no se anularía.
 */
import { armarPassAnulado, armarPassJson, armarPkpass, type ConfigApple, tokenWebService } from './applePase.ts'
import { avisarApple, canalCertificado, type AbrirRed } from './appleAvisos.ts'
import { cargarIdentidad, ErrorIdentidad, sinConfigurar, type IdentidadApple, type SecretosApple } from './appleIdentidad.ts'
import { imagenesApple } from './appleImagenes.ts'
import { igualSeguro, type Rpc } from './edgePase.ts'
import { configurarBaseClub, entornoValido, sinRolVigente, validarDatos, type PaseDatos } from './googlePase.ts'

export interface EnvApple extends SecretosApple {
  CLUB_WEB_KEY?: string
  CLUB_WEB_ORIGIN?: string
  CLUB_PASE_SYNC_KEY?: string
  WALLET_ENTORNO?: string
  /** La pone Supabase: de acá sale la dirección del servicio de actualización que va dentro del pase. */
  SUPABASE_URL?: string
}
export interface DepsApple { env: EnvApple; rpc: Rpc; abrirRed: AbrirRed; ahora?: Date }
export type RutaApple = { tipo: 'pase' | 'estado' | 'avisar' } | { tipo: 'servicio'; partes: string[] }

export const TIPO_PKPASS = 'application/vnd.apple.pkpass'
const RE_TOKEN = /^[0-9a-f]{64}$/
/** <persona>.<huella de sus tokens> (`club_apple_serie`): al regenerar o revocar cambia, y la tarjeta anterior queda reemplazada. */
const RE_SERIE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.[0-9a-f]{32}$/
const personaDe = (serie: string) => serie.slice(0, 36)
const RE_APARATO = /^[A-Za-z0-9_-]{8,128}$/
const RE_PUSH = /^[0-9a-f]{32,512}$/i

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } })
const vacio = (status: number, headers: Record<string, string> = {}) => new Response(null, { status, headers: { 'Cache-Control': 'no-store', ...headers } })
const noDisponible = () => json(503, { error: 'servicio_no_disponible' })
const noAutorizado = () => json(401, { error: 'no_autorizado' })

/** ¿Es una ruta de Apple? null = sigue el camino de Google. */
export function rutaApple(pathname: string): RutaApple | null {
  const s = pathname.split('/').filter(Boolean)
  const r = s.slice(s.indexOf('club-pase') + 1)
  if (r[0] === 'apple-estado' && r.length === 1) return { tipo: 'estado' }
  if (r[0] === 'apple-avisar' && r.length === 1) return { tipo: 'avisar' }
  if (r[0] !== 'apple') return null
  if (r.length === 1) return { tipo: 'pase' }
  try { return { tipo: 'servicio', partes: r.slice(1).map(decodeURIComponent) } } catch { return { tipo: 'servicio', partes: [] } }
}

/** Lee el cuerpo hasta `tope` bytes: corta por Content-Length y, si no viene o miente, mientras lee. null = se pasó. */
async function leerCuerpo(req: Request, tope: number): Promise<string | null> {
  if (Number(req.headers.get('content-length') ?? 0) > tope) return null
  const lector = req.body?.getReader()
  if (!lector) return ''
  const deco = new TextDecoder()
  let texto = '', n = 0
  for (;;) {
    const { done, value } = await lector.read()
    if (done) return texto + deco.decode()
    n += value.byteLength
    if (n > tope) { await lector.cancel().catch(() => {}); return null }
    texto += deco.decode(value, { stream: true })
  }
}
async function leerJson(req: Request, tope: number): Promise<Record<string, unknown> | null> {
  try {
    const t = await leerCuerpo(req, tope)
    const j = t === null ? null : JSON.parse(t || '{}') as unknown
    return j && typeof j === 'object' && !Array.isArray(j) ? j as Record<string, unknown> : null
  } catch { return null }
}

// Tope del servicio, por IP y por minuto, en la memoria de esta instancia: no guarda nada en la base ni cuesta. No es exacto
// (cada instancia cuenta lo suyo); lo caro ya está detrás del token de la tarjeta. Solo cuenta lo que NO trae un token válido.
const usos = new Map<string, number>()
let minuto = 0
function pasa(clave: string, tope: number, ahora: Date): boolean {
  const m = Math.floor(ahora.getTime() / 60_000)
  if (m !== minuto || usos.size > 5000) { usos.clear(); minuto = m }
  const n = (usos.get(clave) ?? 0) + 1
  usos.set(clave, n)
  return n <= tope
}

/**
 * La IP de quien llama: SOLO la que pone Cloudflare (`cf-connecting-ip`; pisa la que mande el cliente). `x-forwarded-for` se inventa.
 * Sin ella, o si es la que Cloudflare usa para TODOS los pedidos que salen de un Worker, null: no hay tope por IP. Es a propósito:
 * con una dirección compartida, uno solo dejaría a todos sin servicio. Qué mirar en staging: WALLET-APPLE-ACTIVACION.md §6.
 * En IPv6 cuenta la RED (/64), no la dirección: cada casa o teléfono recibe una entera y podría cambiar de dirección en cada pedido.
 */
function ipDe(req: Request): string | null {
  const ip = (req.headers.get('cf-connecting-ip') ?? '').trim().toLowerCase()
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return ip
  if (!/^[0-9a-f:.]{2,45}$/.test(ip) || !ip.includes(':')) return null
  let h: string
  try { h = new URL(`http://[${ip}]`).hostname.slice(1, -1) } catch { return null }   // la deja en su forma única
  const v4 = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h)                         // una IPv4 escrita como IPv6
  if (v4) return [v4[1], v4[2]].flatMap(x => { const n = parseInt(x, 16); return [n >> 8, n & 255] }).join('.')
  const [a, b] = h.split('::').map(x => (x ? x.split(':') : []))
  const red = (b ? [...a, ...Array<string>(8 - a.length - b.length).fill('0'), ...b] : a).slice(0, 4).join(':')
  return red === '2a06:98c0:3600:0' ? null : `${red}::/64`
}

/** Arma y firma el .pkpass. `pase` recibe la configuración y el token de esa serie. */
async function pkpass(pase: (cfg: ConfigApple, token: string) => Record<string, unknown>, serie: string, id: IdentidadApple, supabaseUrl: string, ahora: Date): Promise<Uint8Array> {
  const cfg = { passTypeIdentifier: id.passTypeId, teamIdentifier: id.teamId, webServiceURL: `${supabaseUrl.replace(/\/+$/, '')}/functions/v1/club-pase/apple` }
  return armarPkpass(pase(cfg, await tokenWebService(id.secretoWs, serie)), imagenesApple(), { cert: id.cert, clave: id.clave, wwdr: id.wwdr }, ahora)
}
const respuestaPase = (b: Uint8Array, ahora: Date) => new Response(new Uint8Array(b), { status: 200, headers: {
  'Content-Type': TIPO_PKPASS, 'Content-Disposition': 'attachment; filename="club-satori.pkpass"',
  'Last-Modified': ahora.toUTCString(), 'Cache-Control': 'no-store' } })

export async function manejarApple(req: Request, ruta: RutaApple, d: DepsApple): Promise<Response> {
  const { env, rpc } = d, ahora = d.ahora ?? new Date()
  // El portón va antes de leer los secretos: un pedido sin clave no hace trabajar al Edge ni averigua si está configurado mal.
  if (ruta.tipo !== 'servicio') {
    if (req.method !== 'POST') return json(405, { error: 'metodo' })
    const [clave, header] = ruta.tipo === 'avisar' ? [env.CLUB_PASE_SYNC_KEY, 'x-club-pase-sync'] : [env.CLUB_WEB_KEY, 'x-club-web']
    if (!clave || clave.length < 32) return noDisponible()
    if (!igualSeguro(req.headers.get(header) ?? '', clave)) return noAutorizado()
  }
  if (sinConfigurar(env)) return ruta.tipo === 'estado' ? json(200, { activo: false }) : ruta.tipo === 'avisar' ? json(200, { configurado: false }) : noDisponible()
  const entorno = entornoValido(env.WALLET_ENTORNO)
  if (!configurarBaseClub(env.CLUB_WEB_ORIGIN) || !entorno || !/^https:\/\//.test(env.SUPABASE_URL ?? '')) return noDisponible()
  let id: IdentidadApple
  try { id = await cargarIdentidad(env, entorno, ahora) } catch (e) {
    console.error('club-pase apple: configuración:', e instanceof ErrorIdentidad ? e.motivo : 'excepción')
    return noDisponible()
  }
  if (ruta.tipo === 'servicio') return servicio(req, ruta.partes, id, env.SUPABASE_URL as string, rpc, ahora)

  if (ruta.tipo === 'avisar') {
    try {
      const r = await avisarApple({ rpc, passTypeId: id.passTypeId, canal: canalCertificado(id, d.abrirRed) })
      if (r.errores.length) console.error('club-pase apple: avisos:', r.errores.join(' · '))
      return json(r.credencial ? 502 : 200, r)
    } catch { return json(502, { error: 'servicio' }) }
  }

  const b = await leerJson(req, 1024)
  if (!b) return json(400, { error: 'datos_invalidos' })
  const token = typeof b.token === 'string' ? b.token.trim().toLowerCase() : ''
  if (!RE_TOKEN.test(token)) return json(404, { error: 'portal_invalido' })
  const t = await rpc('club_pase_por_token', { p_token: token })
  if (t.error) return json(502, { error: 'servicio' })
  if (typeof t.data !== 'string') return json(404, { error: 'portal_invalido' })
  const a = await rpc('club_apple_activo', { p_miembro: t.data })
  if (a.error) return json(502, { error: 'servicio' })
  if (ruta.tipo === 'estado') return json(200, { activo: a.data === true })
  if (a.data !== true) return noDisponible()

  const p = await rpc('club_pase_datos', { p_miembro: t.data })
  if (p.error) return json(502, { error: 'servicio' })
  if (validarDatos(p.data) !== null) return json(502, { error: 'contrato' })
  const datos = p.data as PaseDatos
  if (datos.estado === 'baja' || sinRolVigente(datos)) return json(404, { error: 'portal_invalido' })
  // La serie se lee DESPUÉS de los datos: si se regenera en el medio, sale la serie nueva, nunca una vieja con el link nuevo.
  const s = await rpc('club_apple_serie', { p_miembro: t.data })
  if (s.error || typeof s.data !== 'string' || !RE_SERIE.test(s.data)) return json(502, { error: 'servicio' })
  const serie = s.data
  let archivo: Uint8Array
  try { archivo = await pkpass((cfg, tok) => armarPassJson(datos, cfg, tok, serie), serie, id, env.SUPABASE_URL as string, ahora) } catch { console.error('club-pase apple: no se pudo armar el pase'); return json(502, { error: 'servicio' }) }
  const e = await rpc('club_pase_emitido', { p_miembro: t.data, p_plataforma: 'apple', p_object_id: `${id.passTypeId}/${serie}` })
  if (e.error) return json(502, { error: 'servicio' })
  return respuestaPase(archivo, ahora)
}

// ── Servicio de actualización (Apple, «Adding a Web Service to Update Passes») ───────────────────────────────────────
//   POST|DELETE v1/devices/{aparato}/registrations/{passTypeId}/{serie}   registrar (201 nuevo, 200 ya estaba) · borrar (200)
//   GET         v1/devices/{aparato}/registrations/{passTypeId}?passesUpdatedSince={marca}   200 lista · 204 nada nuevo
//   GET         v1/passes/{passTypeId}/{serie}                            200 pase · 304 sin cambios
//   POST        v1/log                                                   200
const TOPE_IP = 120
const diaCR = (ms: number) => new Date(ms - 6 * 3600_000).toISOString().slice(0, 10)

async function servicio(req: Request, x: string[], id: IdentidadApple, supabaseUrl: string, rpc: Rpc, ahora: Date): Promise<Response> {
  const noEsta = () => json(404, { error: 'no_encontrado' })
  if (x[0] !== 'v1') return noEsta()
  const autorizado = async (serie: string) => RE_SERIE.test(serie)
    && igualSeguro(req.headers.get('authorization') ?? '', `ApplePass ${await tokenWebService(id.secretoWs, serie)}`)
  const sinTope = () => { const ip = ipDe(req); return ip === null || pasa(`ip:${ip}`, TOPE_IP, ahora) }
  const muchos = () => json(429, { error: 'demasiados_pedidos' })
  const rechazo = () => (sinTope() ? noAutorizado() : muchos())

  if (x[1] === 'log' && x.length === 2) {
    if (req.method !== 'POST') return json(405, { error: 'metodo' })
    if (!pasa('log', 20, ahora)) return vacio(200)   // 20 por minuto alcanzan para diagnosticar; el resto se descarta sin leer
    const b = await leerJson(req, 16_384)
    // Sin autorización (así lo define Apple): pocas líneas, cortas y sin ids, tokens, correos, teléfonos ni saltos de línea.
    const lineas = (Array.isArray(b?.logs) ? b.logs : []).filter((l): l is string => typeof l === 'string').slice(0, 5)
      .map(l => l.slice(0, 2000).replace(/\S+(@|%40)\S+/gi, '…').replace(/[\w-]{16,}/g, '…').replace(/\+?\d(?:[\s().-]*\d){6,}/g, '…').replace(/[^\p{L}\p{N}\p{P}\p{Zs}]/gu, ' ').slice(0, 200))
    if (lineas.length) console.warn('club-pase apple: el iPhone informa:', JSON.stringify(lineas))
    return vacio(200)
  }

  if (x[1] === 'passes' && x.length === 4) {
    if (req.method !== 'GET') return json(405, { error: 'metodo' })
    if (x[2] !== id.passTypeId) return noEsta()
    if (!await autorizado(x[3])) return rechazo()
    const desde = Date.parse(req.headers.get('if-modified-since') ?? '')
    if (Number.isFinite(desde) && desde <= ahora.getTime() && diaCR(desde) === diaCR(ahora.getTime())) {
      // 304 solo si es seguro: mismo día en Costa Rica (el mes y los vencimientos cambian sin evento) y último cambio con 2
      // minutos de margen (la hora del evento es la del comienzo de su transacción).
      const c = await rpc('club_apple_ultimo_cambio', { p_miembro: personaDe(x[3]) })
      const cambio = c.error || typeof c.data !== 'string' ? NaN : Date.parse(c.data)
      if (cambio < desde - 120_000) return vacio(304)
    }
    // Datos primero y serie después: si la serie sigue vigente, los datos son de cuando esta tarjeta valía.
    const p = await rpc('club_pase_datos', { p_miembro: personaDe(x[3]) })
    const s = await rpc('club_apple_serie', { p_miembro: personaDe(x[3]) })
    if (p.error || s.error) return json(502, { error: 'servicio' })
    if (p.data === null) return noEsta()
    const vigente = s.data === x[3]
    if (vigente && validarDatos(p.data) !== null) return json(502, { error: 'contrato' })
    // Una tarjeta reemplazada o revocada solo puede bajar SU anulación, sin ningún dato: así no queda mostrando un saldo viejo.
    try { return respuestaPase(await pkpass((cfg, tok) => vigente ? armarPassJson(p.data as PaseDatos, cfg, tok, x[3])
      : armarPassAnulado(x[3], cfg, tok, s.data === null ? 'sin_vigencia' : 'reemplazada'), x[3], id, supabaseUrl, ahora), ahora) }
    catch { console.error('club-pase apple: no se pudo armar el pase'); return json(502, { error: 'servicio' }) }
  }

  if (x[1] !== 'devices' || x[3] !== 'registrations' || (x.length !== 5 && x.length !== 6)) return noEsta()
  const aparato = x[2]
  if (!RE_APARATO.test(aparato) || x[4] !== id.passTypeId) return noEsta()
  if (x.length === 5) {
    if (req.method !== 'GET') return json(405, { error: 'metodo' })
    if (!sinTope()) return muchos()   // Apple la pide sin token: es la única que consulta la base así
    const marca = new URL(req.url).searchParams.get('passesUpdatedSince') ?? ''
    const r = await rpc('club_apple_cambiados', { p_aparato: aparato, p_tipo: id.passTypeId, p_desde: /^\d{1,18}$/.test(marca) ? marca : null })
    if (r.error) return json(502, { error: 'servicio' })
    return r.data === null ? vacio(204) : json(200, r.data)
  }
  if (req.method !== 'POST' && req.method !== 'DELETE') return json(405, { error: 'metodo' })
  if (!await autorizado(x[5])) return rechazo()
  if (req.method === 'DELETE') {
    const r = await rpc('club_apple_borrar', { p_aparato: aparato, p_tipo: id.passTypeId, p_serie: x[5] })
    return r.error ? json(502, { error: 'servicio' }) : vacio(200)
  }
  const b = await leerJson(req, 2048)
  const push = typeof b?.pushToken === 'string' ? b.pushToken : ''
  if (!RE_PUSH.test(push)) return json(400, { error: 'datos_invalidos' })
  const r = await rpc('club_apple_registrar', { p_aparato: aparato, p_push_token: push, p_tipo: id.passTypeId, p_serie: x[5] })
  if (r.error) return json(502, { error: 'servicio' })
  if (r.data === 'nuevo') return vacio(201)
  if (r.data === 'ya_estaba') return vacio(200)
  return r.data === 'reemplazada' ? noAutorizado() : noEsta()
}
