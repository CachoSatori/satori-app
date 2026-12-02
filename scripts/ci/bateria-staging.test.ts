// Runner de batería y P2 en staging (scripts/ci/bateria_staging.py + .github/workflows/bateria-staging.yml).
// Sin base: un psql FALSO (fixtures/bateria-staging/psql) mete «DATO-CRUDO» en todo lo que una base real podría devolver.
// Las guardas del spec (docs/specs/SPEC-runner-bateria-staging.md) se prueban acá y cada una tiene su MUTACIÓN nombrada
// (bloque «mutaciones»): se rompe una copia del runner y el escenario que la cuida tiene que caer.
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const RAIZ = resolve(__dirname, '..', '..')
const RUNNER = join(RAIZ, 'scripts/ci/bateria_staging.py')
const FALSO = join(RAIZ, 'scripts/ci/fixtures/bateria-staging')
const SHA = 'a'.repeat(40)
const CLAVE = 'ClaveFicticia9876'
const URL_STAGING = `postgresql://postgres.hwiatgicyyqyezqwldia:${CLAVE}@aws-0-ficticio.pooler.supabase.com:6543/postgres`

type Esc = { codigo: number; md: string; stdout: string; llamadas: { tipo: string; argv: string[]; env_url: boolean }[] }

/** Arma un «trabajo» como el que deja `preparar` y corre `correr` con el psql falso. */
function escenario(o: {
  runner?: string; url?: string; env?: Record<string, string>; armar?: string; caenMut?: Record<string, [string[], string[]]>
  medir?: string | null; metas?: Record<string, { max_ms: number; max_x: number | null }>; errores?: string[]
} = {}): Esc {
  const d = mkdtempSync(join(tmpdir(), 'bat-'))
  const bin = join(d, 'bin'), log = join(d, 'log')
  mkdirSync(bin)
  copyFileSync(join(FALSO, 'psql'), join(bin, 'psql'))
  chmodSync(join(bin, 'psql'), 0o755)
  writeFileSync(join(bin, 'config.json'), JSON.stringify({ FAKE_LOG: log, ...(o.env ?? {}) }))
  const t = join(d, 'trabajo'), m = join(t, '212')
  mkdirSync(join(m, 'mut'), { recursive: true })
  writeFileSync(join(m, 'armar.sql'), o.armar ?? 'begin;\n-- FIXTURE:bateria\nselect 1;\nrollback;\n')
  const caenMut = o.caenMut ?? { sin_c4: [['C4'], ['C4']], sin_s7: [['S7'], ['S7', '2']] }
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
    encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin`, STAGING_DB_URL: o.url ?? URL_STAGING },
  })
  return {
    codigo: r.status ?? -1, stdout: r.stdout + r.stderr,
    md: existsSync(join(d, 'md')) ? readFileSync(join(d, 'md'), 'utf8') : '',
    llamadas: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(x => JSON.parse(x)) : [],
  }
}

/** Copia del runner con un texto reemplazado (falla si el texto no calza exactamente una vez). */
function mutado(viejo: string, nuevo: string): string {
  const s = readFileSync(RUNNER, 'utf8')
  if (s.split(viejo).length !== 2) throw new Error(`la mutación no calza una vez: ${viejo}`)
  const f = join(mkdtempSync(join(tmpdir(), 'mut-')), 'bateria_staging.py')
  writeFileSync(f, s.replace(viejo, nuevo))
  return f
}

const sinMascaras = (s: string) => s.split('\n').filter(l => !l.startsWith('::add-mask::')).join('\n')

// ─────────────────────────────── escenarios (cada uno es la prueba de una guarda) ───────────────────────────────
const verde = (e: Esc) => {
  expect(e.codigo).toBe(0)
  expect(e.md).toContain('**VERDE**')
  expect(e.md).toContain('RESUMEN 5/5')
  expect(e.md).toContain('2/2 mordieron')
  expect(e.md).toMatch(/P2 `f_a` \| 40,0 → 44,0 ms/)
  expect(e.md).toContain('211 = 211')
  expect(e.md).toContain(SHA)
}
const sinCrudo = (e: Esc) => {
  for (const t of [e.md, sinMascaras(e.stdout)]) {
    expect(t).not.toContain('DATO-CRUDO')
    expect(t).not.toContain('cliente ficticio')
    expect(t).not.toContain('00000000-0000-4000')
    expect(t).not.toContain(CLAVE)
    expect(t).not.toContain('aws-0-ficticio')
    expect(t).not.toContain('hwiatgicyyqyezqwldia')
  }
}
const sysidMalo = (e: Esc) => {
  expect(e.codigo).toBe(2)
  expect(e.md).toContain('system_identifier no es el de staging')
  expect(e.llamadas.map(l => l.tipo)).toEqual(['sysid'])
}
const urlProd = (e: Esc) => {
  expect(e.codigo).toBe(2)
  expect(e.md).toContain('PROD')
  expect(e.llamadas).toEqual([])
}
const ledgerCambia = (e: Esc) => {
  expect(e.codigo).toBe(1)
  expect(e.md).toContain('ALERTA: el ledger de staging cambió')
}
const errorBase = (e: Esc) => {
  expect(e.codigo).toBe(1)
  expect(e.md).toMatch(/batería \| no corrió: error de la base \(texto descartado\)/)
}
const rechazaPsql = (e: Esc) => {
  expect(e.codigo).toBe(1)
  expect(e.md).toContain('comando de psql')
  expect(e.llamadas.filter(l => l.tipo.startsWith('bateria') && l.tipo === 'bateria:')).toEqual([])
}
const metaIncumplida = (e: Esc) => {
  expect(e.codigo).toBe(1)
  expect(e.md).toMatch(/P2 `f_b` \| 100 → 900 ms .* \| ✗ \|/)
}
const mutacionQueNoMuerde = (e: Esc) => {
  expect(e.codigo).toBe(1)
  expect(e.md).toContain('1/2 mordieron · no mordieron: sin_s7 (no cayeron S7)')
}

const URL_PROD = `postgresql://postgres.hwiatgicyyqyezqwldia:${CLAVE}@db.yiczgdti-ficticio.supabase.co:5432/postgres`
const ARMAR_BANG = 'begin;\n-- FIXTURE:bateria\nselect 1; \\! env\nrollback;\n'

describe('correr (psql falso)', () => {
  it('verde: tabla completa, SHA, ledger igual', () => verde(escenario()))
  it('no sale nada crudo (filas sueltas, detalle, stderr, JSON de P2) ni la URL', () => sinCrudo(escenario()))
  it('las máscaras salen primero y cubren clave, host y usuario', () => {
    const e = escenario()
    const primeras = e.stdout.split('\n').slice(0, 4)
    expect(primeras.every(l => l.startsWith('::add-mask::'))).toBe(true)
    for (const p of [CLAVE, 'aws-0-ficticio.pooler.supabase.com', 'postgres.hwiatgicyyqyezqwldia', 'hwiatgicyyqyezqwldia'])
      expect(e.stdout).toContain(`::add-mask::${p}\n`)
  })
  it('psql nunca recibe la URL ni la clave por la línea de comando ni STAGING_DB_URL en su entorno', () => {
    const e = escenario()
    expect(e.llamadas.length).toBeGreaterThan(5)
    for (const l of e.llamadas) {
      expect(l.argv.join(' ')).not.toContain(CLAVE)
      expect(l.argv.join(' ')).not.toContain('postgresql://')
      expect(l.env_url).toBe(false)
    }
  })
  it('system_identifier distinto: no corre nada más', () => sysidMalo(escenario({ env: { FAKE_SYSID: '1111111111111111111' } })))
  it('URL de PROD: no llama a psql', () => urlProd(escenario({ url: URL_PROD })))
  it('URL que no es de staging: no llama a psql', () => {
    const e = escenario({ url: `postgresql://postgres:${CLAVE}@otra-base.ejemplo.test:5432/postgres` })
    expect(e.codigo).toBe(2)
    expect(e.llamadas).toEqual([])
  })
  it('sin secreto: NO CORRIÓ', () => {
    const e = escenario({ url: '' })
    expect(e.codigo).toBe(2)
    expect(e.md).toContain('falta STAGING_DB_URL')
  })
  it('ledger que cambia: rojo y alerta', () => ledgerCambia(escenario({ env: { FAKE_LEDGER_DESPUES: '212 206' } })))
  it('error de la base: «no corrió» sin el texto', () => {
    const e = escenario({ armar: 'begin;\n-- FIXTURE:error\nselect 1;\nrollback;\n' })
    errorBase(e)
    sinCrudo(e)
  })
  it('caso que cae: sale su id, no su nombre ni su detalle; id fuera de la lista blanca → #n', () => {
    const e = escenario({ armar: 'begin;\n-- FIXTURE:bateria\n-- FIXTURE:caen=C4,DATO-CRUDO-caso-con-nombre-largo-que-no-es-id\nrollback;\n' })
    expect(e.md).toContain('RESUMEN 3/5 · caen: #5, C4')
    sinCrudo(e)
  })
  it('SQL con `\\!` (comando de psql): no se manda', () => rechazaPsql(escenario({ armar: ARMAR_BANG })))
  it('SQL que confirma: no se manda', () => {
    const e = escenario({ armar: 'begin;\n-- FIXTURE:bateria\ncommit;\nselect 1;\nrollback;\n' })
    expect(e.md).toContain('SQL rechazado por la guarda')
    expect(e.llamadas.some(l => l.tipo.startsWith('bateria:') && l.tipo === 'bateria:')).toBe(false)
  })
  it('meta incumplida: ✗ con antes → después', () => metaIncumplida(escenario({ metas: { f_a: { max_ms: 1000, max_x: 1.2 }, f_b: { max_ms: 500, max_x: null } } })))
  it('meta relativa (≤ 1,2× el antes) incumplida: ✗', () => {
    const e = escenario({ env: { FAKE_P2: '{"antes_ms": {"f_a": 40, "f_b": 100}, "despues_ms": {"f_a": 60, "f_b": 900}}' } })
    expect(e.md).toMatch(/P2 `f_a` \| 40,0 → 60,0 ms .* \| ✗ \|/)
    expect(e.codigo).toBe(1)
  })
  it('sin METAS declaradas: rojo (no se puede decir si cumple)', () => {
    const e = escenario({ metas: {} })
    expect(e.md).toContain('no declara METAS')
    expect(e.codigo).toBe(1)
  })
  it('P2 se mide 3 veces', () => expect(escenario().llamadas.filter(l => l.tipo === 'medir')).toHaveLength(3))
  it('mutación que no muerde: se lista', () => mutacionQueNoMuerde(escenario({ caenMut: { sin_c4: [['C4'], ['C4']], sin_s7: [['S7'], []] } })))
  it('errores de preparar: rojo', () => {
    const e = escenario({ errores: ['sin scripts/sql/NNN_pruebas.py'] })
    expect(e.codigo).toBe(1)
    expect(e.md).toContain('212 · preparar | sin scripts/sql/NNN_pruebas.py')
  })
})

describe('revisar-sql (guarda de estructura)', () => {
  const rev = (sql: string): string[] => JSON.parse(execFileSync('python3', ['-I', RUNNER, 'revisar-sql'], { input: sql, encoding: 'utf8' }))
  it('acepta begin … rollback con barras y «commit» adentro de literales, cuerpos y comentarios', () => {
    expect(rev("begin;\nselect '\\n', E'a\\'b \\\\', $f$ commit; \\! x $f$, \"a\\\";\n/* commit; \\! /* anidado */ */ -- \\!\ndo $$ begin commit; end $$;\nrollback;\n")).toEqual([])
  })
  it.each([
    ['meta-comando', 'begin;\nselect 1;\n\\! env\nrollback;\n', 'comando de psql'],
    ['meta-comando en la misma línea', 'begin;\nselect 1; \\gexec\nrollback;\n', 'comando de psql'],
    ['meta-comando después de E-string', "begin;\nselect E'\\'';\\o /tmp/x\nrollback;\n", 'comando de psql'],
    ['sin begin', 'select 1;\nrollback;\n', 'primera sentencia'],
    ['sin rollback', 'begin;\nselect 1;\n', 'última sentencia'],
    ['termina en commit', 'begin;\nselect 1;\ncommit;\n', 'última sentencia'],
    ['commit en el medio', 'begin;\ncommit;\nselect 1;\nrollback;\n', 'en el medio'],
    ['rollback en el medio', 'begin;\nrollback;\ninsert into t values (1);\nrollback;\n', 'en el medio'],
    ['end', 'begin;\nend;\nrollback;\n', 'en el medio'],
    ['prepare transaction', "begin;\nprepare transaction 'x';\nrollback;\n", 'en el medio'],
    ['sentencia sin ; después del rollback', 'begin;\nrollback;\ninsert into t values (1)\n', 'última sentencia'],
    ['cuerpo sin cerrar', 'begin;\ndo $x$ begin null; end;\nrollback;\n', 'sin cerrar'],
  ])('rechaza: %s', (_n, sql, motivo) => {
    expect(rev(sql).join(' | ')).toContain(motivo)
  })
  const armada = (n: string, ...x: string[]) =>
    execFileSync('python3', ['-I', join(RAIZ, `scripts/sql/${n}_pruebas.py`), '--armar', ...x], { encoding: 'utf8', maxBuffer: 64 << 20 })
  it('las baterías reales de main con la convención begin … rollback (208, 209, 211 y una mutación) pasan la guarda', () => {
    for (const n of ['208', '209', '211']) expect(rev(armada(n)), n).toEqual([])
    expect(rev(armada('211', '--mutar', 'sin_m2'))).toEqual([])
  })
  it('la 210 (convención vieja: un DO suelto) NO se manda como batería: no es begin … rollback', () => {
    expect(rev(armada('210'))).toContain('la primera sentencia no es begin')
  })
})

describe('filtrar-bateria', () => {
  const fil = (s: string) => JSON.parse(execFileSync('python3', ['-I', RUNNER, 'filtrar-bateria'], { input: s, encoding: 'utf8' }))
  it('solo ids y RESUMEN; nada más pasa', () => {
    const r = fil('x\tDATO-CRUDO\n1\tok  \t1 algo\t\n2\tFALLA\tC C4 nombre\tDATO-CRUDO\n3\tok  \tDATO-CRUDO-larguisimo-xx algo\t\nRESUMEN 2/3 HAY FALLAS\n')
    expect(r).toEqual({ casos: { '1': true, C4: false, '#3': true }, resumen: [2, 3] })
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
    ['filtro deja pasar una fila cruda', '            continue\n        m = RE_RESUMEN.match(linea)',
      '            continue\n        casos[linea[:60]] = False\n        m = RE_RESUMEN.match(linea)'],
    ['sin chequeo de system_identifier', '    if sysid != STAGING_SYSID:', '    if False:'],
    ['sin chequeo de URL de prod', '    if PROD_REF in url.lower():', '    if False:'],
    ['stderr de la base al comentario', "'error de la base (texto descartado)'", '_err[-200:]'],
    ['sin guarda de comandos de psql', "        if c == '\\\\':\n            problemas.append", "        if False:\n            problemas.append"],
    ['sin chequeo de ledger', '    if ledger_despues != ledger_antes:', '    if False:'],
    ['meta absoluta siempre cumple', "cumple = dsp < m['max_ms'] and", 'cumple = True and'],
    ['mutación que no muerde cuenta como buena', "elif set(esperadas) - caen:", 'elif False:'],
    ['máscaras después de la primera salida', "    for trozo in db.mascaras():               # antes de cualquier otra salida\n        print(f'::add-mask::{trozo}', flush=True)\n",
      ''],
  ]
  const escenarios: Record<string, (r: string) => void> = {
    'filtro deja pasar una fila cruda': r => sinCrudo(escenario({ runner: r })),
    'sin chequeo de system_identifier': r => sysidMalo(escenario({ runner: r, env: { FAKE_SYSID: '1111111111111111111' } })),
    'sin chequeo de URL de prod': r => urlProd(escenario({ runner: r, url: URL_PROD })),
    'stderr de la base al comentario': r => sinCrudo(escenario({ runner: r, armar: 'begin;\n-- FIXTURE:error\nrollback;\n' })),
    'sin guarda de comandos de psql': r => rechazaPsql(escenario({ runner: r, armar: ARMAR_BANG })),
    'sin chequeo de ledger': r => ledgerCambia(escenario({ runner: r, env: { FAKE_LEDGER_DESPUES: '212 206' } })),
    'meta absoluta siempre cumple': r => metaIncumplida(escenario({ runner: r, metas: { f_a: { max_ms: 1000, max_x: 1.2 }, f_b: { max_ms: 500, max_x: null } } })),
    'mutación que no muerde cuenta como buena': r => mutacionQueNoMuerde(escenario({ runner: r, caenMut: { sin_c4: [['C4'], ['C4']], sin_s7: [['S7'], []] } })),
    'máscaras después de la primera salida': r => {
      const e = escenario({ runner: r })
      expect(e.stdout).toContain(`::add-mask::${CLAVE}\n`)
    },
  }
  it.each(casos)('%s → cae', (nombre, viejo, nuevo) => {
    const r = mutado(viejo, nuevo)
    expect(() => escenarios[nombre](r)).toThrow()
  })
  it('control: sin mutar, todos los escenarios pasan', () => {
    for (const f of Object.values(escenarios)) f(RUNNER)
  })
})
