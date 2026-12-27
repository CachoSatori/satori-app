// «Para publicar» (Recetario PR 5) · contrato con la 292 y la 246 (estático: lee las migraciones y el cliente) y el orden
// de «Sacar de uso» (con un doble de supabase).
//   · cada rpc del cliente existe con exactamente esos argumentos (292: propuestas, publicar, devolver, deshacer; 246:
//     recetario_local_activar), y ninguna es del aparato (solo authenticated);
//   · publicar va con la firma de la 299 (6 argumentos: lo que se vio) y esa migración saca la de 5;
//   · «Sacar de uso» apaga primero la receta en el local y recién después cierra la revisión; si apagar falla, no cierra.
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const m292 = leer('supabase/migrations/292_recetario_revisar_publicar.sql')
const m299 = leer('supabase/migrations/299_recetario_owner_publica.sql')
const m246 = leer('supabase/migrations/246_recetario_esquema.sql')
const cliente = leer('src/shared/api/recetarioPublicar.ts')

function firmas(sql: string): Map<string, string[]> {
  const m = new Map<string, string[]>()
  for (const x of sql.matchAll(/create (?:or replace )?function public\.(\w+)\(([^)]*)\)/g)) {
    m.set(x[1], x[2].split(',').map(a => a.trim().split(/\s+/)[0]).filter(Boolean))
  }
  return m
}

describe('contrato 292/246 — para publicar', () => {
  it('cada rpc del cliente existe con esos argumentos', () => {
    const f = new Map([...firmas(m246), ...firmas(m292), ...firmas(m299)])
    const ll = [...cliente.matchAll(/rpc\('(\w+)',\s*\{([^}]*)\}/g)].map(x => ({ fn: x[1], args: [...x[2].matchAll(/(p_\w+)\s*:/g)].map(y => y[1]) }))
    expect(ll.map(x => x.fn).sort()).toEqual(['inv_receta_lote_deshacer', 'recetario_local_activar', 'recetario_propuesta_devolver',
      'recetario_propuestas', 'recetario_propuestas_publicar'])
    for (const { fn, args } of ll) expect(args, fn).toEqual(f.get(fn))
  })
  it('las cuatro de gerencia de la 292 son solo con sesión (no anon)', () => {
    const i = m292.indexOf('-- gerencia: solo con sesión')
    const b = m292.slice(i, m292.indexOf('-- las tres de la 246', i))
    expect([...b.matchAll(/'public\.(\w+)\(/g)].map(x => x[1]).sort())
      .toEqual(['inv_receta_lote_deshacer', 'recetario_propuesta_devolver', 'recetario_propuestas', 'recetario_propuestas_publicar'])
    expect(b).toMatch(/revoke all on function %s from public, anon'/)
  })
  it('publicar exige dueño o contador; RC-11 frena al contador, no al dueño (299); una sola función', () => {
    const i = m299.indexOf('create function public.recetario_propuestas_publicar(')
    const c = m299.slice(i, m299.indexOf('end $$;', i))
    expect(m299).toMatch(/drop function public\.recetario_propuestas_publicar\(uuid, text, uuid\[\], text, date\);/)
    expect(c).toMatch(/if v_rol <> 'owner' and \(v_uid = p\.perfil_id/)
    expect(c).toMatch(/cambio_despues/)
    expect(c).toMatch(/v_rol not in \('owner', 'contador'\)/)
    expect(c).toMatch(/la_reviso_quien_publica/)
  })
})

const H = vi.hoisted(() => ({ llamadas: [] as string[], falla: null as string | null, error: null as { code: string; message: string } | null }))
vi.mock('./supabase', () => ({
  supabase: {
    rpc: async (fn: string) => {
      H.llamadas.push(fn)
      return H.falla === fn ? { data: null, error: H.error ?? { code: '42501', message: 'Solo el owner o el manager de ese local' } } : { data: fn === 'recetario_local_activar' ? null : { ok: true }, error: null }
    },
  },
}))
import { errorEnPalabras, publicarLote, sacarDeUso } from './recetarioPublicar'

describe('Sacar de uso', () => {
  beforeEach(() => { H.llamadas = []; H.falla = null })
  it('apaga en el local y después cierra la revisión (descartada)', async () => {
    const r = await sacarDeUso('r', 'santa-teresa', 'p', 'motivo')
    expect(r.ok).toBe(true)
    expect(H.llamadas).toEqual(['recetario_local_activar', 'recetario_propuesta_devolver'])
  })
  it('si apagar falla, no cierra la revisión y dice por qué', async () => {
    H.falla = 'recetario_local_activar'
    const r = await sacarDeUso('r', 'santa-teresa', 'p', 'motivo')
    expect(r.ok).toBe(false)
    expect(H.llamadas).toEqual(['recetario_local_activar'])
    if (!r.ok) expect(r.error).toBe('Solo el owner o el manager de ese local.')
  })
})

describe('la base cortó por tiempo (57014)', () => {
  beforeEach(() => { H.llamadas = []; H.falla = 'recetario_propuestas_publicar'; H.error = { code: '57014', message: 'canceling statement due to statement timeout' } })
  afterEach(() => { H.falla = null; H.error = null })
  it('publicar un lote: tardó demasiado, no se publicó nada, con menos fichas. Nunca «Sin señal» (y no se toma por un corte de red)', async () => {
    const r = await publicarLote('l', 'santa-teresa', ['p'], null, null, {})
    expect(r).toEqual({ ok: false, red: false, error: expect.stringMatching(/Tardó demasiado.*no se publicó nada.*menos fichas/) })
    expect(JSON.stringify(r)).not.toMatch(/señal|statement/)
  })
})

describe('error sin código: no contestó la base', () => {
  it('un 502/504 del camino es «sin respuesta» (no se sabe si entró), nunca «no cambió nada»', () => {
    expect(errorEnPalabras({ message: '<html>504 Gateway Time-out</html>' }, 'No cambió nada.').red).toBe(true)
    expect(errorEnPalabras({ code: '', message: 'TypeError: Load failed' }, 'No cambió nada.').red).toBe(true)
    expect(errorEnPalabras({ code: '23505', message: 'x' }, 'No cambió nada.')).toEqual({ error: 'No cambió nada.', red: false })
  })
})
