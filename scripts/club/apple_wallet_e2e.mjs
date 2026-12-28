#!/usr/bin/env node
// Recorrido completo de Apple Wallet EN LOCAL, con el código real y certificados falsos generados en el momento:
//   portal → Pages Function → Worker → Edge `club-pase` (Deno) → PostgREST → Postgres con la 328 → .pkpass verificado con openssl
//   → registro del iPhone → cambio de créditos → aviso por HTTP/2 con certificado de cliente → pase nuevo → baja → token muerto.
// Nada sale a internet: *.supabase.co y api.push.apple.com apuntan a 127.0.0.x SOLO dentro de este proceso (unshare de /etc/hosts).
// Deno local ≠ runtime de Supabase: ese se probó aparte (docs/club-satori/WALLET-APPLE-ACTIVACION.md §2).
//
// Hace falta: root en Linux, openssl, python3, un Postgres local descartable con todas las migraciones (scripts/sql/local_armar_base.sh)
// y los binarios de Deno y PostgREST. Escribe en esa base (personas ficticias): nunca una de verdad.
//   PGHOST=127.0.0.1 PGPORT=… PGUSER=postgres PGDATABASE=… DENO=/ruta/deno POSTGREST=/ruta/postgrest node scripts/club/apple_wallet_e2e.mjs
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request as pedirHttp } from 'node:http'
import { createSecureServer } from 'node:http2'
import { createServer as servidorHttps } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const RAIZ = fileURLToPath(new URL('../../', import.meta.url))
const SB = 'abcdefghijklmnopqrst.supabase.co', APNS = 'api.push.apple.com'
const { DENO, POSTGREST, PGHOST, PGPORT, PGUSER, PGDATABASE } = process.env
assert.ok(DENO && POSTGREST && PGDATABASE, 'faltan DENO, POSTGREST o PGDATABASE')
assert.ok(['127.0.0.1', 'localhost', '::1'].includes(PGHOST ?? ''), 'solo contra un Postgres LOCAL (PGHOST=127.0.0.1)')

if (!process.env.E2E_DENTRO) {
  // Primera vuelta: arma la carpeta de trabajo con los certificados y se vuelve a llamar con su propio /etc/hosts.
  const d = mkdtempSync(join(tmpdir(), 'apple-e2e-'))
  const ssl = (...a) => execFileSync('openssl', a, { cwd: d, stdio: 'pipe' })
  const ca = (n, cn) => ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-keyout', `${n}.key`, '-out', `${n}.pem`, '-subj', cn)
  const hoja = (n, sujeto, firma, ext) => {
    ssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${n}.key`, '-out', `${n}.csr`, '-subj', sujeto)
    writeFileSync(join(d, `${n}.ext`), ext)
    ssl('x509', '-req', '-in', `${n}.csr`, '-CA', `${firma}.pem`, '-CAkey', `${firma}.key`, '-CAcreateserial', '-days', '30', '-out', `${n}.pem`, '-extfile', `${n}.ext`)
  }
  try {
    ca('wwdr', '/CN=WWDR FALSO/OU=G0'); ca('otra', '/CN=OTRA CA FALSA'); ca('red', '/CN=RED LOCAL FALSA')
    hoja('pase', '/UID=pass.com.satoricostarica.club.staging/CN=Pass Type ID FALSO/OU=EQUIPO0000/O=Falso', 'wwdr', 'extendedKeyUsage=clientAuth\n')
    for (const [n, h] of [['sb', SB], ['apns', APNS]]) hoja(n, `/CN=${h}`, 'red', `subjectAltName=DNS:${h}\nextendedKeyUsage=serverAuth\n`)
    writeFileSync(join(d, 'hosts'), `127.0.0.1 localhost\n127.0.0.21 ${SB}\n127.0.0.22 ${APNS}\n`)
    const env = { ...process.env, E2E_DENTRO: d, NODE_EXTRA_CA_CERTS: join(d, 'red.pem'), NO_PROXY: '*', no_proxy: '*' }
    const r = spawnSync('unshare', ['-m', 'sh', '-c', 'mount --bind "$E2E_DENTRO/hosts" /etc/hosts && exec "$0" "$1"', process.execPath, fileURLToPath(import.meta.url)], { env, stdio: 'inherit' })
    process.exitCode = r.status ?? 1
  } finally { rmSync(d, { recursive: true, force: true }) }   // claves incluidas
} else await correr(process.env.E2E_DENTRO)

async function correr(d) {
  const pem = n => readFileSync(join(d, n), 'utf8')
  const sql = q => execFileSync('psql', ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-h', PGHOST, '-p', PGPORT, '-U', PGUSER, '-d', PGDATABASE, '-c', q], { encoding: 'utf8' }).trim()
  let n = 0
  const ok = t => console.log(`ok ${++n} · ${t}`)
  const hijos = [], cerrar = []
  let salidaEdge = ''
  const esperar = async (f, que) => { for (let i = 0; i < 300; i++) { if (await f().catch(() => false)) return; await new Promise(r => setTimeout(r, 100)) } throw new Error(`no arrancó ${que}\n${salidaEdge}`) }
  try {
    // ── servicios ──
    const secretoJwt = randomBytes(32).toString('hex'), b64 = x => Buffer.from(JSON.stringify(x)).toString('base64url')
    const cuerpoJwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ role: 'service_role', exp: 4102444800 })}`
    const claveServicio = `${cuerpoJwt}.${createHmac('sha256', secretoJwt).update(cuerpoJwt).digest('base64url')}`
    hijos.push(spawn(POSTGREST, [], { stdio: 'ignore', env: { PATH: process.env.PATH, PGRST_DB_URI: `postgres://${PGUSER}@${PGHOST}:${PGPORT}/${PGDATABASE}`, PGRST_DB_SCHEMAS: 'public',
      PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: secretoJwt, PGRST_SERVER_PORT: '18421', PGRST_SERVER_HOST: '127.0.0.1' } }))
    await esperar(async () => (await fetch('http://127.0.0.1:18421/')).status < 500, 'PostgREST')

    const club = 'https://club.ejemplo.test'
    sql(`insert into public.club_config_global (club_url) select '${club}' where not exists (select 1 from public.club_config_global); update public.club_config_global set club_url = '${club}'`)
    const claveWeb = randomBytes(24).toString('hex'), claveSync = randomBytes(24).toString('hex'), secretoWs = randomBytes(24).toString('hex')
    writeFileSync(join(d, 'mapa.json'), JSON.stringify({ imports: { 'https://esm.sh/@supabase/supabase-js@2': pathToFileURL(join(RAIZ, 'node_modules/@supabase/supabase-js/dist/index.mjs')).href } }))
    const edge = spawn(DENO, ['run', '--no-check', '--quiet', '--allow-net', '--allow-env', '--allow-read', '--import-map', join(d, 'mapa.json'), '--cert', join(d, 'red.pem'), join(RAIZ, 'supabase/functions/club-pase/index.ts')], {
      env: { PATH: process.env.PATH, HOME: process.env.HOME, DENO_SERVE_ADDRESS: 'tcp:127.0.0.1:18422', SUPABASE_URL: `https://${SB}`, SUPABASE_SERVICE_ROLE_KEY: claveServicio,
        CLUB_WEB_KEY: claveWeb, CLUB_PASE_SYNC_KEY: claveSync, CLUB_WEB_ORIGIN: club, WALLET_ENTORNO: 'stg', APPLE_PASS_TYPE_ID: 'pass.com.satoricostarica.club.staging', APPLE_TEAM_ID: 'EQUIPO0000',
        APPLE_PASS_CERT: pem('pase.pem'), APPLE_PASS_KEY: pem('pase.key'), APPLE_WWDR_CERT: pem('wwdr.pem'), APPLE_PASS_WS_SECRET: secretoWs } })
    for (const s of [edge.stdout, edge.stderr]) s.on('data', x => { salidaEdge += x })
    hijos.push(edge)
    // Lo que hace la puerta de Supabase: /rest/v1 → PostgREST, /functions/v1/<función> → la función
    const puerta = servidorHttps({ cert: pem('sb.pem'), key: pem('sb.key') }, (req, res) => {
      const fn = req.url.startsWith('/functions/v1/'), ruta = req.url.replace(/^\/(functions|rest)\/v1/, '')
      req.pipe(pedirHttp({ host: '127.0.0.1', port: fn ? 18422 : 18421, path: ruta, method: req.method, headers: req.headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res) })
        .on('error', () => { res.writeHead(502); res.end() }))
    }).listen(443, '127.0.0.21')
    // APNs: HTTP/2 y certificado de cliente obligatorio, emitido por el «WWDR» falso
    const avisos = []
    let respuesta = () => ({ status: 200 })
    const levantarApns = () => { const s = atender(createSecureServer({ cert: pem('apns.pem'), key: pem('apns.key'), ca: pem('wwdr.pem'), requestCert: true, rejectUnauthorized: true, allowHTTP1: false })); return new Promise(r => s.listen(443, '127.0.0.22', () => r(s))) }
    const atender = s => s.on('stream', (st, h) => {
      let cuerpo = ''
      st.on('data', x => { cuerpo += x }).on('end', () => {
        const a = { ruta: h[':path'], metodo: h[':method'], tema: h['apns-topic'], cuerpo, cliente: st.session.socket.getPeerCertificate().subject.UID, protocolo: st.session.alpnProtocol }
        avisos.push(a)
        const r = respuesta(a)
        st.respond({ ':status': r.status, 'content-type': 'application/json' }); st.end(r.body ? JSON.stringify(r.body) : '')
      })
    }).on('sessionError', () => {}).on('tlsClientError', () => {})
    let apns = await levantarApns()
    cerrar.push(() => puerta.close(), () => apns.close())
    await esperar(async () => (await fetch(`https://${SB}/functions/v1/club-pase/google`)).status < 500 || salidaEdge.includes('Listening'), 'el Edge')

    // ── el sitio del Club, con su código real ──
    const { onRequest } = await import(pathToFileURL(join(RAIZ, 'club-web/functions/api/[[path]].js')).href)
    const worker = (await import(pathToFileURL(join(RAIZ, 'club-web/worker/index.js')).href)).default
    const tope = { limit: async () => ({ success: true }) }
    const envWorker = { SUPABASE_URL: `https://${SB}`, SUPABASE_ANON_KEY: 'anon', CLUB_WEB_KEY: claveWeb, CLUB_PASE_SYNC_KEY: claveSync, RL_CREAR: tope, RL_LEER: tope }
    const portal = ruta => onRequest({ request: new Request(`https://club.ejemplo.test/api/${ruta}`, { headers: { 'CF-Connecting-IP': '198.51.100.23' } }), params: {}, env: { CLUB_API: { fetch: r => worker.fetch(r, envWorker) } } })
    const cron = async () => { const t = [], v = console.log, l = []; console.log = x => l.push(x); try { await worker.scheduled({}, envWorker, { waitUntil: p => t.push(p) }); await Promise.all(t) } finally { console.log = v } return JSON.parse(l.find(x => x.includes('apple-avisar'))) }
    const envejecer = () => sql("update public.club_pase_eventos set creado_en = creado_en - interval '1 minute' where creado_en > now() - interval '40 seconds'")
    const pase = async r => {
      const b = Buffer.from(await r.arrayBuffer()); writeFileSync(join(d, 'p.pkpass'), b)
      execFileSync('python3', ['-I', '-c', 'import sys,zipfile,hashlib,json\nz=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None\nm=json.loads(z.read("manifest.json"));assert set(m)==set(z.namelist())-{"manifest.json","signature"}\nassert all(hashlib.sha1(z.read(k)).hexdigest()==v for k,v in m.items());z.extractall(sys.argv[2])', join(d, 'p.pkpass'), join(d, 'x')])
      const v = spawnSync('openssl', ['cms', '-verify', '-binary', '-inform', 'DER', '-in', join(d, 'x/signature'), '-content', join(d, 'x/manifest.json'), '-CAfile', join(d, 'wwdr.pem'), '-purpose', 'any', '-out', '/dev/null'], { encoding: 'utf8' })
      assert.match(v.stderr, /Verification successful/)   // con la cadena completa: sin -noverify
      return JSON.parse(readFileSync(join(d, 'x/pass.json'), 'utf8'))
    }

    // ── una anfitriona ficticia ──
    sql("delete from public.club_apple_aparatos")   // de una corrida anterior
    sql("insert into public.locations (id, name) values ('e2e-apple', 'Ficticio') on conflict do nothing; insert into public.club_config (location_id, nombre, club_activo) values ('e2e-apple', 'Ficticio', true) on conflict (location_id) do update set wallet_apple_activo = false")
    const m = sql("insert into public.club_miembros (location_id, tipo, nombre) values ('e2e-apple', 'referente', 'Ana Ficticia') returning id")
    const tok = sql(`select token_portal from public.club_miembros where id = '${m}'`)
    const creditos = p => sql(`insert into public.club_movimientos (miembro_id, location_id, tipo, personas, personas_por_credito, valor_credito_crc, nota) values ('${m}', 'e2e-apple', 'ajuste', ${p}, 6, 18000, 'prueba ficticia')`)
    creditos(12)

    // 1. apagado
    assert.deepEqual(await (await portal(`portal/${tok}/wallet/apple/estado`)).json(), { data: { activo: false } })
    assert.equal((await portal(`portal/${tok}/wallet/apple`)).status, 503)
    assert.equal(sql(`select count(*) from public.club_pases where miembro_id = '${m}'`), '0')
    ok('con la bandera apagada: el portal no muestra el botón y la dirección no da tarjeta')
    // 2. encendido en su local
    sql("update public.club_config set wallet_apple_activo = true where location_id = 'e2e-apple'")
    assert.deepEqual(await (await portal(`portal/${tok}/wallet/apple/estado`)).json(), { data: { activo: true } })
    let r = await portal(`portal/${tok}/wallet/apple`)
    assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'application/vnd.apple.pkpass'); assert.equal(r.headers.get('x-club-api'), 'worker')
    let p = await pase(r), serie
    serie = p.serialNumber; assert.match(serie, new RegExp(`^${m}\\.[0-9a-f]{32}$`)); assert.equal(p.sharingProhibited, true); assert.equal(p.storeCard.primaryFields[0].value, '₡36.000 disponibles'); assert.ok(!JSON.stringify(p).includes(tok))
    assert.equal(sql(`select plataforma from public.club_pases where miembro_id = '${m}'`), 'apple')
    ok('portal → Pages → Worker → Edge → .pkpass: firma y cadena verificadas con openssl, sha1 de cada archivo, ₡36.000')
    // 3. el iPhone se registra
    const ws = p.webServiceURL, auth = { Authorization: `ApplePass ${p.authenticationToken}` }, push = randomBytes(32).toString('hex'), tipo = p.passTypeIdentifier
    const reg = `${ws}/v1/devices/aparato-e2e-${push.slice(0, 8)}/registrations/${tipo}`
    const registrar = h => fetch(`${reg}/${serie}`, { method: 'POST', headers: h, body: JSON.stringify({ pushToken: push }) })
    assert.equal((await registrar({ Authorization: 'ApplePass ' + 'a'.repeat(64) })).status, 401)
    assert.equal((await registrar(auth)).status, 201); assert.equal((await registrar(auth)).status, 200)
    ok('registro del iPhone: 401 con otro token, 201 la primera vez, 200 la segunda')
    // 4. primer aviso y marca
    envejecer()
    let c = await cron()
    assert.equal(c.ok, true); assert.ok(c.avisados >= 1)
    assert.deepEqual(avisos.at(-1), { ruta: `/3/device/${push}`, metodo: 'POST', tema: tipo, cuerpo: '{}', cliente: tipo, protocolo: 'h2' })
    const lista = async desde => { const x = await fetch(`${reg}${desde ? `?passesUpdatedSince=${desde}` : ''}`); return x.status === 200 ? x.json() : x.status }
    const l1 = await lista()
    assert.deepEqual(l1.serialNumbers, [serie]); assert.equal(await lista(l1.lastUpdated), 204)
    ok('cron del Worker → aviso por HTTP/2 con el certificado del pase; lista con su marca, y 204 sin novedades')
    // 5. cambian los créditos y Apple falla: el aviso no se pierde
    creditos(6); envejecer()
    respuesta = () => ({ status: 503, body: { reason: 'ServiceUnavailable' } })
    c = await cron(); assert.equal(c.fallidos, 1); assert.equal(c.avisados, 0)
    // Apple deja de aceptar el certificado: openssl contesta con la alerta TLS de verdad (Node corta sin mandarla)
    await new Promise(r => apns.close(r))
    const rechaza = spawn('openssl', ['s_server', '-accept', '127.0.0.22:443', '-cert', 'apns.pem', '-key', 'apns.key', '-CAfile', 'otra.pem', '-Verify', '1', '-verify_return_error', '-alpn', 'h2', '-quiet'], { cwd: d, stdio: 'ignore' })
    hijos.push(rechaza); await new Promise(r => setTimeout(r, 700))
    respuesta = () => ({ status: 200 })
    c = await cron(); assert.equal(c.credencial, true); assert.equal(c.ok, false); assert.equal(c.muertos, 0)
    assert.equal(sql(`select count(*) from public.club_apple_registros where miembro_id = '${m}' and cambio > avisado`), '1')
    await new Promise(r => { rechaza.on('exit', r); rechaza.kill() })
    apns = await levantarApns()
    c = await cron(); assert.equal(c.avisados, 1)
    c = await cron(); assert.equal(c.pendientes, 0)
    ok('cambio de créditos: con Apple caído y con el certificado rechazado (alerta TLS) queda pendiente; después sale, una sola vez')
    // 6. el iPhone baja el pase nuevo
    const l2 = await lista(l1.lastUpdated)
    assert.deepEqual(l2.serialNumbers, [serie])
    const bajar = h => fetch(`${ws}/v1/passes/${tipo}/${serie}`, { headers: { ...auth, ...h } })
    r = await bajar({}); p = await pase(r)
    assert.equal(p.storeCard.primaryFields[0].value, '₡54.000 disponibles')
    sql(`update public.club_pase_eventos set creado_en = creado_en - interval '10 minutes' where miembro_id = '${m}' or miembro_id is null`)
    const [t304, dia] = [(await bajar({ 'If-Modified-Since': r.headers.get('last-modified') })).status, new Date(Date.now() - 6 * 36e5).toISOString().slice(0, 10)]
    if (dia === new Date(Date.parse(r.headers.get('last-modified')) - 6 * 36e5).toISOString().slice(0, 10)) assert.equal(t304, 304)
    ok('pase nuevo con ₡54.000; sin cambios, 304')
    // 7. «Regenerar» el botón Canjear: la tarjeta vieja queda reemplazada
    const quien = '00000000-0000-4000-8000-0000000328ab'
    sql(`insert into auth.users (id, raw_user_meta_data) values ('${quien}', '{"full_name": "Dueña Ficticia"}') on conflict do nothing; update public.profiles set role = 'owner', is_active = true where id = '${quien}'`)
    sql(`select set_config('request.jwt.claims', '{"sub": "${quien}", "role": "authenticated"}', false); select public.club_pase_token('${m}', 'regenerar')`); envejecer()
    const pases = avisos.length
    c = await cron(); assert.equal(c.avisados, 1); assert.equal(avisos.length, pases + 1)
    const canje = sql(`select token_pase from public.club_miembros where id = '${m}'`)
    p = await pase(await bajar({}))
    assert.equal(p.voided, true); assert.match(JSON.stringify(p.storeCard), /Agréguela de nuevo desde su portal/); assert.ok(!/₡|Ana/.test(JSON.stringify(p)) && !JSON.stringify(p).includes(canje))
    assert.equal((await registrar(auth)).status, 401)
    const nueva = await pase(await portal(`portal/${tok}/wallet/apple`))
    assert.notEqual(nueva.serialNumber, serie); assert.equal(nueva.storeCard.primaryFields[0].value, '₡54.000 disponibles'); assert.ok(JSON.stringify(nueva).includes(canje))
    assert.equal((await fetch(`${ws}/v1/passes/${tipo}/${nueva.serialNumber}`, { headers: auth })).status, 401)
    creditos(6); envejecer(); c = await cron(); assert.equal(c.pendientes, 0)   // la reemplazada ya no recibe avisos
    ok('regenerar: la tarjeta vieja baja solo su anulación, no se registra ni abre la nueva; el portal da otra')
    serie = nueva.serialNumber; auth.Authorization = `ApplePass ${nueva.authenticationToken}`
    assert.equal((await registrar(auth)).status, 201); c = await cron(); assert.equal(c.avisados, 1)
    // 8. baja
    sql(`update public.club_miembros set estado = 'baja' where id = '${m}'`); envejecer()
    c = await cron(); assert.equal(c.avisados, 1)
    p = await pase(await bajar({}))
    assert.equal(p.voided, true); assert.equal(p.barcodes, undefined); assert.ok(!JSON.stringify(p.storeCard).includes('₡'))
    assert.equal((await portal(`portal/${tok}/wallet/apple`)).status, 404)
    ok('baja: aviso, y el pase vuelve anulado, sin código ni créditos; el portal ya no da tarjeta')
    // 9. token muerto
    sql(`update public.club_miembros set estado = 'activo' where id = '${m}'`); envejecer()
    respuesta = () => ({ status: 410, body: { reason: 'Unregistered', timestamp: Date.now() } })
    c = await cron(); assert.equal(c.muertos, 1)
    assert.equal(sql(`select count(*) from public.club_apple_aparatos where push_token = '${push}'`), '0')
    ok('token que Apple da por muerto: se borra el aparato')
    // 10. borrar el registro y log
    respuesta = () => ({ status: 200 })
    assert.equal((await registrar(auth)).status, 201)
    assert.equal((await fetch(`${reg}/${serie}`, { method: 'DELETE', headers: auth })).status, 200)
    assert.equal(sql(`select count(*) from public.club_apple_aparatos where push_token = '${push}'`), '0')
    assert.equal((await fetch(`${ws}/v1/log`, { method: 'POST', body: JSON.stringify({ logs: [`prueba ${m} ${push}`] }) })).status, 200)
    ok('borrar la tarjeta borra el registro; log')
    // 11. nada secreto en los registros
    assert.match(salidaEdge, /alerta TLS/)
    for (const s of [secretoWs, claveWeb, claveSync, claveServicio, push, tok, m, canje, ...pem('pase.key').split('\n').filter(l => l.length > 30)]) assert.ok(!salidaEdge.includes(s))
    ok('el registro del Edge dice «alerta TLS» y no lleva claves, tokens ni ids')
    console.log(`E2E-OK ${n} pasos`)
  } catch (e) { console.error(salidaEdge); throw e } finally {
    for (const f of cerrar) f()
    for (const h of hijos) h.kill()
    setTimeout(() => process.exit(), 300).unref?.()
  }
}
