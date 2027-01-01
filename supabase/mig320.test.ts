// Contrato de la mig 320 (Ventas: lecturas rápidas). Lee el SQL del repo, sin base:
//   · la vuelta atrás son los cuerpos de la 261 y la 263 letra por letra, los mismos que exige la guarda de la 320;
//   · la guarda de la vuelta atrás exige los cuerpos de la 320;
//   · lo que la 320 cambia es solo lo que dice: permiso una vez, categoría por familia, cuadre por índice;
//   · conserva security definer y search_path, y no toca grants, índices, datos ni plata.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const leer = (ruta: string) => readFileSync(join(__dirname, '..', ruta), 'utf8')
const MIG = leer('supabase/migrations/320_ventas_lecturas_rapidas.sql')
const RB = leer('scripts/sql/320_rollback.sql')
const V261 = leer('supabase/migrations/261_mi_rendimiento_sin_total.sql')
const V263 = leer('supabase/migrations/263_ventas_mix_postres.sql')
const FUNCIONES = ['_pos_mix_facturas', 'pos_ventas_lineas', 'pos_ventas_mix', 'pos_ventas_tickets_rango']

/** nombre → [encabezado, cuerpo] de cada función pública del archivo. */
function funciones(sql: string): Map<string, [string, string]> {
  const out = new Map<string, [string, string]>()
  for (const m of sql.matchAll(/create (?:or replace )?function public\.([a-z_]+)(\([\s\S]*?)\bas (\$[a-z]*\$)([\s\S]*?)\3/g)) out.set(m[1], [m[2], m[4]])
  return out
}
const md5 = (s: string) => createHash('md5').update(s).digest('hex')
const guarda = (sql: string) => new Map([...sql.matchAll(/\('public\.([a-z_]+)\([^']*', '([0-9a-f]{32})'\)/g)].map(m => [m[1], m[2]]))
const sinComentarios = (s: string) => s.split('\n').map(l => l.replace(/\s*--.*$/, '')).filter(Boolean).join('\n')

const nuevas = funciones(MIG)
const viejas = funciones(RB)

describe('320 · Ventas: lecturas rápidas', () => {
  it('la vuelta atrás son las de la 261 y la 263, y son las que exige la guarda', () => {
    const origen = new Map([...funciones(V261), ...funciones(V263)])
    expect([...viejas.keys()].sort()).toEqual(FUNCIONES)
    for (const f of FUNCIONES) {
      expect(viejas.get(f)![1], f).toBe(origen.get(f)![1])
      expect(guarda(MIG).get(f), f).toBe(md5(viejas.get(f)![1]))
    }
  })

  it('la guarda de la vuelta atrás exige los cuerpos de la 320', () => {
    expect([...nuevas.keys()].sort()).toEqual(FUNCIONES)
    expect([...guarda(RB)].sort()).toEqual(FUNCIONES.map(f => [f, md5(nuevas.get(f)![1])]))
  })

  it('mismos argumentos, columnas, security definer y search_path', () => {
    for (const f of FUNCIONES) expect(nuevas.get(f)![0], f).toBe(viejas.get(f)![0])
  })

  it('facturas y líneas: lo único que cambia es «materialized»', () => {
    for (const f of ['pos_ventas_tickets_rango', 'pos_ventas_lineas']) {
      expect(sinComentarios(nuevas.get(f)![1]).replace('with yo as materialized (', 'with yo as ('), f).toBe(sinComentarios(viejas.get(f)![1]))
    }
  })

  it('mix: la regla de categoría sigue siendo pos_categoria_efectiva, y el cuadre entra por factura', () => {
    const f = sinComentarios(nuevas.get('_pos_mix_facturas')![1])
    expect(f).toContain('public.pos_categoria_efectiva(fa.familia, fa.categoria, null) as efectiva')
    expect(f).toContain('case when a.categoria is null and fa.familia is not null then fa.efectiva')
    expect(f).toContain('else public.pos_categoria_efectiva(ln.familia, fa.categoria, a.categoria) end as categoria')
    expect(sinComentarios(nuevas.get('pos_ventas_mix')![1])).toMatch(/x where x\.ticket_id = tk\.id offset 0\) ln/)
  })

  it('una transacción; sin grants, índices, datos ni plata', () => {
    for (const s of [MIG, RB].map(sinComentarios)) {
      expect(s.match(/^begin;$/gm)).toHaveLength(1)
      expect(s.trimEnd().endsWith('commit;')).toBe(true)
      expect(s).not.toMatch(/\b(grant|revoke|insert into|update public|delete from|create index|alter |drop |cash_movements|net\.http)/i)
    }
  })
})
