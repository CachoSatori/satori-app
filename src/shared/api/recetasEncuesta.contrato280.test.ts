// «Recetas · lo que falta» · contrato con la mig 280 (estático: lee la migración y el cliente).
//   · cada rpc del cliente existe en la 280 con exactamente esos argumentos;
//   · al aparato (anon) se le abren SOLO las tres de la encuesta; las del owner, solo authenticated; las internas, nadie;
//   · las cuatro tablas nuevas: RLS sin políticas ni grants;
//   · ninguna función de la 280 escribe el recetario, la importación ni cash_movements (las respuestas no tocan fichas);
//   · la lista del aparato no manda costos, precios ni montos, y la tabla de prioridad guarda una fracción, no plata.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/280_recetario_encuesta.sql')
const cliente = leer('src/shared/api/recetasEncuesta.ts')
const sinComentarios = sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n')
const TABLAS = ['inv_receta_preguntas', 'inv_receta_respuestas', 'inv_receta_pregunta_prioridad', 'inv_receta_encuesta_config']

function firmas(): Map<string, string[]> {
  const m = new Map<string, string[]>()
  for (const x of sql.matchAll(/create (?:or replace )?function public\.(\w+)\(([^)]*)\)/g)) {
    m.set(x[1], x[2].split(',').map(a => a.trim().split(/\s+/)[0]).filter(Boolean))
  }
  return m
}
function cuerpo(fn: string): string {
  const i = sql.indexOf(`create function public.${fn}(`)
  return sql.slice(i, sql.indexOf('end $$;', i))
}

describe('contrato 280 — recetas: lo que falta', () => {
  it('cada rpc del cliente existe en la 280 con esos argumentos', () => {
    const f = firmas()
    const ll = [...cliente.matchAll(/rpc\('(\w+)',\s*\{([^}]*)\}/g)].map(x => ({ fn: x[1], args: [...x[2].matchAll(/(p_\w+)\s*:/g)].map(y => y[1]) }))
    expect(ll.map(x => x.fn).sort()).toEqual(['recetario_encuesta', 'recetario_encuesta_activar', 'recetario_encuesta_responder',
      'recetario_encuesta_respuestas', 'recetario_encuesta_saltar', 'recetario_preguntas_generar', 'recetario_preguntas_prioridad'].sort())
    for (const { fn, args } of ll) expect(args, fn).toEqual(f.get(fn))
  })

  it('anon: solo las tres del aparato; las del owner, solo authenticated; las internas, nadie', () => {
    const i = sql.indexOf('do $permisos280$')
    const b = sql.slice(i, sql.indexOf('end $permisos280$', i))
    const anon = b.slice(b.indexOf('las del aparato'), b.indexOf('las del owner'))
    expect([...anon.matchAll(/'public\.(\w+)\(/g)].map(x => x[1]).sort())
      .toEqual(['recetario_encuesta', 'recetario_encuesta_responder', 'recetario_encuesta_saltar'])
    const owner = b.slice(b.indexOf('las del owner'))
    expect([...owner.matchAll(/'public\.(\w+)\(/g)].map(x => x[1]).sort())
      .toEqual(['recetario_encuesta_activar', 'recetario_encuesta_respuestas', 'recetario_preguntas_generar', 'recetario_preguntas_prioridad'])
    expect(owner).toMatch(/revoke all on function %s from public, anon'/)
    expect(b.slice(0, b.indexOf('las del aparato'))).toMatch(/revoke all on function %s from public, anon, authenticated/)
    // las del owner miran el rol adentro
    for (const fn of ['recetario_preguntas_generar', 'recetario_preguntas_prioridad', 'recetario_encuesta_activar', 'recetario_encuesta_respuestas']) {
      expect(cuerpo(fn), fn).toMatch(/get_my_role\(\)\)::text is distinct from 'owner'/)
    }
  })

  it('las tablas: RLS sin políticas ni grants; respuestas solo inserción', () => {
    expect(sinComentarios).not.toMatch(/create policy/i)
    for (const t of TABLAS) {
      expect(sinComentarios).toContain(`'${t}'`)
      expect(sinComentarios).not.toMatch(new RegExp(`grant [^;]* on table public\\.${t}`, 'i'))
    }
    expect(sinComentarios).toMatch(/execute format\('alter table public\.%I enable row level security', t\)/)
    expect(sinComentarios).toMatch(/execute format\('revoke all on table public\.%I from public, anon, authenticated', t\)/)
    expect(sinComentarios).toMatch(/before update or delete on public\.inv_receta_respuestas\s+for each row execute function public\._recetario_solo_inserta/)
    expect(sinComentarios).toMatch(/id_cliente\s+uuid\s+not null unique/)
  })

  it('ninguna función escribe el recetario, la importación ni cash_movements; sin pg_net', () => {
    expect(sinComentarios).not.toMatch(/(insert\s+into|update|delete\s+from)\s+public\.(inv_recetas|inv_receta_versiones|inv_receta_lineas|inv_receta_insumos|inv_receta_importacion|cash_movements)\b/i)
    expect(sinComentarios).not.toMatch(/pg_net|net\.http/i)
  })

  it('el aparato no recibe plata: la lista nombra solo claves sin costo, precio ni monto; prioridad = fracción 0–1', () => {
    const lista = cuerpo('recetario_encuesta')
    expect(lista).not.toMatch(/costo|precio|monto|_cts|crc/i)
    expect(sinComentarios).toMatch(/venta_pct\s+numeric\s+not null check \(venta_pct >= 0 and venta_pct <= 1\)/)
    expect(cliente.split('\n').filter(l => !l.trim().startsWith('//')).join('\n')).not.toMatch(/monto|_cts|precio|costo/i)
  })
})
