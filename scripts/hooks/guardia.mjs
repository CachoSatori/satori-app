#!/usr/bin/env node
// PreToolUse de Bash y de las herramientas MCP de SQL (ver .claude/settings.json y scripts/hooks/README.md).
// Frena con exit 2 (el motivo va a stderr, que lo lee el modelo):
//   · leer .env* por Bash;
//   · escribir por Bash las marcas que habilitan (sha firmado, OK de la noche, turno de prod); git que trae un árbol con
//     marcas (ls-tree antes); git add -f que alcanza .claude/. Barrera blanda: la fuerte es la firma + SHA por REST + main protegida;
//   · git push a main o con --force / -f / +refspec;
//   · merge de PR fuera de la regla D1 (hora CR) o con una cabeza que no es el SHA firmado (PR solo de .md: exento del SHA);
//   · SQL con drop / delete / truncate fuera de begin … rollback; SQL a prod sin turno de prod; ref no literal;
//   · DELETE por PostgREST (curl -X DELETE a <ref>.supabase.co/rest/v1);
//   · herramientas MCP de Supabase: contra prod, leer pasa y escribir (SQL de escritura o DDL por execute_sql, ramas, …) pide
//     el turno de prod; migración, deploy de Edge y secretos, negados (abajo);
//   · con SATORI_ENTORNO=staging-agentes: toda herramienta MCP de Supabase o SQL por Bash fuera del ref de staging, y
//     todo merge de PR (el push a main ya está frenado siempre).
//   · (18-dic, candados) escribir un sagrado por shell (sed -i, >, tee, mv/cp hacia él, perl -i, código que lo abre para
//     escribir, git apply/patch/mv/rm, git checkout/restore desde otra fuente que origin/main); un subagente o staging-agentes
//     poniendo las etiquetas ok-dueno-*; apply_migration / deploy_edge_function / secretos del conector contra PROD (o sin
//     project_id fuera del conector de staging), siempre, con o sin turno.
//   · (18-dic, menores de #572) un sagrado nombrado en cualquier parte del comando + escritura a un destino ilegible (variable,
//     find -exec, xargs, git apply/patch); una etiqueta por variable desde un subagente o staging-agentes. El conector cuyo
//     nombre dice STAGING, sin project_id, cuenta como staging.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { isAbsolute, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { comandos, programa } from './shell.mjs'
import { subcomandoGit, evaluarPush, detectarMerge, valorOpcion, REPO } from './git.mjs'
import { evaluarSQL, esSoloLectura, refsEn, refLiteral, REF_PROD, REF_STAGING } from './sql.mjs'
import { relojCR, ventanaD1, ahora as relojHooks } from './hora.mjs'
import { leerMarca, okNocheValido, turnoProdValido, shasFirmados, shaFirmadoCoincide, migracionesFirmadas, escribeProtegido, MARCAS } from './marcas.mjs'

/**
 * @typedef {{ numero: number, cabeza: string, archivos: string[], titulo?: string } | { error: string }} InfoPR
 * @typedef {{
 *   raiz: string, cwd: string, env: Record<string, string | undefined>, ahora: Date, agente?: string | null,
 *   ramaActual: (dir: string) => string,
 *   consultarPR: (selector: string | null, repo: string, cwd: string) => InfoPR,
 *   leerArchivo: (ruta: string) => string | null,
 *   arbolDe: (dir: string, ref: string) => { archivos: string[] } | { error: string } | null,
 * }} Contexto
 */

// Una RUTA a un .env* (no un patrón de búsqueda ni código): `.env`, `club-web/.env.local`, `.env*`. `.env.example` sí se lee.
const RE_ENV = /^(?:[\w@.~${}-]*\/)*\.env(?:\.[\w.-]+)?\*?$/
const RE_ENV_PERMITIDO = /\.env\.example$/
const SOLO_MIRA = new Set(['ls', 'test', '[', '[[', 'stat'])
// Programas cuyo primer argumento posicional es un patrón o un programa, no un archivo (salvo -e / -f / --regexp).
const PRIMERO_ES_PATRON = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'sed', 'awk', 'gawk'])

/** Argumentos que son rutas de archivo (para la regla de .env). */
export function rutasDeArchivo(prog, args) {
  const salida = []
  let saltarPatron = PRIMERO_ES_PATRON.has(prog) && !args.some(a => /^(-e|-f|--regexp|--file|--expression)(=|$)/.test(a))
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a.startsWith('-')) {
      const igual = a.indexOf('=')
      if (igual !== -1) salida.push(a.slice(igual + 1)) // --env-file=.env
      continue
    }
    if (saltarPatron) { saltarPatron = false; continue }
    salida.push(a)
  }
  return salida
}
const esRutaEnv = a => RE_ENV.test(a) && !RE_ENV_PERMITIDO.test(a)

/** Ventana D1 (sin red). @returns {{ ventana: 'libre' | 'con-ok' | 'urgente', reloj: ReturnType<typeof relojCR> }} */
export function ventanaMerge(ctx) {
  const reloj = relojCR(ctx.ahora)
  return { ventana: ventanaD1(reloj.minutos), reloj }
}

/**
 * Merge de un PR. D1 (20-nov): libre 23:30–15:00 · 15:00–19:00 con OK del dueño para ESE PR · 19:00–23:30 solo urgente
 * (OK con URGENTE en la cita). Además `--match-head-commit` / `sha` obligatorio, completo (40 hex) e igual a la cabeza, y la
 * cabeza tiene que ser, exacta, un SHA firmado. Un PR solo de .md no necesita SHA firmado, y de 23:30 a 15:00 tampoco OK. @returns {string | null}
 */
export function evaluarMerge(merge, ctx) {
  const v = ventanaMerge(ctx)
  const info = ctx.consultarPR(merge.selector, merge.repo, ctx.cwd)
  if ('error' in info) return `No pude leer el PR para verificar la cabeza (${info.error}). Sin verificar no se mergea.`
  if (v.ventana !== 'libre') {
    const urgente = v.ventana === 'urgente'
    const ok = okNocheValido(leerMarca('noche', ctx), v.reloj.fecha, info.numero, { urgente })
    if (!ok.ok) {
      const tramo = urgente ? 'de 19:00 a 23:30 solo se mergea si es URGENTE y con OK del dueño (URGENTE dentro de la cita)' : 'de 15:00 a 19:00 el merge necesita el OK del dueño en el momento'
      return `Regla D1 (hora CR ${v.reloj.hhmm}): ${tramo} para el #${info.numero}: ${ok.motivo}. Formato en scripts/hooks/README.md (${MARCAS.noche.archivo} o ${MARCAS.noche.variable}).`
    }
  }
  const cabeza = String(info.cabeza).toLowerCase()
  const pedida = String(merge.cabezaPedida ?? '').toLowerCase()
  if (!/^[0-9a-f]{40}$/.test(pedida)) return `Falta fijar la cabeza completa: gh pr merge ${info.numero} --match-head-commit <sha firmado, 40 hex> (o el campo sha en la API). Así GitHub no mergea otro commit.`
  if (cabeza !== pedida) return `--match-head-commit ${pedida.slice(0, 8)} no es la cabeza del PR #${info.numero} (${cabeza.slice(0, 8)}).`
  if (info.archivos.length > 0 && info.archivos.every(a => a.toLowerCase().endsWith('.md'))) return null
  const firmados = shasFirmados(leerMarca('sha', ctx))
  if (!shaFirmadoCoincide(firmados, info.numero, cabeza)) {
    return `La cabeza del PR #${info.numero} (${cabeza.slice(0, 8)}) no es un SHA firmado por el dueño. Anotá «#${info.numero} <sha completo de 40 hex>» en ${MARCAS.sha.archivo} o en ${MARCAS.sha.variable} (ver scripts/hooks/README.md).`
  }
  return null
}

/** Sesión de agentes de staging (SATORI_ENTORNO=staging-agentes): solo staging, sin merges ni push a main. */
export const esStagingAgentes = ctx => ctx.env.SATORI_ENTORNO === 'staging-agentes'

/** Escritura contra prod: pide el turno de prod (regla 13). @returns {string | null} */
function exigirTurnoProd(ctx, origen, que) {
  const t = turnoProdValido(leerMarca('prod', ctx), relojCR(ctx.ahora).fecha)
  if (t.ok) return null
  return `${origen} contra PROD (${que}): ${t.motivo}. Leer prod no lo pide; escribir sí. Regla 13: una sola sesión toca prod a la vez (${MARCAS.prod.archivo} o ${MARCAS.prod.variable}; ver scripts/hooks/README.md).`
}

/**
 * SQL hacia un ref. `sql` null = no se pudo leer (se trata como escritura).
 * @returns {string | null}
 */
export function evaluarSQLaRef(sql, refs, ctx, origen) {
  const lectura = sql !== null && esSoloLectura(sql)
  if (refs.length === 0) refs = ['(sin ref)']
  for (const ref of refs) {
    if (esStagingAgentes(ctx) && ref !== REF_STAGING) return `${origen}: SATORI_ENTORNO=staging-agentes solo permite el ref de staging (${REF_STAGING}), no «${ref}».`
    // Sin ref literal no se sabe si es prod (regla 7): leer pasa (leer prod no pide turno); escribir, no.
    if (!refLiteral(ref) && !lectura) return `${origen}: el ref «${ref}» no es literal y el SQL escribe (o no se puede leer); escribí el ref (regla 7: confirmar el ref antes de cualquier comando de base).`
  }
  if (refs.includes(REF_PROD) && !lectura) {
    const m = exigirTurnoProd(ctx, origen, sql === null ? 'SQL que no pude leer' : 'escritura o DDL')
    if (m) return m
  }
  if (sql === null) return null
  const m = evaluarSQL(sql)
  if (!m) return null
  if (migracionFirmada(sql, ctx)) return null
  return `${origen}: ${m}. Lo destructivo va dentro de begin … rollback (prueba), o es una migración firmada (sha256 del .sql en ${MARCAS.migracion.archivo}; ver scripts/hooks/README.md).`
}

/** ¿Este SQL es, tal cual, una migración firmada (sha256 del .sql)? Tolera solo el salto de línea final. */
export function migracionFirmada(sql, ctx) {
  const firmadas = migracionesFirmadas(leerMarca('migracion', ctx))
  if (firmadas.size === 0) return false
  const sha = t => createHash('sha256').update(t, 'utf8').digest('hex')
  return [sql, sql.replace(/\s+$/, '') + '\n', sql.replace(/\s+$/, '')].some(t => firmadas.has(sha(t)))
}

/**
 * ¿psql va a una base remota? Sí si nombra Supabase, usa una URL de conexión, una variable (no se sabe a dónde va) o un
 * host que no es local. Solo `psql` a localhost / socket local (baterías) queda afuera.
 */
export function psqlRemoto(args, asignaciones = []) {
  const texto = args.join(' ')
  if (/supabase\.(co|com|in)|postgres(?:ql)?:\/\/|\$/.test(texto)) return true
  // Variables de conexión delante del comando: PGHOST=…, PGSERVICE=…, DATABASE_URL=… (y cualquier PG* con URL o variable).
  for (const a of asignaciones) {
    const [nombre, ...resto] = a.split('=')
    const valor = resto.join('=')
    if (!/^(PG[A-Z]*|DATABASE_URL)$/.test(nombre)) continue
    if (/supabase\.(co|com|in)|postgres(?:ql)?:\/\/|\$/.test(valor)) return true
    if ((nombre === 'PGHOST' || nombre === 'PGHOSTADDR') && !/^(localhost|127\.0\.0\.1|::1|\/.*)$/.test(valor)) return true
    if (nombre === 'PGSERVICE' || nombre === 'DATABASE_URL') return true
  }
  const host = valorOpcion(args, ['-h', '--host']) ?? /\bhost=(\S+)/.exec(texto)?.[1]
  return host !== undefined && !/^(localhost|127\.0\.0\.1|::1|\/.*)$/.test(host)
}

/** Herramientas MCP de Supabase que solo leen (por prefijo del nombre). */
const MCP_LECTURA = /^(list_|get_|search_|generate_|query_)/

/**
 * Candado del conector de prod (decisión del dueño, 18-dic): estas herramientas NUNCA corren contra prod por el conector,
 * con o sin turno o marca de firma. Las migraciones y las Edge entran solo por merge → Branching (ESTADO, reglas 1 y 2); los
 * secretos los cambia el dueño en el panel. Por SUFIJO del nombre (el prefijo del conector cambia entre sesiones). Leer
 * secretos (`list_…`/`get_…`: solo nombre y digest) sigue libre.
 */
export function mcpNegadaEnProd(herramienta) {
  if (herramienta === 'apply_migration' || herramienta === 'deploy_edge_function') return true
  return /secret/i.test(herramienta) && !MCP_LECTURA.test(herramienta)
}

/** ¿El servidor MCP es el conector de staging? «STAGING» como palabra del nombre (`Supabase_STAGING`, `claude_ai_Supabase_STAGING`). */
export const esConectorStaging = servidor => /(?:^|[_-])STAGING(?:$|[_-])/i.test(String(servidor ?? ''))

/**
 * PreToolUse de cualquier herramienta MCP de Supabase (`mcp__<servidor con supabase>__<herramienta>`).
 * @returns {string | null}
 */
export function evaluarMcpSupabase(nombre, toolInput, ctx) {
  const herramienta = nombre.split('__').pop() ?? ''
  const servidor = nombre.split('__').slice(1, -1).join('__')
  const refDado = String(toolInput?.project_id ?? '')
  // El conector de staging (nombre con «STAGING», p. ej. `Supabase_STAGING`) no lleva project_id: va solo a staging, y se
  // trata como staging (libre, como dice el README). Un project_id explícito manda siempre. Cualquier otro conector sin
  // project_id sigue fallando cerrado (prod).
  const ref = refDado || (esConectorStaging(servidor) ? REF_STAGING : '')
  const origen = `MCP ${herramienta}`
  // Falla cerrado: sin project_id no se sabe a dónde va, salvo el conector de staging (no lleva project_id: solo staging).
  if (mcpNegadaEnProd(herramienta) && (ref === REF_PROD || !ref)) {
    return `${origen} contra PROD${ref ? '' : ' (sin project_id: se trata como prod)'}: negado siempre, con o sin turno o firma (candado del 18-dic). ` +
      'Migraciones y Edge entran solo por merge → Branching (ESTADO, reglas 1 y 2); un secreto lo cambia el dueño en el panel. ' +
      `En staging (${REF_STAGING}) sigue libre. Un script de datos firmado va por execute_sql con turno de prod.`
  }
  if (esStagingAgentes(ctx) && ref !== REF_STAGING) {
    return `${origen}: SATORI_ENTORNO=staging-agentes solo permite herramientas de Supabase sobre staging (${REF_STAGING}); project_id = «${ref || 'ninguno'}».`
  }
  if (herramienta === 'execute_sql' || herramienta === 'apply_migration') {
    const sql = String(toolInput?.query ?? '')
    // apply_migration contra prod ya lo negó el candado de arriba; acá llega solo hacia staging.
    return evaluarSQLaRef(sql, ref ? [ref] : [], ctx, origen)
  }
  if (MCP_LECTURA.test(herramienta)) return null
  // Escritura (deploy de Edge, secretos, ramas, pausa, …): contra prod, o sin project_id sobre ramas, pide el turno.
  if (ref === REF_PROD || (!ref && /branch/.test(herramienta))) return exigirTurnoProd(ctx, origen, herramienta)
  return null
}

/** Cuerpos de un curl: -d, --data…, --json; `@archivo` se lee. @returns {string[] | null} null = no se pudo leer */
function cuerposCurl(args, ctx) {
  const cuerpos = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    let valor
    const largo = /^--(data|data-raw|data-binary|data-ascii|data-urlencode|json)(?:=(.*))?$/.exec(a)
    if (largo) valor = largo[2] ?? args[++i]
    else if (a === '-d') valor = args[++i]
    else if (/^-d./.test(a)) valor = a.slice(2)
    if (valor === undefined) continue
    if (/\$(?:\{|\(|[A-Za-z_])/.test(valor)) return null // variable o comando sin expandir: no se sabe qué SQL va
    if (valor.startsWith('@')) {
      const texto = valor === '@-' ? null : ctx.leerArchivo(valor.slice(1))
      if (texto === null) return null
      valor = texto
    }
    cuerpos.push(valor)
  }
  return cuerpos
}

/** SQL dentro de un cuerpo JSON `{ "query": "…" }` o el texto tal cual. */
function sqlDeCuerpo(cuerpo) {
  try {
    const j = JSON.parse(cuerpo)
    if (j && typeof j.query === 'string') return j.query
  } catch { /* no es JSON */ }
  return cuerpo
}

const SOSPECHOSO = /\b(drop|delete|truncate)\b/i

// ---- Marcas y .claude/ por Bash: barrera blanda (el lector no expande variables ni decodifica nada). -----------------
// Si el comando nombra una marca, `settings.local.json` o una carpeta `.claude`, solo pasan lecturas evidentes; además,
// nunca pasa código que llega a un intérprete por un tubo (`… | bash`, `base64 -d | sh`) ni `bash <(…)` / `eval "$…"`.
const RE_NOMBRE_PROTEGIDO = /sha-firmado|ok-dueno-noche|turno-prod|migracion-firmada|settings\.local\.json/i
const RE_DIR_CLAUDE = /(?:^|[\s/'"=:;(&|<>`$])\.claude(?=[/\\'"\s;|&)<>`*]|$)/
const RE_MARCA_ARCHIVO = /(?:^|\/)(?:sha-firmado|ok-dueno-noche|turno-prod|migracion-firmada)\.local$/
const LECTURAS = new Set(['cat', 'jq', 'head', 'tail', 'less', 'more', 'ls', 'stat', 'wc', 'grep', 'egrep', 'fgrep', 'rg', 'diff', 'cmp',
  'sha256sum', 'sha1sum', 'md5sum', 'file', 'test', '[', '[[', 'echo', 'printf', 'true', 'pwd', 'realpath', 'readlink', 'basename', 'dirname'])
const GIT_LECTURAS = new Set(['diff', 'log', 'show', 'status', 'ls-files', 'add', 'commit', 'hash-object', 'check-ignore', 'blame', 'grep', 'rev-parse', 'cat-file'])
const RE_INTERPRETE_POR_TUBO = /\|\s*(?:sudo\s+)?(?:(?:\S*\/)?env\s+(?:-\S*\s+|\w+=\S*\s+)*)*(?:\S*\/)?(?:bash|sh|zsh|dash|ksh|python[\d.]*|node|perl|ruby|php)(?:\s+-[A-Za-z]*)*\s*(?=$|[|;&)\n])/

// Globs que el shell expande a `.claude` o a una marca (`.cla*e`, `.c?aude`, `sha-fir*.local`). Sin dotglob, un patrón
// solo alcanza `.claude` si empieza con un punto literal; para las marcas se piden 4+ caracteres literales (así `*` o
// `/tmp/d/*` no cuentan).
const NOMBRES_PROTEGIDOS = ['sha-firmado.local', 'ok-dueno-noche.local', 'turno-prod.local', 'migracion-firmada.local', 'settings.local.json']
function globARegex(seg) {
  let r = ''
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i]
    if (c === '*') r += '.*'
    else if (c === '?') r += '.'
    else if (c === '[') {
      const fin = seg.indexOf(']', i + 2)
      if (fin === -1) { r += '\\['; continue }
      const clase = seg.slice(i + 1, fin).replace(/^!/, '^').replace(/\\/g, '\\\\')
      r += `[${clase}]`
      i = fin
    } else r += c.replace(/[.+^${}()|\\]/g, '\\$&')
  }
  try { return new RegExp(`^${r}$`) } catch { return /^/ } // patrón ilegible: se trata como si alcanzara (falla cerrado)
}
/** ¿Algún segmento con glob de esta palabra alcanza `.claude` o el nombre de una marca? */
export function globNombraProtegido(palabra) {
  for (const seg of String(palabra).split('/')) {
    if (!/[*?[]/.test(seg)) continue
    const re = globARegex(seg)
    if (seg.length > 1 && seg[0] === '.' && re.test('.claude')) return true
    if (seg.replace(/\[[^\]]*\]|[*?]/g, '').length >= 4 && NOMBRES_PROTEGIDOS.some(n => re.test(n))) return true
  }
  return false
}
/** ¿La palabra (ya sin comillas) nombra una carpeta `.claude`, directo o por glob? */
const nombraClaude = a => RE_DIR_CLAUDE.test(a) || RE_DIR_CLAUDE.test('/' + a) || globNombraProtegido(a)
const RE_CODIGO_ILEGIBLE = /(?:^|[\s;&|(])(?:bash|sh|zsh|dash|ksh|source|\.)\s+<\(|\beval\b[^\n;|&]*\$/

/** ¿Este comando simple es una lectura evidente (o borra una marca: revoca)? */
function lecturaEvidente(s) {
  const { prog, args } = programa(s.palabras)
  if (s.redirecciones.some(r => />/.test(r.op) && r.destino !== '/dev/null')) return false
  const pos = args.filter(a => !a.startsWith('-'))
  if (LECTURAS.has(prog)) return true
  if (prog === 'git') {
    const { sub, resto } = subcomandoGit(args)
    return GIT_LECTURAS.has(sub) && !resto.some(a => a === '-o' || a.startsWith('--output'))
  }
  if (prog === 'gh') return !args.some(a => ['checkout', 'clone', 'download'].includes(a))
  if (prog === 'cd') return !pos.some(nombraClaude)
  if (prog === 'cp') {
    // Solo copiar HACIA /tmp: sin -t / --target-directory (cambian cuál argumento es el destino) y sin «..».
    if (args.some(a => a === '-t' || a.startsWith('--target-directory') || /^-[a-zA-Z]*t/.test(a))) return false
    const d = pos[pos.length - 1] ?? ''
    return pos.length >= 2 && d.startsWith('/tmp/') && !d.includes('..') && !RE_NOMBRE_PROTEGIDO.test(d) && !nombraClaude(d)
  }
  if (prog === 'rm' || prog === 'unlink') return pos.length > 0 && pos.every(a => RE_MARCA_ARCHIVO.test(a))
  return false
}

/** ¿La ruta está en una carpeta `.claude` o debajo? */
const dentroDeClaude = ruta => /(?:^|[/\\])\.claude(?:[/\\]|$)/.test(String(ruta ?? ''))

/**
 * Carpeta actual dentro de `.claude/` (el cwd persiste entre llamadas: `cd .claude` y después `cp /tmp/x .`): se niega
 * todo, salvo un `cd` que salga. @returns {string | null}
 */
export function evaluarCwdProtegido(cmd, cwd) {
  if (!dentroDeClaude(cwd)) return null
  const simples = comandos(cmd).filter(s => s.palabras.length > 0)
  const ultimo = simples[simples.length - 1]
  const soloCd = simples.length > 0 && simples.every(s => programa(s.palabras).prog === 'cd' && s.redirecciones.length === 0)
  if (soloCd) {
    const destino = programa(ultimo.palabras).args.filter(a => !a.startsWith('-'))[0]
    if (destino && !destino.includes('$') && !dentroDeClaude(resolve(cwd, destino))) return null
  }
  return `La carpeta actual (${cwd}) está dentro de .claude/: ahí no corre ningún comando. Salí primero (cd a la raíz del proyecto).`
}

/**
 * Las palabras del comando YA SIN comillas ni escapes (`.cla""ude`, `.cla''ude`, `.cla\ude` → `.claude`), con los destinos de
 * las redirecciones, una línea por comando simple. Las reglas de `.claude/` y de las marcas se aplican a esto además del texto
 * crudo: el shell junta las partes antes de correr, y la guardia tiene que ver lo mismo.
 */
export function textoSinComillas(cmd) {
  return comandos(cmd).map(s => [...s.palabras, ...s.redirecciones.map(r => r.op + r.destino)].join(' ')).join('\n')
}

/** @returns {string | null} */
export function evaluarZonaProtegida(cmd) {
  // Las comillas y los escapes tampoco esconden el intérprete (`| ba""sh`, `| "bash"`, `| b\ash`, `| /usr/bin/env bash`).
  const sinComillas = cmd.replace(/["'\\]/g, '')
  if ([cmd, sinComillas].some(t => RE_INTERPRETE_POR_TUBO.test(t) || RE_CODIGO_ILEGIBLE.test(t))) {
    return 'No se pasa código a un intérprete por un tubo, por <(…) ni por eval de una variable (… | bash, base64 -d | sh): la guardia no lo puede leer. Escribí el comando tal cual.'
  }
  const limpio = textoSinComillas(cmd)
  const palabras = comandos(cmd).flatMap(s => [...s.palabras, ...s.redirecciones.map(r => r.destino)])
  if (![cmd, limpio].some(t => RE_NOMBRE_PROTEGIDO.test(t) || RE_DIR_CLAUDE.test(t)) && !palabras.some(globNombraProtegido)) return null
  const malo = comandos(cmd).find(s => s.palabras.length > 0 && !lecturaEvidente(s))
  if (!malo) return null
  return `No se escribe por Bash una marca de habilitación ni la configuración de Claude Code: un comando que nombra .claude/, una marca o settings.local.json solo puede leer (cat, jq, git diff…) o borrar una marca (rm, revoca); «${malo.palabras.slice(0, 3).join(' ')}» no es lectura. La marca la escribe la sesión principal con Write y la firma el dueño (ver scripts/hooks/README.md).`
}

// ---- git que escribe el árbol de trabajo desde otro árbol (#322) -----------------------------------------------------
// Un repo armado a mano + `git fetch` + `git checkout otra -- .` escribiría una marca falsa. Antes de estos subcomandos se
// lista el árbol de destino (`git ls-tree -r --name-only`) y se niega si trae una marca o settings.local.json.
const GIT_TRAEN_ARBOL = new Set(['checkout', 'restore', 'reset', 'switch', 'merge', 'stash', 'pull', 'cherry-pick', 'rebase'])
const RE_MARCA_EN_ARBOL = /^\.claude\/(?:.*\.local|settings\.local\.json)$/
const RUTA_TODO = new Set(['.', './', ':/', ':/.', ':'])

/**
 * Árbol de un ref: null = no es un ref (es una ruta); `{ error }` = es un ref pero ls-tree falló (falla cerrado).
 * @returns {{ archivos: string[] } | { error: string } | null}
 */
export function arbolGit(dir, ref) {
  const rp = spawnSync('git', ['-C', dir, 'rev-parse', '--verify', '--quiet', `${ref}^{tree}`], { encoding: 'utf8', timeout: 10_000 })
  if (rp.status !== 0 || !rp.stdout.trim()) return null
  const ls = spawnSync('git', ['-C', dir, 'ls-tree', '-r', '--name-only', rp.stdout.trim()], { encoding: 'utf8', timeout: 10_000, maxBuffer: 64 * 1024 * 1024 })
  if (ls.status !== 0) return { error: (ls.stderr || 'git ls-tree falló').trim().split('\n')[0] }
  return { archivos: ls.stdout.split('\n').filter(Boolean) }
}

/** @returns {string | null} */
export function evaluarGitArbol(sub, resto, base, ctx) {
  const corte = resto.indexOf('--')
  const antes = corte === -1 ? resto : resto.slice(0, corte)
  const despues = corte === -1 ? [] : resto.slice(corte + 1)
  const candidatos = []
  for (const a of antes) {
    const v = /^--(?:source|onto)=(.+)$/.exec(a)
    if (v) candidatos.push(v[1])
    else if (!a.startsWith('-')) candidatos.push(a)
  }
  if (sub === 'stash' && candidatos.some(a => ['pop', 'apply', 'branch'].includes(a)) && !candidatos.some(a => /^stash@\{\d+\}$/.test(a))) candidatos.push('stash@{0}')
  const rutas = [...despues]
  let determinado = false
  for (const c of candidatos) {
    const extras = sub === 'stash' && /^stash@/.test(c) ? [c, `${c}^3`] : [c] // ^3: los no versionados del stash
    let esRef = false
    for (const ref of extras) {
      const arbol = ctx.arbolDe(base, ref)
      if (arbol === null) continue
      esRef = true
      if ('error' in arbol) return `git ${sub}: no pude listar el árbol de «${ref}» (${arbol.error}); sin verificar que no trae marcas, no pasa.`
      const marca = arbol.archivos.find(f => RE_MARCA_EN_ARBOL.test(f))
      if (marca) return `git ${sub}: «${ref}» trae ${marca} versionado; escribiría una marca o la configuración local en .claude/. No pasa.`
    }
    if (esRef) determinado = true
    else rutas.push(c)
  }
  if (!determinado && rutas.some(r => RUTA_TODO.has(r))) return `git ${sub} sobre «.» sin un árbol de destino que la guardia pueda revisar: nombrá los archivos puntuales.`
  return null
}

/** `git add -f` que alcanza .claude/ (la ruta, `.`, la raíz o una carpeta que la contiene, `-A`). @returns {string | null} */
export function evaluarGitAddForzado(resto, base, ctx) {
  if (!resto.some(a => a === '--force' || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a))) return null
  const rutas = resto.filter(a => !a.startsWith('-'))
  const raiz = resolve(ctx.raiz)
  const alcanza = rutas.length === 0 || resto.some(a => a === '-A' || a === '--all' || /^-[a-zA-Z]*A/.test(a)) || rutas.some(r => {
    if (nombraClaude(r) || RUTA_TODO.has(r) || r.startsWith(':')) return true
    const abs = resolve(base, r)
    return abs === raiz || raiz.startsWith(abs.endsWith('/') ? abs : abs + '/')
  })
  return alcanza ? 'git add -f que alcanza .claude/: las marcas y settings.local.json no se versionan (el gate lo controla). Agregá los archivos puntuales sin -f.' : null
}

// ---- Sagrados por Bash (candado del 18-dic; ESTADO, regla 8) ---------------------------------------------------------
// `permissions.deny` niega Edit/Write/MultiEdit/NotebookEdit sobre los sagrados; acá se frena escribirlos por shell. Barrera
// blanda como el resto de la guardia (no expande variables; `find -exec`, `xargs` o una ruta armada con `+` pasan): la fuerte
// es R-SAG en el Gate (scripts/ci/sagrados-pr.mjs, etiqueta `ok-dueno-sagrados`). Leer (cat, git diff, git hash-object,
// grep, vitest) pasa, y también la restauración que pide sagrados.test.ts: `git checkout origin/main -- <sagrado>` o
// `git restore --source=origin/main <sagrado>`.
export const NOMBRES_SAGRADOS = ['cashUtils.ts', 'tipCalculations.ts', 'cierrePozo.ts', 'posFiscal.ts']
const RE_SAGRADO_RUTA = /(?:^|[/\\])(?:cashUtils|tipCalculations|cierrePozo|posFiscal)\.ts$/
const RE_SAGRADO_TEXTO = /\b(?:cashUtils|tipCalculations|cierrePozo|posFiscal)\.ts\b/
const ESCRIBEN_SI_NOMBRA = new Set(['mv', 'rm', 'unlink', 'shred', 'truncate', 'touch', 'ln', 'tee'])
const COPIAN = new Set(['cp', 'rsync', 'install'])
const INTERPRETES = /^(?:python[\d.]*|node|nodejs|deno|bun|ruby|perl|php)$/
const RE_CODIGO_ESCRIBE = /open\s*\(|writeFile|appendFile|write_text|write_bytes|\.write\s*\(|unlink|rename|rmSync|os\.remove|shutil\.|truncate|copyFile|createWriteStream/
const ORIGEN_RESTAURAR = 'origin/main'

/** ¿La palabra nombra un sagrado (ruta o glob en el último segmento que lo alcanza; fuera de /tmp)? */
export function nombraSagrado(palabra) {
  const p = String(palabra ?? '')
  if (RE_SAGRADO_RUTA.test(p)) return true
  const ultimo = p.split('/').pop() ?? ''
  if (!/[*?[]/.test(ultimo) || p.startsWith('/tmp/')) return false
  const re = globARegex(ultimo)
  return NOMBRES_SAGRADOS.some(n => re.test(n))
}

/** Archivos que un `git apply` / `patch` va a leer: rutas posicionales y `< archivo`. */
function textosDeParche(args, redirecciones, ctx, s) {
  const rutas = [...args.filter(a => !a.startsWith('-')), ...redirecciones.filter(r => r.op === '<').map(r => r.destino)]
  const textos = rutas.map(r => ctx.leerArchivo(r) ?? '')
  if (s.stdin) textos.push(s.stdin)
  return textos
}

/** ¿Este comando simple escribe un sagrado por shell? @returns {string | null} motivo */
export function evaluarEscrituraSagrado(s, ctx) {
  const { prog, args } = programa(s.palabras)
  const pos = args.filter(a => !a.startsWith('-'))
  const motivo = que => `Bloqueado: ${que} escribe un archivo sagrado (cashUtils.ts, tipCalculations.ts, cierrePozo.ts, posFiscal.ts; ESTADO, regla 8). ` +
    `No se tocan sin la firma del dueño (candado del 18-dic). Para deshacer un cambio: git checkout ${ORIGEN_RESTAURAR} -- <ruta>.`
  const red = s.redirecciones.find(r => />/.test(r.op) && nombraSagrado(r.destino))
  if (red) return motivo(`la redirección «${red.op} ${red.destino}»`)
  if (ESCRIBEN_SI_NOMBRA.has(prog) && pos.some(nombraSagrado)) return motivo(prog)
  if (COPIAN.has(prog)) {
    const conDestinoOpcion = args.some(a => a === '-t' || a.startsWith('--target-directory') || /^-[a-zA-Z]*t/.test(a))
    if ((conDestinoOpcion && pos.some(nombraSagrado)) || (pos.length >= 2 && nombraSagrado(pos[pos.length - 1]))) return motivo(prog)
  }
  if (prog === 'dd' && args.some(a => a.startsWith('of=') && nombraSagrado(a.slice(3)))) return motivo('dd of=')
  if ((prog === 'sed' || prog === 'perl' || prog === 'ruby') && args.some(a => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place')) && pos.some(nombraSagrado)) {
    return motivo(`${prog} -i`)
  }
  if (INTERPRETES.test(prog)) {
    const codigo = [...args, s.stdin ?? ''].join('\n')
    if (RE_SAGRADO_TEXTO.test(codigo) && RE_CODIGO_ESCRIBE.test(codigo)) return motivo(`${prog} con código que abre para escribir`)
  }
  if (prog === 'patch' && [...pos, ...textosDeParche(args, s.redirecciones, ctx, s)].some(t => nombraSagrado(t) || RE_SAGRADO_TEXTO.test(t))) return motivo('patch')
  if (prog === 'git') {
    const { sub, resto } = subcomandoGit(args)
    const rpos = resto.filter(a => !a.startsWith('-'))
    if ((sub === 'apply' || sub === 'am') && [...rpos, ...textosDeParche(resto, s.redirecciones, ctx, s)].some(t => nombraSagrado(t) || RE_SAGRADO_TEXTO.test(t))) {
      if (!resto.some(a => a === '--check' || a === '--stat' || a === '--numstat' || a === '--summary')) return motivo(`git ${sub}`)
    }
    if ((sub === 'mv' || sub === 'rm') && rpos.some(nombraSagrado)) return motivo(`git ${sub}`)
    if (sub === 'checkout' || sub === 'restore') {
      const corte = resto.indexOf('--')
      const rutas = corte === -1 ? rpos : resto.slice(corte + 1)
      if (!rutas.some(nombraSagrado)) return null
      if (sub === 'restore') {
        const soloIndice = resto.includes('--staged') && !resto.some(a => a === '--worktree' || a === '-W')
        let fuente = null
        for (let i = 0; i < resto.length; i++) {
          const v = /^--source=(.+)$/.exec(resto[i])
          if (v) fuente = v[1]
          else if (resto[i] === '--source' || resto[i] === '-s') fuente = resto[i + 1] ?? null
          else if (/^-s./.test(resto[i])) fuente = resto[i].slice(2)
        }
        if (soloIndice || fuente === ORIGEN_RESTAURAR) return null
        return motivo('git restore sin --source=origin/main')
      }
      const antes = corte === -1 ? [] : resto.slice(0, corte).filter(a => !a.startsWith('-'))
      if (corte !== -1 && antes.length === 1 && antes[0] === ORIGEN_RESTAURAR) return null
      return motivo(`git checkout ${antes.join(' ') || '(sin origin/main)'}`)
    }
  }
  return null
}

// ---- Sagrados por un camino indirecto (menores de #572) ---------------------------------------------------------------
// La guardia no expande variables: `f=src/modules/cash/cashUtils.ts; sed -i … "$f"`, `find … -name cashUtils.ts -exec sed -i …`
// o `… | xargs sed -i` no nombran el sagrado en el destino. Regla: si el comando nombra un sagrado EN CUALQUIER PARTE (también
// entre comillas o con escapes) y algún comando simple escribe a un destino que la guardia no puede leer (variable, `$(…)`,
// `{}` de find, lo que agrega xargs) o es un verbo que siempre escribe (git apply/am, patch, find -delete, código de un
// intérprete que abre para escribir), se bloquea. Lecturas (cat, grep, git hash-object, vitest, cp hacia un destino literal)
// y la restauración desde origin/main no son verbos de escritura: pasan.
const OPACO = /[$`]|\{\}/
const EDITAN_CON_I = new Set(['sed', 'perl', 'ruby'])
const tieneInPlace = args => args.some(a => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place'))

/** ¿`prog args` escribe cuando los archivos se los pasa otro (find -exec, xargs)? */
function escribeConArgsAjenos(prog, args) {
  if (EDITAN_CON_I.has(prog)) return tieneInPlace(args)
  if (ESCRIBEN_SI_NOMBRA.has(prog) || prog === 'dd' || prog === 'patch') return true
  if (COPIAN.has(prog)) {
    const pos = args.filter(a => !a.startsWith('-'))
    const destino = pos[pos.length - 1] ?? ''
    // Copiar el sagrado HACIA un destino literal que no es sagrado (`cp {} /tmp/copia`) es leerlo.
    return args.some(a => a === '-t' || a.startsWith('--target-directory') || /^-[a-zA-Z]*t/.test(a)) || OPACO.test(destino) || nombraSagrado(destino)
  }
  if (prog === 'git') {
    const { sub, resto } = subcomandoGit(args)
    if (sub === 'apply' || sub === 'am') return !resto.some(a => a === '--check' || a === '--stat' || a === '--numstat' || a === '--summary')
    return sub === 'mv' || sub === 'rm'
  }
  if (/^(ba|z|da|k)?sh$/.test(prog) || INTERPRETES.test(prog)) return true // `xargs sh -c '…'`: no se ve qué hace
  return false
}

/** ¿Este comando simple escribe a un destino que la guardia no puede leer? @returns {string | null} qué */
export function escrituraOpaca(s) {
  const { prog, args } = programa(s.palabras)
  const pos = args.filter(a => !a.startsWith('-'))
  const red = s.redirecciones.find(r => />/.test(r.op) && OPACO.test(r.destino))
  if (red) return `la redirección «${red.op} ${red.destino}»`
  if (EDITAN_CON_I.has(prog) && tieneInPlace(args) && pos.some(a => OPACO.test(a))) return `${prog} -i sobre una variable`
  if (ESCRIBEN_SI_NOMBRA.has(prog) && pos.some(a => OPACO.test(a))) return `${prog} sobre una variable`
  if (COPIAN.has(prog) && (OPACO.test(pos[pos.length - 1] ?? '') || args.some((a, i) => (a === '-t' || a === '--target-directory') && OPACO.test(args[i + 1] ?? '')))) return `${prog} hacia una variable`
  if (prog === 'dd' && args.some(a => a.startsWith('of=') && OPACO.test(a))) return 'dd of= una variable'
  if (prog === 'patch') return 'patch'
  if (prog === 'git') {
    const { sub, resto } = subcomandoGit(args)
    if ((sub === 'apply' || sub === 'am') && !resto.some(a => a === '--check' || a === '--stat' || a === '--numstat' || a === '--summary')) return `git ${sub}`
    if ((sub === 'mv' || sub === 'rm') && resto.some(a => OPACO.test(a))) return `git ${sub} sobre una variable`
  }
  if (INTERPRETES.test(prog) && RE_CODIGO_ESCRIBE.test([...args, s.stdin ?? ''].join('\n'))) return `${prog} con código que abre para escribir`
  if (prog === 'find') {
    if (args.some(a => a === '-delete' || /^-fprint/.test(a) || a === '-fls')) return 'find -delete'
    for (let i = 0; i < args.length; i++) {
      if (!/^-(exec|execdir|ok|okdir)$/.test(args[i])) continue
      const fin = args.findIndex((a, j) => j > i && (a === ';' || a === '+'))
      const sub = programa(args.slice(i + 1, fin === -1 ? undefined : fin))
      if (escribeConArgsAjenos(sub.prog, sub.args)) return `find ${args[i]} ${sub.prog}`
    }
  }
  if (prog === 'xargs') {
    // Saltea las opciones de xargs (las que llevan valor: -I/-n/-P/-L/-d/-s/-E/-a, juntas o separadas).
    let i = 0
    while (i < args.length && args[i].startsWith('-')) i += /^-[InPLdsEa]$/.test(args[i]) ? 2 : 1
    const sub = programa(args.slice(i))
    if (escribeConArgsAjenos(sub.prog, sub.args)) return `xargs ${sub.prog}`
  }
  return null
}

/** @returns {string | null} */
export function evaluarSagradoIndirecto(cmd) {
  if (![cmd, cmd.replace(/["'\\]/g, ''), textoSinComillas(cmd)].some(t => RE_SAGRADO_TEXTO.test(t))) return null
  for (const s of comandos(cmd)) {
    const que = escrituraOpaca(s)
    if (que) {
      return `Bloqueado: el comando nombra un archivo sagrado (cashUtils.ts, tipCalculations.ts, cierrePozo.ts, posFiscal.ts) y ${que} ` +
        'escribe a un destino que la guardia no puede leer (variable, find -exec, xargs, parche). ESTADO, regla 8: no se tocan sin la firma del dueño ' +
        `(candado del 18-dic). Escribí el destino literal, o para deshacer: git checkout ${ORIGEN_RESTAURAR} -- <ruta>.`
    }
  }
  return null
}

// ---- Etiquetas del dueño (candado del 18-dic) ------------------------------------------------------------------------
// `ok-dueno-sagrados` (R-SAG), `ok-dueno-edge` (R04) y `ok-dueno-checks` (checks protegidos) son la señal del dueño en CI. Las
// pone SOLO la sesión coordinadora después de la firma por chat: un subagente (`agent_id` en la entrada del hook) o una sesión
// SATORI_ENTORNO=staging-agentes no las ponen (gh pr/issue edit --add-label, gh api …/labels, curl a la API). Sacar una etiqueta,
// listarlas o leer un PR sigue libre. Barrera blanda: la fuerte es que la etiqueta solo vale con la firma escrita en el chat.
export const ETIQUETAS_DUENO = ['ok-dueno-sagrados', 'ok-dueno-edge', 'ok-dueno-checks']
const RE_ETIQUETA_DUENO = /ok-dueno-(?:sagrados|edge|checks)\b/
/** ¿Corre dentro de un subagente? (Claude Code pone `agent_id` en la entrada del hook solo ahí; ver firma.mjs.) */
export const esSubagente = ctx => !!ctx.agente

/** @returns {string | null} */
export function evaluarEtiquetaDueno(s, ctx) {
  if (!esSubagente(ctx) && !esStagingAgentes(ctx)) return null
  const { prog, args } = programa(s.palabras)
  const texto = [...args, s.stdin ?? ''].join(' ')
  const quien = esSubagente(ctx) ? 'un subagente' : 'SATORI_ENTORNO=staging-agentes'
  const motivo = `Bloqueado: ${quien} no pone las etiquetas del dueño (${ETIQUETAS_DUENO.join(', ')}). La pone solo la sesión coordinadora después de la firma del dueño por chat (candado del 18-dic).`
  // Una etiqueta por variable (`--add-label $L`, `labels[]=$(…)`) no se puede leer: falla cerrado.
  const motivoVariable = `Bloqueado: ${quien} pone una etiqueta con una variable o un \$(…) que la guardia no puede leer; podría ser ${ETIQUETAS_DUENO.join(', ')} (candado del 18-dic). Escribí la etiqueta literal.`
  const valorEtiqueta = v => RE_ETIQUETA_DUENO.test(v) ? motivo : OPACO.test(v) ? motivoVariable : null
  if (prog === 'gh') {
    const sub = args.filter(a => !a.startsWith('-'))
    const opciones = (sub[0] === 'pr' || sub[0] === 'issue') && sub[1] === 'edit' ? ['--add-label']
      : (sub[0] === 'pr' || sub[0] === 'issue') && sub[1] === 'create' ? ['--label', '-l'] : null
    if (opciones) {
      for (let i = 0; i < args.length; i++) {
        const igual = opciones.map(o => o + '=').find(o => args[i].startsWith(o))
        const v = opciones.includes(args[i]) ? args[i + 1] ?? '' : igual ? args[i].slice(igual.length) : null
        const m = v === null ? null : valorEtiqueta(v)
        if (m) return m
      }
      return null
    }
    if (sub[0] === 'api') {
      const escribe = args.some(a => /^(-f|-F|--field|--raw-field|--input)$/.test(a) || /^--(field|raw-field|input)=/.test(a) || /^-[fF]./.test(a)) ||
        /^(POST|PUT|PATCH)$/i.test(valorOpcion(args, ['-X', '--method']) ?? '')
      if (!escribe) return null
      if (RE_ETIQUETA_DUENO.test(texto)) return motivo
      if (/label/i.test(texto) && OPACO.test(texto)) return motivoVariable
      const entrada = valorOpcion(args, ['--input'])
      if (entrada !== undefined && /\/labels\b/.test(texto)) {
        const t = entrada === '-' ? s.stdin : ctx.leerArchivo(entrada)
        if (t === null || t === undefined || RE_ETIQUETA_DUENO.test(t)) return motivo // ilegible: falla cerrado
      }
    }
    return null
  }
  if ((prog === 'curl' || prog === 'wget' || prog === 'http' || prog === 'xh') && /api\.github\.com|\/labels\b/.test(texto)) {
    if (RE_ETIQUETA_DUENO.test(texto)) return motivo
    if (/label/i.test(texto) && OPACO.test(texto)) return motivoVariable
  }
  return null
}

/** @param {string} cmd @param {Contexto} ctx @returns {string | null} motivo del bloqueo */
export function evaluarBash(cmd, ctx) {
  const cwdMal = evaluarCwdProtegido(cmd, ctx.cwd)
  if (cwdMal) return cwdMal
  const zona = evaluarZonaProtegida(cmd)
  if (zona) return zona
  const indirecto = evaluarSagradoIndirecto(cmd)
  if (indirecto) return indirecto
  for (const s of comandos(cmd)) {
    const { prog, args } = programa(s.palabras)

    // Marcas y configuración de Claude Code: se leen, no se escriben por Bash.
    const protegido = escribeProtegido(prog, args, s.redirecciones)
    if (protegido) return `No se escribe por Bash una marca de habilitación ni la configuración de Claude Code (${protegido}). La pone el dueño o su sesión, con su OK (ver scripts/hooks/README.md).`

    // Sagrados (candado del 18-dic): no se escriben por shell; restaurar desde origin/main sí.
    const sagrado = evaluarEscrituraSagrado(s, ctx)
    if (sagrado) return sagrado

    // Etiquetas del dueño (ok-dueno-*): no las pone un subagente ni staging-agentes.
    const etiqueta = evaluarEtiquetaDueno(s, ctx)
    if (etiqueta) return etiqueta

    // .env*: no se lee.
    if (!SOLO_MIRA.has(prog)) {
      const env = [...rutasDeArchivo(prog, args), ...s.redirecciones.filter(r => r.op.startsWith('<') && r.op !== '<<<').map(r => r.destino)]
        .find(esRutaEnv)
      if (env) return `No se leen archivos .env* (${env}): tienen secretos. Si hace falta un valor, pedíselo al dueño por su sesión.`
    }

    // supabase db push / functions deploy (también por npx): las migraciones entran por merge → Branching (regla 1) y
    // las Edge solo con firma (regla 2); los corre el dueño desde su terminal.
    const sb = prog === 'supabase' ? args : (prog === 'npx' || prog === 'bunx' || prog === 'pnpm') ? args.slice(args.findIndex(a => /^supabase(@.*)?$/.test(a)) + 1 || args.length) : null
    if (sb) {
      const t = ' ' + sb.filter(a => !a.startsWith('-')).join(' ') + ' '
      if (/ db push /.test(t)) return 'Bloqueado: supabase db push (las migraciones entran por merge → Branching, regla 1).'
      if (/ db reset /.test(t) && sb.some(a => a === '--linked' || a.startsWith('--db-url'))) return 'Bloqueado: supabase db reset contra una base remota (--linked / --db-url).'
      if (/ functions deploy /.test(t)) return 'Bloqueado: supabase functions deploy (Edge solo con firma del dueño, regla 2; lo corre el dueño).'
    }

    if (prog === 'git') {
      const { sub, resto, dir } = subcomandoGit(args)
      // `git reset --hard` y `git switch` / `checkout` pasan (sincronizar un worktree): con la carpeta actual en .claude/ o si
      // el comando nombra .claude/, ya los negaron evaluarCwdProtegido / evaluarZonaProtegida. Que ninguna rama traiga una
      // marca versionada lo cuida el gate (scripts/ci/marcas-versionadas.test.ts); un árbol de destino con marcas, evaluarGitArbol.
      const base = dir ? resolve(ctx.cwd, dir) : ctx.cwd
      if (GIT_TRAEN_ARBOL.has(sub)) {
        const m = evaluarGitArbol(sub, resto, base, ctx)
        if (m) return `Bloqueado: ${m}`
      }
      if (sub === 'add') {
        const m = evaluarGitAddForzado(resto, base, ctx)
        if (m) return `Bloqueado: ${m}`
      }
      if (sub === 'push') {
        const m = evaluarPush(resto, () => ctx.ramaActual(base))
        if (m) return `Bloqueado: ${m}.`
      }
    }

    const merge = detectarMerge(prog, args)
    if (merge && 'bloquear' in merge) return `Bloqueado: ${merge.bloquear}.`
    if (merge && esStagingAgentes(ctx)) return 'Bloqueado: SATORI_ENTORNO=staging-agentes no mergea PRs (lo hace la sesión del dueño con su OK).'
    if (merge) {
      const m = evaluarMerge(merge, ctx)
      if (m) return m
    }

    if (prog === 'curl') {
      const urls = args.filter(a => /supabase\.(co|in|com)/.test(a))
      const texto = urls.join(' ')
      const metodo = (valorOpcion(args, ['-X', '--request']) ?? '').toUpperCase()
      if (/\.supabase\.(co|in)\/rest\/v1\//.test(texto) && metodo === 'DELETE') {
        return 'Bloqueado: DELETE por PostgREST. Lo destructivo va por migración con firma o dentro de begin … rollback.'
      }
      if (/api\.supabase\.com\/v1\/projects\/[^\s]*\/database\/query/.test(texto)) {
        const cuerpos = cuerposCurl(args, ctx)
        let sql = null
        if (cuerpos === null || cuerpos.length === 0) {
          const crudo = cmd + '\n' + (s.stdin ?? '')
          if (s.stdin) sql = sqlDeCuerpo(s.stdin)
          else if (SOSPECHOSO.test(crudo)) return 'Management API: no pude leer el SQL del cuerpo (variable o stdin) y el comando menciona drop/delete/truncate. Pasalo literal o con -d @archivo.json.'
        } else sql = cuerpos.map(sqlDeCuerpo).join(';\n')
        const m = evaluarSQLaRef(sql, refsEn(texto), ctx, 'Management API')
        if (m) return m
      }
    }

    if (prog === 'psql') {
      const asignaciones = s.palabras.slice(0, s.palabras.findIndex(p => p.split('/').pop() === 'psql')).filter(p => /^[A-Za-z_][A-Za-z0-9_]*=/.test(p))
      const texto = [...asignaciones, ...args].join(' ')
      const refs = refsEn(texto)
      if (psqlRemoto(args, asignaciones)) {
        if (refs.length === 0) refs.push(/\$/.test(texto) ? '(variable)' : '(host sin ref)')
        const partes = []
        const c = valorOpcion(args, ['-c', '--command'])
        if (c !== undefined) partes.push(c)
        const f = valorOpcion(args, ['-f', '--file'])
        if (f !== undefined) {
          const t = ctx.leerArchivo(f)
          if (t === null) return `psql: no pude leer ${f} para revisar el SQL.`
          partes.push(t)
        }
        if (s.stdin) partes.push(s.stdin)
        const m = evaluarSQLaRef(partes.join(';\n'), refs, ctx, 'psql')
        if (m) return m
      }
    }
  }
  return null
}

// ---------------------------------------------------------------------------------------------------------------- CLI

function ramaActualGit(dir) {
  const r = spawnSync('git', ['-C', dir, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim() : ''
}

function ghJson(args) {
  const r = spawnSync('gh', ['api', ...args], { encoding: 'utf8', timeout: 15_000 })
  if (r.status !== 0) throw new Error((r.stderr || r.stdout || 'gh api falló').trim().split('\n')[0])
  return JSON.parse(r.stdout)
}

/** Resuelve el PR por REST (GraphQL no anda desde las sesiones). */
export function consultarPRgh(selector, repo, cwd) {
  try {
    let numero = null
    if (selector && /^\d+$/.test(selector)) numero = Number(selector)
    else if (selector && /\/pull\/(\d+)/.test(selector)) {
      const m = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(selector)
      if (m) { repo = m[1]; numero = Number(m[2]) }
    }
    if (numero === null) {
      const rama = selector ?? ramaActualGit(cwd)
      const dueno = repo.split('/')[0]
      const lista = ghJson([`repos/${repo}/pulls?head=${dueno}:${encodeURIComponent(rama)}&state=open`])
      if (!Array.isArray(lista) || lista.length !== 1) return { error: `no encontré un único PR abierto para la rama «${rama}»` }
      numero = lista[0].number
    }
    const pr = ghJson([`repos/${repo}/pulls/${numero}`])
    const archivos = ghJson(['--paginate', `repos/${repo}/pulls/${numero}/files?per_page=100`, '--jq', '[.[].filename]'])
    return { numero, cabeza: pr.head.sha, archivos: Array.isArray(archivos) ? archivos : [], titulo: String(pr.title ?? '') }
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}

function leerStdin() {
  try { return JSON.parse(readFileSync(0, 'utf8') || '{}') } catch { return {} }
}

export function main() {
  const entrada = leerStdin()
  const env = process.env
  const cwd = entrada.cwd || process.cwd()
  const raiz = env.CLAUDE_PROJECT_DIR || cwd
  /** @type {Contexto} */
  const ctx = {
    raiz, cwd, env, ahora: relojHooks(env), agente: entrada.agent_id ? String(entrada.agent_id) : null,
    ramaActual: ramaActualGit,
    consultarPR: consultarPRgh,
    leerArchivo: ruta => { try { return readFileSync(isAbsolute(ruta) ? ruta : resolve(cwd, ruta), 'utf8') } catch { return null } },
    arbolDe: arbolGit,
  }
  const herramienta = String(entrada.tool_name ?? '')
  let motivo = null
  try {
    if (herramienta === 'Bash') motivo = evaluarBash(String(entrada.tool_input?.command ?? ''), ctx)
    else if (/^mcp__.*supabase.*__/i.test(herramienta)) motivo = evaluarMcpSupabase(herramienta, entrada.tool_input, ctx)
  } catch (e) {
    const cmd = JSON.stringify(entrada.tool_input ?? {})
    if (/push|merge|supabase|psql|\.env|drop|delete|truncate|cashUtils|tipCalculations|cierrePozo|posFiscal|ok-dueno-/i.test(cmd + herramienta)) {
      motivo = `La guardia no pudo analizar el comando (${e instanceof Error ? e.message : e}) y toca algo sensible: no pasa. Simplificalo.`
    }
  }
  if (motivo) {
    process.stderr.write(`[satori guardia] ${motivo}\n`)
    process.exit(2)
  }
  process.exit(0)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main()
export { REPO }
