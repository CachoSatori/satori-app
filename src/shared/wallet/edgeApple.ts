/**
 * Rutas de Apple Wallet del Edge `club-pase` (el de Google sigue en edgePase.ts, sin cambios). Módulo PURO.
 *
 *   POST /club-pase/apple          x-club-web        { token del portal } → el .pkpass
 *   POST /club-pase/apple-estado   x-club-web        { token del portal } → { activo }: si el portal muestra el botón
 *   POST /club-pase/apple-avisar   x-club-pase-sync  (cron del Worker) avisa a los iPhone con pases cambiados
 *   …    /club-pase/apple/v1/…     el servicio de actualización que llama el iPhone (Authorization: ApplePass <token del pase>)
 *
 * Falla cerrada: sin todos los secretos, o si no sirven juntos (`cargarIdentidad`), 503 sin tocar la base. La bandera
 * `club_config.wallet_apple_activo` del local de la persona apaga lo NUEVO (botón y emisión). El servicio y los avisos
 * siguen para los pases ya entregados: si no, al apagarla quedarían con créditos viejos y una baja no se anularía.
 */
import { armarPassJson, armarPkpass, tokenWebService } from './applePase.ts'
import { avisarApple, canalCertificado, type AbrirRed } from './appleAvisos.ts'
import { cargarIdentidad, ErrorIdentidad, type IdentidadApple, type SecretosApple } from './appleIdentidad.ts'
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
const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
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

async function leerJson(req: Request, tope: number): Promise<Record<string, unknown> | null> {
  try {
    const t = await req.text()
    const j = t.length > tope ? null : JSON.parse(t || '{}') as unknown
    return j && typeof j === 'object' && !Array.isArray(j) ? j as Record<string, unknown> : null
  } catch { return null }
}

/** Arma y firma el .pkpass de una persona. Quien está de baja o sin rol vigente sale anulado (`armarPassJson`). */
async function pkpass(datos: PaseDatos, id: IdentidadApple, supabaseUrl: string, ahora: Date): Promise<Uint8Array> {
  const pase = armarPassJson(datos, {
    passTypeIdentifier: id.passTypeId, teamIdentifier: id.teamId,
    webServiceURL: `${supabaseUrl.replace(/\/+$/, '')}/functions/v1/club-pase/apple`,
  }, await tokenWebService(id.secretoWs, datos.miembro_id))
  return armarPkpass(pase, imagenesApple(), { cert: id.cert, clave: id.clave, wwdr: id.wwdr }, ahora)
}
const respuestaPase = (b: Uint8Array, ahora: Date) => new Response(new Uint8Array(b), { status: 200, headers: {
  'Content-Type': TIPO_PKPASS, 'Content-Disposition': 'attachment; filename="club-satori.pkpass"',
  'Last-Modified': ahora.toUTCString(), 'Cache-Control': 'no-store' } })

export async function manejarApple(req: Request, ruta: RutaApple, d: DepsApple): Promise<Response> {
  const { env, rpc } = d, ahora = d.ahora ?? new Date()
  const entorno = entornoValido(env.WALLET_ENTORNO)
  if (!configurarBaseClub(env.CLUB_WEB_ORIGIN) || !entorno || !/^https:\/\//.test(env.SUPABASE_URL ?? '')) return noDisponible()

  // El portón va antes de leer los secretos: un pedido sin clave no hace trabajar al Edge ni averigua si está configurado mal.
  if (ruta.tipo !== 'servicio') {
    if (req.method !== 'POST') return json(405, { error: 'metodo' })
    const [clave, header] = ruta.tipo === 'avisar' ? [env.CLUB_PASE_SYNC_KEY, 'x-club-pase-sync'] : [env.CLUB_WEB_KEY, 'x-club-web']
    if (!clave || clave.length < 32) return noDisponible()
    if (!igualSeguro(req.headers.get(header) ?? '', clave)) return noAutorizado()
  }
  let id: IdentidadApple
  try { id = await cargarIdentidad(env, entorno, ahora) } catch (e) {
    const motivo = e instanceof ErrorIdentidad ? e.motivo : 'excepción'
    if (motivo !== 'falta un secreto') console.error('club-pase apple: configuración:', motivo)   // sin configurar es lo normal hasta que Apple active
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
  let archivo: Uint8Array
  try { archivo = await pkpass(datos, id, env.SUPABASE_URL as string, ahora) } catch { console.error('club-pase apple: no se pudo armar el pase'); return json(502, { error: 'servicio' }) }
  const e = await rpc('club_pase_emitido', { p_miembro: t.data, p_plataforma: 'apple', p_object_id: `${id.passTypeId}/${t.data}` })
  if (e.error) return json(502, { error: 'servicio' })
  return respuestaPase(archivo, ahora)
}

// ── Servicio de actualización (Apple, «Adding a Web Service to Update Passes») ───────────────────────────────────────
//   POST|DELETE v1/devices/{aparato}/registrations/{passTypeId}/{serie}   registrar (201 nuevo, 200 ya estaba) · borrar (200)
//   GET         v1/devices/{aparato}/registrations/{passTypeId}?passesUpdatedSince={marca}   200 lista · 204 nada nuevo
//   GET         v1/passes/{passTypeId}/{serie}                            200 pase · 304 sin cambios
//   POST        v1/log                                                   200
const diaCR = (ms: number) => new Date(ms - 6 * 3600_000).toISOString().slice(0, 10)

async function servicio(req: Request, x: string[], id: IdentidadApple, supabaseUrl: string, rpc: Rpc, ahora: Date): Promise<Response> {
  const noEsta = () => json(404, { error: 'no_encontrado' })
  if (x[0] !== 'v1') return noEsta()
  const autorizado = async (serie: string) => RE_UUID.test(serie)
    && igualSeguro(req.headers.get('authorization') ?? '', `ApplePass ${await tokenWebService(id.secretoWs, serie)}`)

  if (x[1] === 'log' && x.length === 2) {
    if (req.method !== 'POST') return json(405, { error: 'metodo' })
    const b = await leerJson(req, 16_384)
    // Sin autorización (así lo define Apple): pocas líneas, cortas y sin ids, tokens ni saltos de línea.
    const lineas = (Array.isArray(b?.logs) ? b.logs : []).filter((l): l is string => typeof l === 'string').slice(0, 5)
      .map(l => l.replace(/[0-9a-f-]{16,}/gi, '…').replace(/[^\p{L}\p{N}\p{P}\p{Zs}]/gu, ' ').slice(0, 200))
    if (lineas.length) console.warn('club-pase apple: el iPhone informa:', JSON.stringify(lineas))
    return vacio(200)
  }

  if (x[1] === 'passes' && x.length === 4) {
    if (req.method !== 'GET') return json(405, { error: 'metodo' })
    if (x[2] !== id.passTypeId) return noEsta()
    if (!await autorizado(x[3])) return noAutorizado()
    const desde = Date.parse(req.headers.get('if-modified-since') ?? '')
    if (Number.isFinite(desde) && desde <= ahora.getTime() && diaCR(desde) === diaCR(ahora.getTime())) {
      // 304 solo si es seguro: mismo día en Costa Rica (el mes y los vencimientos cambian sin evento) y último cambio con 2
      // minutos de margen (la hora del evento es la del comienzo de su transacción).
      const c = await rpc('club_apple_ultimo_cambio', { p_miembro: x[3] })
      const cambio = c.error || typeof c.data !== 'string' ? NaN : Date.parse(c.data)
      if (cambio < desde - 120_000) return vacio(304)
    }
    const p = await rpc('club_pase_datos', { p_miembro: x[3] })
    if (p.error) return json(502, { error: 'servicio' })
    if (p.data === null) return noEsta()
    if (validarDatos(p.data) !== null) return json(502, { error: 'contrato' })
    try { return respuestaPase(await pkpass(p.data as PaseDatos, id, supabaseUrl, ahora), ahora) }
    catch { console.error('club-pase apple: no se pudo armar el pase'); return json(502, { error: 'servicio' }) }
  }

  if (x[1] !== 'devices' || x[3] !== 'registrations' || (x.length !== 5 && x.length !== 6)) return noEsta()
  const aparato = x[2]
  if (!RE_APARATO.test(aparato) || x[4] !== id.passTypeId) return noEsta()
  if (x.length === 5) {
    if (req.method !== 'GET') return json(405, { error: 'metodo' })
    const marca = new URL(req.url).searchParams.get('passesUpdatedSince') ?? ''
    const r = await rpc('club_apple_cambiados', { p_aparato: aparato, p_tipo: id.passTypeId, p_desde: /^\d{1,18}$/.test(marca) ? marca : null })
    if (r.error) return json(502, { error: 'servicio' })
    return r.data === null ? vacio(204) : json(200, r.data)
  }
  if (req.method !== 'POST' && req.method !== 'DELETE') return json(405, { error: 'metodo' })
  if (!await autorizado(x[5])) return noAutorizado()
  if (req.method === 'DELETE') {
    const r = await rpc('club_apple_borrar', { p_aparato: aparato, p_tipo: id.passTypeId, p_miembro: x[5] })
    return r.error ? json(502, { error: 'servicio' }) : vacio(200)
  }
  const b = await leerJson(req, 2048)
  const push = typeof b?.pushToken === 'string' ? b.pushToken : ''
  if (!RE_PUSH.test(push)) return json(400, { error: 'datos_invalidos' })
  const r = await rpc('club_apple_registrar', { p_aparato: aparato, p_push_token: push, p_tipo: id.passTypeId, p_miembro: x[5] })
  if (r.error) return json(502, { error: 'servicio' })
  if (r.data === 'nuevo') return vacio(201)
  if (r.data === 'ya_estaba') return vacio(200)
  return r.data === 'tope' ? json(429, { error: 'demasiados_aparatos' }) : noEsta()
}
