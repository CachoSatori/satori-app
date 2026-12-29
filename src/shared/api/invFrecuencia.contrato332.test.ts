// Contrato con la mig 332 (estático: lee la migración, el rollback y el cliente): nombres y argumentos, quién fija y quién lee, claves
// que la pantalla espera, y que esta parte no reemplaza nada ni manda a ningún cálculo a leer la regla.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/332_conteo_frecuencia.sql')
const codigo = sql.replace(/--.*$/gm, '')
const vuelta = leer('scripts/sql/332_rollback.sql')
const cliente = leer('src/shared/api/invFrecuencia.ts')
const cuerpo = (fn: string) => new RegExp(`create function public\\.${fn}\\(([^)]*)\\)[\\s\\S]*?\\nend \\$\\$;`).exec(sql)

describe('contrato 332 — qué se cuenta y cada cuánto', () => {
  it('las dos rpc del cliente existen con esos argumentos, y no lee la tabla directo', () => {
    const llamadas = [...cliente.matchAll(/\.rpc\('(\w+)',\s*\{([^}]*)\}/g)]
    expect(llamadas.map(l => l[1]).sort()).toEqual(['inv_conteo_frecuencia_fijar', 'inv_conteo_frecuencias'])
    for (const l of llamadas) {
      expect([...l[2].matchAll(/(p_\w+)\s*:/g)].map(x => x[1])).toEqual((cuerpo(l[1])?.[1] ?? '').split(',').map(a => a.trim().split(/\s+/)[0]))
    }
    expect(cliente).not.toMatch(/\.from\(/)
  })
  it('fija owner y contador; lee la gerencia del local o el jefe de esa área; la tabla, sin permisos', () => {
    expect(cuerpo('inv_conteo_frecuencia_fijar')?.[0]).toContain("in ('owner', 'contador'), false) is not true")
    expect(cuerpo('inv_conteo_frecuencias')?.[0]).toContain('_inv_conteo_gerencia(p_local) or (p_area is not null and public._inv_puede_configurar(p_local, p_area))) is not true')
    expect(sql).toMatch(/revoke all on table public\.inv_conteo_frecuencia from public, anon, authenticated;/)
    expect(codigo).not.toMatch(/grant (select|insert|update|delete|all)|create policy/i)
  })
  it('las claves que lee la pantalla salen de la migración', () => {
    for (const k of ['puede_cambiar', 'productos', 'producto_id', 'ahora', 'proxima', 'frecuencia', 'desde', 'motivo', 'en', 'por']) expect(cuerpo('inv_conteo_frecuencias')?.[0]).toContain(`'${k}'`)
    for (const k of ['cambiados', 'ya_estaban', 'desde', 'fecha', 'productos']) expect(cuerpo('inv_conteo_frecuencia_fijar')?.[0]).toContain(`'${k}'`)
  })
  it('todo es nuevo: no reemplaza funciones, no carga datos y no usa pg_net; el rollback saca cada cosa', () => {
    expect(codigo).not.toMatch(/create or replace|alter function|cash_movements|net\.http/i)
    expect(codigo.match(/insert into/g)).toHaveLength(1)   // la de fijar
    for (const [, f] of codigo.matchAll(/create (?:function|table) public\.(\w+)/g)) expect(vuelta).toMatch(new RegExp(`(function|table|,)\\s+public\\.${f}\\b`))
  })
})
