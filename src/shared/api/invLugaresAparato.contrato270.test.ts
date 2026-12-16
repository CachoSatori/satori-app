// «Lugares y orden» en Satori Conteo · contrato con la mig 270 (estático: lee la migración y el cliente).
//   · cada rpc del cliente existe en la 270 con exactamente esos argumentos;
//   · al aparato (anon) se le abren SOLO las seis del aparato; las internas, a nadie;
//   · la bitácora: RLS sin políticas ni grants;
//   · las tres de la app completa se reemplazan con guarda md5 y siguen con su permiso (_inv_puede_configurar);
//   · no toca conteos, stock, catálogo ni cash_movements; sin pg_net; la vuelta atrás existe y devuelve las tres.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/270_inv_lugares_aparato.sql')
const cliente = leer('src/shared/api/invLugaresAparato.ts')
const rollback = leer('scripts/sql/270_rollback.sql')
const sinComentarios = sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n')
const DEL_APARATO = ['inv_aparato_lugar_baja', 'inv_aparato_lugar_guardar', 'inv_aparato_lugar_ordenar', 'inv_aparato_lugar_sacar',
  'inv_aparato_lugares', 'inv_aparato_lugares_ordenar']

function firmas(): Map<string, string[]> {
  const m = new Map<string, string[]>()
  for (const x of sql.matchAll(/create (?:or replace )?function public\.(\w+)\(([^)]*)\)/g)) {
    m.set(x[1], x[2].split(',').map(a => a.trim().split(/\s+/)[0]).filter(Boolean))
  }
  return m
}
const funcion = (nombre: string) => {
  const i = sql.search(new RegExp(`create (?:or replace )?function public\\.${nombre}\\(`))
  return sql.slice(i, sql.indexOf('end $$;', i))
}

describe('contrato 270 — lugares y orden desde el aparato', () => {
  it('cada rpc del cliente existe en la 270 con esos argumentos', () => {
    const f = firmas()
    const ll = [...cliente.matchAll(/rpc\('(\w+)',\s*\{([^}]*)\}/g)].map(x => ({ fn: x[1], args: [...x[2].matchAll(/(p_\w+)\s*:/g)].map(y => y[1]) }))
    expect(ll.map(x => x.fn).sort()).toEqual(DEL_APARATO)
    for (const { fn, args } of ll) expect(args, fn).toEqual(f.get(fn))
  })

  it('anon: solo las seis del aparato; las internas, revocadas a todos', () => {
    const i = sql.indexOf('do $permisos270$')
    const b = sql.slice(i, sql.indexOf('end $permisos270$', i))
    const bloqueAnon = b.slice(b.indexOf('las del aparato'))
    expect([...bloqueAnon.matchAll(/'public\.(\w+)\(/g)].map(x => x[1]).sort()).toEqual(DEL_APARATO)
    const internas = [...b.slice(0, b.indexOf('las del aparato')).matchAll(/'public\.(\w+)\(/g)].map(x => x[1])
    expect(internas.sort()).toEqual(['_inv_lugar_baja_hacer', '_inv_lugar_envio_abierto', '_inv_lugar_guardar_hacer',
      '_inv_lugar_productos_hacer', '_inv_lugar_productos_ids', '_inv_lugares_aparato', '_inv_lugares_del_aparato', '_inv_lugares_por'])
    expect(b).toMatch(/revoke all on function %s from public, anon, authenticated/)
  })

  it('cada función del aparato pasa por la llave (aparato + área + jefe) antes de hacer nada', () => {
    for (const fn of DEL_APARATO) expect(funcion(fn), fn).toMatch(/d public\.inv_dispositivos := public\._inv_lugares_aparato\(p_credencial, p_area, p_empleado\)/)
    expect(funcion('_inv_lugares_aparato')).toMatch(/inv_jefes_area j[\s\S]*j\.vigente and j\.location_id = d\.location_id and j\.area = p_area/)
  })

  it('la bitácora: RLS sin políticas ni grants, y la escriben todas las que cambian algo', () => {
    expect(sinComentarios).toMatch(/alter table public\.inv_lugares_bitacora enable row level security/)
    expect(sinComentarios).toMatch(/revoke all on table public\.inv_lugares_bitacora from public, anon, authenticated/)
    expect(sinComentarios).not.toMatch(/create policy/i)
    for (const fn of DEL_APARATO.filter(f => f !== 'inv_aparato_lugares')) expect(funcion(fn), fn).toMatch(/insert into public\.inv_lugares_bitacora/)
  })

  it('las RPC de la app completa: guarda md5 y el mismo permiso; el «hacer» en la interna', () => {
    expect(sql).toMatch(/'public\.inv_lugar_guardar\(text,text,uuid,text,integer\)', '30daf573f26c8502b2faa1d32fc38961'/)
    expect(sql).toMatch(/'public\.inv_lugar_baja\(uuid\)', '6d372447f9506455f82a837b9b616e3d'/)
    expect(sql).toMatch(/'public\.inv_lugar_productos\(uuid,uuid\[\]\)', 'c8a162888470e620d4af8a4741414b23'/)
    for (const fn of ['inv_lugar_guardar', 'inv_lugar_baja', 'inv_lugar_productos']) {
      expect(funcion(fn), fn).toMatch(/_inv_puede_configurar\(/)
      expect(funcion(fn), fn).toMatch(/auth\.uid\(\)\);/)
    }
  })

  it('no toca conteos, stock, catálogo ni plata; sin pg_net', () => {
    expect(sinComentarios).not.toMatch(/(insert\s+into|update|delete\s+from)\s+public\.(inv_conteo_envios|inv_conteo_lineas|inv_productos|inv_movimientos|cash_movements)\b/i)
    expect(sinComentarios).not.toMatch(/delete\s+from\s+public\.inv_lugares\b/i)
    expect(sinComentarios).not.toMatch(/pg_net|net\.http/)
    expect(sql).toMatch(/^begin;/m)
    expect(sql).toMatch(/^commit;/m)
  })

  it('vuelta atrás: devuelve las tres RPC (con auth.uid() adentro) y saca todo lo nuevo', () => {
    for (const fn of ['inv_lugar_guardar', 'inv_lugar_baja', 'inv_lugar_productos']) expect(rollback).toMatch(new RegExp(`create or replace function public\\.${fn}\\(`))
    expect(rollback).not.toMatch(/(perform|return) public\._inv_lugar_\w+_hacer/)
    for (const fn of DEL_APARATO) expect(rollback, fn).toMatch(new RegExp(`drop function if exists public\\.${fn}\\(`))
    expect(rollback).toMatch(/drop table if exists public\.inv_lugares_bitacora/)
  })

  it('el cliente no pide stock, costo ni proveedor', () => {
    const codigo = cliente.split('\n').filter(l => !l.trim().startsWith('//')).join('\n')
    expect(codigo).not.toMatch(/stock|costo|proveedor/i)
  })
})
