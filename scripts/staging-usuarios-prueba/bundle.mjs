// Revisa el build bajado de una URL de staging (index.html + todos sus .js) y saca la clave pública para el login.
// La llama sesion-nube.sh (paso `recorrer`); no habla con la red.
//   node bundle.mjs <ref> <dir_con_los_archivos> <archivo_cabecera_salida>
// Candado: el build tiene que apuntar a https://<ref>.supabase.co (ref de staging fijo) y a NINGÚN otro proyecto, en
// cualquiera de sus archivos (no solo en un chunk `supabase-*.js`: las previews de PR pueden no tenerlo).
// Clave: un JWT anon con ese ref (se decodifica y se verifica `ref` y `role`), o una `sb_publishable_…`. El formato
// publishable NO lleva el ref del proyecto (es opaco), así que ahí el candado es otro: la URL del login es fija (staging) y
// sesion-nube.sh prueba la clave contra esa URL (/auth/v1/settings → 200) antes de usarla; una clave de otro proyecto da 401.
// Imprime solo un JSON sin la clave; la clave va al archivo de cabecera (0600, fuera del repo).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const RE_REF = /https?:\/\/([a-z0-9]{20})\.supabase\.co\b/g
const RE_JWT = /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]+/g
const RE_PUBLICABLE = /sb_publishable_[A-Za-z0-9_-]+/g
const RE_SECRETA = /sb_secret_[A-Za-z0-9_-]+/

function cargaJWT(jwt) {
  try { return JSON.parse(Buffer.from(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')) } catch { return null }
}

/**
 * @param {string} ref ref de staging esperado
 * @param {string[]} textos contenido de index.html y de cada .js
 * @returns {{ ok: true, tipo: 'jwt' | 'publishable', clave: string } | { ok: false, motivo: string }}
 */
export function analizarBundle(ref, textos) {
  const refs = new Set()
  const jwts = new Set()
  const publicables = new Set()
  for (const t of textos) {
    for (const m of t.matchAll(RE_REF)) refs.add(m[1])
    for (const m of t.matchAll(RE_JWT)) jwts.add(m[0])
    for (const m of t.matchAll(RE_PUBLICABLE)) publicables.add(m[0])
    if (RE_SECRETA.test(t)) return { ok: false, motivo: 'ABORT: el bundle trae una clave secreta (sb_secret_)' }
  }
  if (!refs.has(ref)) return { ok: false, motivo: 'ABORT: el bundle no apunta a staging (no encontré la URL de staging en ningún archivo)' }
  const otros = [...refs].filter(r => r !== ref)
  if (otros.length) return { ok: false, motivo: `ABORT: el bundle apunta además a otro proyecto (${otros.map(r => r.slice(0, 6) + '…').join(', ')})` }
  let anon = null
  for (const j of jwts) {
    const p = cargaJWT(j)
    if (!p || typeof p !== 'object' || !('role' in p)) continue // no es una clave de Supabase
    if (p.ref !== ref) return { ok: false, motivo: 'ABORT: el bundle trae una clave JWT de otro proyecto' }
    if (p.role !== 'anon') return { ok: false, motivo: `ABORT: el bundle trae una clave JWT con rol «${p.role}» (solo anon)` }
    anon = j
  }
  if (anon) return { ok: true, tipo: 'jwt', clave: anon }
  if (publicables.size > 1) return { ok: false, motivo: 'ABORT: el bundle trae más de una clave publishable; no sé cuál es la de staging' }
  if (publicables.size === 1) return { ok: true, tipo: 'publishable', clave: [...publicables][0] }
  return { ok: false, motivo: 'no encontré la clave anon/publishable en el bundle' }
}

/** Referencias a otros .js dentro de un archivo del build (`assets/x.js`, `./x.js` desde assets/). */
export function referenciasJs(texto) {
  const salida = new Set()
  for (const m of texto.matchAll(/(?:assets\/|\.\/)([A-Za-z0-9_.-]+\.js)\b/g)) salida.add(`assets/${m[1]}`)
  return [...salida]
}

function cli() {
  const [ref, dir, cabecera] = process.argv.slice(2)
  if (ref !== 'hwiatgicyyqyezqwldia') { console.log(JSON.stringify({ ok: false, motivo: 'ABORT: solo staging' })); process.exit(2) }
  const textos = readdirSync(dir).map(f => readFileSync(join(dir, f), 'utf8'))
  const r = analizarBundle(ref, textos)
  if (!r.ok) { console.log(JSON.stringify({ ok: false, motivo: r.motivo, archivos: textos.length })); process.exit(2) }
  writeFileSync(cabecera, `apikey: ${r.clave}\n`, { mode: 0o600 })
  console.log(JSON.stringify({ ok: true, tipo: r.tipo, archivos: textos.length }))
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.argv[2] === '--refs') { for (const r of referenciasJs(readFileSync(process.argv[3], 'utf8'))) console.log(r) } else cli()
}
