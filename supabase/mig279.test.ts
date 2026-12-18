// Mig 279 · link de inscripción del equipo por negocio. Contrato estático (corre en el Gate, sin base): transacción,
// sin pg_net, sin cash_movements (I5), solo reemplaza club_cumple_lista y club_cumple_marcar (con guarda md5 = 173; el
// único cambio: socio → socio o referente), anon solo las dos públicas, las de estado SECURITY DEFINER con search_path
// fijo, tablas nuevas con RLS y sin políticas, y el rollback saca exactamente lo que crea y devuelve la 173.
// La batería con datos (50 casos, 15 mutaciones, P2) es scripts/sql/279_pruebas.sql.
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
  'club_negocio_contacto_guardar', 'club_negocio_link', 'club_ranking_negocios', '_club_referente_validar', '_club_referente_crear',
  'club_referente_alta', 'club_negocio_reasignacion_deshacer', '_club_nombre_palabras', '_club_nombres_coinciden']
/** Puras (sin tablas): sin SECURITY DEFINER; nadie las ejecuta salvo las otras funciones. */
const PURAS = ['_club_referente_validar', '_club_nombre_palabras', '_club_nombres_coinciden']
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
    const reemplazos = [...C.matchAll(/create\s+or\s+replace\s+function\s+public\.(\w+)/gi)].map((m) => m[1]).sort()
    expect(reemplazos).toEqual(['club_cumple_lista', 'club_cumple_marcar'])
    expect(C).toContain("is distinct from 'e72e1c35559cc28eab6015bb55e7a62c'")
    expect(C).toContain("is distinct from '12306fe76e60fe7339d2904e1176ec97'")
    expect(C).not.toMatch(/club_portal|club_resolver|club_canje|club_saldo/i)
  })

  it('crea exactamente las 13 funciones; las de estado SECURITY DEFINER, todas con search_path fijo', () => {
    expect([...fns.keys()].sort()).toEqual([...NUEVAS].sort())
    for (const [n, f] of fns) {
      if (PURAS.includes(n)) expect(f, n).not.toMatch(/\bsecurity definer\b/)
      else expect(f, n).toMatch(/\bsecurity definer\b/)
      expect(f, n).toMatch(/set search_path = public, pg_temp/)
    }
  })

  it('el cumpleaños: los cuerpos de la 173 con un solo cambio (socio → socio o referente)', () => {
    const M173 = leer('supabase/migrations/173_club_cumple_caja_portal_beneficio.sql')
    const cuerpo = (sql: string, f: string) => { const i = sql.indexOf(`create or replace function public.${f}(`); const a = sql.indexOf('$$', i); return sql.slice(a, sql.indexOf('$$', a + 2)) }
    // ronda 3: además, «Ese socio…» → «Ese miembro…» y el resultado trae es_socio (para el texto del saludo)
    expect(cuerpo(M, 'club_cumple_marcar')).toBe(cuerpo(M173, 'club_cumple_marcar').replace("r.rol = 'socio'", "r.rol in ('socio', 'referente')")
      .replaceAll("'Ese socio ", "'Ese miembro ")
      .replace("'hasta', v_f + v_cfg.dias_despues);",
        "'hasta', v_f + v_cfg.dias_despues,\n    -- ronda 3: el saludo de un referente no habla del Local Club ni del QR de socio\n" +
        "    'es_socio', exists (select 1 from public.club_miembro_roles r where r.miembro_id = p_miembro and r.rol = 'socio' and r.estado = 'activo'));"))
    expect(cuerpo(M, 'club_cumple_lista')).toContain("r.rol in ('socio', 'referente') and r.estado = 'activo'")
    expect(cuerpo(M, 'club_cumple_lista')).not.toContain("r.rol = 'socio'")
    expect(cuerpo(R, 'club_cumple_lista')).toBe(cuerpo(M173, 'club_cumple_lista'))
    expect(cuerpo(R, 'club_cumple_marcar')).toBe(cuerpo(M173, 'club_cumple_marcar'))
  })

  it('anon solo ejecuta las dos públicas; todas empiezan revocadas a public, anon y authenticated', () => {
    for (const n of NUEVAS) expect(C, n).toMatch(new RegExp(`revoke all on function public\\.${n}\\([^)]*\\)\\s+from public, anon, authenticated;`))
    const aAnon = [...C.matchAll(/grant execute on function public\.(\w+)\([^)]*\)\s+to ([^;]+);/g)].filter((g) => /\banon\b/.test(g[2])).map((g) => g[1])
    expect(aAnon.sort()).toEqual([...PUBLICAS].sort())
    expect(C).not.toMatch(/grant execute on function public\._club/)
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

  it('las tablas nuevas: RLS encendida, sin políticas, sin privilegios; token de 128 bits', () => {
    for (const t of ['club_negocios_contacto', 'club_negocio_link_intentos']) {
      expect(C).toMatch(new RegExp(`create table public\\.${t}`))
      expect(C).toMatch(new RegExp(`alter table public\\.${t} enable row level security;`))
      expect(C).toMatch(new RegExp(`revoke all on table public\\.${t} from public, anon, authenticated;`))
    }
    expect(C).not.toMatch(/create policy/i)
    expect(C).toContain("encode(extensions.gen_random_bytes(16), 'hex')")
    expect(C).toContain("token_inscripcion ~ '^[0-9a-f]{32}$'")
  })

  it('el alta pública: referente ACTIVO del negocio (D1), mayor de 18, tope 50; con el WhatsApp existente responde igual y solo mueve a un referente', () => {
    const f = fns.get('club_referente_autoalta_negocio')!
    expect(fns.get('_club_referente_crear')).toContain("values (p_loc, 'referente', p_d->>'nombre', p_negocio, 'activo', p_origen)")
    expect(f).toContain("public._club_referente_crear(v_loc, v_neg.id, v_d, v_cfg.aviso_privacidad_version, 'link_negocio')")
    expect(fns.get('_club_referente_validar')).toContain("(p_datos->'mayor_edad') is distinct from 'true'::jsonb")
    const dedup = f.slice(f.indexOf("v_id := public.club_miembro_por_telefono(v_d->>'telefono');"), f.indexOf('v_id := public._club_referente_crear('))
    expect((dedup.match(/return jsonb_build_object\('ok', true\);/g) ?? []).length).toBe(1)
    expect(dedup).not.toMatch(/portal/)
    expect(dedup).toContain("when v_ex.tipo = 'socio' then 'socio_pendiente_doble_rol'")
    expect(dedup).toContain("when public._club_nombres_coinciden(v_d->>'nombre', v_ex.nombre) then 'reasignado'")
    expect(dedup.match(/update public\.club_miembros set ([^;]+);/)?.[1]).toBe("negocio_id = v_neg.id, updated_at = now() where id = v_id")
    expect(f).toMatch(/if v_hoy >= 50 then/)
    expect(f).toContain("hashtextextended('club_socio_tel:' || (v_d->>'telefono'), 0)")
  })

  it('el rollback saca las 13 funciones, conserva las tablas con datos y no toca el ledger', () => {
    const r = sinComentarios(R)
    for (const n of NUEVAS) expect(r, n).toMatch(new RegExp(`drop function if exists public\\.${n}\\(`))
    expect(r).toMatch(/if not exists \(select 1 from public\.club_negocios_contacto\) then\s+drop table public\.club_negocios_contacto;/)
    expect(r).toMatch(/if not exists \(select 1 from public\.club_negocio_link_intentos\) then\s+drop table public\.club_negocio_link_intentos;/)
    expect(r).toContain("check (origen = any (array['app'::text, 'migracion'::text]))")
    expect(r).not.toMatch(/schema_migrations/)
  })
})
