// Pruebas de sesion-nube.sh y bundle.mjs (menores de #573). Sin red y sin base: el SQL se revisa como texto y con la guardia.
// El ref de prod NO va escrito acá (src/refProdEnPruebas.test.ts): se importa de la herramienta.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
// @ts-expect-error módulo .mjs sin tipos
import { analizarBundle, referenciasJs } from './bundle.mjs'
// @ts-expect-error módulo .mjs sin tipos
import { evaluarSQL, REF_PROD, REF_STAGING } from '../hooks/sql.mjs'

const SCRIPT = resolve(__dirname, 'sesion-nube.sh')
const jwt = (carga: object) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(carga)).toString('base64url')}.firmaFalsaDePrueba`
const URL_ST = `https://${REF_STAGING}.supabase.co`
const ANON = jwt({ iss: 'supabase', ref: REF_STAGING, role: 'anon' })

describe('bundle.mjs: el build apunta a staging (en cualquier archivo) y la clave es anon de staging', () => {
  it('la URL de staging en un chunk que no se llama supabase-*.js alcanza (previews de PR)', () => {
    const r = analizarBundle(REF_STAGING, ['<html></html>', `const a=1`, `x("${URL_ST}","${ANON}")`])
    expect(r).toMatchObject({ ok: true, tipo: 'jwt', clave: ANON })
  })
  it('sin la URL de staging en ningún archivo: aborta', () => {
    expect(analizarBundle(REF_STAGING, ['<html></html>', `x("${ANON}")`])).toMatchObject({ ok: false, motivo: expect.stringMatching(/no apunta a staging/) })
  })
  it('con otro proyecto además de staging (p. ej. prod): aborta', () => {
    expect(analizarBundle(REF_STAGING, [`x("${URL_ST}","${ANON}")`, `y("https://${REF_PROD}.supabase.co")`]).ok).toBe(false)
  })
  it('JWT de otro proyecto o con rol que no es anon: aborta', () => {
    expect(analizarBundle(REF_STAGING, [`x("${URL_ST}","${jwt({ ref: REF_PROD, role: 'anon' })}")`])).toMatchObject({ ok: false, motivo: expect.stringMatching(/otro proyecto/) })
    expect(analizarBundle(REF_STAGING, [`x("${URL_ST}","${jwt({ ref: REF_STAGING, role: 'service_role' })}")`])).toMatchObject({ ok: false, motivo: expect.stringMatching(/service_role/) })
  })
  it('publishable: una sola pasa (el ref lo prueba el script contra la URL fija); dos o una sb_secret_ abortan', () => {
    expect(analizarBundle(REF_STAGING, [`x("${URL_ST}","sb_publishable_AbC123_x")`])).toMatchObject({ ok: true, tipo: 'publishable' })
    expect(analizarBundle(REF_STAGING, [`x("${URL_ST}","sb_publishable_uno","sb_publishable_dos")`]).ok).toBe(false)
    expect(analizarBundle(REF_STAGING, [`x("${URL_ST}","sb_publishable_uno","sb_secret_x")`]).ok).toBe(false)
  })
  it('sin clave: lo dice', () => {
    expect(analizarBundle(REF_STAGING, [`x("${URL_ST}")`])).toMatchObject({ ok: false, motivo: expect.stringMatching(/no encontré la clave/) })
  })
  it('referenciasJs: assets/x.js del index y ./x.js de un chunk', () => {
    expect(referenciasJs('<script src="/assets/index-AB12.js"></script>').sort()).toEqual(['assets/index-AB12.js'])
    expect(referenciasJs('import("./Caja-x1.js");__vite__mapDeps(["assets/vendor-y.js"])').sort()).toEqual(['assets/Caja-x1.js', 'assets/vendor-y.js'])
  })
})

describe('sesion-nube.sh', () => {
  let tmp: string
  const correr = (args: string[], env: Record<string, string> = {}) =>
    spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, XDG_RUNTIME_DIR: join(tmp, 'run'), XDG_CACHE_HOME: join(tmp, 'cache'), ...env } })
  const dirRol = (rol: string) => join(tmp, 'run', `satori-sesion-nube-${process.getuid?.() ?? 0}`, rol)
  beforeEach(() => { tmp = mkdtempSync(join(tmpdir(), 'sesion-nube-')); mkdirSync(join(tmp, 'run')) })
  afterEach(() => rmSync(tmp, { recursive: true, force: true }))

  it('rol inválido o acción desconocida: exit 2', () => {
    expect(correr(['preparar', 'nadie']).status).toBe(2)
    expect(correr(['otra', 'cajero']).status).toBe(2)
  })
  it('recorrer con una URL que no es de staging aborta antes de tocar la red', () => {
    const r = correr(['recorrer', 'cajero', 'https://satori-app.ejemplo.test'])
    expect(r.status).toBe(2)
    expect(r.stdout).toMatch(/url que no es de staging/)
  })
  // `curl` de mentira: solo contesta version.json; anota las URL pedidas.
  const conCurl = (commit: string | null, args: string[], env: Record<string, string> = {}) => {
    const bin = join(tmp, 'bin'); mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, 'curl'), `#!/bin/sh\nfor a in "$@"; do case "$a" in https://*) echo "$a" >> "${tmp}/urls";; esac; done\n` +
      `case "$*" in *version.json*) ${commit ? `echo '{"commit":"${commit}"}'` : 'exit 22'};; *) exit 22;; esac\n`, { mode: 0o755 })
    const r = correr(['recorrer', 'cajero', ...args], { PATH: `${bin}:${process.env.PATH}`, ...env })
    return { ...r, urls: existsSync(join(tmp, 'urls')) ? readFileSync(join(tmp, 'urls'), 'utf8').trim().split('\n') : [] }
  }
  it('sin url usa el build de main, no satori-staging.pages.dev (congelado el 13-nov)', () => {
    const r = conCurl('abcdef1', [])
    expect(r.urls[0]).toBe('https://main.satori-staging.pages.dev/version.json')
    expect(r.stdout).toContain('"commit":"abcdef1"')
  })
  it('COMMIT_ESPERADO: frena si version.json es de otro commit o no se puede leer; sigue si coincide (corto o largo)', () => {
    const largo = 'abcdef1' + '0'.repeat(33)
    expect(conCurl('1234567', [], { COMMIT_ESPERADO: largo }).stdout).toMatch(/ABORT: .* sirve el commit 1234567 y se esperaba abcdef1/)
    expect(conCurl(null, [], { COMMIT_ESPERADO: largo }).stdout).toMatch(/sirve el commit desconocido/)
    expect(conCurl('abcdef1', [], { COMMIT_ESPERADO: 'cualquiera' }).stdout).toMatch(/no es un sha/)
    const ok = conCurl('abcdef1', [], { COMMIT_ESPERADO: largo })
    expect(ok.stdout).not.toMatch(/ABORT/); expect(ok.stdout).toMatch(/falta el paso preparar/)   // pasó el control y siguió
  })
  it('preparar que falla después de crear la clave: el trap borra la clave y el directorio', () => {
    // bcrypt «instalado» pero roto: el hash falla después de escribir la clave.
    mkdirSync(join(tmp, 'cache', 'satori-sesion-nube', 'py', 'bcrypt'), { recursive: true })
    writeFileSync(join(tmp, 'cache', 'satori-sesion-nube', 'py', 'bcrypt', '__init__.py'), 'raise RuntimeError("roto a propósito")\n')
    const r = correr(['preparar', 'cajero'])
    expect(r.status).not.toBe(0)
    expect(existsSync(join(dirRol('cajero'), 'clave'))).toBe(false)
    expect(existsSync(dirRol('cajero'))).toBe(false)
  })
  it('limpiar SIN el directorio de preparar: verifica contra el hash anterior y lo dice (no compara contra «»)', () => {
    const r = correr(['limpiar', 'cajero'])
    expect(r.status).toBe(0)
    expect(r.stdout).toMatch(/nuevo is distinct from viejo/)
    expect(r.stdout).toMatch(/sin el directorio de preparar/)
    expect(r.stdout).not.toMatch(/is distinct from ''/)
    expect(r.stdout).not.toMatch(/interval|hours/) // nada de «las últimas 2 h»
  })
  it('limpiar CON el directorio de preparar: además compara contra el hash de la corrida', () => {
    const h = '$2a$10$' + 'a'.repeat(53)
    mkdirSync(dirRol('cajero'), { recursive: true })
    writeFileSync(join(dirRol('cajero'), 'hash'), h)
    const r = correr(['limpiar', 'cajero'])
    expect(r.stdout).toContain(`nuevo is distinct from '${h}'`)
    expect(existsSync(dirRol('cajero'))).toBe(false)
  })
  it('limpiar cierra TODAS las sesiones del usuario (sin ventana de tiempo) y el SQL pasa la guardia (sin DELETE)', () => {
    const sql = correr(['limpiar', 'cajero']).stdout
    expect(sql).toMatch(/update auth\.sessions s set not_after = now\(\)[\s\S]*where s\.user_id in \(select id from antes\)/)
    expect(sql).toMatch(/update auth\.refresh_tokens t set revoked = true/)
    expect(sql).toMatch(/email = 'prueba-cajero@staging-satori\.test' and email like '%@staging-satori\.test'/)
    expect(sql).not.toMatch(/\bdelete\b/i)
    expect(evaluarSQL(sql)).toBeNull()
  })
  it('limpiar-viejas: solo usuarios prueba-*@staging-satori.test, cierra y revoca; pasa la guardia', () => {
    const r = correr(['limpiar-viejas'])
    expect(r.status).toBe(0)
    expect(r.stdout).toMatch(/where email like 'prueba-%@staging-satori\.test'/)
    expect(r.stdout).toMatch(/update auth\.sessions s set not_after = now\(\)/)
    expect(r.stdout).toMatch(/update auth\.refresh_tokens t set revoked = true/)
    expect(r.stdout).not.toMatch(/\bdelete\b/i)
    expect(r.stdout).toMatch(/sesiones_vivas/)
    expect(evaluarSQL(r.stdout)).toBeNull()
  })
  it('ningún archivo queda en el directorio de trabajo después de limpiar', () => {
    correr(['limpiar', 'cajero'])
    const base = join(tmp, 'run')
    expect(readdirSync(base).flatMap(d => readdirSync(join(base, d)))).toEqual([])
  })
})

describe('recorrer.mjs: espera el layout autenticado antes de navegar', () => {
  const rec = readFileSync(resolve(__dirname, 'recorrer.mjs'), 'utf8')
  it('el selector del layout existe en AppShell (si cambia el menú, esta prueba avisa)', () => {
    const sel = /const LAYOUT = 'nav\[aria-label="([^"]+)"\]'/.exec(rec)?.[1]
    expect(sel).toBe('Menú principal')
    expect(readFileSync(resolve(__dirname, '../../src/shared/layout/AppShell.tsx'), 'utf8')).toContain(`aria-label="${sel}"`)
  })
  it('espera el layout (no el input de contraseña) antes del primer pushState', () => {
    const espera = rec.indexOf('let lista = await esperarLista()')
    expect(espera).toBeGreaterThan(-1)
    expect(espera).toBeLessThan(rec.indexOf('await irDentro(page, ruta)'))
    expect(rec).toMatch(/waitForSelector\(LAYOUT,/)
  })
})
