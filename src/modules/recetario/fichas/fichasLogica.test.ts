// Recetario → «Fichas» (PR 1): la vista arma estado, líneas y lo que no entró desde la 246 y la 248. Todo ficticio.
// Prueba que muerde (spec §5): sacar la unión con la ficha de origen → una ficha con líneas afuera se ve «entraron
// todas» → cae «una ficha con líneas afuera…» y «los conteos de §1.3».
import { describe, expect, it } from 'vitest'
import {
  armarFichas, buscar, clavesDePlata, contar, estadoTexto, filtrar, lineasAfuera,
  type Entrada, type FichaVista, type ImportacionFila, type LineaFila, type RecetaFila, type VersionFila,
} from './fichasLogica'

const receta = (id: string, o: Partial<RecetaFila> = {}): RecetaFila =>
  ({ id, nombre: `Plato ${id}`, area: 'cocina', tipo: 'plato', activa: true, id_origen: `drive-${id}`, categoria: null, ...o })
const version = (id: string, receta_id: string, o: Partial<VersionFila> = {}): VersionFila => ({
  id, receta_id, location_id: null, numero: null, estado: 'borrador', vigente_desde: null, rinde_cantidad: 1,
  rinde_unidad: 'porcion', porcion_texto: null, pasos: [], actualizado_en: '2026-12-11T12:00:00Z', ...o,
})
const linea = (version_id: string, orden: number, o: Partial<LineaFila> = {}): LineaFila =>
  ({ version_id, orden, insumo_id: 'ins-1', subreceta_id: null, cantidad: 120, unidad: 'g', nota: null, ...o })
const imp = (receta_id: string, lineas: { orden: number; valida: boolean; texto?: string }[], o: Partial<ImportacionFila> = {}): ImportacionFila => ({
  receta_id, referida: false, estado: 'por_completar', resultado: 'creada', corrida_id: 7, actualizado_en: '2026-12-11T12:00:00Z',
  version_id: `v-${receta_id}`, carpeta: 'incompletas', estado_fuente: 'Incompleta',
  lineas_origen: lineas.map(l => ({ orden: l.orden, texto: l.texto ?? `línea ${l.orden}`, insumo: null, sub: null, cantidad: 2, unidad: null, valida: l.valida, fuente: 'ficha' })),
  dudas: lineas.filter(l => !l.valida).map(l => ({ tipo: 'unidad_desconocida', linea: l.orden, detalle: 'unidad vacía' })),
  ...o,
})

/** Plato A: 4 líneas en la ficha de origen, 2 entraron al borrador y 2 quedaron afuera. */
const conAfuera = (importacion: ImportacionFila[] | null): Entrada => ({
  recetas: [receta('a')],
  versiones: [version('v-a', 'a')],
  lineas: [linea('v-a', 0), linea('v-a', 2)],
  insumos: [{ id: 'ins-1', nombre: 'Ingrediente uno', unidad_base: 'g' }],
  importacion,
})

describe('una ficha con líneas afuera', () => {
  const origen = imp('a', [{ orden: 0, valida: true }, { orden: 1, valida: false, texto: '2 cdas colmadas' }, { orden: 2, valida: true }, { orden: 3, valida: false }])

  it('dueño o contador (lee la 248): muestra las 2 que no entraron, con el texto de la ficha y el motivo', () => {
    const [f] = armarFichas(conAfuera([origen]))
    expect(f.lineas).toHaveLength(2)
    expect(f.afuera?.map(a => a.orden)).toEqual([1, 3])
    expect(f.afuera?.[0]).toMatchObject({ texto: '2 cdas colmadas', motivo: 'Unidad que no se reconoce' })
    expect(estadoTexto(f)).toBe('Borrador · faltan 2 líneas')
    expect(estadoTexto(f)).not.toMatch(/entraron todas/)
  })

  it('manager (no lee la 248): no se sabe, nunca «entraron todas»', () => {
    const [f] = armarFichas(conAfuera(null))
    expect(f.afuera).toBeNull()
    expect(estadoTexto(f)).toBe('Borrador')
    expect(contar([f]).lineasAfuera).toBeNull()
  })

  it('una línea que la base rechazó («base: …») aunque el lector la diera por válida, tampoco entró', () => {
    const o = imp('a', [{ orden: 0, valida: true }], { dudas: [{ tipo: 'insumo_fuera_glosario', linea: 0, detalle: 'base: insumo fuera del glosario' }] })
    expect(lineasAfuera(o).map(a => a.motivo)).toEqual(['Ingrediente que no está en el glosario'])
  })

  it('una duda del lector sobre una línea que SÍ entró (preparación sin ficha) no la cuenta como afuera', () => {
    const o = imp('a', [{ orden: 0, valida: true }], { dudas: [{ tipo: 'subreceta_sin_ficha', linea: 0, detalle: 'sub-receta sin ficha' }] })
    expect(lineasAfuera(o)).toEqual([])
  })
})

describe('estados', () => {
  it('sin versión → «Sin escribir»; publicada → versión vigente, aunque haya un borrador nuevo', () => {
    const fs = armarFichas({
      recetas: [receta('p', { tipo: 'preparacion', id_origen: 'ref:cocina:p' }), receta('b')],
      versiones: [version('v-b1', 'b', { estado: 'publicada', numero: 1, vigente_desde: '2026-12-12T12:00:00Z' }), version('v-b2', 'b')],
      lineas: [linea('v-b1', 0), linea('v-b2', 0), linea('v-b2', 1)],
      insumos: [], importacion: [],
    })
    const p = fs.find(f => f.id === 'p')!
    const b = fs.find(f => f.id === 'b')!
    expect(estadoTexto(p)).toBe('Sin escribir')
    expect(p.origen.tipo).toBe('referida')
    expect(estadoTexto(b)).toBe('Publicada · versión 1')
    expect(b.lineas).toHaveLength(1)
  })

  it('una línea que lleva una preparación sin escribir lo marca; la variante de un local no se muestra como base', () => {
    const fs = armarFichas({
      recetas: [receta('a'), receta('p', { tipo: 'preparacion', nombre: 'Preparación P' })],
      versiones: [version('v-a', 'a'), version('v-loc', 'p', { location_id: 'local-a' })],
      lineas: [linea('v-a', 0, { insumo_id: null, subreceta_id: 'p', cantidad: 40 })],
      insumos: [], importacion: [],
    })
    const a = fs.find(f => f.id === 'a')!
    expect(a.lineas[0]).toMatchObject({ nombre: 'Preparación P', esPreparacion: true, preparacionSinEscribir: true })
    expect(fs.find(f => f.id === 'p')!.estado).toBe('sin_escribir')
  })

  it('de las varias versiones borrador, se muestra la del importador', () => {
    const [f] = armarFichas({
      recetas: [receta('a')],
      versiones: [version('v-a', 'a', { actualizado_en: '2026-12-11T12:00:00Z' }), version('v-otro', 'a', { actualizado_en: '2026-12-15T12:00:00Z' })],
      lineas: [linea('v-a', 0), linea('v-otro', 0), linea('v-otro', 1)],
      insumos: [], importacion: [imp('a', [{ orden: 0, valida: true }])],
    })
    expect(f.lineas).toHaveLength(1)
  })
})

/**
 * Los conteos de §1.3 (prod, 19-dic): 145 recetas · 101 con borrador · 44 preparaciones sin escribir · 0 publicadas ·
 * 104 líneas que no entraron, en 52 fichas. Se arma un recetario ficticio con esa misma forma.
 */
function recetarioComoProd(conOrigen: boolean): Entrada {
  const recetas: RecetaFila[] = []; const versiones: VersionFila[] = []; const lineas: LineaFila[] = []; const importacion: ImportacionFila[] = []
  for (let i = 0; i < 101; i += 1) {
    const id = `f${i}`
    recetas.push(receta(id, { tipo: i < 76 ? 'plato' : 'preparacion' }))
    versiones.push(version(`v-${id}`, id))
    // 52 fichas con 2 líneas afuera (104); las otras 49, con todas adentro
    const afuera = i < 52 ? 2 : 0
    const origen = Array.from({ length: 4 + afuera }, (_, k) => ({ orden: k, valida: k < 4 }))
    origen.slice(0, 4).forEach(l => lineas.push(linea(`v-${id}`, l.orden)))
    importacion.push(imp(id, origen))
  }
  for (let i = 0; i < 44; i += 1) {
    const id = `p${i}`
    recetas.push(receta(id, { tipo: 'preparacion', id_origen: `ref:cocina:${i}` }))
    importacion.push(imp(id, [], { referida: true, version_id: null }))
  }
  return { recetas, versiones, lineas, insumos: [{ id: 'ins-1', nombre: 'Ingrediente uno', unidad_base: 'g' }], importacion: conOrigen ? importacion : null }
}

describe('los conteos de la pantalla son los de §1.3', () => {
  it('145 · 101 · 44 · 0 publicadas · 104 líneas en 52 fichas', () => {
    const c = contar(armarFichas(recetarioComoProd(true)))
    expect(c).toEqual({ total: 145, platos: 76, preparaciones: 69, conBorrador: 101, publicadas: 0, sinEscribir: 44, lineasAfuera: 104, fichasConLineasAfuera: 52 })
  })
  it('el manager ve los mismos conteos, sin el de líneas afuera', () => {
    const c = contar(armarFichas(recetarioComoProd(false)))
    expect([c.total, c.conBorrador, c.sinEscribir, c.lineasAfuera]).toEqual([145, 101, 44, null])
  })
  it('filtros: borrador 101, sin escribir 44, con líneas afuera 52; por área y por nombre sin acentos', () => {
    const fs = armarFichas(recetarioComoProd(true))
    expect(filtrar(fs, 'borrador', 'todas', '')).toHaveLength(101)
    expect(filtrar(fs, 'sin_escribir', 'todas', '')).toHaveLength(44)
    expect(filtrar(fs, 'con_afuera', 'todas', '')).toHaveLength(52)
    expect(filtrar(fs, 'todas', 'barra', '')).toHaveLength(0)
    expect(filtrar(armarFichas({ ...conAfuera([]), recetas: [receta('a', { nombre: 'Salsa Cítrica' })] }), 'todas', 'todas', 'citri')).toHaveLength(1)
  })
})

describe('sin plata', () => {
  it('clavesDePlata encuentra claves de plata anidadas y no marca las de la receta', () => {
    expect(clavesDePlata(recetarioComoProd(true))).toEqual([])
    expect(clavesDePlata({ a: [{ b: { costo_unidad: 1 } }], precio: 2 })).toEqual(['.a[0].b.costo_unidad', '.precio'])
  })
  it('lo que arma la vista no trae ninguna clave de plata', () => {
    expect(clavesDePlata(armarFichas(recetarioComoProd(true)))).toEqual([])
  })
})

describe('buscar por ingrediente (en lugar de la lista de alérgenos por ingrediente)', () => {
  const l = (refId: string, nombre: string, esPreparacion = false) => ({ refId, nombre, esPreparacion })
  const f = (id: string, nombre: string, lineas: object[], afuera: string[] | null = []) => ({ id, nombre, area: 'cocina', estado: 'borrador', lineas, afuera: afuera?.map(texto => ({ texto })) ?? null }) as unknown as FichaVista
  const TODAS = [
    f('a', 'Plato A', [l('i1', 'Ajonjolí')]), f('b', 'Plato B', [l('i2', 'Arroz'), l('s', 'Salsa S', true)]), f('s', 'Salsa S', [l('t', 'Base T', true)]),
    f('t', 'Base T', [l('i1', 'Ajonjolí'), l('s', 'Salsa S', true)]), f('c', 'Plato C', [l('i2', 'Arroz')], ['ajonjolí tostado']), f('d', 'Aderezo de ajonjolí', []), f('e', 'Plato E', [l('i2', 'Arroz')], null),
  ]
  it('directo, adentro de una preparación a cualquier nivel, en lo que no entró y por el nombre; sin acentos y sin colgarse en un círculo', () => {
    expect([...buscar(TODAS, ' AJONJOLI ')]).toEqual([
      ['a', 'Lleva «Ajonjolí»'], ['b', 'Lleva «Ajonjolí», en «Base T», en «Salsa S»'], ['s', 'Lleva «Ajonjolí», en «Base T»'], ['t', 'Lleva «Ajonjolí»'],
      ['c', 'Lleva «ajonjolí tostado», que no entró al borrador'], ['d', null],
    ])
    expect(buscar(TODAS, 'nada').size).toBe(0)
  })
  it('el filtro usa la misma búsqueda', () => {
    expect(filtrar(TODAS, 'todas', 'todas', 'ajonjoli').map(x => x.id)).toEqual(['a', 'b', 's', 't', 'c', 'd']); expect(filtrar(TODAS, 'todas', 'todas', '')).toHaveLength(7)
  })
})
