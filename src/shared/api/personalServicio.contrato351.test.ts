// Contrato con la 351 (estático): cada rpc existe con esos argumentos, toda función de la app mira el permiso antes que nada, la fuente es
// el servicio de las facturas cerradas, y no toca caja, propinas ni las tablas de otros.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
const R = vi.hoisted(() => ({ pedidos: [] as [string, Record<string, unknown>][] }))
vi.mock('./supabase', () => ({ supabase: { rpc: (fn: string, args: Record<string, unknown>) => { R.pedidos.push([fn, args]); return { abortSignal: async () => ({ data: {}, error: null }) } } } }))
import { guardarParticipan, guardarRegla, leerRegla, verReparto } from './personalServicio'

const raiz = path.resolve(__dirname, '../../..')
const sql = fs.readFileSync(path.join(raiz, 'supabase/migrations/351_personal_diez_servicio.sql'), 'utf8')
const codigo = sql.split('\n').map(l => l.replace(/--.*$/, '')).join('\n')
const cuerpo = (fn: string) => { const i = codigo.indexOf(`function public.${fn}(`); return codigo.slice(i, codigo.indexOf('$$;', i)) }
const enSql = [...codigo.matchAll(/create function public\.(per_\w+)\(([^)]*)\)/g)].map(x => ({ fn: x[1], args: x[2].split(',').map(a => a.trim().split(/\s+/)[0]) }))

describe('contrato 351 — el 10 % de servicio', () => {
  it('cada valor llega en SU argumento, y los argumentos son los de la base', async () => {
    const l = [{ ficha: 'f', participa: true }]
    await leerRegla('l'); await guardarRegla('l', 3, '2026-12-16'); await guardarParticipan('l', 4, '2026-12-17', l); await verReparto('l', '2026-12-01', '2026-12-15', { desde: '2026-12-02', participan: l })
    expect(R.pedidos).toEqual([
      ['per_servicio_regla', { p_local: 'l' }], ['per_servicio_regla_guardar', { p_local: 'l', p_version: 3, p_desde: '2026-12-16' }],
      ['per_servicio_participa_guardar', { p_local: 'l', p_version: 4, p_desde: '2026-12-17', p_participan: l }],
      ['per_servicio_vista', { p_local: 'l', p_desde: '2026-12-01', p_hasta: '2026-12-15', p_prueba: { desde: '2026-12-02', participan: l } }]])
    for (const [fn, args] of R.pedidos) expect(Object.keys(args), fn).toEqual(enSql.find(x => x.fn === fn)?.args)
  })
  it('las cinco de la app miran el permiso en su primera línea; las que guardan, que sea el dueño', () => {
    expect(enSql.map(x => x.fn).sort()).toEqual(['per_servicio_calcular', 'per_servicio_participa_guardar', 'per_servicio_regla', 'per_servicio_regla_guardar', 'per_servicio_vista'])
    for (const { fn } of enSql) expect(cuerpo(fn), fn).toMatch(fn.endsWith('_guardar') ? /begin\s+perform public\._per_servicio_cambiar\(p_local, p_version, p_desde\);/ : /begin\s+perform public\._per_servicio_leer\(p_local\);/)
    expect(cuerpo('_per_servicio_cambiar')).toContain("is distinct from 'owner'")
  })
  it('la fuente es servicio_crc de facturas cerradas, por la jornada del PoS; nunca ventas_dias ni un 10 % recalculado', () => {
    expect(cuerpo('_per_servicio_cuenta')).toMatch(/_pos_jornada\(t\.fecha_registra\)[\s\S]*sum\(t\.servicio_crc\)[\s\S]*t\.estado = 'C'/)
    expect(codigo).not.toMatch(/ventas_dias|total_crc|valor_servido_crc|\* ?0\.1\b|\/ ?10\b/)
  })
  it('las horas salen de un solo lugar: ahí se enchufan las marcas', () => {
    expect([...codigo.matchAll(/public\.tip_(sessions|entries)/g)].length).toBeGreaterThan(0)
    expect(cuerpo('_per_servicio_cuenta')).not.toMatch(/tip_/)
  })
  it('solo escribe en sus dos tablas, y no reemplaza funciones', () => {
    expect([...new Set([...codigo.matchAll(/(?:insert into|update|delete from|alter table) public\.(\w+)/gi)].map(x => x[1]))].sort()).toEqual(['per_reglas_servicio', 'per_servicio_participa'])
    expect(codigo).not.toMatch(/create or replace|net\./i)
  })
})
