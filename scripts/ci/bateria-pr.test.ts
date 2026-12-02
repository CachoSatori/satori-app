// Runner de batería y P2 SINTÉTICA en un Postgres descartable (scripts/ci/bateria_pr.py + pg_simple.py +
// .github/workflows/bateria-pr.yml). Sin base real: un servidor Postgres FALSO (fixtures/bateria-pr/servidor_falso.py, TLS +
// protocolo v3) mete «DATO-CRUDO» en todo lo que una base podría devolver. Las guardas del spec (docs/specs/SPEC-runner-bateria.md)
// se prueban acá y cada una tiene su MUTACIÓN nombrada (bloque «mutaciones»): se rompe una copia del runner y el escenario que
// la cuida tiene que caer. La corrida real (Postgres 16 + la 212: 102/102 y 27/27) está en el PR.
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const RAIZ = resolve(__dirname, '..', '..')
const RUNNER = join(RAIZ, 'scripts/ci/bateria_pr.py')
const PG_SIMPLE = join(RAIZ, 'scripts/ci/pg_simple.py')
const FALSO = join(RAIZ, 'scripts/ci/fixtures/bateria-pr')
const SHA = 'a'.repeat(40)
const CLAVE = 'bateria-local-descartable'   // la del Postgres descartable (no es un secreto)

let servidor: ChildProcess
let puerto = 0
let CONF = ''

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

/** Arma un «trabajo» como el que dejan `preparar` y `armar-bases` y corre `correr` contra el servidor falso. */
function escenario(o: {
  runner?: string; conf?: Record<string, unknown>; env?: Record<string, string>; armar?: string
  caenMut?: Record<string, [string[], string[]]>; medir?: string | null; armada?: boolean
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
    script: 'scripts/sql/212_pruebas.py', errores: o.errores ?? [], metas, mutaciones,
    base: { armada: o.armada ?? true, migraciones_con_aviso: 6 } }] }))
  const r = spawnSync('python3', ['-I', o.runner ?? RUNNER, 'correr', '--trabajo', t, '--sha', SHA, '--pr', '999', '--salida', join(d, 'md')], {
    encoding: 'utf8', env: { PATH: '/usr/bin:/bin', BATERIA_PG_PUERTO: String(puerto), ...(o.env ?? {}) },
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
  writeFileSync(join(d, 'bateria_pr.py'), s.replace(viejo, nuevo))
  copyFileSync(PG_SIMPLE, join(d, 'pg_simple.py'))
  return join(d, 'bateria_pr.py')
}

// ─────────────────────────────── escenarios (cada uno es la prueba de una guarda) ───────────────────────────────
const verde = (e: Esc) => {
  expect(e.codigo).toBe(0)
  expect(e.md).toContain('**VERDE**')
  expect(e.md).toContain('212 · base | migraciones hasta 211')
  expect(e.md).toContain('RESUMEN 6/6')
  expect(e.md).toContain('2/2 mordieron')
  expect(e.md).toMatch(/P2 sintética `f_a` \| 40,0 → 44,0 ms .*antes < 100 ms/)
  expect(e.md).toContain('la P2 real en staging la corre la sesión de CC del dueño antes de la firma')
  expect(e.md).toContain(SHA)
}
const sinCrudo = (e: Esc) => {
  for (const t of [e.md, e.stdout])
    for (const x of ['DATO-CRUDO', 'cliente ficticio', '00000000-0000-4000', 'Zdato', 'dato_crudo_clave', 'otra_clave_cruda'])
      expect(t, x).not.toContain(x)
}
const refNoMain = (e: Esc) => {
  expect(e.codigo).toBe(2)
  expect(e.md).toContain('no es desde refs/heads/main')
  expect(e.llamadas).toEqual([])
}
const confirmo = (e: Esc) => { expect(e.codigo).toBe(1); expect(e.md).toContain('ALERTA: el servidor confirmó algo') }
const errorBase = (e: Esc) => {
  expect(e.codigo).toBe(1)
  expect(e.md).toMatch(/batería \| no corrió: error de la base \(texto descartado\)/)
}
const metaIncumplida = (e: Esc) => { expect(e.codigo).toBe(1); expect(e.md).toMatch(/P2 sintética `f_b` \| 100 → 900 ms .* \| ✗ \|/) }
const relativaIncumplida = (e: Esc) => { expect(e.codigo).toBe(1); expect(e.md).toMatch(/P2 sintética `f_a` \| 400 → 600 ms .* \| ✗ \|/) }
const mutacionQueNoMuerde = (e: Esc) => {
  expect(e.codigo).toBe(1)
  expect(e.md).toContain('1/2 mordieron · no mordieron: sin_s7 (no cayeron S7)')
}
const fueraDeLista = (e: Esc) => {
  expect(e.md).toContain('RESUMEN 3/6 · caen: C4 · 2 caso(s) más que caen (fuera de --lista: no se nombran)')
  sinCrudo(e)
}
const CAEN_FUERA = 'begin;\n-- FIXTURE:bateria\n-- FIXTURE:caen=C4,Zdato,DATO-CRUDO-largo\nrollback;\n'
const P2_LENTA = { antes_ms: { f_a: 400, f_b: 100 }, despues_ms: { f_a: 600, f_b: 900 } }

describe('correr (servidor Postgres falso, TLS)', () => {
  it('verde: base, batería, mutaciones, P2 sintética con su aviso y SHA', () => verde(escenario()))
  it('no sale nada crudo (filas sueltas, detalle, error, JSON de P2, claves fuera de METAS)', () => sinCrudo(escenario()))
  it('el SQL del PR llega al servidor TAL CUAL (foo$$$, 1$a$, \\!): nada se interpreta de este lado', () => {
    const d = mkdtempSync(join(tmpdir(), 'pwn-'))
    const marca = join(d, 'no-tiene-que-existir')
    const sql = `begin;\n-- FIXTURE:bateria\nselect 1 as foo$$$;\n\\! touch ${marca}\n$$; commit; select $$;\nselect 1$a$;\n\\! touch ${marca}\nselect x$$$y;\n\\gexec\nrollback;\n`
    const e = escenario({ armar: sql })
    expect(existsSync(marca)).toBe(false)
    expect(e.delPr[0].sql).toBe(sql)
  })
  it('cada SQL del PR va en una conexión nueva con un begin propio antes', () => {
    const e = escenario()
    const q = e.llamadas.map(l => l.sql)
    expect(e.delPr.length).toBe(1 + 2 + 3)
    for (const l of e.delPr) expect(q[q.indexOf(l.sql) - 1]).toBe('begin')
    expect(q.filter(x => x === 'begin')).toHaveLength(e.delPr.length)
  })
  it('en Actions, si la corrida no es desde refs/heads/main: no se conecta', () =>
    refNoMain(escenario({ env: { GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/claude/x' } })))
  it('en Actions desde main: corre', () => verde(escenario({ env: { GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/main' } })))
  it('el servidor dice COMMIT: rojo y alerta (la base quedó tocada)', () =>
    confirmo(escenario({ armar: 'begin;\n-- FIXTURE:bateria\n-- FIXTURE:commit\nrollback;\n' })))
  it('sentencias después del ROLLBACK (se confirman solas): rojo y alerta', () =>
    confirmo(escenario({ armar: 'begin;\n-- FIXTURE:bateria\n-- FIXTURE:despues\nrollback;\n' })))
  it('error de la base: «no corrió» sin el texto', () => {
    const e = escenario({ armar: 'begin;\n-- FIXTURE:error\nselect 1;\nrollback;\n' })
    errorBase(e)
    sinCrudo(e)
  })
  it('base que no se pudo armar: rojo y no manda nada', () => {
    const e = escenario({ armada: false })
    expect(e.codigo).toBe(1)
    expect(e.md).toContain('no se pudo armar la base descartable')
    expect(e.delPr).toEqual([])
  })
  it('casos que caen fuera de --lista: se cuentan, no se nombran', () => fueraDeLista(escenario({ armar: CAEN_FUERA })))
  it('meta absoluta incumplida: ✗', () => metaIncumplida(escenario({ metas: { f_a: { max_ms: 1000, max_x: 1.2 }, f_b: { max_ms: 500, max_x: null } } })))
  it('meta relativa (≤ 1,2× el antes) incumplida con antes ≥ 100 ms: ✗', () => relativaIncumplida(escenario({ conf: { p2: P2_LENTA } })))
  it('sin METAS: «sin medir», no en rojo', () => {
    const e = escenario({ metas: {} })
    expect(e.md).toContain('P2 sintética | sin medir: el script no declara METAS | — |')
    expect(e.codigo).toBe(0)
  })
  it('sin --medir: «sin medir», no en rojo', () => {
    const e = escenario({ medir: null })
    expect(e.md).toContain('sin medir (el script no trae --medir con semilla)')
    expect(e.codigo).toBe(0)
  })
  it('P2 se mide 3 veces', () => expect(escenario().delPr.filter(l => l.sql.includes('FIXTURE:medir'))).toHaveLength(3))
  it('mutación que no muerde: se lista', () => mutacionQueNoMuerde(escenario({ caenMut: { sin_c4: [['C4'], ['C4']], sin_s7: [['S7'], []] } })))
  it('errores de preparar: rojo', () => {
    const e = escenario({ errores: ['sin scripts/sql/NNN_pruebas.py'] })
    expect(e.codigo).toBe(1)
    expect(e.md).toContain('212 · preparar | sin scripts/sql/NNN_pruebas.py')
  })
})

describe('sin psql ni shell (estático)', () => {
  const fuente = () => {
    const s = readFileSync(RUNNER, 'utf8')
    return s.slice(s.indexOf('# ═════════════════════════════════════════════ correr')) + readFileSync(PG_SIMPLE, 'utf8')
  }
  const usaPsqlOShell = (s: string) => /['"]psql['"]|subprocess|shell\s*=\s*True|os\.system|os\.popen/.test(s)
  it('la parte que manda SQL (correr) y el cliente no llaman a psql, a subprocess ni a una shell', () => expect(usaPsqlOShell(fuente())).toBe(false))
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
  it('preparar: SQL (--local), mutaciones y METAS (por ast); el script del PR corre con el entorno vacío', () => {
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
    expect(armar).toContain('-- local')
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
  it('la METAS real de 211_pruebas.py se lee por ast', () => {
    const r = execFileSync('python3', ['-I', '-c',
      `import sys, json; sys.path.insert(0, '${join(RAIZ, 'scripts/ci')}'); import bateria_pr as b; print(json.dumps(b.leer_metas(open('${join(RAIZ, 'scripts/sql/211_pruebas.py')}').read())))`],
      { encoding: 'utf8' })
    const m = JSON.parse(r)
    expect(m.inv_cola).toEqual({ max_ms: 3000, max_x: 1.2 })
    expect(Object.keys(m)).toHaveLength(14)
    const m212 = JSON.parse(execFileSync('python3', ['-I', '-c',
      `import sys, json; sys.path.insert(0, '${join(RAIZ, 'scripts/ci')}'); import bateria_pr as b; print(json.dumps(b.leer_metas(open('${join(RAIZ, 'scripts/sql/212_pruebas.py')}').read())))`],
      { encoding: 'utf8' }))
    expect(m212.conciliacion_120).toEqual({ max_ms: 2000, max_x: 1.2 })
    expect(Object.keys(m212)).toHaveLength(11)
  })
})

describe('workflow bateria-pr.yml', () => {
  const y = readFileSync(join(RAIZ, '.github/workflows/bateria-pr.yml'), 'utf8')
  const sc = y.split('\n').filter(l => !/^\s*#/.test(l)).join('\n')
  const bloqueOn = sc.slice(sc.indexOf('\non:\n'), sc.indexOf('\npermissions:'))
  const job = (id: string) => { const i = sc.indexOf(`\n  ${id}:\n`); const j = sc.slice(i + 1).search(/\n {2}[a-z_]+:\n/); return sc.slice(i, j < 0 ? undefined : i + 1 + j) }
  it('disparo: solo workflow_dispatch y pull_request labeled; sin push ni pull_request_target', () => {
    expect(sc).not.toContain('pull_request_target')
    expect(bloqueOn.match(/^ {2}[a-z_]+:/gm)).toEqual(['  workflow_dispatch:', '  pull_request:'])
    expect(bloqueOn).toMatch(/types: \[labeled\]/)
  })
  it('sin secretos ni environment (Postgres descartable): nada de staging', () => {
    expect(sc).not.toMatch(/secrets\.|environment:|STAGING_DB_URL|hwiatgic|yiczgdti|SUPABASE_ACCESS_TOKEN/)
  })
  it('permisos: nada a nivel de workflow; el job que corre código del PR solo lee; el que comenta no corre código del PR', () => {
    expect(sc).toMatch(/^permissions: \{\}$/m)
    expect(job('bateria')).toMatch(/permissions:\n {6}contents: read\n {6}pull-requests: read\n {4}outputs:/)
    expect(job('comentar')).toMatch(/permissions:\n {6}pull-requests: write\n {4}steps:/)
    expect(job('etiqueta')).toMatch(/permissions:\n {6}actions: write\n {4}steps:/)
    expect(job('comentar')).not.toMatch(/git |python3|bateria-pr\b(?!\.)/)
    expect(sc).not.toMatch(/write-all|contents: write/)
  })
  it('etiqueta: solo del mismo repo y con la etiqueta; bateria y comentar: solo dispatch desde main', () => {
    expect(job('etiqueta')).toContain("github.event.label.name == 'correr-bateria' && github.event.pull_request.head.repo.full_name == github.repository")
    expect(job('bateria')).toContain("if: github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'")
    expect(job('comentar')).toContain("github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'")
  })
  it('el job verifica él mismo que corre desde refs/heads/main', () => {
    expect(job('bateria')).toContain('[ "$GITHUB_REF" = "refs/heads/main" ] || {')
  })
  it('el código del PR corre como el usuario sin sudo; el token solo en el paso que lee el PR', () => {
    const b = job('bateria')
    const paso = b.slice(b.indexOf('- name: Postgres descartable'), b.indexOf('- name: Correr batería'))
    for (const sub of ['levantar-pg', 'preparar', 'armar-bases']) expect(paso).toMatch(new RegExp(`\\$R ${sub} .*--como "\\$SIN_SUDO"`))
    expect(b.match(/GH_TOKEN/g)).toHaveLength(1)
    expect(b.slice(b.indexOf('- name: Código confiable'))).not.toContain('GH_TOKEN')
  })
  it('acciones de terceros solo fijadas por SHA; sin artefactos; nada usa psql directo', () => {
    for (const u of sc.match(/uses:\s*\S+/g) ?? []) expect(u).toMatch(/@[0-9a-f]{40}$/)
    expect(sc).not.toContain('upload-artifact')
    expect(sc).not.toMatch(/\bpsql\b/)
  })
  it('timeout corto en cada job y concurrency por PR', () => {
    const t = [...sc.matchAll(/timeout-minutes: (\d+)/g)].map(m => Number(m[1]))
    expect(t).toHaveLength(3)
    expect(Math.max(...t)).toBeLessThanOrEqual(30)
    expect(sc).toMatch(/concurrency:\n {2}group: bateria-pr-\$\{\{ github\.event_name \}\}-\$\{\{ github\.event\.inputs\.pr \|\| github\.event\.pull_request\.number \}\}\n {2}cancel-in-progress: false/)
  })
  it('ningún `run:` interpola ${{ }} (entradas por env, sin inyección)', () => {
    let enRun = false, ind = 0
    for (const x of sc.split('\n')) {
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
    ['sin chequeo de refs/heads/main', "    if os.environ.get('GITHUB_ACTIONS') == 'true' and", '    if False and'],
    ['no ve el COMMIT del servidor', 'confirmo = any(e in CONFIRMAN for e in et) or', 'confirmo = False or'],
    ['no ve sentencias después del ROLLBACK', '(ult_rb is not None and ult_rb != len(et) - 1)', 'False'],
    ['meta absoluta siempre cumple', "cumple = dsp < m['max_ms'] and", 'cumple = True and'],
    ['meta relativa nunca se juzga', 'ruido = bool(m[\'max_x\']) and a is not None and a < PISO_RELATIVO_MS', 'ruido = True'],
    ['mutación que no muerde cuenta como buena', 'elif set(esperadas) - caen:', 'elif False:'],
    ['base sin armar igual corre', "        if not b.get('armada'):", '        if False:'],
  ]
  const escenarios: Record<string, (r: string) => void> = {
    'ids fuera de --lista se publican': r => fueraDeLista(escenario({ runner: r, armar: CAEN_FUERA })),
    'mensaje de error de la base al comentario': r => sinCrudo(escenario({ runner: r, armar: 'begin;\n-- FIXTURE:error\nrollback;\n' })),
    'sin chequeo de refs/heads/main': r => refNoMain(escenario({ runner: r, env: { GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/claude/x' } })),
    'no ve el COMMIT del servidor': r => confirmo(escenario({ runner: r, armar: 'begin;\n-- FIXTURE:bateria\n-- FIXTURE:commit\nrollback;\n' })),
    'no ve sentencias después del ROLLBACK': r => confirmo(escenario({ runner: r, armar: 'begin;\n-- FIXTURE:bateria\n-- FIXTURE:despues\nrollback;\n' })),
    'meta absoluta siempre cumple': r => metaIncumplida(escenario({ runner: r, metas: { f_a: { max_ms: 1000, max_x: 1.2 }, f_b: { max_ms: 500, max_x: null } } })),
    'meta relativa nunca se juzga': r => relativaIncumplida(escenario({ runner: r, conf: { p2: P2_LENTA } })),
    'mutación que no muerde cuenta como buena': r => mutacionQueNoMuerde(escenario({ runner: r, caenMut: { sin_c4: [['C4'], ['C4']], sin_s7: [['S7'], []] } })),
    'base sin armar igual corre': r => { const e = escenario({ runner: r, armada: false }); expect(e.delPr).toEqual([]) },
  }
  it.each(casos)('%s → cae', (nombre, viejo, nuevo) => {
    const r = mutado(viejo, nuevo)
    expect(() => escenarios[nombre](r)).toThrow()
  }, 20_000)
  it('control: sin mutar, todos los escenarios pasan', () => {
    for (const f of Object.values(escenarios)) f(RUNNER)
  }, 60_000)
})
