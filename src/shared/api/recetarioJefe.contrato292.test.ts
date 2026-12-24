// Recetario PR 4 · contrato con la mig 292 (estático: lee la migración, el cliente y el parser).
//   · cada rpc del cliente existe en la 292 con exactamente esos argumentos (en ese orden);
//   · lo que manda la base al aparato (`recetario_jefe_fichas`) no tiene ninguna clave de plata, y el parser de la
//     pantalla lee solo claves que la base manda (lista blanca: si alguien agrega «costo» de un lado, cae);
//   · `recetario_propuestas` manda el nombre del aparato (de ahí sale «desde la tablet», G-037 #437).
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/292_recetario_revisar_publicar.sql')
const todo312 = leer('supabase/migrations/312_recetario_plato_en_plato.sql')
const sql312 = todo312.slice(todo312.indexOf('-- ── 4. '), todo312.indexOf('-- ── 5. '))   // la revisión del jefe: suma claves a las mismas respuestas
const cliente = leer('src/shared/api/recetarioJefe.ts')
const parser = leer('src/modules/recetario/jefe/jefeLogica.ts')

function firmas(): Map<string, string[]> {
  const m = new Map<string, string[]>()
  for (const x of sql.matchAll(/create (?:or replace )?function public\.(\w+)\(([^)]*)\)/g)) {
    m.set(x[1], x[2].split(',').map(a => a.trim().split(/\s+/)[0]).filter(Boolean))
  }
  return m
}
function cuerpo(fn: string): string {
  const i = sql.indexOf(`create function public.${fn}(`)
  expect(i, fn).toBeGreaterThan(-1)
  return sql.slice(i, sql.indexOf('end $$;', i))
}
/** Claves de los jsonb_build_object de un cuerpo: 'clave', valor. */
const claves = (c: string) => new Set([...c.matchAll(/'([a-z_]+)',\s/g)].map(x => x[1]))
const PLATA = /costo|precio|monto|proveedor|stock|colon|margen|cost|price|unit_cost/i

describe('contrato 292 — pantalla del jefe', () => {
  it('cada rpc del cliente existe en la 292 con esos argumentos y en ese orden', () => {
    const f = firmas()
    const ll = [...cliente.matchAll(/rpc\('(\w+)',\s*\{([^}]*)\}/g)].map(x => ({ fn: x[1], args: [...x[2].matchAll(/(p_\w+)\s*:/g)].map(y => y[1]) }))
    expect(ll.map(x => x.fn).sort()).toEqual(['recetario_jefe_enviar', 'recetario_jefe_fichas', 'recetario_jefe_guardar', 'recetario_propuestas'])
    for (const { fn, args } of ll) expect(args, fn).toEqual(f.get(fn))
  })

  it('lo que manda la base al aparato no trae ninguna clave de plata', () => {
    for (const fn of ['recetario_jefe_fichas', '_recetario_lineas_json', '_recetario_contenido_json']) {
      for (const k of claves(cuerpo(fn))) expect(k, `${fn}: ${k}`).not.toMatch(PLATA)
    }
    for (const k of claves(sql312)) expect(k, `312: ${k}`).not.toMatch(PLATA)
  })

  it('el parser de la tablet lee solo claves que la base manda (lista blanca) y ninguna de plata', () => {
    const base = new Set([...claves(cuerpo('recetario_jefe_fichas')), ...claves(cuerpo('_recetario_lineas_json')), ...claves(cuerpo('_recetario_contenido_json')), ...claves(sql312)])
    const ini = parser.indexOf('function lineaServidor')
    const fin = parser.indexOf('// ── Unidades')
    const leidas = new Set([...parser.slice(ini, fin).matchAll(/(?:\b[a-zA-Z]+|\))\.([a-z]+(?:_[a-z]+)+|[a-z]+)\b(?=[,)\s?!}])/g)].map(x => x[1])
      .filter(k => /^[a-z_]+$/.test(k) && !['length', 'map', 'filter', 'trim', 'includes', 'id', 'ok'].includes(k)))
    for (const k of leidas) {
      expect(k, k).not.toMatch(PLATA)
      if (k.includes('_')) expect(base.has(k), `el parser lee «${k}», que la 292 no manda`).toBe(true)
    }
  })

  it('gerencia recibe el nombre del aparato: de ahí sale «desde la tablet»', () => {
    expect(cuerpo('recetario_propuestas')).toMatch(/'aparato', \(select d\.nombre from public\.inv_dispositivos d where d\.id = q\.aparato_id\)/)
    expect(cliente).toMatch(/aparato: t\(p\.aparato\)/)
  })
})
