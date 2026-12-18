// R-SAG (scripts/ci/sagrados-pr.mjs, candado del 18-dic) sobre repos git descartables: un PR que toca un sagrado o la tabla
// «Sagrados» de ESTADO.md cae sin la etiqueta `ok-dueno-sagrados`, y pasa con ella. Más: gate.sh corre el juez de la BASE, así
// que un PR que apaga su propio sagrados-pr.mjs igual cae.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, chmodSync, renameSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { tmpdir } from 'node:os'
// @ts-expect-error módulo .mjs sin tipos
import { evaluarSagrados, tablaSagrados, esSagrado, ETIQUETA_SAGRADOS } from './sagrados-pr.mjs'

const SCRIPT = resolve(__dirname, 'sagrados-pr.mjs')
const GUARDAS = resolve(__dirname, 'guardas-pr.mjs')
const GATE = resolve(__dirname, 'gate.sh')
let raiz: string

const git = (...a: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@ejemplo.test', ...a], { cwd: raiz, encoding: 'utf8' })
function escribir(ruta: string, texto: string) { mkdirSync(dirname(join(raiz, ruta)), { recursive: true }); writeFileSync(join(raiz, ruta), texto) }
function commit(msg: string) { git('add', '-A'); git('commit', '-q', '-m', msg) }
const CU = 'src/modules/cash/cashUtils.ts'
const ESTADO = (hash: string) => `# Estado\n\n**Sagrados (hash de blob):**\n\n| Archivo | Hash |\n|---|---|\n| \`${CU}\` | \`${hash}\` |\n\nOtra sección.\n`

function correr(script: string, env: Record<string, string> = {}) {
  const base = git('rev-parse', 'base').stdout.trim()
  const r = spawnSync('node', [script], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', GATE_ROOT: raiz, GATE_BASE: base, ...env } })
  return { status: r.status, salida: r.stdout + r.stderr }
}

beforeEach(() => {
  raiz = mkdtempSync(join(tmpdir(), 'sagrados-pr-'))
  git('init', '-q', '-b', 'main')
  escribir(CU, 'export const a = 1\n')
  escribir('src/shared/utils/tipCalculations.ts', 'export const t = 1\n')
  escribir('ESTADO.md', ESTADO('aaaaaaaa'))
  escribir('supabase/migraciones-reservadas.json', '{"asignadas":{}}')
  commit('base')
  git('tag', 'base')
})
afterEach(() => rmSync(raiz, { recursive: true, force: true }))

describe('R-SAG: sagrados con firma del dueño (etiqueta)', () => {
  it('un PR que no toca sagrados ni su tabla → pasa (también si cambia otra parte de ESTADO.md)', () => {
    escribir('src/a.ts', 'x'); escribir('ESTADO.md', ESTADO('aaaaaaaa') + '\nnota nueva\n'); commit('otro')
    const r = correr(SCRIPT)
    expect(r.status).toBe(0)
    expect(r.salida).toMatch(/R-SAG: sagrados ok/)
  })
  it('mutación: modificar cashUtils.ts sin etiqueta → cae y dice cómo arreglarlo; con la etiqueta → pasa; otra etiqueta no sirve', () => {
    escribir(CU, 'export const a = 2\n'); commit('toca sagrado')
    const r = correr(SCRIPT)
    expect(r.status).toBe(1)
    expect(r.salida).toMatch(/R-SAG: el PR toca un archivo sagrado \(modifica src\/modules\/cash\/cashUtils\.ts\)/)
    expect(r.salida).toMatch(/git checkout origin\/main -- <ruta>/)
    expect(r.salida).toContain(ETIQUETA_SAGRADOS)
    expect(correr(SCRIPT, { GATE_LABELS: 'ok-dueno-sagrados' }).status).toBe(0)
    expect(correr(SCRIPT, { GATE_LABELS: 'ok-dueno-edge,ok-dueno-checks' }).status).toBe(1)
  })
  it('mutación: borrar o renombrar un sagrado → cae', () => {
    renameSync(join(raiz, CU), join(raiz, 'src/modules/cash/caja.ts')); commit('renombra')
    expect(correr(SCRIPT).salida).toMatch(/renombra src\/modules\/cash\/cashUtils\.ts → src\/modules\/cash\/caja\.ts/)
    git('reset', '-q', '--hard', 'base')
    rmSync(join(raiz, 'src/shared/utils/tipCalculations.ts')); commit('borra')
    expect(correr(SCRIPT).salida).toMatch(/borra src\/shared\/utils\/tipCalculations\.ts/)
  })
  it('mutación: posFiscal.ts (hoy solo en staging) se cubre por nombre cuando llegue', () => {
    escribir('src/pos/posFiscal.ts', 'export const computeTotals = 1\n'); commit('llega posFiscal')
    expect(correr(SCRIPT).status).toBe(1)
  })
  it('mutación: cambiar el hash de la tabla «Sagrados» de ESTADO.md (el hueco de sagrados.test.ts) → cae sin etiqueta', () => {
    escribir('ESTADO.md', ESTADO('bbbbbbbb')); commit('cambia hash')
    const r = correr(SCRIPT)
    expect(r.status).toBe(1)
    expect(r.salida).toMatch(/tabla «Sagrados» de ESTADO\.md/)
    expect(correr(SCRIPT, { GATE_LABELS: 'ok-dueno-sagrados' }).status).toBe(0)
  })
  it('guardas-pr.mjs corre R-SAG (paso «guardas-pr» del gate)', () => {
    escribir(CU, 'export const a = 3\n'); commit('toca sagrado')
    const r = correr(GUARDAS)
    expect(r.status).toBe(1)
    expect(r.salida).toMatch(/R-SAG/)
    const ok = correr(GUARDAS, { GATE_LABELS: 'ok-dueno-sagrados' })
    expect(ok.status).toBe(0)
    expect(ok.salida).toMatch(/guardas-pr: R-SAG: sagrados ok .*etiqueta ok-dueno-sagrados/)
  })
  it('funciones puras: esSagrado por nombre, tablaSagrados recorta solo la tabla', () => {
    expect(esSagrado('x/y/cierrePozo.ts')).toBe(true)
    expect(esSagrado('src/modules/cash/cashUtils.test.ts')).toBe(false)
    expect(tablaSagrados(ESTADO('a1b2c3d4'))).toContain('a1b2c3d4')
    expect(tablaSagrados(ESTADO('a1b2c3d4'))).not.toContain('Otra sección')
    expect(evaluarSagrados({ cambios: [], etiquetas: [], tablaBase: null, tablaPR: 'x' })).toEqual([])
  })
})

describe('gate.sh corre el juez de la BASE (un PR no apaga su propio R-SAG)', () => {
  function falso(nombre: string, cuerpo: string) {
    const f = join(raiz, 'bin', nombre)
    writeFileSync(f, `#!/usr/bin/env bash\n${cuerpo}\n`)
    chmodSync(f, 0o755)
  }
  function gate(env: Record<string, string> = {}) {
    mkdirSync(join(raiz, 'bin'), { recursive: true })
    falso('npx', 'case "$1" in vite) mkdir -p dist; echo built;; vitest) echo " Tests  7 passed (7)";; *) echo ok;; esac')
    falso('npm', 'echo ok')
    // node falso: el juez de la base corre con el node real; guardas-pr «manipulado» pasa siempre; el resto imprime el lint.
    falso('node', `case "$*" in *sagrados-pr-base.mjs*) exec "${process.execPath}" "$@";; *guardas-pr*) echo "guardas-pr: ok (manipulado)"; exit 0;; esac
echo "eslint: 5 problemas (0 errores, 5 advertencias) · línea base: 9"`)
    const base = git('rev-parse', 'base').stdout.trim()
    const r = spawnSync('bash', [GATE], {
      encoding: 'utf8',
      env: { PATH: `${join(raiz, 'bin')}:${process.env.PATH}`, HOME: process.env.HOME ?? '', GATE_ROOT: raiz, GATE_SKIP_INSTALL: '1', GATE_LOGS: join(raiz, 'logs'), GATE_BASE: base, ...env },
    })
    const lineas = r.stdout.trim().split('\n')
    return { status: r.status, ultima: lineas[lineas.length - 1], salida: r.stdout }
  }
  function baseConJuez() {
    escribir('scripts/ci/sagrados-pr.mjs', readFileSync(SCRIPT, 'utf8')); commit('juez en la base')
    git('tag', '-f', 'base')
  }

  it('mutación: el PR toca cashUtils.ts y apaga su sagrados-pr.mjs → el juez de la base lo frena (GATE: FAIL paso=sagrados-base)', () => {
    baseConJuez()
    escribir('scripts/ci/sagrados-pr.mjs', 'process.exit(0)\n'); escribir(CU, 'export const a = 9\n'); commit('apaga el juez')
    const r = gate()
    expect(r.status).toBe(1)
    expect(r.ultima).toMatch(/^GATE: FAIL paso=sagrados-base /)
    expect(r.salida).toMatch(/R-SAG/)
    const ok = gate({ GATE_LABELS: 'ok-dueno-sagrados' })
    expect(ok.status).toBe(0)
    expect(ok.ultima).toMatch(/^GATE: PASS /)
    expect(ok.salida).toMatch(/R-SAG \(juez de la base [0-9a-f]{8}\): sagrados ok/)
  })
  it('sin el juez en la base (el PR que lo crea) → se saltea con aviso y el gate sigue', () => {
    escribir('src/a.ts', 'x'); commit('otro')
    const r = gate()
    expect(r.status).toBe(0)
    expect(r.salida).toMatch(/no tiene scripts\/ci\/sagrados-pr\.mjs; se saltea/)
  })
})

describe('.claude/settings.json: los dos candados en permissions.deny', () => {
  const ajustes = JSON.parse(readFileSync(resolve(__dirname, '..', '..', '.claude', 'settings.json'), 'utf8'))
  const deny: string[] = ajustes.permissions.deny
  it('Edit sobre cada sagrado, desde la carpeta actual y desde la raíz del disco (Edit cubre Write, MultiEdit y NotebookEdit)', () => {
    for (const n of ['cashUtils.ts', 'tipCalculations.ts', 'cierrePozo.ts', 'posFiscal.ts']) {
      expect(deny).toContain(`Edit(**/${n})`)
      expect(deny).toContain(`Edit(//**/${n})`)
    }
    // Claude Code no aplica reglas Write(ruta): la doc pide Edit(ruta). Que nadie crea que una regla Write protege algo.
    expect(deny.filter(r => /^Write\(/.test(r))).toEqual([])
  })
  it('conector de prod sin escritura: migración, deploy de Edge y secretos; execute_sql y el conector de staging, libres', () => {
    for (const t of ['apply_migration', 'deploy_edge_function', 'create_edge_function_secret']) expect(deny).toContain(`mcp__Supabase__${t}`)
    expect(deny.some(r => /execute_sql/.test(r))).toBe(false)
    expect(deny.some(r => /STAGING/i.test(r))).toBe(false)
    expect(deny.some(r => /^mcp__\*|^mcp__Supabase__\*$|^mcp__Supabase$/.test(r))).toBe(false)
  })
})
