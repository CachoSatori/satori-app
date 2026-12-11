// Inventario C2 · contrato con la mig 244 (estático: lee la migración y el cliente).
//   · cada rpc del cliente existe en la 244 con exactamente esos argumentos (nombre y cantidad);
//   · el aparato sin sesión usa SOLO las cuatro funciones abiertas a anon;
//   · ninguna lectura directa pide costo, stock ni proveedor;
//   · el catálogo de la 244 no devuelve stock, costo ni proveedor (segunda llave: el parser de la pantalla).
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/244_inv_conteo_esquema.sql')
const cliente = leer('src/shared/api/invConteo.ts')
const aparato = leer('src/modules/inventario/conteo/ConteoAparato.tsx')

/** Argumentos de cada función pública de la 244 (create function public.<nombre>(p_a tipo, …)). */
function firmas(): Map<string, string[]> {
  const m = new Map<string, string[]>()
  for (const x of sql.matchAll(/create function public\.(\w+)\(([^)]*)\)/g)) {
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
  it('cada rpc del cliente existe en la 244 con esos argumentos', () => {
    const f = firmas()
    const ll = llamadas()
    expect(ll.length).toBeGreaterThanOrEqual(16)
    for (const { fn, args } of ll) {
      expect(f.has(fn), fn).toBe(true)
      expect(args, fn).toEqual(f.get(fn))
    }
  })

  it('el aparato sin sesión llama solo a las cuatro funciones de anon', () => {
    const i = sql.indexOf('el aparato sin sesión: SOLO estas cuatro')
    const bloque = sql.slice(i, sql.indexOf('end $acl244$', i))
    expect(bloque).toContain('to anon, authenticated')
    const anon = [...bloque.matchAll(/'public\.(\w+)\(/g)].map(x => x[1])
    expect(anon).toHaveLength(4)
    const deAnon = new Set(['inv_aparato_activar', 'inv_aparato_catalogo', 'inv_aparato_vez_pasada', 'inv_aparato_enviar'])
    for (const n of deAnon) expect(anon).toContain(n)
    const usadas = [...aparato.matchAll(/\b(aparato\w+)\(/g)].map(x => x[1])
    expect(new Set(usadas)).toEqual(new Set(['aparatoCatalogo', 'aparatoVezPasada', 'aparatoEnviar', 'aparatoActivar']))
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
})
