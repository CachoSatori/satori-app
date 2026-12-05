// Mig 229 (ítem 42): la app llama solo funciones y parámetros que la 229 define y lee solo claves que devuelve; fusionar
// es la MISMA función de la 224 (cuerpo idéntico salvo el gancho de I17); ninguna escritura sobre Caja, Bandeja o FE; las
// compras solo cambian de estado; los candados van en el orden del resolver. Lee los archivos del repo (sin base).
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const raiz = path.resolve(__dirname, '../../..')
const crudo = fs.readFileSync(path.join(raiz, 'supabase/migrations/229_inv_catalogo_editar_lote.sql'), 'utf8')
const sql = crudo.replace(/--.*$/gm, '')
// la 229 va DESPUÉS de la 228 (#462): fusionar parte del cuerpo de inv_producto_reasignar que deja la 228
const m228 = fs.readFileSync(path.join(raiz, 'supabase/migrations/228_inv_menores_224_aviso_asociar.sql'), 'utf8')
const rollback = fs.readFileSync(path.join(raiz, 'scripts/sql/229_rollback.sql'), 'utf8')
const api = fs.readFileSync(path.join(raiz, 'src/shared/api/invCompras.ts'), 'utf8')
const logica = fs.readFileSync(path.join(raiz, 'src/shared/fe/catalogo.ts'), 'utf8')

const firma = (fn: string) => {
  const i = sql.search(new RegExp(`create (or replace )?function public\\.${fn}\\(`))
  return i < 0 ? '' : sql.slice(i, sql.indexOf(')\nreturns', i))
}
const cuerpo = (fn: string, de = sql) => {
  const i = de.search(new RegExp(`create (or replace )?function public\\.${fn}\\(`))
  expect(i, `falta ${fn}`).toBeGreaterThan(-1)
  return de.slice(i, de.indexOf('$function$;', i))
}
const fnParser = (nombre: string) => logica.slice(logica.indexOf(`export function ${nombre}(`), logica.indexOf('\n}\n', logica.indexOf(`export function ${nombre}(`)))

describe('mig 229 — contrato app ↔ base', () => {
  it('cada rpc de la 229 y cada parámetro existen en la 229', () => {
    const llamadas = [...api.matchAll(/rpc\('(inv_producto_editar|inv_lote_\w+)', \{([^}]*)\}/g)]
    expect(llamadas.map(l => l[1]).sort()).toEqual(['inv_lote_aceptar', 'inv_lote_deshacer', 'inv_producto_editar'])
    for (const [, fn, args] of llamadas) {
      expect(firma(fn), `falta ${fn}`).not.toBe('')
      for (const [, p] of args.matchAll(/(p_\w+):/g)) expect(firma(fn), `${fn} no tiene ${p}`).toContain(p)
    }
  })
  it('lo que la app lee del lote, del deshacer y de la vista existe en la base', () => {
    const acep = cuerpo('inv_lote_aceptar')
    for (const [, k] of fnParser('parsearLote').matchAll(/\br\.([a-z_0-9]+)/g)) expect(acep, `inv_lote_aceptar no manda '${k}'`).toContain(`'${k}'`)
    const desh = cuerpo('inv_lote_deshacer')
    for (const [, k] of fnParser('parsearDeshacer').matchAll(/\b[rx]\.([a-z_0-9]+)/g)) expect(desh, `inv_lote_deshacer no manda '${k}'`).toContain(`'${k}'`)
    expect(cuerpo('inv_producto_reasignar')).toContain("'freno', v_freno")
    expect(fnParser('frenoDeVista')).toContain('r.freno')
  })
  it('lo editable que se lee existe en inv_productos (208) o en la 229', () => {
    const sel = /from\('inv_productos'\)\.select\('([^']+)'\)/.exec(api)
    expect(sel).not.toBeNull()
    const m208 = fs.readFileSync(path.join(raiz, 'supabase/migrations/208_compras_f3_lineas_costos.sql'), 'utf8')
    const tabla = m208.slice(m208.indexOf('create table public.inv_productos ('), m208.indexOf(');', m208.indexOf('create table public.inv_productos (')))
    for (const c of (sel as RegExpExecArray)[1].split(',').map(x => x.trim()))
      expect(tabla.includes(`\n  ${c} `) || sql.includes(`add column if not exists ${c} `), c).toBe(true)
  })
})

describe('mig 229 — fusionar es la MISMA función de la 224/228 (§4.1 de SPEC-flujo-compras-stock)', () => {
  it('el cuerpo de inv_producto_reasignar es el que deja la 228 más el gancho, y nada más', () => {
    const nuevo = cuerpo('inv_producto_reasignar', crudo)
      .replace("  v_freno text;      -- 229 (I17): motivo del freno de baja del origen, o null\n", '')
      .replace(/ {2}-- 229 \(I17, gancho\)[^\n]*\n {2}v_freno := public\._inv_freno_baja_articulo\(p_origen\);\n/, '')
      .replace(", 'freno', v_freno);", ');')
      .replace(/ {2}if v_freno is not null then\n[^\n]*\n {2}end if;\n/, '')
    expect(nuevo).toBe(cuerpo('inv_producto_reasignar', m228))
  })
  it('la vuelta atrás deja el cuerpo de la 228 tal cual', () => {
    expect(rollback).toContain(cuerpo('inv_producto_reasignar', m228))
    expect(rollback).toContain("'35ffa74ae1e20e8d415d2586e39fe8c1'")
    expect(sql).toContain("'35ffa74ae1e20e8d415d2586e39fe8c1'")
  })
  it('no hay otra función de fusionar: la pantalla usa inv_producto_reasignar', () => {
    expect(sql).not.toMatch(/function public\.inv_producto_fusionar/)
    expect(api).not.toMatch(/inv_producto_fusionar/)
  })
})

describe('mig 229 — guardas de escritura', () => {
  it('no escribe Caja, Bandeja ni FE (I5) ni inserta o borra compras', () => {
    for (const t of ['cash_movements', 'documents', 'fe_comprobantes', 'fe_lineas', 'inv_foto_lineas', 'suppliers', 'supplier_credits'])
      expect(sql, t).not.toMatch(new RegExp(`(insert\\s+into|update|delete\\s+from)\\s+public\\.${t}\\b`, 'i'))
    expect(sql).not.toMatch(/insert\s+into\s+public\.inv_movimientos/i)
    expect(sql).not.toMatch(/delete\s+from\s+public\.inv_movimientos/i)
    const updates = [...sql.matchAll(/update public\.inv_movimientos \w+\s+set ([\s\S]*?)\n\s+where/g)]
    expect(updates.length).toBe(2)   // el deshacer del lote: sus compras salen («lote_deshecho») y las anteriores vuelven
    for (const m of updates)
      for (const col of m[1].split(',').map(x => x.trim().split(/\s*=/)[0]))
        expect(['estado', 'motivo_estado', 'estado_por', 'estado_en'], col).toContain(col)
  })
  it('toda función que escribe es security definer con search_path fijo; las tablas nuevas sin grant de escritura', () => {
    for (const fn of ['inv_producto_editar', 'inv_lote_aceptar', 'inv_lote_deshacer']) {
      const c = cuerpo(fn)
      expect(c, fn).toContain('security definer')
      expect(c, fn).toContain('set search_path = public, pg_temp')
      expect(sql, fn).toMatch(new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon, authenticated;`))
    }
    for (const t of ['inv_lote', 'inv_producto_edicion']) {
      expect(sql, t).toContain(`grant select on table public.${t} to authenticated;`)
      expect(sql, t).not.toMatch(new RegExp(`grant[^;]*(insert|update|delete)[^;]*public\\.${t}\\b`, 'i'))
    }
  })
  it('candados en el orden común de la 228 (y la 217): llave «inv-regla:» (semilla 208) → «inv-sync:» → filas de artículos', () => {
    const a = cuerpo('inv_lote_aceptar')
    expect(a).toContain("v_k := 'inv-regla:' || p_local || '|' || v_prov || '|' || v_llave;")
    const llaveA = a.indexOf('pg_advisory_xact_lock(hashtextextended(v_k, 208))')
    const syncA = a.indexOf("hashtextextended('inv-sync:' || p_local, 208)")
    const filasA = a.indexOf('order by x.id for share')
    expect(llaveA).toBeGreaterThan(0)
    expect(syncA).toBeGreaterThan(llaveA)
    expect(filasA).toBeGreaterThan(syncA)
    expect(filasA).toBeLessThan(a.indexOf('insert into public.inv_linea_producto'))
    const d = cuerpo('inv_lote_deshacer')
    const regla = d.indexOf("'inv-regla:' || g.location_id")
    const sync = d.indexOf("hashtextextended('inv-sync:'")
    const fila = d.indexOf('for update')
    expect(regla).toBeGreaterThan(0)
    expect(sync).toBeGreaterThan(regla)
    expect(fila).toBeGreaterThan(sync)
  })
  it('la guarda mide las dos inv_producto_crear (6 y 9 argumentos), reasignar y el resolver; sincronizar, solo por su candado', () => {
    for (const h of ['35ffa74ae1e20e8d415d2586e39fe8c1', '1f4730478c63670d7fa1d198bd76d255',
                     '7ccee39ebe3bf25e84ee75a9ce52d8d8', '86053293231e9e7440d7ebf311ed4565']) expect(sql, h).toContain(`'${h}'`)
    // la 226 (#459) reemplaza inv_compras_sincronizar: su md5 no se exige (orden 225 → 226 → 228 → 229)
    expect(sql).not.toContain('529f1a3083fe8b1e85f24e8eb576bb4b')
    expect(sql).toContain("position('hashtextextended(''inv-sync:''' in p.prosrc) > 0")
  })
  it('roles: editar owner y contador; el manager deshace solo sus lotes', () => {
    expect(cuerpo('inv_producto_editar')).toContain("v_rol not in ('owner', 'contador')")
    expect(cuerpo('inv_lote_deshacer')).toContain("if v_rol not in ('owner', 'contador') and g.por is distinct from v_uid then")
  })
  it('la vuelta atrás no borra las decisiones de las personas (§3.3 regla 2)', () => {
    expect(rollback).not.toMatch(/drop\s+table/i)
    expect(rollback).not.toMatch(/drop\s+column/i)
    for (const fn of ['inv_lote_deshacer', 'inv_lote_aceptar', '_inv_freno_baja_articulo', 'inv_producto_editar'])
      expect(rollback, fn).toContain(`drop function public.${fn}(`)
  })
})
