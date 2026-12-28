// «Qué pedir» · contrato con la mig 310 (estático: lee la migración y el cliente).
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const raiz = path.resolve(__dirname, '../../..')
const leer = (p: string) => fs.readFileSync(path.join(raiz, p), 'utf8')
const sql = leer('supabase/migrations/310_que_pedir.sql')
const codigo = sql.replace(/--.*$/gm, '')
const cliente = leer('src/shared/api/invQuePedir.ts')
const cuerpo = (f: string) => { const i = codigo.indexOf(`create function public.${f}(`); return codigo.slice(i, codigo.indexOf('end $$;', i)) }

describe('contrato 310 — «Qué pedir»', () => {
  it('cada rpc del cliente existe en la 310 y manda argumentos de su firma', () => {
    const llamadas = [...cliente.matchAll(/\.rpc\('(\w+)',\s*\{([^}]*(?:\{\}[^}]*)?)\}\)/g)]
    expect(llamadas.map(l => l[1])).toEqual(['inv_que_pedir', 'inv_que_pedir', 'inv_que_pedir_dias'])
    for (const l of llamadas) {
      const args = (new RegExp(`create function public\\.${l[1]}\\(([^)]*)\\)`).exec(sql)?.[1] ?? '').split(',').map(x => x.trim().split(/\s+/)[0])
      for (const p of [...l[2].matchAll(/(p_\w+)\s*:/g)].map(x => x[1])) expect(args).toContain(p)
    }
    expect(cliente).not.toMatch(/\.from\(/)
  })
  it('la de leer es stable y no escribe nada; la otra escribe solo días y demora', () => {
    expect(cuerpo('inv_que_pedir')).toMatch(/plpgsql stable security definer set search_path = public, pg_temp/)
    expect(cuerpo('inv_que_pedir')).not.toMatch(/\b(insert|update|delete|truncate|perform)\b/i)
    const w = cuerpo('inv_que_pedir_dias')
    expect(w).toMatch(/volatile security definer set search_path = public, pg_temp/)
    expect([...w.matchAll(/(?:insert into|update) (public\.\w+)/g)].map(x => x[1])).toEqual(['public.proveedor_compras_config', 'public.proveedor_compras_config'])
    expect(w).toContain('(supplier_id, location_id, dias_pedido, demora_dias)')
  })
  it('las dos exigen gerencia del local antes de leer nada; nada a anon ni a otros roles', () => {
    for (const f of ['inv_que_pedir', 'inv_que_pedir_dias']) {
      expect(cuerpo(f).split('\nbegin\n')[1].trimStart().startsWith('if public._inv_conteo_gerencia(p_local) is not true then')).toBe(true)
    }
    expect([...codigo.matchAll(/grant ([^;]+);/g)].map(x => x[1])).toEqual([
      'execute on function public.inv_que_pedir(text, uuid, jsonb, date) to authenticated',
      'execute on function public.inv_que_pedir_dias(text, uuid, integer[], integer) to authenticated'])
    expect(codigo.match(/revoke all on function [^;]+ from public, anon;/g)).toHaveLength(2)
  })
  it('no toca tablas, funciones existentes, caja ni la red', () => {
    expect(codigo).not.toMatch(/create or replace|create table|alter table|create policy|drop |cash_movements|pg_net|net\.http|cron\./i)
    expect(sql).toMatch(/^begin;$/m); expect(sql).toMatch(/^commit;$/m)
  })
  it('ningún proveedor, producto ni local fijo en la función (se activa por dato)', () => {
    expect(codigo).not.toMatch(/santa-teresa|nosara|ilike/i)
    expect(codigo).not.toMatch(/'[0-9a-f]{8}-[0-9a-f]{4}/i)
  })
  it('la pantalla y su lógica no abren WhatsApp ni ninguna dirección: la app no manda nada', () => {
    for (const p of ['QuePedir.tsx', 'quePedirLogica.ts']) expect(leer(`src/modules/inventario/conteo/${p}`)).not.toMatch(/wa\.me|whatsapp:|window\.open|fetch\(|https?:/i)
  })
})
