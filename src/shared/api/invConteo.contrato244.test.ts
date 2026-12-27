// Inventario C2 · contrato con las mig 244, 247, 251, 254, 256 y 265 (estático: lee las migraciones y el cliente).
//   · cada rpc del cliente existe en la 244 o la 247 con exactamente esos argumentos (nombre y cantidad);
//   · el aparato sin sesión usa SOLO las cuatro funciones abiertas a anon;
//   · ninguna lectura directa pide costo, stock ni proveedor;
//   · el catálogo de la 244 no devuelve stock, costo ni proveedor (segunda llave: el parser de la pantalla).
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/244_inv_conteo_esquema.sql')
const sql247 = leer('supabase/migrations/247_inv_conteo_v2.sql')
const sql251 = leer('supabase/migrations/251_inv_ubicar_productos.sql')
const sql254 = leer('supabase/migrations/254_inv_conteo_permisos_reconteo.sql')
const sql256 = leer('supabase/migrations/256_inv_conteo_menores_254.sql')
const sql265 = leer('supabase/migrations/265_inv_conteo_agregar_aparato.sql')
const sql307 = leer('supabase/migrations/307_conteo_cierre_jefe.sql')
const sql314 = leer('supabase/migrations/314_conteo_dudas.sql')
const sql316 = leer('supabase/migrations/316_merma_anotar.sql')
const cliente = leer('src/shared/api/invConteo.ts')
const aparato = leer('src/modules/inventario/conteo/ConteoAparato.tsx')

/** Argumentos de cada función pública de la 244 y la 247 (create [or replace] function public.<nombre>(p_a tipo, …)). */
function firmas(): Map<string, string[]> {
  const m = new Map<string, string[]>()
  for (const x of (sql + '\n' + sql247 + '\n' + sql251 + '\n' + sql254 + '\n' + sql256 + '\n' + sql265).matchAll(/create (?:or replace )?function public\.(\w+)\(([^)]*)\)/g)) {
    m.set(x[1], x[2].split(',').map(a => a.trim().split(/\s+/)[0]).filter(Boolean))
  }
  return m
}
/** Llamadas rpc del cliente: nombre y claves del objeto de argumentos. */
function llamadas(): { fn: string; args: string[] }[] {
  const out: { fn: string; args: string[] }[] = []
  for (const x of cliente.matchAll(/(?:rpc|catalogoRpc|enviarRpc)\('(\w+)',\s*\{([^}]*)\}/g)) {
    out.push({ fn: x[1], args: [...x[2].matchAll(/(p_\w+)\s*:/g)].map(y => y[1]) })
  }
  return out
}

describe('contrato 244 — cliente del conteo', () => {
  it('cada rpc del cliente existe en la 244, 247, 251, 254, 256 o 265 con esos argumentos', () => {
    const f = firmas()
    const ll = llamadas()
    expect(ll.length).toBeGreaterThanOrEqual(18)
    for (const { fn, args } of ll) {
      expect(f.has(fn), fn).toBe(true)
      if (fn === 'inv_conteo_pedir_reconteo' && args.length === 3) continue      // 323: la firma con productos, en invReconteo.contrato323
      expect(args, fn).toEqual(f.get(fn))
    }
  })

  it('el aparato sin sesión llama solo a las funciones de anon (cuatro de la 244 + dos de la 265)', () => {
    const i = sql.indexOf('el aparato sin sesión: SOLO estas cuatro')
    const bloque = sql.slice(i, sql.indexOf('end $acl244$', i))
    expect(bloque).toContain('to anon, authenticated')
    const anon = [...bloque.matchAll(/'public\.(\w+)\(/g)].map(x => x[1])
    expect(anon).toHaveLength(4)
    const deAnon = new Set(['inv_aparato_activar', 'inv_aparato_catalogo', 'inv_aparato_vez_pasada', 'inv_aparato_enviar'])
    for (const n of deAnon) expect(anon).toContain(n)
    // 265: solo estas dos más, también con la credencial como llave
    const i265 = sql265.indexOf('do $permisos265$')
    const b265 = sql265.slice(i265, sql265.indexOf('end $permisos265$', i265))
    const anon265 = [...b265.slice(0, b265.indexOf('to anon, authenticated') + 30).matchAll(/'public\.(\w+)\(/g)].map(x => x[1])
    expect(anon265.sort()).toEqual(['inv_aparato_agregar', 'inv_aparato_productos'])
    const usadas = [...aparato.matchAll(/\b(aparato\w+)\(/g)].map(x => x[1])
    expect(new Set(usadas)).toEqual(new Set(['aparatoCatalogo', 'aparatoVezPasada', 'aparatoEnviar', 'aparatoActivar', 'aparatoProductos', 'aparatoAgregar',
      'aparatoCierreVer', 'aparatoCierreCerrar',     // 307: las dos con grant a anon (la credencial es la llave)
      'aparatoDudas', 'aparatoDudaResponder',        // 314: igual, y además solo el jefe vigente del área
      'aparatoMermaHoy', 'aparatoMermaAnotar', 'aparatoMermaAnular']))   // 316: la merma
    for (const f of ['inv_aparato_cierre_ver', 'inv_aparato_cierre_cerrar']) expect(sql307).toMatch(new RegExp(`grant execute on function public\\.${f}\\([^)]*\\) to anon, authenticated`))
    expect([...sql314.matchAll(/grant execute on function public\.(\w+)\([^)]*\) to anon/g)].map(x => x[1])).toEqual(['inv_aparato_dudas', 'inv_aparato_duda_responder'])
    expect([...sql316.matchAll(/grant execute on function public\.(\w+)\([^)]*\) to anon/g)].map(x => x[1])).toEqual(['inv_aparato_merma_hoy', 'inv_aparato_merma_anotar', 'inv_aparato_merma_anular'])
  })

  it('ninguna lectura directa pide costo, stock ni proveedor', () => {
    const selects = [...cliente.matchAll(/\.select\('([^']*)'\)/g)].map(x => x[1])
    expect(selects.length).toBeGreaterThan(0)
    for (const s of selects) expect(s).not.toMatch(/costo|stock|proveedor|cuenta_pl|precio/)
  })

  it('el catálogo de la 244 no devuelve stock, costo ni proveedor', () => {
    const i = sql.indexOf('create function public._inv_conteo_catalogo')
    const cuerpo = sql.slice(i, sql.indexOf('end $$;', i))
    expect(cuerpo).not.toMatch(/'(stock|costo\w*|proveedor\w*|precio\w*)'/)
  })

  it('247: el catálogo para contar ya no manda banda; el del jefe solo id, nombre, unidad, área y lugares', () => {
    const cuerpo = (nombre: string) => {
      const i = sql247.search(new RegExp(`create (or replace )?function public\\.${nombre}\\(`))
      return sql247.slice(i, sql247.indexOf('end $$;', i))
    }
    expect(cuerpo('_inv_conteo_catalogo')).not.toMatch(/banda|_inv_banda|'(stock|costo\w*|proveedor\w*|precio\w*)'/)
    const jefe = cuerpo('inv_lugar_catalogo')
    expect(jefe).not.toMatch(/costo|proveedor|stock|precio|cuenta_pl/)
    expect([...jefe.matchAll(/'(\w+)', (?:p|lg)\./g)].map(x => x[1]).sort()).toEqual(['area', 'area', 'id', 'id', 'nombre', 'nombre', 'unidad'])
    // nada nuevo para anon
    expect(sql247).not.toMatch(/to anon/)
  })
})
