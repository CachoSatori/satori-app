// Runner de batería y P2 en staging (scripts/ci/bateria_staging.py + pg_simple.py + .github/workflows/bateria-staging.yml).
// Sin base real: un servidor Postgres FALSO (fixtures/bateria-staging/servidor_falso.py, TLS + protocolo v3) mete
// «DATO-CRUDO» en todo lo que una base podría devolver. Las guardas del spec (docs/specs/SPEC-runner-bateria-staging.md)
// se prueban acá y cada una tiene su MUTACIÓN nombrada (bloque «mutaciones»): se rompe una copia del runner y el escenario
// que la cuida tiene que caer.
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const RAIZ = resolve(__dirname, '..', '..')
const RUNNER = join(RAIZ, 'scripts/ci/bateria_staging.py')
const PG_SIMPLE = join(RAIZ, 'scripts/ci/pg_simple.py')
const FALSO = join(RAIZ, 'scripts/ci/fixtures/bateria-staging')
const SHA = 'a'.repeat(40)
const CLAVE = 'ClaveFicticia9876'

let servidor: ChildProcess
let puerto = 0
let CONF = ''
const URL_STAGING = () => `postgresql://bateria_pruebas.hwiatgicyyqyezqwldia:${CLAVE}@127.0.0.1:${puerto}/postgres`
const URL_PROD = () => `postgresql://bateria_pruebas.hwiatgicyyqyezqwldia:${CLAVE}@db.yiczgdti-ficticio.supabase.co:${puerto}/postgres`

beforeAll(async () => {
  const d = mkdtempSync(join(tmpdir(), 'srv-'))
  execFileSync('openssl', ['req', '-new', '-x509', '-days', '1', '-nodes', '-subj', '/CN=localhost',
    '-out', join(d, 'c.pem'), '-keyout', join(d, 'k.pem')], { stdio: 'ignore' })
  CONF = join(d, 'conf.json')
  writeFileSync(CONF, JSON.stringify({ log: join(d, 'log0'), clave: CLAVE }))
  servidor = spawn('python3', ['-I', join(FALSO, 'servidor_falso.py'), join(d, 'c.pem'), join(d, 'k.pem'), CONF])
  puerto = await new Promise<number>((ok, mal) => {
    servidor.stdout!.once('data', b => ok(Number(String(b).trim())))
    servidor.once('error', mal)
  })
})
afterAll(() => { servidor?.kill() })

type Llamada = { sql: string }
type Esc = { codigo: number; md: string; stdout: string; llamadas: Llamada[]; delPr: Llamada[] }

/** Arma un «trabajo» como el que deja `preparar` y corre `correr` contra el servidor falso. */
function escenario(o: {
  runner?: string; url?: string; conf?: Record<string, unknown>; env?: Record<string, string>; armar?: string
  caenMut?: Record<string, [string[], string[]]>; medir?: string | null
  metas?: Record<string, { max_ms: number; max_x: number | null }>; errores?: string[]
} = {}): Esc {
  const d = mkdtempSync(join(tmpdir(), 'bat-'))
  const log = join(d, 'log')
  writeFileSync(CONF, JSON.stringify({ log, clave: CLAVE, ...(o.conf ?? {}) }))
  const t = join(d, 'trabajo'), m = join(t, '212')
  mkdirSync(join(m, 'mut'), { recursive: true })
  writeFileSync(join(m, 'armar.sql'), o.armar ?? 'begin;\n-- FIXTURE:bateria\nselect 1;\nrollback;\n')
  const caenMut = o.caenMut ?? { sin_c4: [['C4'], ['C4']], sin_s7: [['S7', '1'], ['S7', '1']] }
  const mutaciones: Record<string, string[]> = {}
  for (const [k, [esperadas, caen]] of Object.entries(caenMut)) {
    mutaciones[k] = esperadas
    writeFileSync(join(m, 'mut', `${k}.sql`), `begin;\n-- FIXTURE:bateria\n-- FIXTURE:caen=${caen.join(',')}\nselect 1;\nrollback;\n`)
  }
  if (o.medir !== null) writeFileSync(join(m, 'medir.sql'), o.medir ?? 'do $m$ begin raise exception \'x\'; end $m$; -- FIXTURE:medir\n')
  const metas = o.metas ?? { f_a: { max_ms: 1000, max_x: 1.2 }, f_b: { max_ms: 3000, max_x: null } }
  writeFileSync(join(t, 'plan.json'), JSON.stringify({ sha: SHA, migraciones: [{ num: '212', archivo: 'supabase/migrations/212_x.sql',
    script: 'scripts/sql/212_pruebas.py', errores: o.errores ?? [], metas, mutaciones }] }))
  const r = spawnSync('python3', ['-I', o.runner ?? RUNNER, 'correr', '--trabajo', t, '--sha', SHA, '--pr', '999', '--salida', join(d, 'md')], {
    encoding: 'utf8', env: { PATH: '/usr/bin:/bin', STAGING_DB_URL: o.url ?? URL_STAGING(), ...(o.env ?? {}) },
  })
  const llamadas: Llamada[] = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(x => JSON.parse(x)) : []
  return {
    codigo: r.status ?? -1, stdout: r.stdout + r.stderr, llamadas,
    md: existsSync(join(d, 'md')) ? readFileSync(join(d, 'md'), 'utf8') : '',
    delPr: llamadas.filter(l => l.sql.includes('FIXTURE')),
  }
}

/** Copia del runner (con pg_simple al lado) con un texto reemplazado; falla si el texto no calza exactamente una vez. */
function mutado(viejo: string, nuevo: string): string {
  const s = readFileSync(RUNNER, 'utf8')
  if (s.split(viejo).length !== 2) throw new Error(`la mutación no calza una vez: ${viejo}`)
  const d = mkdtempSync(join(tmpdir(), 'mut-'))
  writeFileSync(join(d, 'bateria_staging.py'), s.replace(viejo, nuevo))
  copyFileSync(PG_SIMPLE, join(d, 'pg_simple.py'))
  return join(d, 'bateria_staging.py')
}

const sinMascaras = (s: string) => s.split('\n').filter(l => !l.startsWith('::add-mask::')).join('\n')

// ─────────────────────────────── escenarios (cada uno es la prueba de una guarda) ───────────────────────────────
const verde = (e: Esc) => {
  expect(e.codigo).toBe(0)
  expect(e.md).toContain('**VERDE**')
  expect(e.md).toContain('RESUMEN 6/6')
  expect(e.md).toContain('2/2 mordieron')
  expect(e.md).toMatch(/P2 `f_a` \| 40,0 → 44,0 ms/)
  expect(e.md).toContain('211 = 211')
  expect(e.md).toContain(SHA)
}
const sinCrudo = (e: Esc) => {
  for (const t of [e.md, sinMascaras(e.stdout)]) {
    for (const x of ['DATO-CRUDO', 'cliente ficticio', '00000000-0000-4000', CLAVE, 'hwiatgicyyqyezqwldia', 'Zdato', 'dato_crudo_clave', 'otra_clave_cruda'])
      expect(t, x).not.toContain(x)
  }
}
const noCorrio = (e: Esc, texto: string) => {
  expect(e.codigo).toBe(2)
  expect(e.md).toContain(texto)
  expect(e.delPr).toEqual([])
}
const sysidMalo = (e: Esc) => { noCorrio(e, 'system_identifier no es el de staging'); expect(e.llamadas).toHaveLength(1) }
const urlProd = (e: Esc) => { noCorrio(e, 'PROD'); expect(e.llamadas).toEqual([]) }
const refNoMain = (e: Esc) => { noCorrio(e, 'no es desde refs/heads/main'); expect(e.llamadas).toEqual([]) }
const rolConRed = (e: Esc) => noCorrio(e, 'no cumple: sin red')
const sesionNoEsRol = (e: Esc) => {
  expect(e.codigo).toBe(1)
  expect(e.md).toContain('no corrió: la sesión no es el rol de pruebas')
  expect(e.delPr).toEqual([])
}
const ledgerCambia = (e: Esc) => { expect(e.codigo).toBe(1); expect(e.md).toContain('ALERTA: el ledger de staging cambió') }
const confirmo = (e: Esc) => { expect(e.codigo).toBe(1); expect(e.md).toContain('ALERTA: el servidor confirmó algo') }
const errorBase = (e: Esc) => {
  expect(e.codigo).toBe(1)
  expect(e.md).toMatch(/batería \| no corrió: error de la base \(texto descartado\)/)
}
const metaIncumplida = (e: Esc) => { expect(e.codigo).toBe(1); expect(e.md).toMatch(/P2 `f_b` \| 100 → 900 ms .* \| ✗ \|/) }
const mutacionQueNoMuerde = (e: Esc) => {
  expect(e.codigo).toBe(1)
  expect(e.md).toContain('1/2 mordieron · no mordieron: sin_s7 (no cayeron S7)')
}
const fueraDeLista = (e: Esc) => {
  expect(e.md).toContain('RESUMEN 3/6 · caen: C4 · 2 caso(s) más que caen (fuera de --lista: no se nombran)')
  sinCrudo(e)
}
const CAEN_FUERA = 'begin;\n-- FIXTURE:bateria\n-- FIXTURE:caen=C4,Zdato,DATO-CRUDO-largo\nrollback;\n'
const ROL_CON_RED = ['true', 'true', 'true', 'true', 'true', 'false']

describe('correr (servidor Postgres falso, TLS)', () => {
  it('verde: tabla completa, SHA, ledger igual', () => verde(escenario()))
  it('no sale nada crudo (filas sueltas, detalle, error, JSON de P2, claves fuera de METAS) ni la URL', () => sinCrudo(escenario()))
  it('las máscaras salen primero y cubren clave y usuario', () => {
    const e = escenario()
    expect(e.stdout.split('\n')[0]).toMatch(/^::add-mask::postgresql:/)
    for (const p of [CLAVE, 'bateria_pruebas.hwiatgicyyqyezqwldia', 'hwiatgicyyqyezqwldia']) expect(e.stdout).toContain(`::add-mask::${p}\n`)
  })
  it('el SQL del PR llega al servidor TAL CUAL (foo$$$, 1$a$, \\!): nada se interpreta de este lado', () => {
    const d = mkdtempSync(join(tmpdir(), 'pwn-'))
    const marca = join(d, 'no-tiene-que-existir')
    const sql = `begin;\n-- FIXTURE:bateria\nselect 1 as foo$$$;\n\\! touch ${marca}\n$$; commit; select $$;\nselect 1$a$;\n\\! touch ${marca}\nselect x$$$y;\n\\gexec\nrollback;\n`
    const e = escenario({ armar: sql })
    expect(existsSync(marca)).toBe(false)
    expect(e.delPr[0].sql).toBe(sql)
    expect(e.llamadas[e.llamadas.indexOf(e.delPr[0]) - 1].sql).toBe('begin')
  })
  it('cada SQL del PR va en una conexión nueva que primero comprueba la sesión y abre un begin propio', () => {
    const e = escenario()
    const q = e.llamadas.map(l => l.sql)
    for (const sql of e.delPr) {
      const i = q.indexOf(sql.sql)
      expect(q[i - 1]).toBe('begin')
      expect(q[i - 2]).toContain('session_user::text, current_user::text')
    }
  })
  it('system_identifier distinto: no corre nada más', () => sysidMalo(escenario({ conf: { sysid: '1111111111111111111' } })))
  it('URL de PROD: no se conecta', () => urlProd(escenario({ url: URL_PROD() })))
  it('URL que no es de staging: no se conecta', () => {
    const e = escenario({ url: `postgresql://postgres:${CLAVE}@127.0.0.1:${puerto}/postgres` })
    expect(e.codigo).toBe(2)
    expect(e.llamadas).toEqual([])
  })
  it('en Actions, si la corrida no es desde refs/heads/main: no se conecta', () =>
    refNoMain(escenario({ env: { GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/claude/x' } })))
  it('en Actions desde main: corre', () => verde(escenario({ env: { GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/main' } })))
  it('sin secreto: NO CORRIÓ', () => {
    const e = escenario({ url: '' })
    expect(e.codigo).toBe(2)
    expect(e.md).toContain('falta STAGING_DB_URL')
  })
  it('rol de pruebas con red: no corre nada del PR', () => rolConRed(escenario({ conf: { rol: ROL_CON_RED } })))
  it.each([[0, 'la sesión es el rol de pruebas'], [2, 'no es miembro de roles'], [3, 'sin create en la base'], [4, 'sin Vault']])(
    'rol de pruebas: el chequeo %i falla → no corre (%s)', (i, texto) => {
      const rol = ['true', 'true', 'true', 'true', 'true', 'true']
      rol[i] = 'false'
      noCorrio(escenario({ conf: { rol } }), texto)
    })
  it('rol de pruebas que no existe: no corre', () => noCorrio(escenario({ conf: { rol_no_existe: true } }), 'no existe'))
  it('la sesión de una conexión no es el rol de pruebas: no manda el SQL', () => sesionNoEsRol(escenario({ conf: { sesion: 'postgres' } })))
  it('ledger que cambia: rojo y alerta', () => ledgerCambia(escenario({ conf: { ledger_despues: '212 206' } })))
  it('el servidor dice COMMIT: rojo y alerta', () => confirmo(escenario({ armar: 'begin;\n-- FIXTURE:bateria\n-- FIXTURE:commit\nrollback;\n' })))
  it('sentencias después del ROLLBACK (se confirman solas): rojo y alerta', () =>
    confirmo(escenario({ armar: 'begin;\n-- FIXTURE:bateria\n-- FIXTURE:despues\nrollback;\n' })))
  it('error de la base: «no corrió» sin el texto', () => {
    const e = escenario({ armar: 'begin;\n-- FIXTURE:error\nselect 1;\nrollback;\n' })
    errorBase(e)
    sinCrudo(e)
  })
  it('casos que caen fuera de --lista: se cuentan, no se nombran', () => fueraDeLista(escenario({ armar: CAEN_FUERA })))
  it('meta incumplida: ✗ con antes → después', () => metaIncumplida(escenario({ metas: { f_a: { max_ms: 1000, max_x: 1.2 }, f_b: { max_ms: 500, max_x: null } } })))
  it('meta relativa (≤ 1,2× el antes) incumplida: ✗', () => {
    const e = escenario({ conf: { p2: { antes_ms: { f_a: 40, f_b: 100 }, despues_ms: { f_a: 60, f_b: 900 } } } })
    expect(e.md).toMatch(/P2 `f_a` \| 40,0 → 60,0 ms .* \| ✗ \|/)
    expect(e.codigo).toBe(1)
  })
  it('sin METAS declaradas: rojo (no se puede decir si cumple)', () => {
    const e = escenario({ metas: {} })
    expect(e.md).toContain('no declara METAS')
    expect(e.codigo).toBe(1)
  })
  it('P2 se mide 3 veces, cada una con begin propio', () => {
    const e = escenario()
    expect(e.delPr.filter(l => l.sql.includes('FIXTURE:medir'))).toHaveLength(3)
  })
  it('mutación que no muerde: se lista', () => mutacionQueNoMuerde(escenario({ caenMut: { sin_c4: [['C4'], ['C4']], sin_s7: [['S7'], []] } })))
  it('errores de preparar: rojo', () => {
    const e = escenario({ errores: ['sin scripts/sql/NNN_pruebas.py'] })
    expect(e.codigo).toBe(1)
    expect(e.md).toContain('212 · preparar | sin scripts/sql/NNN_pruebas.py')
  })
  it('clave mala: no corre', () => {
    const e = escenario({ url: `postgresql://bateria_pruebas.hwiatgicyyqyezqwldia:otra@127.0.0.1:${puerto}/postgres` })
    expect(e.codigo).toBe(2)
    expect(e.delPr).toEqual([])
  })
})

describe('sin psql ni shell (estático)', () => {
  const fuente = () => readFileSync(RUNNER, 'utf8') + readFileSync(PG_SIMPLE, 'utf8')
  const usaPsqlOShell = (s: string) => /['"]psql['"]|shell\s*=\s*True|os\.system|os\.popen|['"](?:ba)?sh['"]\s*,\s*['"]-c['"]/.test(s)
  it('ni el runner ni el cliente llaman a psql ni a una shell', () => expect(usaPsqlOShell(fuente())).toBe(false))
  it('control: la guarda estática ve un psql', () => expect(usaPsqlOShell("subprocess.run(['psql', '-f', '-'])")).toBe(true))
})

describe('filtrar-bateria', () => {
  const fil = (s: string, ids: string) => JSON.parse(execFileSync('python3', ['-I', RUNNER, 'filtrar-bateria', '--ids', ids], { input: s, encoding: 'utf8' }))
  it('solo ids de --lista y RESUMEN; los demás que caen se cuentan', () => {
    const r = fil('x\tDATO-CRUDO\n1\tok  \t1 algo\t\n2\tFALLA\tC C4 nombre\tDATO-CRUDO\n3\tFALLA\tDATO-CRUDO-1234 algo\t\n4\tFALLA\tZ9 otro\tx\nRESUMEN 1/4 HAY FALLAS\n', 'C4,1')
    expect(r).toEqual({ casos: { '1': true, C4: false }, otros_caen: 2, resumen: [1, 4] })
    expect(JSON.stringify(r)).not.toContain('DATO-CRUDO')
  })
})

describe('detectar y preparar (repo git ficticio)', () => {
  function repo(): { d: string; sha: string } {
    const d = mkdtempSync(join(tmpdir(), 'repo-'))
    const g = (...a: string[]) => execFileSync('git', ['-C', d, ...a], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@ejemplo.test', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@ejemplo.test' } }).trim()
    g('init', '-q', '-b', 'main')
    mkdirSync(join(d, 'supabase/migrations'), { recursive: true })
    mkdirSync(join(d, 'scripts/sql'), { recursive: true })
    writeFileSync(join(d, 'supabase/migrations/210_vieja.sql'), 'select 1;\n')
    g('add', '.'); g('commit', '-qm', 'base')
    g('switch', '-qc', 'pr')
    writeFileSync(join(d, 'supabase/migrations/210_vieja.sql'), 'select 2;\n')            // modificada: no cuenta
    writeFileSync(join(d, 'supabase/migrations/212_nueva.sql'), 'select 1;\n')
    writeFileSync(join(d, 'supabase/migrations/213_sin_script.sql'), 'select 1;\n')
    writeFileSync(join(d, 'supabase/migrations/README.md'), 'x\n')
    copyFileSync(join(FALSO, 'pruebas_ficticio.py'), join(d, 'scripts/sql/212_pruebas.py'))
    g('add', '.'); g('commit', '-qm', 'pr')
    return { d, sha: g('rev-parse', 'HEAD') }
  }
  it('detecta solo las migraciones AGREGADAS y si tienen script', () => {
    const { d, sha } = repo()
    const r = JSON.parse(execFileSync('python3', ['-I', RUNNER, 'detectar', '--pr-dir', d, '--base', 'main', '--sha', sha], { encoding: 'utf8' }))
    expect(r).toEqual([
      { num: '212', archivo: 'supabase/migrations/212_nueva.sql', script: 'scripts/sql/212_pruebas.py' },
      { num: '213', archivo: 'supabase/migrations/213_sin_script.sql', script: null },
    ])
  })
  it('preparar: SQL, mutaciones y METAS (por ast); el script del PR corre SIN el secreto ni el entorno', () => {
    const { d, sha } = repo()
    const t = join(d, '..', `trab-${sha.slice(0, 6)}`)
    execFileSync('python3', ['-I', RUNNER, 'preparar', '--pr-dir', d, '--base', 'main', '--sha', sha, '--trabajo', t],
      { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', GITHUB_TOKEN: 'token-ficticio', OTRA: 'x' } })
    const plan = JSON.parse(readFileSync(join(t, 'plan.json'), 'utf8'))
    expect(plan.migraciones[0]).toMatchObject({ num: '212', errores: [], mutaciones: { rompe_a: ['A1'], rompe_b: ['B1', 'B2'] },
      metas: { f_a: { max_ms: 1000, max_x: 1.2 }, f_b: { max_ms: 3000, max_x: null } } })
    expect(plan.migraciones[1]).toMatchObject({ num: '213', errores: ['sin scripts/sql/NNN_pruebas.py'] })
    const armar = readFileSync(join(t, '212/armar.sql'), 'utf8')
    expect(armar).toContain('-- entorno: HOME,LANG,PATH,PYTHONDONTWRITEBYTECODE')
    expect(readFileSync(join(t, '212/mut/rompe_b.sql'), 'utf8')).toContain('-- mutar: rompe_b')
    expect(existsSync(join(t, '212/medir.sql'))).toBe(true)
  })
  it('mutación «el script del PR hereda el entorno» (sin env -i) → cae', () => {
    const { d, sha } = repo()
    const r = mutado("base = ['env', '-i', 'PATH=/usr/bin:/bin',", "base = ['env', 'PATH=/usr/bin:/bin',")
    const t = join(d, '..', `trab-mut-${sha.slice(0, 6)}`)
    execFileSync('python3', ['-I', r, 'preparar', '--pr-dir', d, '--base', 'main', '--sha', sha, '--trabajo', t],
      { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', GITHUB_TOKEN: 'token-ficticio' } })
    expect(readFileSync(join(t, '212/armar.sql'), 'utf8')).toContain('GITHUB_TOKEN')
  })
  it('preparar se niega si STAGING_DB_URL está en el entorno', () => {
    const { d, sha } = repo()
    const r = spawnSync('python3', ['-I', RUNNER, 'preparar', '--pr-dir', d, '--base', 'main', '--sha', sha, '--trabajo', join(d, '..', 'x')],
      { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', STAGING_DB_URL: URL_STAGING } })
    expect(r.status).not.toBe(0)
    expect(r.stderr).toContain('va SIN secreto')
  })
  it('la METAS real de 211_pruebas.py se lee por ast', () => {
    const r = execFileSync('python3', ['-I', '-c',
      `import sys, json; sys.path.insert(0, '${join(RAIZ, 'scripts/ci')}'); import bateria_staging as b; print(json.dumps(b.leer_metas(open('${join(RAIZ, 'scripts/sql/211_pruebas.py')}').read())))`],
      { encoding: 'utf8' })
    const m = JSON.parse(r)
    expect(m.inv_cola).toEqual({ max_ms: 3000, max_x: 1.2 })
    expect(Object.keys(m)).toHaveLength(14)
  })
})

describe('workflow bateria-staging.yml', () => {
  const y = readFileSync(join(RAIZ, '.github/workflows/bateria-staging.yml'), 'utf8')
  const sinComentarios = y.split('\n').filter(l => !/^\s*#/.test(l)).join('\n')
  const bloqueOn = sinComentarios.slice(sinComentarios.indexOf('\non:\n'), sinComentarios.indexOf('\npermissions:'))
  it('disparo: solo workflow_dispatch y pull_request labeled; sin push ni pull_request_target', () => {
    expect(sinComentarios).not.toContain('pull_request_target')
    expect(bloqueOn).not.toMatch(/^\s{2}push:/m)
    expect(bloqueOn.match(/^ {2}[a-z_]+:/gm)).toEqual(['  workflow_dispatch:', '  pull_request:'])
    expect(bloqueOn).toMatch(/types: \[labeled\]/)
  })
  it('permisos: nada a nivel de workflow; bateria = contents read + pull-requests write; etiqueta = actions write', () => {
    expect(sinComentarios).toMatch(/^permissions: \{\}$/m)
    expect(sinComentarios).toMatch(/ {2}bateria:[\s\S]*?permissions:\n {6}contents: read\n {6}pull-requests: write\n {4}env:/)
    expect(sinComentarios).toMatch(/ {2}etiqueta:[\s\S]*?permissions:\n {6}actions: write\n {4}steps:/)
    expect(sinComentarios).not.toMatch(/write-all|contents: write/)
  })
  it('etiqueta: solo del mismo repo y con la etiqueta correr-bateria; bateria: solo dispatch desde main y environment staging', () => {
    expect(sinComentarios).toContain("github.event.label.name == 'correr-bateria' && github.event.pull_request.head.repo.full_name == github.repository")
    expect(sinComentarios).toContain("if: github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'")
    expect(sinComentarios).toMatch(/ {4}environment: staging\n/)
  })
  it('el secreto: uno solo, STAGING_DB_URL, solo en el paso «correr»; nada de prod ni token de Supabase', () => {
    const secretos = sinComentarios.match(/secrets\.[A-Za-z_]+/g)
    expect(secretos).toEqual(['secrets.STAGING_DB_URL'])
    const paso = sinComentarios.slice(sinComentarios.indexOf('- name: Correr en staging'), sinComentarios.indexOf('- name: Comentar'))
    expect(paso).toContain('STAGING_DB_URL: ${{ secrets.STAGING_DB_URL }}')
    expect(sinComentarios).not.toMatch(/SUPABASE_ACCESS_TOKEN|yiczgdti|SERVICE_ROLE/i)
  })
  it('el paso que corre código del PR no tiene el secreto y usa otro usuario', () => {
    const paso = sinComentarios.slice(sinComentarios.indexOf('- name: Preparar'), sinComentarios.indexOf('- name: Correr en staging'))
    expect(paso).not.toContain('secrets.')
    expect(paso).toContain('--como bateria-sin-secreto')
    expect(paso).toContain('pkill -KILL -u bateria-sin-secreto')
  })
  it('el job verifica él mismo que corre desde refs/heads/main (no depende de leer la protección del environment)', () => {
    const paso = sinComentarios.slice(sinComentarios.indexOf('- name: Validar origen'), sinComentarios.indexOf('- name: Código confiable'))
    expect(paso).toContain('[ "$GITHUB_REF" = "refs/heads/main" ] || {')
  })
  it('antes del paso con el secreto se saca sudo y se comprueba; nada usa psql', () => {
    const i = sinComentarios.indexOf('- name: Sacarle sudo'), j = sinComentarios.indexOf('- name: Correr en staging')
    expect(i).toBeGreaterThan(sinComentarios.indexOf('- name: Preparar'))
    expect(i).toBeLessThan(j)
    expect(sinComentarios.slice(i, j)).toContain('if sudo -n true 2>/dev/null; then')
    expect(sinComentarios).not.toMatch(/\bpsql\b/)
  })
  it('acciones de terceros solo fijadas por SHA; sin subir artefactos', () => {
    for (const u of sinComentarios.match(/uses:\s*\S+/g) ?? []) expect(u).toMatch(/@[0-9a-f]{40}$/)
    expect(sinComentarios).not.toContain('upload-artifact')
  })
  it('timeout corto en cada job y concurrency por PR', () => {
    const t = [...sinComentarios.matchAll(/timeout-minutes: (\d+)/g)].map(m => Number(m[1]))
    expect(t).toHaveLength(2)
    expect(Math.max(...t)).toBeLessThanOrEqual(30)
    expect(sinComentarios).toMatch(/concurrency:\n {2}group: bateria-staging-\$\{\{ github\.event_name \}\}-\$\{\{ github\.event\.inputs\.pr \|\| github\.event\.pull_request\.number \}\}\n {2}cancel-in-progress: false/)
  })
  it('ningún `run:` interpola ${{ }} (entradas por env, sin inyección)', () => {
    const l = sinComentarios.split('\n')
    let enRun = false, ind = 0
    for (const x of l) {
      const m = x.match(/^(\s*)(?:- )?run: ?(.*)$/)
      if (m) { enRun = true; ind = m[1].length; expect(m[2]).not.toContain('${{'); continue }
      if (enRun && x.trim() && x.search(/\S/) <= ind) enRun = false
      if (enRun) expect(x).not.toContain('${{')
    }
  })
})

// ─────────────────────────────────────── mutaciones nombradas ───────────────────────────────────────
// Cada una rompe una copia del runner; el escenario que cuida esa guarda tiene que CAER.
describe('mutaciones (cada guarda muerde)', () => {
  const casos: [string, string, string][] = [
    ['ids fuera de --lista se publican', '            if k in publicables:', '            if True:'],
    ['mensaje de error de la base al comentario', "'error de la base (texto descartado)'", "(r.error or {}).get('M')"],
    ['sin chequeo de system_identifier', '    if sysid != STAGING_SYSID:', '    if False:'],
    ['sin chequeo de URL de prod', '    if PROD_REF in url.lower():', '    if False:'],
    ['sin chequeo de refs/heads/main', "    if os.environ.get('GITHUB_ACTIONS') == 'true' and", '    if False and'],
    ['sin chequeo del rol de pruebas', '    if malos:', '    if False:'],
    ['sin chequeo de la sesión por conexión', '            if quien.error or quien.filas != [[ROL_PRUEBAS, ROL_PRUEBAS]]:', '            if False:'],
    ['no ve el COMMIT del servidor', 'confirmo = any(e in CONFIRMAN for e in et) or', 'confirmo = False or'],
    ['no ve sentencias después del ROLLBACK', '(ult_rb is not None and ult_rb != len(et) - 1)', 'False'],
    ['sin chequeo de ledger', '    if ledger_despues != ledger_antes:', '    if False:'],
    ['meta absoluta siempre cumple', "cumple = dsp < m['max_ms'] and", 'cumple = True and'],
    ['mutación que no muerde cuenta como buena', 'elif set(esperadas) - caen:', 'elif False:'],
    ['máscaras después de la primera salida', "    for trozo in db.mascaras():               # antes de cualquier otra salida\n        print(f'::add-mask::{trozo}', flush=True)\n", ''],
  ]
  const escenarios: Record<string, (r: string) => void> = {
    'ids fuera de --lista se publican': r => fueraDeLista(escenario({ runner: r, armar: CAEN_FUERA })),
    'mensaje de error de la base al comentario': r => sinCrudo(escenario({ runner: r, armar: 'begin;\n-- FIXTURE:error\nrollback;\n' })),
    'sin chequeo de system_identifier': r => sysidMalo(escenario({ runner: r, conf: { sysid: '1111111111111111111' } })),
    'sin chequeo de URL de prod': r => urlProd(escenario({ runner: r, url: URL_PROD() })),
    'sin chequeo de refs/heads/main': r => refNoMain(escenario({ runner: r, env: { GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/claude/x' } })),
    'sin chequeo del rol de pruebas': r => rolConRed(escenario({ runner: r, conf: { rol: ROL_CON_RED } })),
    'sin chequeo de la sesión por conexión': r => sesionNoEsRol(escenario({ runner: r, conf: { sesion: 'postgres' } })),
    'no ve el COMMIT del servidor': r => confirmo(escenario({ runner: r, armar: 'begin;\n-- FIXTURE:bateria\n-- FIXTURE:commit\nrollback;\n' })),
    'no ve sentencias después del ROLLBACK': r => confirmo(escenario({ runner: r, armar: 'begin;\n-- FIXTURE:bateria\n-- FIXTURE:despues\nrollback;\n' })),
    'sin chequeo de ledger': r => ledgerCambia(escenario({ runner: r, conf: { ledger_despues: '212 206' } })),
    'meta absoluta siempre cumple': r => metaIncumplida(escenario({ runner: r, metas: { f_a: { max_ms: 1000, max_x: 1.2 }, f_b: { max_ms: 500, max_x: null } } })),
    'mutación que no muerde cuenta como buena': r => mutacionQueNoMuerde(escenario({ runner: r, caenMut: { sin_c4: [['C4'], ['C4']], sin_s7: [['S7'], []] } })),
    'máscaras después de la primera salida': r => { expect(escenario({ runner: r }).stdout).toContain(`::add-mask::${CLAVE}\n`) },
  }
  it.each(casos)('%s → cae', (nombre, viejo, nuevo) => {
    const r = mutado(viejo, nuevo)
    expect(() => escenarios[nombre](r)).toThrow()
  }, 20_000)
  it('control: sin mutar, todos los escenarios pasan', () => {
    for (const f of Object.values(escenarios)) f(RUNNER)
  }, 60_000)
})
