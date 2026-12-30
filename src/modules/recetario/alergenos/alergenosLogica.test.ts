import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ALERGENOS, ANOTAR, CONSULTAR, PUEDE_FALTAR, parsearDelJefe, filtrarItems, parsearAlergenos, renglones } from './alergenosLogica'

const item = (id: string, mas: object = {}) => ({ tipo: 'ficha', id, nombre: `Plato ${id}`, publicada: true, recetas: null, lleva: null, nombran: null, sumados: null, huella: 'h', ...mas })
// Afirmar que algo no tiene alérgenos: decisión del dueño del 23-dic, no existe en la app ni en lo que se le dice al personal.
const AFIRMA = [
  /(\bsin|\bno (tiene|tienen|lleva|llevan|contiene|contienen)|\blibres? de|\bning[uú]n[oa]?s?( de los)?)\s+(((ning[uú]n|los|otros|14|más)\s+)*)al[eé]rgeno/i,
  /al[eé]rgenos?\s*[:=(«"']*\s*(ninguno|no tiene|no lleva|no contiene|cero\b)/i,
  /ninguno de los 14|allergen[- ]free/i,
]
// Se mira solo en archivos que hablan de alérgenos: «no tiene ninguno» se dice de muchas cosas.
const afirma = (t: string) => /al[eé]rgen|allergen|ninguno/i.test(t) && (AFIRMA.some(r => r.test(t)) || /(no tiene|no lleva|declarar:?) ninguno/i.test(t))

describe('alérgenos · nunca se afirma que algo no tiene', () => {
  it('siempre va el aviso; sin nada conocido (null o lista vacía) dice que no hay nada cargado', () => {
    for (const x of [null, undefined, { lleva: null, nombran: null }, { lleva: null, nombran: ['mani'] }]) expect(renglones(x).at(-1)).toBe(CONSULTAR)
    // con algo conocido, la lista nunca queda sola: siempre dice que puede faltar alguno y manda a cocina
    for (const x of [{ lleva: ['soja'], nombran: null }, { lleva: ['soja'], nombran: ['mani'] }]) for (const pie of [undefined, ANOTAR]) {
      expect(renglones(x, pie).at(-1)).toMatch(/^Puede faltar alguno: .*cocina\.$/)
    }
    expect(renglones({ lleva: ['soja', 'gluten'], nombran: ['sesamo'] })).toEqual(['Lleva: gluten, soja.', 'Los textos nombran: sésamo.', PUEDE_FALTAR])
    const vacio = parsearAlergenos({ items: [item('a', { lleva: [], nombran: [] })] })!.items[0]
    expect(renglones(vacio)).toEqual(['Todavía no hay alérgenos cargados.', CONSULTAR])
  })
  it('cargando o sin leer: solo «consultar con cocina», nunca «todavía no hay»; en la tablet también', () => {
    expect(renglones(null)).toEqual([CONSULTAR])
    expect(renglones(undefined, ANOTAR)).toEqual([CONSULTAR])
    expect(renglones({ lleva: ['soja'], nombran: null }, ANOTAR)).toEqual(['Lleva: soja.', ANOTAR])
    const m = parsearDelJefe([{ id: 'a', lleva: ['soja'], nombran: null }, { id: 'b', lleva: 'mal', nombran: null }])
    expect([m.get('a'), m.get('b')]).toEqual([{ lleva: ['soja'], nombran: null }, undefined])
  })
  it('lo que no se entiende no se lee a medias', () => {
    for (const mala of [null, {}, { items: [item('a', { lleva: 'soja' })] }, { items: [item('a', { huella: null })] }, { items: [item('a', { nombran: undefined })] }]) expect(parsearAlergenos(mala)).toBeNull()
  })
  it('lo sumado a mano viene con su fila; filtra por tipo y sin acentos', () => {
    const d = parsearAlergenos({ puede_sumar: true, items: [item('a', { nombre: 'Ají', sumados: [{ id: 7, alergeno: 'mani' }] }), item('b'), item('c', { tipo: 'ingrediente' })] })!
    expect(d.items[0].sumados).toEqual([{ id: 7, alergeno: 'mani' }])
    expect(filtrarItems(d, 'ficha', '').map(x => x.id)).toEqual(['a', 'b'])
    expect(filtrarItems(d, 'ficha', 'AJI').map(x => x.id)).toEqual(['a'])
    expect(filtrarItems(d, 'ingrediente', '').map(x => x.id)).toEqual(['c'])
  })
  it('la lista es la misma que la de la base (246)', () => {
    const sql = readFileSync('supabase/migrations/246_recetario_esquema.sql', 'utf8')
    const base = [...sql.match(/select p is null or p <@ array\[([^\]]+)\]/)![1].matchAll(/'(\w+)'/g)].map(m => m[1])
    expect(ALERGENOS.map(a => a[0] as string).sort()).toEqual(base.sort())
  })
  it('la búsqueda reconoce lo que no puede volver', () => {
    for (const t of ['no tiene alérgenos', 'Sin alérgenos', 'libre de alérgenos', 'No contiene ningún alérgeno', 'Alérgenos: ninguno', 'No tiene ninguno', 'ninguno de los 14 alérgenos', 'allergen-free']) expect(afirma(t), t).toBe(true)
    for (const t of ['Todavía no hay alérgenos cargados.', ANOTAR, CONSULTAR, PUEDE_FALTAR, 'Alérgenos: por confirmar']) expect(afirma(t), t).toBe(false)
  })
  it('recorre el repo: ningún texto de la app, la base (desde la 311) ni las guías lo afirma', () => {
    const archivos = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z', 'src', 'club-web', 'supabase', 'docs/sop-app', 'docs/pases', 'index.html', 'public'], { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0')
      .filter(f => /\.(tsx?|jsx?|mjs|sql|md|html|css|json)$/.test(f) && !/\.test\.tsx?$/.test(f) && existsSync(f))
      .filter(f => { const m = f.match(/supabase\/migrations\/(\d+)/); return !m || Number(m[1]) >= 311 })   // las de antes ya están en el ledger
    expect(archivos.length).toBeGreaterThan(300)
    const malas = archivos.flatMap(f => {
      const t = readFileSync(f, 'utf8'), habla = /al[eé]rgen/i.test(t)
      return habla ? t.split('\n').flatMap((l, i) => (afirma(l) ? [`${f}:${i + 1}: ${l.trim().slice(0, 120)}`] : [])) : []
    })
    expect(malas).toEqual([])
  })
})
