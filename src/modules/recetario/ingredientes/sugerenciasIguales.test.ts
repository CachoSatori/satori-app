// Las sugerencias dan lo mismo que calculando cada par desde cero (como antes), con nombres inventados y el tamaño de un catálogo real,
// y cada nombre se normaliza una sola vez aunque la lista se arme de nuevo.
import { expect, it, vi } from 'vitest'

const N = vi.hoisted(() => ({ palabras: 0, normalizar: 0 }))
vi.mock('../../../shared/fe/sugerencias', async orig => {
  const m = await orig<typeof import('../../../shared/fe/sugerencias')>()
  return { ...m, palabras: (s: string | null) => { N.palabras++; return m.palabras(s) }, normalizar: (s: string | null | undefined) => { N.normalizar++; return m.normalizar(s) } }
})
import { armarFilas, UMBRAL_PARECIDO, type Ingrediente, type Producto } from './ingredientesLogica'
const { normalizar, similitud } = await vi.importActual<typeof import('../../../shared/fe/sugerencias')>('../../../shared/fe/sugerencias')

const COSA = ['Hoja', 'Hojas', 'Salsa', 'Queso', 'Harina', 'Té', 'Limón', 'Limones', 'Aceite', 'Vinagre', 'Pasta', 'Fruta'], DE = ['de', 'del', 'con', ''], QUE = ['uno', 'dos', 'azúl', 'azul', 'rojo', 'fino', 'finos', 'claro', 'nueve', 'verde', 'gris'], FIN = ['', ' 750 ml', ' 1kg', ' FINA', ' [AB12]', ' x 24']
const nombre = (n: number) => `${COSA[n % 12]} ${DE[n % 4]} ${QUE[(n * 7) % 11]}${FIN[(n * 5) % 6]}${n % 3 ? '' : ` ${QUE[(n * 3) % 11]}`}`.replace(/  +/g, n % 2 ? ' ' : '  ')
const INGS = Array.from({ length: 228 }, (_, n): Ingrediente => ({ id: `i${n}`, nombre: n < 10 ? `Ítem${n}  especial${n}` : nombre(n * 13 + 1), base: n % 5 ? 'g' : 'ml', fichas: 1, areas: ['cocina'], frena: null, ejemplo: null }))
const PRODS = new Map(Array.from({ length: 440 }, (_, n): Producto => ({ id: `p${n}`, nombre: n < 5 ? `item${n} ESPECIAL${n}` : n < 10 ? `Ítem${n} especial${n} grande${n}` : nombre(n * 11 + 3), unidad: 'g', base: n % 4 ? 'g' : 'ml', contenido: n % 9 ? 1 : null, compras: n % 6 })).map(p => [p.id, p]))

/** Como estaba antes de guardar los nombres ya normalizados (2a81ddc6). */
function antes(ing: Ingrediente) {
  const parecidos = [...PRODS.values()].map(p => ({ p, s: similitud(ing.nombre, p.nombre) })).filter(x => x.s >= UMBRAL_PARECIDO || normalizar(x.p.nombre) === normalizar(ing.nombre))
    .sort((a, b) => b.s - a.s || (b.p.compras ?? 0) - (a.p.compras ?? 0) || a.p.nombre.localeCompare(b.p.nombre, 'es')).map(x => x.p)
  const iguales = parecidos.filter(p => normalizar(p.nombre) === normalizar(ing.nombre))
  const unico = iguales.length === 1 ? iguales[0] : iguales.length === 0 && parecidos.length === 1 ? parecidos[0] : null
  if (!unico) return parecidos.length === 0 ? ['sin', [], []] : ['varios', parecidos.slice(0, 6).map(p => p.id), []]
  return [unico.base !== ing.base || unico.contenido === null ? 'dato' : iguales.length === 1 ? 'mismo' : 'parece', [unico.id], [unico.id]]
}

it('mismo grupo, mismos candidatos en el mismo orden y misma propuesta para los 228 contra 440', () => {
  const v = { local: 'L', hoy: '2026-12-28', ingredientes: [], lotes: [] }
  const f = armarFilas(INGS, PRODS, v, [])
  expect(f.map(x => [x.seccion, x.candidatos, x.propuesta?.productos.map(p => p.id) ?? []])).toEqual(INGS.map(antes))
  for (const s of ['mismo', 'parece', 'varios', 'dato', 'sin']) expect(f.some(x => x.seccion === s), s).toBe(true)
  const nombres = new Set([...INGS, ...PRODS.values()].map(x => x.nombre)).size
  armarFilas(INGS, PRODS, v, [])
  expect([N.palabras, N.normalizar]).toEqual([nombres, nombres])
})
