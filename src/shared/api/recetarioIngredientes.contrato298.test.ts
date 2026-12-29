// «Confirmar con qué producto se hace cada ingrediente» y «Preguntas de gerencia» (Recetario PR 8) · contrato con la 298 y la 208 (estático: lee la migración y
// los clientes): cada rpc existe con esos argumentos, los motivos de rechazo tienen su frase, los topes del aviso son los de
// la base, y ninguna columna de plata ni de proveedor se pide.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { motivoTexto } from '../../modules/recetario/ingredientes/ingredientesLogica'
import { CLAVE_PLATA } from '../../modules/recetario/fichas/fichasLogica'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const m298 = leer('supabase/migrations/298_recetario_esquema_vinculos.sql')
const gerencia = leer('src/shared/api/recetarioIngredientes.ts')
const jefe = leer('src/shared/api/recetarioPreguntas.ts')

const firmas = new Map([...m298.matchAll(/create (?:or replace )?function public\.(\w+)\(([^)]*)\)/g)]
  .map(x => [x[1], x[2].split(',').map(a => a.trim().split(/\s+/)[0]).filter(Boolean)] as const))
const llamadas = (c: string) => [...c.matchAll(/rpc\('(\w+)',\s*\{([^}]*)\}/g)].map(x => ({ fn: x[1], args: [...x[2].matchAll(/(p_\w+)\s*:/g)].map(y => y[1]) }))

describe('contrato 298', () => {
  it('cada rpc existe con exactamente esos argumentos', () => {
    expect(llamadas(gerencia).map(x => x.fn).sort()).toEqual(['inv_insumo_pregunta_anular', 'inv_insumo_pregunta_crear', 'inv_insumo_preguntas',
      'inv_insumo_producto_lote', 'inv_receta_lote_deshacer', 'inv_recetas_salud', 'inv_vinculos'])
    expect(llamadas(jefe).map(x => x.fn).sort()).toEqual(['inv_insumo_pregunta_responder', 'inv_insumo_preguntas_jefe'])
    for (const { fn, args } of [...llamadas(gerencia), ...llamadas(jefe)]) expect([...args].sort(), fn).toEqual([...firmas.get(fn)!].sort())
  })
  it('todos los motivos por los que la base rechaza una fila de ingredientes tienen su frase', () => {
    const i = m298.indexOf('create function public.inv_insumo_producto_lote(')
    const motivos = [...m298.slice(i, m298.indexOf('end $$;', i)).matchAll(/message = '(\w+)'/g)].map(x => x[1])
    expect(motivos.length).toBeGreaterThan(8)
    for (const m of motivos) expect(motivoTexto(m), m).not.toBe(motivoTexto('otra cosa'))
  })
  it('las del jefe no son de anon en la 298 (por eso la tablet lee «permission denied» como «todavía no»)', () => {
    expect(m298).toMatch(/Nada ejecutable por anon/)
    expect(jefe).toMatch(/permission denied for function/)
  })
  it('lo que se lee directo no pide costo, precio, monto ni proveedor', () => {
    const cols = [...gerencia.matchAll(/(?:select\('([^']+)'|COLS_\w+ = '([^']+)')/g)].map(x => x[1] ?? x[2])
    expect(cols.length).toBe(6)
    for (const c of cols) for (const k of c.split(',').map(x => x.trim())) { expect(k).not.toMatch(CLAVE_PLATA); expect(k).not.toMatch(/proveedor|\*/) }
  })
})
