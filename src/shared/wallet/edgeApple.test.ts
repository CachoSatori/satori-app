// Rutas de Apple del Edge club-pase, con una base simulada y certificados FALSOS generados en memoria. La mitad de la base
// (qué se marca y qué no se pierde) la prueba scripts/sql/328_pruebas.py; el recorrido entero, scripts/club/apple_wallet_e2e.mjs.
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { inflateRawSync } from 'node:zlib'
import { manejarApple, rutaApple, TIPO_PKPASS, type EnvApple } from './edgeApple'
import { tokenWebService } from './applePase'
import { imagenesApple } from './appleImagenes'
import { avisarApple, canalCertificado, HOST_APNS, type AbrirRed, type RedCertificado } from './appleAvisos'
import { cargarIdentidad, PASS_TYPE_ID, type IdentidadApple } from './appleIdentidad'
import { manejarPase, type Rpc } from './edgePase'
import { secretosFalsos, EQUIPO_FALSO } from './certPrueba'
import type { PaseDatos } from './googlePase'

const M = '00000000-0000-4000-8000-00000000beef'
const S1 = `${M}.${'1'.repeat(32)}`, S2 = `${M}.${'2'.repeat(32)}`   // la serie vigente y otra (antes o después de regenerar)
const TOKEN = 'c'.repeat(64), WEB = 'k'.repeat(40), SYNC = 's'.repeat(40), PUSH = 'ab'.repeat(32)
const TIPO = PASS_TYPE_ID.stg
const AHORA = new Date('2026-12-28T18:00:00Z')
const datos = (over: Partial<PaseDatos> = {}): PaseDatos => ({
  contrato: 1, miembro_id: M, version: 7, actualizado_en: '2026-12-28T17:59:00Z', nombre_pila: 'Beto', estado: 'activo',
  local: { id: 'local-prueba', nombre: 'Local Prueba' }, pestanas: ['anfitrion'],
  codigo_barras: { tipo: 'cupones', valor: 'https://club.ejemplo.test/r/ABCD2345' }, socio: null,
  anfitrion: { activo: true, tipo: 'referente', codigo_publico: 'ABCD2345', qr_url: 'https://club.ejemplo.test/r/ABCD2345',
               personas: 12, creditos: 2, personas_proximo_medio: 3, valor_credito_crc: 18000, referidos_mes: 6, creditos_ganados_mes: 1 },
  promociones: [], canjear_url: `https://club.ejemplo.test/w/${'d'.repeat(64)}`, ...over,
})
let env: EnvApple, prod: Awaited<ReturnType<typeof secretosFalsos>>, id: IdentidadApple
beforeAll(async () => {
  prod = await secretosFalsos('prod')
  env = { ...await secretosFalsos('stg'), CLUB_WEB_KEY: WEB, CLUB_PASE_SYNC_KEY: SYNC, CLUB_WEB_ORIGIN: 'https://club.ejemplo.test',
          WALLET_ENTORNO: 'stg', SUPABASE_URL: 'https://proyecto.ejemplo.test' }
  id = await cargarIdentidad(env, 'stg', AHORA)
})
let logs: string[] = []
beforeEach(() => {
  logs = []
  for (const k of ['error', 'warn', 'log'] as const) vi.spyOn(console, k).mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(' ')) })
})

type R = { data: unknown; error: { message: string } | null }
function base(resp: Record<string, unknown> = {}) {
  const llamadas: Array<{ fn: string; args: Record<string, unknown> }> = []
  const def: Record<string, unknown> = { club_pase_por_token: M, club_apple_activo: true, club_pase_datos: datos(), club_pase_emitido: null, club_apple_serie: S1, ...resp }
  const rpc: Rpc = async (fn, args) => {
    llamadas.push({ fn, args })
    const v = def[fn]
    if (v instanceof Error) return { data: null, error: { message: `detalle interno ${v.message}` } }
    return { data: v === undefined ? null : v, error: null } satisfies R
  }
  return { rpc, llamadas, fns: () => llamadas.map(l => l.fn) }
}
const sinRed: AbrirRed = () => { throw new Error('no se esperaba red') }
const pedir = (ruta: string, init: RequestInit, rpc: Rpc, e = env, abrirRed = sinRed) => {
  const url = `https://proyecto.ejemplo.test/club-pase/${ruta}`
  return manejarApple(new Request(url, init), rutaApple(new URL(url).pathname)!, { env: e, rpc, abrirRed, ahora: AHORA })
}
const post = (cuerpo: unknown = { token: TOKEN }, headers: Record<string, string> = { 'x-club-web': WEB }): RequestInit => ({ method: 'POST', headers, body: JSON.stringify(cuerpo) })
const auth = async (serie = S1) => ({ authorization: `ApplePass ${await tokenWebService(env.APPLE_PASS_WS_SECRET!, serie)}` })

/** Lee un archivo del .pkpass (zip sin comprimir). */
function leer(zip: Uint8Array, nombre: string): Uint8Array | null {
  const b = Buffer.from(zip)
  for (let i = 0; b.readUInt32LE(i) === 0x04034b50;) {
    const n = b.readUInt16LE(i + 26), t = b.readUInt32LE(i + 18), ini = i + 30 + n + b.readUInt16LE(i + 28)
    if (b.toString('utf8', i + 30, i + 30 + n) === nombre) return b.readUInt16LE(i + 8) ? inflateRawSync(b.subarray(ini, ini + t)) : b.subarray(ini, ini + t)
    i = ini + t
  }
  return null
}
const paseDe = async (r: Response) => JSON.parse(Buffer.from(leer(new Uint8Array(await r.arrayBuffer()), 'pass.json')!).toString('utf8'))

describe('emitir (/club-pase/apple)', () => {
  it('token → persona → bandera → datos → .pkpass con su tipo, y queda registrado', async () => {
    const b = base()
    const r = await pedir('apple', post(), b.rpc)
    expect(r.status).toBe(200)
    expect(r.headers.get('Content-Type')).toBe(TIPO_PKPASS)
    expect(r.headers.get('Cache-Control')).toBe('no-store')
    expect(b.fns()).toEqual(['club_pase_por_token', 'club_apple_activo', 'club_pase_datos', 'club_apple_serie', 'club_pase_emitido'])   // la serie, después de los datos
    expect(b.llamadas[4].args).toEqual({ p_miembro: M, p_plataforma: 'apple', p_object_id: `${TIPO}/${S1}` })
    const p = await paseDe(r)
    expect(p).toMatchObject({ passTypeIdentifier: TIPO, teamIdentifier: EQUIPO_FALSO, serialNumber: S1, sharingProhibited: true,
                              webServiceURL: 'https://proyecto.ejemplo.test/functions/v1/club-pase/apple' })
    expect(`ApplePass ${p.authenticationToken}`).toBe((await auth()).authorization)
    expect(p.storeCard.primaryFields[0].value).toBe('₡36.000 disponibles')
    expect(JSON.stringify(p)).not.toContain(TOKEN)   // nunca el token del portal
  })
  it('falla cerrada: sin CUALQUIERA de los secretos → 503, sin tocar la base, en todas las rutas', async () => {
    const claves = ['APPLE_PASS_TYPE_ID', 'APPLE_TEAM_ID', 'APPLE_PASS_CERT', 'APPLE_PASS_KEY', 'APPLE_WWDR_CERT', 'APPLE_PASS_WS_SECRET', 'CLUB_WEB_ORIGIN', 'WALLET_ENTORNO', 'SUPABASE_URL'] as const
    for (const k of claves) {
      const b = base()
      expect((await pedir('apple', post(), b.rpc, { ...env, [k]: undefined })).status, k).toBe(503)
      expect((await pedir(`apple/v1/passes/${TIPO}/${S1}`, { headers: await auth() }, b.rpc, { ...env, [k]: undefined })).status, k).toBe(503)
      expect((await pedir('apple-avisar', post({}, { 'x-club-pase-sync': SYNC }), b.rpc, { ...env, [k]: undefined })).status, k).toBe(503)
      expect(b.llamadas, k).toEqual([])
    }
    const b = base()
    expect((await pedir('apple', post(), b.rpc, { ...env, CLUB_WEB_KEY: undefined })).status).toBe(503)
    expect((await pedir('apple-avisar', post({}, { 'x-club-pase-sync': '' }), b.rpc, { ...env, CLUB_PASE_SYNC_KEY: '' })).status).toBe(503)
    expect(b.llamadas).toEqual([])
  })
  it('apagado (ningún secreto de Apple): el botón «no», el cron sin nada que hacer, y ni un error ni un renglón en el registro', async () => {
    const apagado = Object.fromEntries(Object.entries(env).filter(([k]) => !k.startsWith('APPLE_')))
    const b = base()
    const estado = await pedir('apple-estado', post(), b.rpc, apagado), cron = await pedir('apple-avisar', post({}, { 'x-club-pase-sync': SYNC }), b.rpc, apagado)
    expect([estado.status, await estado.json(), cron.status, await cron.json()]).toEqual([200, { activo: false }, 200, { configurado: false }])
    expect((await pedir('apple', post(), b.rpc, apagado)).status).toBe(503)
    expect((await pedir('apple-estado', post({}, {}), b.rpc, apagado)).status).toBe(401)
    expect([b.llamadas, logs]).toEqual([[], []])
    // a medias sí es un error, y se ve
    expect((await pedir('apple-avisar', post({}, { 'x-club-pase-sync': SYNC }), b.rpc, { ...env, APPLE_PASS_KEY: '' })).status).toBe(503)
    expect(logs).toHaveLength(1)
  })
  it('bandera apagada → 503 y no lee ni registra el pase; el estado lo dice', async () => {
    for (const v of [false, null, 'true']) {
      const b = base({ club_apple_activo: v })
      expect((await pedir('apple', post(), b.rpc)).status).toBe(503)
      expect(b.fns()).toEqual(['club_pase_por_token', 'club_apple_activo'])
      expect(await (await pedir('apple-estado', post(), b.rpc)).json()).toEqual({ activo: false })
    }
    expect(await (await pedir('apple-estado', post(), base().rpc)).json()).toEqual({ activo: true })
    expect((await pedir('apple-estado', post(), base({ club_apple_activo: new Error('no existe la función') }).rpc)).status).toBe(502)   // sin la 328 aplicada
  })
  it('mismo portón y mismos errores que Google', async () => {
    const google = { CLUB_WEB_KEY: WEB, CLUB_WEB_ORIGIN: env.CLUB_WEB_ORIGIN, WALLET_ENTORNO: 'stg', GOOGLE_WALLET_ISSUER_ID: '3388000000012345678', GOOGLE_WALLET_SA_KEY: '{}' }
    const casos: Array<[string, RequestInit, number]> = [
      ['otro método', { method: 'GET' }, 405], ['sin clave', post({ token: TOKEN }, {}), 401], ['clave mala', post({ token: TOKEN }, { 'x-club-web': 'x'.repeat(40) }), 401],
      ['cuerpo roto', { method: 'POST', headers: { 'x-club-web': WEB }, body: '{' }, 400], ['cuerpo enorme', post({ token: TOKEN, x: 'x'.repeat(2000) }), 400],
      ['token con otra forma', post({ token: 'abc' }), 404],
    ]
    for (const [n, init, st] of casos) {
      const b = base(), a = await pedir('apple', init, b.rpc)
      const g = await manejarPase(new Request('https://x.test/club-pase/google', init), 'google', google, b.rpc, async () => { throw new Error('red') }, AHORA)
      expect([a.status, await a.json()], n).toEqual([st, await g.json()])
      expect(g.status, n).toBe(st)
      expect(b.llamadas, n).toEqual([])
    }
    expect((await pedir('apple', post(), base({ club_pase_por_token: null }).rpc)).status).toBe(404)
    for (const d of [datos({ estado: 'baja' }), datos({ anfitrion: null })]) expect((await pedir('apple', post(), base({ club_pase_datos: d }).rpc)).status).toBe(404)
    for (const fn of ['club_pase_por_token', 'club_apple_activo', 'club_pase_datos', 'club_apple_serie', 'club_pase_emitido']) {
      const r = await pedir('apple', post(), base({ [fn]: new Error('x') }).rpc)
      expect([r.status, await r.json()], fn).toEqual([502, { error: 'servicio' }])   // nunca el mensaje de la base
    }
  })
})

describe('identidad: los secretos tienen que servir juntos', () => {
  const motivo = async (s: object, entorno: 'prod' | 'stg' = 'stg') => cargarIdentidad({ ...env, ...s }, entorno, AHORA).then(() => 'ok', e => e.motivo as string)
  it('staging y prod no se mezclan, por ninguno de los tres lados', async () => {
    expect(await motivo({})).toBe('ok')
    expect(await motivo({}, 'prod')).toMatch(/no es el de este ambiente/)                                 // Pass Type ID de staging en prod
    expect(await motivo(prod)).toMatch(/no es el de este ambiente/)                                        // y al revés
    expect(await motivo({ ...prod, APPLE_PASS_TYPE_ID: TIPO })).toMatch(/otro Pass Type ID/)               // certificado de prod con el ID de staging
    const b = base()
    expect((await pedir('apple', post(), b.rpc, { ...env, WALLET_ENTORNO: 'prod' })).status).toBe(503)
    expect(b.llamadas).toEqual([])
  })
  it('otro equipo, otra clave, otro intermedio, vencido o ilegible', async () => {
    const otro = await secretosFalsos('stg')
    expect(await motivo({ APPLE_TEAM_ID: 'OTROEQUIPO' })).toMatch(/otro equipo/)
    expect(await motivo({ APPLE_PASS_KEY: otro.APPLE_PASS_KEY })).toMatch(/no es la del certificado/)
    expect(await motivo({ APPLE_WWDR_CERT: otro.APPLE_PASS_CERT })).toMatch(/WWDR/)
    expect(await motivo({ APPLE_WWDR_CERT: otro.APPLE_WWDR_CERT })).toMatch(/WWDR/)   // se llama igual, pero no fue el que firmó
    expect(await motivo(await secretosFalsos('stg', { hasta: '261201000000Z' }))).toMatch(/vencido/)
    expect(await motivo({ APPLE_PASS_CERT: 'cualquier cosa' })).toMatch(/leer un certificado/)
    expect(await motivo({ APPLE_PASS_KEY: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----' })).toMatch(/leer la clave/)
    expect(await motivo({ APPLE_PASS_WS_SECRET: 'corto' })).toMatch(/corto/)
  })
  it('lo ya comprobado no se repite, pero el vencimiento se mira siempre', async () => {
    expect(await motivo({})).toBe('ok')
    const verificar = vi.spyOn(crypto.subtle, 'verify')
    expect(await motivo({})).toBe('ok')
    expect(verificar).not.toHaveBeenCalled()
    verificar.mockRestore()
    await expect(cargarIdentidad(env, 'stg', new Date('2036-11-02T00:00:00Z'))).rejects.toThrow('vencido')
  })
  it('ningún error ni log lleva la clave, el certificado ni el secreto', async () => {
    const otro = await secretosFalsos('stg')
    const r: string[] = []
    for (const e of [{ APPLE_PASS_KEY: otro.APPLE_PASS_KEY }, { APPLE_PASS_KEY: env.APPLE_PASS_KEY!.replace('BEGIN', 'INICIO') }, { APPLE_TEAM_ID: 'OTROEQUIPO' }]) {
      r.push(await (await pedir('apple', post(), base().rpc, { ...env, ...e })).text())
    }
    const todo = [...logs, ...r].join('\n')
    expect(logs.length).toBe(3)
    for (const s of [env, otro]) for (const v of [s.APPLE_PASS_KEY!, s.APPLE_PASS_CERT!]) for (const l of v.split('\n').filter(x => x.length > 20 && !x.includes('-----'))) expect(todo).not.toContain(l)
    expect(todo).not.toContain(env.APPLE_PASS_WS_SECRET)
  })
})

describe('regenerar o revocar: la tarjeta anterior deja de servir', () => {
  const bajar = async (serie: string, vigente: string | null) => {
    const r = await pedir(`apple/v1/passes/${TIPO}/${serie}`, { headers: await auth(serie) }, base({ club_apple_serie: vigente }).rpc)
    return { status: r.status, p: await paseDe(r) }
  }
  it('el token viejo solo baja SU anulación: ni saldo, ni nombre, ni código, ni el link de canje nuevo', async () => {
    for (const [vigente, texto] of [[S2, 'Agréguela de nuevo desde su portal'], [null, 'Consulte en Satori']] as const) {
      const { status, p } = await bajar(S1, vigente)
      expect(status).toBe(200)
      expect(p).toMatchObject({ voided: true, serialNumber: S1, sharingProhibited: true })
      expect(p.storeCard.secondaryFields[0].value).toBe(texto)
      expect(JSON.stringify(p).includes('Pida su link nuevo a Satori')).toBe(vigente !== null)
      expect(JSON.stringify(p)).not.toMatch(/₡|Beto|ABCD2345|\/w\/|\/r\/|d{64}/)
    }
    expect((await bajar(S2, S2)).p).toMatchObject({ serialNumber: S2, storeCard: { headerFields: [{ value: 'Beto' }] } })
  })
  it('cada serie tiene su token: el de la vieja no abre la nueva, ni al revés', async () => {
    for (const [pide, conToken] of [[S1, S2], [S2, S1]]) {
      const b = base()
      expect((await pedir(`apple/v1/passes/${TIPO}/${pide}`, { headers: await auth(conToken) }, b.rpc)).status).toBe(401)
      expect(b.llamadas).toEqual([])
    }
  })
  it('revocado: ni botón ni tarjeta nueva', async () => {
    expect((await pedir('apple', post(), base({ club_apple_serie: null }).rpc)).status).toBe(502)   // la bandera ya da «no» (328): esto es el cinturón
  })
})

describe('servicio de actualización (lo que llama el iPhone)', () => {
  const reg = `apple/v1/devices/aparato-de-prueba/registrations/${TIPO}/${S1}`
  it('registrar: 201 nuevo, 200 ya estaba, 401 si ya se reemplazó, 404 sin persona', async () => {
    for (const [v, st] of [['nuevo', 201], ['ya_estaba', 200], ['reemplazada', 401], ['sin_miembro', 404]] as const) {
      const b = base({ club_apple_registrar: v })
      expect((await pedir(reg, { method: 'POST', headers: await auth(), body: JSON.stringify({ pushToken: PUSH }) }, b.rpc)).status, v).toBe(st)
      expect(b.llamadas).toEqual([{ fn: 'club_apple_registrar', args: { p_aparato: 'aparato-de-prueba', p_push_token: PUSH, p_tipo: TIPO, p_serie: S1 } }])
    }
    for (const cuerpo of ['', '{"pushToken":"no hex"}', '{"pushToken":123}', '[]']) {
      const b = base()
      expect((await pedir(reg, { method: 'POST', headers: await auth(), body: cuerpo }, b.rpc)).status, cuerpo).toBe(400)
      expect(b.llamadas).toEqual([])
    }
  })
  it('sin el token de ESE pase → 401 y no toca la base: registrar, borrar y bajar', async () => {
    const otra = S2
    const malos = [{}, { authorization: 'ApplePass ' }, { authorization: 'ApplePass ' + 'a'.repeat(64) }, await auth(otra), { authorization: (await auth()).authorization.replace('ApplePass', 'Bearer') }]
    for (const h of malos) for (const [ruta, method] of [[reg, 'POST'], [reg, 'DELETE'], [`apple/v1/passes/${TIPO}/${S1}`, 'GET']] as const) {
      const b = base()
      const r = await pedir(ruta, { method, headers: h as Record<string, string>, body: method === 'POST' ? JSON.stringify({ pushToken: PUSH }) : undefined }, b.rpc)
      expect([method, r.status]).toEqual([method, 401])
      expect(b.llamadas).toEqual([])
    }
  })
  it('borrar → 200', async () => {
    const b = base()
    expect((await pedir(reg, { method: 'DELETE', headers: await auth() }, b.rpc)).status).toBe(200)
    expect(b.llamadas).toEqual([{ fn: 'club_apple_borrar', args: { p_aparato: 'aparato-de-prueba', p_tipo: TIPO, p_serie: S1 } }])
  })
  it('lista de cambiados: 200 con la marca, 204 sin nada; la marca rara se ignora', async () => {
    const lista = { serialNumbers: [S1], lastUpdated: '12' }
    const ruta = `apple/v1/devices/aparato-de-prueba/registrations/${TIPO}`
    const b = base({ club_apple_cambiados: lista })
    const r = await pedir(`${ruta}?passesUpdatedSince=7`, {}, b.rpc)
    expect([r.status, await r.json()]).toEqual([200, lista])
    await pedir(`${ruta}?passesUpdatedSince=7%3Bdrop`, {}, b.rpc)
    expect(b.llamadas.map(l => l.args.p_desde)).toEqual(['7', null])
    expect((await pedir(ruta, {}, base().rpc)).status).toBe(204)
  })
  it('bajar el pase: siempre fresco; 304 solo si es seguro', async () => {
    const ruta = `apple/v1/passes/${TIPO}/${S1}`
    const bajar = async (ims: string | null, ultimo: unknown) =>
      (await pedir(ruta, { headers: { ...await auth(), ...(ims ? { 'if-modified-since': new Date(ims).toUTCString() } : {}) } }, base({ club_apple_ultimo_cambio: ultimo }).rpc)).status
    expect(await bajar(null, '2026-12-01T00:00:00Z')).toBe(200)
    expect(await bajar('2026-12-28T17:00:00Z', '2026-12-28T15:00:00Z')).toBe(304)
    expect(await bajar('2026-12-28T17:00:00Z', '2026-12-28T17:30:00Z')).toBe(200)      // cambió después
    expect(await bajar('2026-12-28T17:00:00Z', '2026-12-28T16:59:00Z')).toBe(200)      // demasiado cerca: evento que confirmó tarde
    expect(await bajar('2026-12-28T05:00:00Z', '2026-12-01T00:00:00Z')).toBe(200)      // ayer en Costa Rica (23:00): el mes o un vencimiento pudo cambiar
    expect(await bajar('2026-12-28T17:00:00Z', null)).toBe(200)
    expect(await bajar('2026-12-28T17:00:00Z', new Error('x'))).toBe(200)
  })
  it('de baja o sin rol vigente: el pase sale ANULADO, sin código, sin créditos y sin links', async () => {
    for (const d of [datos({ estado: 'baja' }), datos({ anfitrion: null, pestanas: [] }), datos({ anfitrion: { ...datos().anfitrion!, activo: false } })]) {
      const r = await pedir(`apple/v1/passes/${TIPO}/${S1}`, { headers: await auth() }, base({ club_pase_datos: d }).rpc)
      expect(r.status).toBe(200)
      const p = await paseDe(r)
      expect(p.voided).toBe(true)
      expect(p.barcodes).toBeUndefined()
      expect(JSON.stringify(p.storeCard)).not.toMatch(/₡|\/w\/|\/r\//)
    }
    expect((await paseDe(await pedir(`apple/v1/passes/${TIPO}/${S1}`, { headers: await auth() }, base().rpc))).voided).toBeUndefined()
  })
  it('con la bandera apagada, los pases ya entregados siguen: ni se consulta', async () => {
    const b = base({ club_apple_activo: false })
    expect((await pedir(`apple/v1/passes/${TIPO}/${S1}`, { headers: await auth() }, b.rpc)).status).toBe(200)
    expect(b.fns()).not.toContain('club_apple_activo')
  })
  it('otro Pass Type ID, otra ruta u otro método no pasan', async () => {
    const b = base()
    for (const ruta of [`apple/v1/passes/${PASS_TYPE_ID.prod}/${S1}`, reg.replace(TIPO, PASS_TYPE_ID.prod), `apple/v1/devices/x/registrations/${TIPO}`, 'apple/v2/log', 'apple/v1', 'apple/%E0%A4%A', 'apple/google']) {
      expect((await pedir(ruta, { headers: await auth() }, b.rpc)).status, ruta).toBe(404)
    }
    expect((await pedir(`apple/v1/passes/${TIPO}/${S1}`, { method: 'POST', headers: await auth() }, b.rpc)).status).toBe(405)
    expect(b.llamadas).toEqual([])
  })
  it('un cuerpo enorme se corta sin leerlo entero, con Content-Length o sin él', async () => {
    let leido = 0
    const chorro = () => new ReadableStream<Uint8Array>({ pull: c => { leido += 65_536; c.enqueue(new Uint8Array(65_536).fill(97)) } })   // no termina nunca
    for (const [ruta, headers, st] of [['apple/v1/log', {}, 200], [reg, await auth(), 400], ['apple', { 'x-club-web': WEB }, 400]] as const) {
      leido = 0
      const r = await pedir(ruta, { method: 'POST', headers, body: chorro(), duplex: 'half' } as RequestInit, base().rpc)
      expect([ruta, r.status]).toEqual([ruta, st])
      expect(leido).toBeLessThan(300_000)
    }
    leido = 0
    await pedir('apple/v1/log', { method: 'POST', headers: { 'content-length': '999999999' }, body: chorro(), duplex: 'half' } as RequestInit, base().rpc)
    expect(leido).toBeLessThan(100_000)
    expect(logs).toEqual([])
  })
  it('tope por IP: cuenta la de Cloudflare, no la que se inventa; con token válido, nunca; sin IP confiable no bloquea a nadie', async () => {
    const lista = (h: Record<string, string>, ahora = AHORA) => manejarApple(new Request('https://x.test/club-pase/apple/v1/x', { headers: h }),
      { tipo: 'servicio', partes: ['v1', 'devices', 'aparato-de-prueba', 'registrations', TIPO] }, { env, rpc: base().rpc, abrirRed: sinRed, ahora }).then(r => r.status)
    const cf = { 'cf-connecting-ip': '198.51.100.7' }
    for (let i = 0; i < 120; i++) expect(await lista({ ...cf, 'x-forwarded-for': `203.0.113.${i}` })).toBe(204)   // inventar otra no ayuda
    expect(await lista({ ...cf, 'x-forwarded-for': '203.0.113.250' })).toBe(429)
    expect((await pedir(`apple/v1/passes/${TIPO}/${S1}`, { headers: cf }, base().rpc)).status).toBe(429)                     // sin token: el mismo tope
    expect((await pedir(`apple/v1/passes/${TIPO}/${S1}`, { headers: { ...cf, ...await auth() } }, base().rpc)).status).toBe(200)   // la tarjeta de verdad pasa
    expect(await lista({ 'cf-connecting-ip': '198.51.100.8', 'x-forwarded-for': '198.51.100.7' })).toBe(204)
    expect(await lista(cf, new Date(AHORA.getTime() + 60_000))).toBe(204)
    for (const h of [{}, { 'x-forwarded-for': '198.51.100.9' }, { 'cf-connecting-ip': 'no es una ip' }, { 'cf-connecting-ip': '2a06:98c0:3600::103' }] as Record<string, string>[]) {
      for (let i = 0; i < 130; i++) expect(await lista(h)).toBe(204)
    }
  })
  it('tope por IP en IPv6: cuenta la red (/64), aunque cambie de dirección en cada pedido o la escriba distinto', async () => {
    let min = 10
    const probar = async (gasta: (i: number) => string, pide: string) => {
      const ahora = new Date(AHORA.getTime() + ++min * 60_000)
      const uno = (ip: string) => manejarApple(new Request('https://x.test/club-pase/apple/v1/x', { headers: { 'cf-connecting-ip': ip } }),
        { tipo: 'servicio', partes: ['v1', 'devices', 'aparato-de-prueba', 'registrations', TIPO] }, { env, rpc: base().rpc, abrirRed: sinRed, ahora }).then(r => r.status)
      for (let i = 0; i < 120; i++) expect(await uno(gasta(i))).toBe(204)
      return uno(pide)
    }
    const rota = (i: number) => `2001:db8:1:2:${i.toString(16)}::${i + 1}`
    expect(await probar(rota, '2001:db8:1:2::9')).toBe(429)
    expect(await probar(rota, '2001:0DB8:0001:0002:ffff:ffff:ffff:ffff')).toBe(429)
    expect(await probar(rota, '2001:db8:1:3::9')).toBe(204)                                   // la red de al lado no paga
    expect(await probar(i => `2001:db8::${i + 1}`, '2001:db8:0:0:5::1')).toBe(429)           // ceros abreviados
    expect(await probar(i => `2001:db8::${i + 1}`, '2001:db8:0:1::1')).toBe(204)
    expect(await probar(() => '::ffff:198.51.100.30', '198.51.100.30')).toBe(429)            // IPv4 escrita como IPv6: la misma
    expect(await probar(() => '::ffff:198.51.100.30', '::ffff:198.51.100.31')).toBe(204)     // y no junta a todas las IPv4
    for (const rara of ['2a06:98c0:3600::7', '1:2:3', ':::', '::1::2']) expect(await probar(() => rara, rara), rara).toBe(204)
  })
  it('log: 200, y al registro van pocas líneas sin ids ni tokens', async () => {
    const r = await pedir('apple/v1/log', { method: 'POST', body: JSON.stringify({ logs: [`falló ${S1} con ${PUSH}\ninyectada de ana@ejemplo.test al 8000 0001`, ...Array(12).fill('palabra '.repeat(110)), 7] }) }, base().rpc)
    expect(r.status).toBe(200)
    expect(logs).toHaveLength(1)
    expect(logs[0]).toContain('falló')
    expect(logs[0]).not.toMatch(new RegExp(`${M}|1{16}|${PUSH}|\\n|ejemplo|8000|0001`))
    expect(logs[0].length).toBeLessThan(1100)
    expect((await pedir('apple/v1/log', { method: 'POST', body: 'no es json' }, base().rpc)).status).toBe(200)
  })
})

describe('avisos a los iPhone', () => {
  const FILA = (n: number) => ({ aparato: `aparato-${n}`, push_token: String(n).repeat(64), cambio: 10 + n })
  /** APNs simulado: `resp` por token; una función lanza. */
  function apns(resp: (token: string) => { status: number; body?: unknown } | Error) {
    const pedidos: Array<{ url: string; headers: Record<string, string>; body: string }> = [], abiertas: string[][] = []
    let cerradas = 0
    const abrir: AbrirRed = (cert, clave) => {
      abiertas.push([cert, clave])
      return { cerrar: () => { cerradas++ }, fetch: async (url, init) => {
        pedidos.push({ url, headers: init.headers, body: init.body })
        const r = resp(url.split('/').pop()!)
        if (r instanceof Error) throw r
        return { status: r.status, json: async () => r.body ?? null }
      } } satisfies RedCertificado
    }
    return { abrir, pedidos, abiertas, cerradas: () => cerradas }
  }
  const correr = async (a: ReturnType<typeof apns>, resp: Record<string, unknown> = {}) => {
    const b = base({ club_apple_encolar: 2, club_apple_pendientes: [FILA(1), FILA(2)], club_apple_token_muerto: 1, ...resp })
    const r = await pedir('apple-avisar', post({}, { 'x-club-pase-sync': SYNC }), b.rpc, env, a.abrir)
    return { status: r.status, j: await r.json(), llamadas: b.llamadas.filter(l => /avisado|muerto/.test(l.fn)) }
  }
  it('aviso vacío, al APNs de producción, con el Pass Type ID de tema y el certificado; lo aceptado se marca', async () => {
    const a = apns(() => ({ status: 200 }))
    const r = await correr(a)
    expect([r.status, r.j]).toMatchObject([200, { marcados: 2, pendientes: 2, avisados: 2, muertos: 0, fallidos: 0, credencial: false }])
    expect(a.abiertas).toEqual([[env.APPLE_PASS_CERT, env.APPLE_PASS_KEY]])   // una sola conexión
    expect(a.cerradas()).toBe(1)
    expect(a.pedidos[0]).toEqual({ url: `https://api.push.apple.com/3/device/${'1'.repeat(64)}`, headers: { 'apns-topic': TIPO, 'content-type': 'application/json' }, body: '{}' })
    expect(r.llamadas).toEqual([1, 2].map(n => ({ fn: 'club_apple_avisado', args: { p_tipo: TIPO, p_aparato: `aparato-${n}`, p_cambio: 10 + n, p_ok: true } })))
  })
  it('token muerto (410 o BadDeviceToken) → se borra ESE, con la fecha que da Apple; el otro se avisa', async () => {
    const ts = Date.parse('2026-12-20T00:00:00Z')
    const r = await correr(apns(t => t[0] === '1' ? { status: 410, body: { reason: 'Unregistered', timestamp: ts } } : { status: 200 }))
    expect(r.j).toMatchObject({ avisados: 1, muertos: 1 })
    expect(r.llamadas[0]).toEqual({ fn: 'club_apple_token_muerto', args: { p_push_token: '1'.repeat(64), p_desde: '2026-12-20T00:00:00.000Z' } })
    expect((await correr(apns(() => ({ status: 400, body: { reason: 'BadDeviceToken' } })))).llamadas.map(l => l.args.p_desde)).toEqual([null, null])
  })
  it('un fallo pasajero no borra ni da por avisado, y no frena a los demás', async () => {
    for (const f of [{ status: 503, body: { reason: 'ServiceUnavailable' } }, { status: 429 }, { status: 400, body: { reason: 'DeviceTokenNotForTopic' } }, new TypeError('connection reset'), new DOMException('x', 'TimeoutError')]) {
      const r = await correr(apns(t => t[0] === '1' ? f : { status: 200 }))
      expect(r.j).toMatchObject({ avisados: 1, fallidos: 1, muertos: 0, credencial: false })
      expect(r.llamadas.map(l => [l.fn, l.args.p_ok])).toEqual([['club_apple_avisado', false], ['club_apple_avisado', true]])
    }
  })
  it('credencial rechazada (alerta TLS como excepción, 403 o tema prohibido): corta, no borra tokens ni da nada por avisado, y se ve', async () => {
    const tls = new TypeError('fetch failed', { cause: new Error(`error sending request for url (…/${'1'.repeat(64)})`, { cause: new Error('received fatal alert: UnknownCA') }) })
    for (const f of [tls, new TypeError('invalid peer certificate'), { status: 403, body: { reason: 'BadCertificate' } }, { status: 400, body: { reason: 'TopicDisallowed' } }]) {
      logs = []
      const a = apns(() => f), r = await correr(a)
      expect(r.status).toBe(502)
      expect(r.j).toMatchObject({ credencial: true, avisados: 0, muertos: 0 })
      expect(r.llamadas).toEqual([])
      expect([a.pedidos.length, a.cerradas()]).toEqual([1, 1])
      expect(logs).toHaveLength(1)
      expect(logs[0] + JSON.stringify(r.j)).not.toMatch(/1{64}|UnknownCA|aparato-/)
    }
    const r = await pedir('apple-avisar', post({}, { 'x-club-pase-sync': SYNC }), base({ club_apple_encolar: 1, club_apple_pendientes: [FILA(1)] }).rpc, env, () => { throw new Error('PEM') })
    expect(await r.json()).toMatchObject({ credencial: true })
  })
  it('sin pendientes no abre ninguna conexión; sin la clave del cron, 401', async () => {
    const a = apns(() => ({ status: 200 }))
    expect((await correr(a, { club_apple_pendientes: [] })).j).toMatchObject({ pendientes: 0 })
    expect(a.abiertas).toEqual([])
    const b = base()
    expect((await pedir('apple-avisar', post({}, { 'x-club-pase-sync': WEB }), b.rpc)).status).toBe(401)
    expect(b.llamadas).toEqual([])
    expect((await correr(a, { club_apple_encolar: new Error('x') })).status).toBe(502)
  })
  it('corta por tiempo y no toca lo que no mandó', async () => {
    let t = 0
    const b = base({ club_apple_encolar: 0, club_apple_pendientes: [FILA(1), FILA(2)] })
    const r = await avisarApple({ rpc: b.rpc, passTypeId: TIPO, canal: canalCertificado(id, apns(() => ({ status: 200 })).abrir), reloj: () => (t += 50_000) })
    expect(r).toMatchObject({ avisados: 1, cortado_por_tiempo: true })
    expect(b.fns().filter(f => f === 'club_apple_avisado')).toHaveLength(1)
  })
  it('el host es siempre el de producción (los avisos de pases no andan en el de pruebas)', () => expect(HOST_APNS).toBe('https://api.push.apple.com'))
})

describe('rutas e imágenes', () => {
  it('solo las rutas de Apple salen del camino de Google', () => {
    for (const r of ['google', 'sync', 'vencer', 'actualizar', 'applex', '']) expect(rutaApple(`/club-pase/${r}`), r).toBeNull()
    expect(rutaApple('/club-pase/apple')).toEqual({ tipo: 'pase' })
    expect(rutaApple('/club-pase/apple/v1/passes/a/google')).toEqual({ tipo: 'servicio', partes: ['v1', 'passes', 'a', 'google'] })
  })
  it('icono de 38 puntos y logo de 50 de alto (hasta 160 de ancho), en 1x, 2x y 3x', () => {
    const m = Object.fromEntries(Object.entries(imagenesApple()).map(([n, b]) => {
      const v = Buffer.from(b)
      expect(v.subarray(0, 8).toString('hex'), n).toBe('89504e470d0a1a0a')
      return [n, [v.readUInt32BE(16), v.readUInt32BE(20)]]
    }))
    const en = (n: string, x: number) => (x === 1 ? `${n}.png` : `${n}@${x}x.png`)
    expect(m).toEqual({ [en('icon', 1)]: [38, 38], [en('icon', 2)]: [76, 76], [en('icon', 3)]: [114, 114], [en('logo', 1)]: [120, 50], [en('logo', 2)]: [239, 100], [en('logo', 3)]: [359, 150] })
  })
})
