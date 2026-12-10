// 243 (Club por local): cada usuario lee y opera el Club solo en sus locales; sin local asignado, en ninguno (D-G28-3);
// owner y contador, todos. Guardia estática: la 243 cambia las 17 políticas y los cuatro filtros, y ninguna migración
// posterior vuelve a «solo el manager» ni a mis_locales() de la 091 (que da santa-teresa a quien no tiene local).
// La prueba de comportamiento (usuarios por rol, casos que muerden y mutaciones) es scripts/sql/243_pruebas.sql.
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const DIR = join(__dirname, 'migrations')
const leer = (f: string) => readFileSync(join(DIR, f), 'utf8')
const MIG = '243_club_por_local.sql'
const FILTROS = ['club_puede_ver_local', 'club_exigir_local', 'club_exigir_local_de', 'club_ve_ficha', 'club_mis_locales']

/** Cuerpo ($$ … $$) de cada create [or replace] function de un archivo. */
function cuerpos(sql: string): Map<string, string[]> {
  const m = new Map<string, string[]>()
  for (const x of sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?(\w+)\s*\([^)]*\)[\s\S]*?\bas\s+\$(\w*)\$([\s\S]*?)\$\2\$/gi)) {
    const n = x[1].toLowerCase()
    m.set(n, [...(m.get(n) ?? []), x[3]])
  }
  return m
}

/** Lo que una migración NO puede hacer después de la 243. */
export function violaciones243(archivos: { archivo: string; sql: string }[]): string[] {
  const malas: string[] = []
  for (const { archivo, sql } of archivos) {
    for (const [n, cs] of cuerpos(sql)) {
      if (!FILTROS.includes(n)) continue
      for (const c of cs) {
        if (/is\s+distinct\s+from\s+'manager'/i.test(c)) malas.push(`${archivo}: ${n} vuelve a filtrar solo al manager`)
        if (/(^|[^_\w])(public\.)?mis_locales\s*\(/i.test(c)) malas.push(`${archivo}: ${n} usa mis_locales() de la 091`)
      }
    }
    for (const p of sql.matchAll(/(?:create|alter)\s+policy\s+"?(\w+)"?\s+on\s+(?:"?public"?\s*\.\s*)?"?(club_\w+)"?([^;]*);/gi)) {
      if (/(^|[^_\w])(public\.)?mis_locales\s*\(/i.test(p[3])) malas.push(`${archivo}: la política ${p[1]} de ${p[2]} usa mis_locales() de la 091`)
      if (/is\s+distinct\s+from\s+'manager'/i.test(p[3])) malas.push(`${archivo}: la política ${p[1]} de ${p[2]} deja todo a quien no es manager`)
    }
  }
  return malas
}

describe('243 · Club por local', () => {
  const sql = leer(MIG)

  it('cambia las 17 políticas de la 176, todas con club_mis_locales y owner/contador como «ve todo»', () => {
    const pols = [...sql.matchAll(/alter\s+policy\s+(\w+)\s+on\s+public\.(club_\w+)([^;]*);/gi)]
    expect(pols.map(m => m[2]).sort()).toEqual([
      'club_alertas', 'club_comparacion_vieja', 'club_cruces_manuales', 'club_cruces_manuales_historial', 'club_cupones',
      'club_cupones_contactos', 'club_excepciones_resueltas', 'club_miembro_roles', 'club_miembros', 'club_miembros_contacto',
      'club_movimientos', 'club_negocios', 'club_pases', 'club_primeros90', 'club_resena_socio', 'club_retos_ganados',
      'club_visitas'])
    for (const m of pols) {
      expect(m[3], m[2]).toMatch(/club_mis_locales\(\)/)
      expect(m[3], m[2]).toMatch(/array\['owner', 'contador'\]/)
    }
  })

  it('los cuatro filtros y club_mis_locales no filtran «solo al manager» ni usan mis_locales() de la 091', () => {
    expect(violaciones243([{ archivo: MIG, sql }])).toEqual([])
    const c = cuerpos(sql)
    for (const n of FILTROS) expect(c.has(n), n).toBe(true)
  })

  it('reemplaza solo con guarda: md5 de los diez cuerpos y de las 17 políticas', () => {
    expect((sql.match(/'[0-9a-f]{32}'/g) ?? []).length).toBeGreaterThanOrEqual(10 + 17)
    expect(sql).toMatch(/no se reemplaza a ciegas/)
  })

  it('no escribe tablas (ni cash_movements: I5)', () => {
    expect(sql).not.toMatch(/\b(insert\s+into|update\s+public\.\w+\s+set|delete\s+from)\b/i)
  })

  it('ninguna migración posterior a la 243 vuelve atrás', () => {
    const posteriores = readdirSync(DIR).filter(f => /^\d+_.+\.sql$/.test(f) && Number(f.split('_')[0]) > 243)
      .map(archivo => ({ archivo, sql: leer(archivo) }))
    expect(violaciones243(posteriores)).toEqual([])
  })

  describe('la guardia muerde', () => {
    it('cae: un filtro que vuelve a ser solo del manager', () => {
      expect(violaciones243([{ archivo: '999_x.sql', sql:
        "create or replace function public.club_exigir_local(p_location text) returns void language plpgsql as $$ begin if public.get_my_role() is distinct from 'manager'::public.user_role then return; end if; end $$;" }])).toHaveLength(1)
    })
    it('cae: club_puede_ver_local con mis_locales() de la 091', () => {
      expect(violaciones243([{ archivo: '999_x.sql', sql:
        'create or replace function public.club_puede_ver_local(p_location text) returns boolean language sql as $$ select p_location = any (public.mis_locales()) $$;' }])).toHaveLength(1)
    })
    it('cae: una política del Club con mis_locales() o «no es manager → todo»', () => {
      expect(violaciones243([{ archivo: '999_x.sql', sql:
        "alter policy p on public.club_miembros using (location_id = any ((select public.mis_locales())::text[]));" }])).toHaveLength(1)
      expect(violaciones243([{ archivo: '999_x.sql', sql:
        "alter policy p on public.club_miembros using ((select get_my_role()) is distinct from 'manager'::user_role);" }])).toHaveLength(1)
    })
    it('pasa: club_mis_locales y funciones ajenas al Club', () => {
      expect(violaciones243([{ archivo: '999_x.sql', sql:
        "alter policy p on public.club_miembros using (location_id = any ((select public.club_mis_locales())::text[]));\n" +
        'create or replace function public.otra() returns text[] language sql as $$ select public.mis_locales() $$;' }])).toEqual([])
    })
  })
})
