// Mig 279 · link de inscripción del equipo por negocio. Contrato estático (corre en el Gate, sin base): transacción,
// sin pg_net, sin cash_movements (I5), no reemplaza funciones existentes (solo `create function` nuevas), anon solo las
// dos públicas, todas SECURITY DEFINER con search_path fijo, tabla nueva con RLS y sin políticas, y el rollback saca
// exactamente lo que crea. La batería con datos (37 casos, 8 mutaciones, P2) es scripts/sql/279_pruebas.sql.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const raiz = resolve(__dirname, '..')
const leer = (r: string) => readFileSync(resolve(raiz, r), 'utf8')
const M = leer('supabase/migrations/279_club_link_equipo_negocio.sql')
const R = leer('scripts/sql/279_rollback.sql')
const sinComentarios = (s: string) => s.split('\n').map((l) => l.replace(/--.*$/, '')).join('\n')
const C = sinComentarios(M)

const NUEVAS = ['_club_negocio_gerencia', 'club_negocio_inscripcion_ver', 'club_referente_autoalta_negocio', 'club_negocio_ficha',
  'club_negocio_contacto_guardar', 'club_negocio_link', 'club_ranking_negocios']
const PUBLICAS = ['club_negocio_inscripcion_ver', 'club_referente_autoalta_negocio']

/** Cada `create function public.X(...) ... as $$ ... $$;` con su encabezado. */
function funciones(sql: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const m of sql.matchAll(/create function public\.(\w+)\(/g)) {
    const i = m.index!
    const a = sql.indexOf('as $$', i)
    out.set(m[1], sql.slice(i, sql.indexOf('$$;', a + 5) + 3))
  }
  return out
}

describe('mig 279 · contrato estático', () => {
  const fns = funciones(C)

  it('va en una transacción, sin pg_net ni cash_movements, y no reemplaza ninguna función existente', () => {
    expect(C.trimStart().startsWith('begin;')).toBe(true)
    expect(C.trimEnd().endsWith('commit;')).toBe(true)
    expect(C).not.toMatch(/pg_net|net\.http/i)
    expect(C).not.toMatch(/cash_movements/i)
    expect(C).not.toMatch(/create\s+or\s+replace/i)
    expect(C).not.toMatch(/club_portal|club_resolver|club_canje|club_saldo/i)
  })

  it('crea exactamente las 7 funciones, todas SECURITY DEFINER con search_path fijo', () => {
    expect([...fns.keys()].sort()).toEqual([...NUEVAS].sort())
    for (const [n, f] of fns) {
      expect(f, n).toMatch(/\bsecurity definer\b/)
      expect(f, n).toMatch(/set search_path = public, pg_temp/)
    }
  })

  it('anon solo ejecuta las dos públicas; todas empiezan revocadas a public, anon y authenticated', () => {
    for (const n of NUEVAS) expect(C, n).toMatch(new RegExp(`revoke all on function public\\.${n}\\([^)]*\\)\\s+from public, anon, authenticated;`))
    const aAnon = [...C.matchAll(/grant execute on function public\.(\w+)\([^)]*\)\s+to ([^;]+);/g)].filter((g) => /\banon\b/.test(g[2])).map((g) => g[1])
    expect(aAnon.sort()).toEqual([...PUBLICAS].sort())
    expect(C).not.toMatch(/grant execute on function public\._club_negocio_gerencia/)
  })

  it('las públicas exigen el header de club-web antes de leer nada; las de gerencia pasan por la interna', () => {
    for (const n of PUBLICAS) {
      const f = fns.get(n)!
      const cuerpo = f.slice(f.indexOf('begin'))
      expect(cuerpo.indexOf('public.club_web_ok()'), n).toBeGreaterThan(-1)
      expect(cuerpo.indexOf('public.club_web_ok()'), n).toBeLessThan(cuerpo.indexOf('from public.club_negocios_contacto'))
    }
    for (const n of ['club_negocio_ficha', 'club_negocio_contacto_guardar', 'club_negocio_link']) {
      expect(fns.get(n), n).toContain('public._club_negocio_gerencia(p_id)')
    }
    const g = fns.get('_club_negocio_gerencia')!
    expect(g).toContain("not in ('owner', 'manager')")
    expect(g).toContain('perform public.club_exigir_local(v_n.location_id);')
    expect(fns.get('club_ranking_negocios')).toContain('perform public.club_exigir_local(p_location);')
  })

  it('la tabla nueva: RLS encendida, sin políticas, sin privilegios; token de 128 bits', () => {
    expect(C).toMatch(/create table public\.club_negocios_contacto/)
    expect(C).toMatch(/alter table public\.club_negocios_contacto enable row level security;/)
    expect(C).toMatch(/revoke all on table public\.club_negocios_contacto from public, anon, authenticated;/)
    expect(C).not.toMatch(/create policy/i)
    expect(C).toContain("encode(extensions.gen_random_bytes(16), 'hex')")
    expect(C).toContain("token_inscripcion ~ '^[0-9a-f]{32}$'")
  })

  it('el alta pública: referente ACTIVO del negocio (D1), dedup por WhatsApp sin tocar nada, tope por negocio', () => {
    const f = fns.get('club_referente_autoalta_negocio')!
    expect(f).toContain("values (v_loc, 'referente', v_nom, v_neg.id, 'activo', 'link_negocio')")
    const dedup = f.slice(f.indexOf('v_id := public.club_miembro_por_telefono(v_tel);'), f.indexOf('insert into public.club_miembros '))
    expect(dedup).toContain("return jsonb_build_object('ok', true);")
    expect(dedup).not.toMatch(/\b(update|insert into public\.club_miembros)/)
    expect(f).toMatch(/if v_hoy >= 20 then/)
    expect(f).toContain("hashtextextended('club_socio_tel:' || v_tel, 0)")
  })

  it('el rollback saca las 7 funciones, conserva la tabla con datos y no toca el ledger', () => {
    const r = sinComentarios(R)
    for (const n of NUEVAS) expect(r, n).toMatch(new RegExp(`drop function if exists public\\.${n}\\(`))
    expect(r).toMatch(/if not exists \(select 1 from public\.club_negocios_contacto\) then\s+drop table public\.club_negocios_contacto;/)
    expect(r).toContain("check (origen = any (array['app'::text, 'migracion'::text]))")
    expect(r).not.toMatch(/schema_migrations/)
  })
})
