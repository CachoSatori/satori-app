// Baterías SQL (16-nov): control ESTÁTICO de que el ASSERT final de cada batería puede abortar.
// El bloque `do $$ … raise exception 'NNN-FALLAN: …' … end $$` no puede llevar `exception when others`: si lo lleva, se
// traga su propio raise y la batería termina en ROLLBACK limpio aunque haya casos caídos (pasó con el caso 18 de la 173).
//
// 24-dic (R15): además, que ACEPTAR no se confunda con «no pasó nada». Una ayuda que devuelve null cuando la base acepta lo que
// tenía que rechazar deja la prueba en verde: `null = '42501'` es null, y null no cuenta en bool_and, en `where … <> …` ni en
// `where not ok`. Por eso la ayuda contesta 'ACEPTÓ' y el recuento final pide `ok is not true`.
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const DIR = join(__dirname)
const SCRIPTS = join(__dirname, '..')

/** Todos los .sql y .py de scripts/ (las baterías y los armadores que llevan SQL adentro), también en subcarpetas. */
function bateriasDe(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const ruta = join(dir, e.name)
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : bateriasDe(ruta)
    return /\.(sql|py)$/.test(e.name) ? [ruta] : []
  })
}

const sinComentarios = (sql: string) => sql.replace(/--[^\n]*/g, '')

/** El texto entre el paréntesis que abre en `desde` y el que lo cierra (salta los que están dentro de comillas). */
function entreParentesis(t: string, desde: number): string {
  let nivel = 0
  let comilla = false
  for (let i = desde; i < t.length; i++) {
    const c = t[i]
    if (comilla) comilla = c !== "'"
    else if (c === "'") comilla = true
    else if (c === '(') nivel++
    else if (c === ')' && --nivel === 0) return t.slice(desde, i + 1)
  }
  return t.slice(desde)
}

/** Lugares donde «la base aceptó» queda en null y la prueba puede dar un verde falso. */
export function aceptarMudo(sql: string): string[] {
  const t = sinComentarios(sql)
  const malos: string[] = []
  // 1 y 2. la ayuda: si atrapa el rechazo y devuelve el código, al aceptar tiene que devolver un texto (no null)
  for (const m of t.matchAll(/function\s+pg_temp\.(\w+)\s*\([\s\S]*?\bas\s+(\$\w*\$)([\s\S]*?)\2/gi)) {
    const [, nombre, , cuerpo] = m
    const atrapa = /exception\s+when\s+others\s+then[\s\S]*?return\s+(sqlstate|sqlerrm)/i.test(cuerpo)
    if (atrapa && /return\s+null\s*;\s*exception\b/i.test(cuerpo)) malos.push(`${nombre}: devuelve null al aceptar`)
    if (atrapa && /return\s+case\b(?:(?!\belse\b)[^;])*\bend\s*;\s*exception\b/i.test(cuerpo)) malos.push(`${nombre}: case sin else al aceptar`)
    const soloError = /^\s*select\s+(?:left|substr|split_part)?\s*\(?\s*\w+\s*->>\s*'error'[^;]*$/i.test(cuerpo)
      || /^\s*select\s+case\s+when\s[^;]*->>\s*'error'\s+end\s*$/i.test(cuerpo)
    if (soloError) malos.push(`${nombre}: lee 'error' sin coalesce`)
  }
  // 3. nadie compara la ayuda con null: ya no lo devuelve, así que «is not null» da siempre verdadero
  for (const m of t.matchAll(/pg_temp\.(err|err_\w+|error_de|sql_err)\s*(?=\()/gi)) {
    if (/function\s+$/i.test(t.slice(0, m.index))) continue
    const fin = m.index + m[0].length
    const resto = t.slice(fin + entreParentesis(t, fin).length)
    if (/^\s*is\s+(not\s+)?null\b/i.test(resto)) malos.push(`${m[1]}(…) comparada con null`)
  }
  // 4. dentro de un bool_and: el error leído a mano, y search_path (proconfig es null si la función no lo tiene)
  for (const m of t.matchAll(/\bbool_and\s*(?=\()/gi)) {
    const dentro = entreParentesis(t, m.index + m[0].length)
    if (/(?<!coalesce\()\b(?:\w\.)?proconfig\s*(?:=|::text\s+like)|(?<!coalesce\()array_to_string\((?:\w\.)?proconfig,[^)]*\)\s+like/i.test(dentro)) {
      malos.push('bool_and con proconfig: la función sin search_path da null y no cuenta')
    }
    if (/->>\s*'error'/.test(dentro) && !/coalesce\s*\(/i.test(dentro)) malos.push("bool_and con ->>'error' sin coalesce")
  }
  // 5. el recuento: `not ok` se saltea los casos en null, salvo que la batería los guarde ya como false
  const guardaFalse = /coalesce\s*\(\s*(?:\w+\.)?(?:p_)?ok?\s*,\s*false\s*\)|coalesce\s*\(\s*\$\d\s*,\s*false\s*\)/i.test(t)
  const mudo = String.raw`not\s+(?:\w+\.)?ok\b(?!\s+or\s+(?:\w+\.)?ok\s+is\s+null)`
  const recuento = new RegExp(String.raw`filter\s*\(\s*where\s+${mudo}|from\s+(?:pg_temp\.)?(?:_r\w*|casos\(\)|chequeos\(\))[^;]*?\b(?:where|and)\s+${mudo}`, 'i')
  if (!guardaFalse && recuento.test(t)) {
    malos.push('recuento con «not ok»: un caso en null no se cuenta (usar «ok is not true»)')
  }
  return malos
}

/** Bloques `do $$ … $$;` que levantan «-FALLAN» y además atrapan `others` (el ASSERT se tragaría a sí mismo). */
export function assertsTragados(sql: string): string[] {
  const bloques = sql.match(/do \$\$[\s\S]*?end\s*\$\$;/gi) ?? []
  return bloques
    .filter(b => /-FALLAN/.test(b) && /exception\s+when\s+others/i.test(b))
    .map(b => b.match(/'(\w+)-FALLAN/)?.[1] ?? '?')
}

describe('ASSERT final de las baterías SQL', () => {
  const archivos = readdirSync(DIR).filter(f => f.endsWith('.sql'))

  it('ningún ASSERT «-FALLAN» atrapa sus propias excepciones', () => {
    const malos = archivos.flatMap(f => assertsTragados(readFileSync(join(DIR, f), 'utf8')).map(n => `${f} (${n})`))
    expect(malos).toEqual([])
  })

  it('el detector muerde: un ASSERT con «exception when others» se marca', () => {
    const malo = `do $$ begin if true then raise exception '999-FALLAN: %', 'x'; end if;
exception when others then insert into _r (caso) values ('x'); end $$;`
    const sano = `do $$ begin if true then raise exception '999-FALLAN: %', 'x'; end if; end $$;`
    expect(assertsTragados(malo)).toEqual(['999'])
    expect(assertsTragados(sano)).toEqual([])
  })

  it('la 181 avisa caso por caso, resume «pasaron X / fallaron Y» y exige sus 17 casos', () => {
    const t = readFileSync(join(DIR, '181_pruebas.sql'), 'utf8')
    expect(t).toMatch(/raise warning '181 FALLA % — %'/)
    expect(t).toMatch(/raise notice '181 RESUMEN: pasaron % \/ fallaron % de %'/)
    expect(t).toMatch(/raise exception '181-FALLAN: % · pasaron % \/ fallaron %'/)
    expect(t).toMatch(/v_esp constant int := 17;/)
  })

  it('la 173 avisa caso por caso y resume «pasaron X / fallaron Y»', () => {
    const t = readFileSync(join(DIR, '173_pruebas.sql'), 'utf8')
    expect(t).toMatch(/raise warning '173 FALLA % — %'/)
    expect(t).toMatch(/raise notice '173 RESUMEN: pasaron % \/ fallaron % de %'/)
    expect(t).toMatch(/raise exception '173-FALLAN: % · pasaron % \/ fallaron %'/)
  })
})

describe('aceptar lo que había que rechazar no queda en null', () => {
  it('ninguna batería tiene la ayuda, la comparación ni el recuento viejos', () => {
    const archivos = bateriasDe(SCRIPTS)
    expect(archivos.length).toBeGreaterThan(300)
    const malos = archivos.flatMap(f => aceptarMudo(readFileSync(f, 'utf8')).map(m => `${relative(SCRIPTS, f)} · ${m}`))
    expect(malos).toEqual([])
  })

  const err = (cuerpo: string) => `create function pg_temp.err(p jsonb) returns text language sql as $f$ ${cuerpo} $f$;`
  const atrapa = (alAceptar: string) => `create function pg_temp.error_de(q text) returns text language plpgsql as $f$
begin
  execute q;
  return ${alAceptar};
exception when others then
  return sqlstate || ':' || sqlerrm;
end $f$;`

  it.each([
    ['err() sin coalesce', err("select left(p->>'error', 5)")],
    ['err() con case sin else', err("select case when jsonb_typeof(p) = 'object' then p->>'error' end")],
    ['error_de() con return null', atrapa('null')],
    ['error_de() con case sin else', atrapa('case when f then k::text end')],
    ['comparar con is null', "select pg_temp.err(pg_temp.como('a', 'f(1)')) is null;"],
    ['comparar con is not null', "select pg_temp.err_como('a', 'f('')'')') is not null;"],
    ["bool_and con ->>'error' a mano", "select bool_and(j->>'error' like '42501%') from _v;"],
    ['bool_and con proconfig =', "select bool_and(p.prosecdef and p.proconfig = array['search_path=public, pg_temp']) from pg_proc p;"],
    ['bool_and con proconfig like', "select bool_and(p.prosecdef and p.proconfig::text like '%search_path%') from pg_proc p;"],
    ['recuento con not ok', 'select count(*) filter (where not ok) from _r1;'],
    ['recuento con and not r.ok', "select 1 from _r1 r where r.ronda = 'base' and not r.ok;"],
  ])('muerde: %s', (_, sql) => {
    expect(aceptarMudo(sql)).toHaveLength(1)
  })

  it.each([
    ['err() con coalesce', err("select coalesce(left(p->>'error', 5), 'ACEPTÓ')")],
    ['error_de() con un texto', atrapa("'ACEPTÓ'")],
    ['case con else', atrapa("case when f then k::text else 'ACEPTÓ' end")],
    ['bool_and con coalesce', "select bool_and(coalesce(j->>'error', '') like '42501%') from _v;"],
    ['bool_and con proconfig y coalesce', "select bool_and(coalesce(p.proconfig::text, '') like '%search_path%') from pg_proc p;"],
    ['bool_and con proconfig is not distinct from', "select bool_and(p.proconfig is not distinct from array['search_path=public']) from pg_proc p;"],
    ['recuento con is not true', 'select count(*) filter (where ok is not true) from _r1;'],
    ['recuento con not ok y el null ya guardado como false', 'insert into _r1 (ok) values (coalesce(p_ok, false)); select 1 from _r1 where not ok;'],
    ['recuento con not ok or ok is null', 'select 1 from _r1 where not ok or ok is null;'],
    ['el defecto nombrado en un comentario', '-- antes: return null; exception … where not ok'],
  ])('deja pasar: %s', (_, sql) => {
    expect(aceptarMudo(sql)).toEqual([])
  })
})
