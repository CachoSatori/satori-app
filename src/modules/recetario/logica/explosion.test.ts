// R1 recetas — explosión y costo de ficha. TODO ficticio: ids genéricos, cantidades y costos inventados.
import { describe, expect, it } from 'vitest'
import {
  costoFicha, explotarReceta, PROFUNDIDAD_MAX,
  type Catalogo, type CostoInsumo, type InsumoReceta, type LineaReceta, type RecetaLogica,
} from './explosion'

const ins = (id: string, unidad_base: InsumoReceta['unidad_base'], extra: Partial<InsumoReceta> = {}): InsumoReceta =>
  ({ id, unidad_base, ...extra })
const li = (insumo_id: string, cantidad: number | null, unidad: string): LineaReceta => ({ insumo_id, cantidad, unidad })
const sub = (subreceta_id: string, cantidad: number | null, unidad: string): LineaReceta => ({ subreceta_id, cantidad, unidad })
const rec = (id: string, rinde_cantidad: number, rinde_unidad: string, lineas: LineaReceta[], extra: Partial<RecetaLogica> = {}): RecetaLogica =>
  ({ id, rinde_cantidad, rinde_unidad, lineas, ...extra })

const insumos: Record<string, InsumoReceta> = Object.fromEntries([
  ins('ins-a', 'g'),
  ins('ins-b', 'ml'),
  ins('ins-c', 'ud'),
  ins('ins-d', 'g', { rendimiento: 0.5 }),
  ins('ins-e', 'g', { conversion: { ml: 0.8 } }),
  ins('ins-f', 'g'),                          // sin costo cargado
  ins('ins-g', 'g', { rendimiento: 0 }),
  ins('ins-h', 'g', { rendimiento: 1.5 }),
  ins('ins-i', 'g', { rendimiento: null }),   // null = sin dato = 1
  ins('ins-j', 'ml'),                         // costo estimado (promedio simple)
].map(i => [i.id, i]))

const costos: Record<string, CostoInsumo> = {
  'ins-a': { costo_base: 2 }, 'ins-b': { costo_base: 0.5 }, 'ins-c': { costo_base: 100 },
  'ins-d': { costo_base: 4 }, 'ins-e': { costo_base: 1 }, 'ins-g': { costo_base: 1 }, 'ins-h': { costo_base: 1 },
  'ins-i': { costo_base: 3 }, 'ins-j': { costo_base: 0.2, estimado: true },
}

const cadena = (pref: string, n: number): RecetaLogica[] =>
  Array.from({ length: n + 1 }, (_, k) => rec(`${pref}${k}`, 100, 'g',
    k < n ? [sub(`${pref}${k + 1}`, 50, 'g'), li('ins-a', 10, 'g')] : [li('ins-a', 100, 'g')]))

const recetas: Record<string, RecetaLogica> = Object.fromEntries([
  rec('plato-1', 1, 'porcion', [li('ins-a', 100, 'g'), li('ins-b', 1, 'oz'), li('ins-c', 2, 'ud')]),
  rec('prep-1', 500, 'g', [li('ins-a', 400, 'g'), li('ins-d', 50, 'g')]),
  rec('plato-2', 1, 'porcion', [sub('prep-1', 50, 'g'), li('ins-c', 1, 'ud')]),
  rec('plato-2-plano', 1, 'porcion', [li('ins-a', 40, 'g'), li('ins-d', 5, 'g'), li('ins-c', 1, 'ud')]),
  rec('prep-2', 1, 'l', [li('ins-b', 800, 'ml'), sub('prep-1', 200, 'g')]),
  rec('plato-3', 1, 'porcion', [sub('prep-2', 250, 'ml')]),
  rec('plato-3-plano', 1, 'porcion', [li('ins-b', 200, 'ml'), li('ins-a', 40, 'g'), li('ins-d', 5, 'g')]),
  rec('ciclo-a', 100, 'g', [sub('ciclo-b', 10, 'g')]),
  rec('ciclo-b', 100, 'g', [li('ins-a', 5, 'g'), sub('ciclo-a', 10, 'g')]),
  rec('ciclo-self', 100, 'g', [sub('ciclo-self', 10, 'g')]),
  rec('plato-ciclo', 1, 'porcion', [li('ins-a', 1, 'g'), sub('ciclo-a', 10, 'g')]),
  ...cadena('n', PROFUNDIDAD_MAX),
  ...cadena('m', PROFUNDIDAD_MAX + 1),
  rec('prep-x', 100, 'g', [sub('prep-1', 100, 'g')]),
  rec('rombo', 1, 'porcion', [sub('prep-1', 50, 'g'), sub('prep-x', 50, 'g')]),
  rec('plato-dash', 1, 'porcion', [li('ins-a', 10, 'g'), li('ins-a', 2, 'dash'), li('ins-b', null, 'a gusto'), li('ins-c', 1, 'pizca')]),
  rec('plato-falta', 1, 'porcion', [li('ins-a', 10, 'g'), li('ins-zz', 5, 'g')]),
  rec('plato-sincosto', 1, 'porcion', [li('ins-a', 10, 'g'), li('ins-f', 5, 'g')]),
  rec('plato-conv', 1, 'porcion', [li('ins-e', 10, 'ml')]),
  rec('plato-sinconv', 1, 'porcion', [li('ins-a', 10, 'g'), li('ins-a', 10, 'ml')]),
  rec('plato-rend0', 1, 'porcion', [li('ins-g', 10, 'g')]),
  rec('plato-rend15', 1, 'porcion', [li('ins-h', 10, 'g')]),
  rec('plato-rendnull', 1, 'porcion', [li('ins-i', 10, 'g')]),
  rec('plato-ambigua', 1, 'porcion', [{ insumo_id: 'ins-a', subreceta_id: 'prep-1', cantidad: 1, unidad: 'g' }, li('ins-a', 1, 'g')]),
  rec('plato-vacia', 1, 'porcion', [{ cantidad: 1, unidad: 'g' }]),
  rec('plato-subno', 1, 'porcion', [li('ins-a', 1, 'g'), sub('prep-no-existe', 10, 'g')]),
  rec('prep-malo', 0, 'g', [li('ins-a', 10, 'g')]),
  rec('plato-submalo', 1, 'porcion', [li('ins-a', 1, 'g'), sub('prep-malo', 10, 'g')]),
  rec('prep-ml', 1000, 'ml', [li('ins-b', 1000, 'ml')], { conversion: { g: 1.25 } }),
  rec('plato-prepml-g', 1, 'porcion', [sub('prep-ml', 400, 'g')]),
  rec('prep-ml-sinconv', 1000, 'ml', [li('ins-b', 1000, 'ml')]),
  rec('plato-prepml-sinconv', 1, 'porcion', [li('ins-a', 1, 'g'), sub('prep-ml-sinconv', 400, 'g')]),
  rec('plato-sub-pizca', 1, 'porcion', [li('ins-a', 1, 'g'), sub('prep-1', 1, 'pizca')]),
  rec('prep-sincosto', 100, 'g', [li('ins-a', 50, 'g'), li('ins-f', 50, 'g')]),
  rec('plato-subparcial', 1, 'porcion', [li('ins-c', 1, 'ud'), sub('prep-sincosto', 10, 'g')]),
  rec('plato-estimado', 1, 'porcion', [li('ins-j', 100, 'ml'), li('ins-a', 1, 'g')]),
  rec('prep-tanda', 2, 'kg', [li('ins-a', 1500, 'g'), li('ins-e', 500, 'ml')]),
  rec('plato-tanda', 1, 'porcion', [sub('prep-tanda', 0.1, 'kg')]),
  rec('raiz-rinde0', 0, 'porcion', [li('ins-a', 1, 'g')]),
  rec('raiz-rinde-pizca', 1, 'pizca', [li('ins-a', 1, 'g')]),
  rec('plato-cant0', 1, 'porcion', [li('ins-a', 0, 'g'), li('ins-a', 5, 'g')]),
  rec('plato-unidad-rara', 1, 'porcion', [li('ins-a', 3, 'taza')]),
].map(r => [r.id, r]))

const cat: Catalogo = { recetas, insumos }

const consumo = (id: string, p?: number) => {
  const r = explotarReceta(cat, id, p)
  if (!r.ok) throw new Error(`error ${r.error.codigo}`)
  return Object.fromEntries(Object.entries(r.consumo).map(([k, v]) => [k, v.cantidad]))
}
const total = (id: string, p?: number) => {
  const r = costoFicha(cat, costos, id, p)
  if (!r.ok || r.estado !== 'completo') throw new Error(`no completa: ${id}`)
  return r.total
}
const cerca = (a: Record<string, number>, b: Record<string, number>) => {
  expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort())
  for (const k of Object.keys(b)) expect(a[k]).toBeCloseTo(b[k], 9)
}

describe('explosión: receta → insumos en base', () => {
  it.each([
    ['plato-1', { 'ins-a': 100, 'ins-b': 30, 'ins-c': 2 }],
    ['prep-1', { 'ins-a': 400, 'ins-d': 100 }],
    ['plato-2', { 'ins-a': 40, 'ins-d': 10, 'ins-c': 1 }],
    ['prep-2', { 'ins-b': 800, 'ins-a': 160, 'ins-d': 40 }],
    ['plato-3', { 'ins-b': 200, 'ins-a': 40, 'ins-d': 10 }],
    ['plato-conv', { 'ins-e': 8 }],
    ['plato-rendnull', { 'ins-i': 10 }],
    ['plato-prepml-g', { 'ins-b': 500 }],
    ['plato-tanda', { 'ins-a': 75, 'ins-e': 20 }],
    ['rombo', { 'ins-a': 80, 'ins-d': 20 }],
    ['n0', { 'ins-a': 10 + 0.5 * (10 + 0.5 * (10 + 0.5 * (10 + 0.5 * 100))) }],
  ] as const)('%s', (id, esperado) => {
    cerca(consumo(id), esperado)
    expect((explotarReceta(cat, id) as { completo: boolean }).completo).toBe(true)
  })

  it('rendimiento: 50 g con r = 0,5 consume 100 g', () => {
    expect(consumo('prep-1')['ins-d']).toBe(100)
  })
  it('la base del consumo es la del insumo', () => {
    const r = explotarReceta(cat, 'plato-1')
    expect(r.ok && r.consumo['ins-b']).toEqual({ cantidad: 30, base: 'ml' })
  })
  it('porciones escalan desde el rinde (prep de 500 g pedida por 250 g = media tanda)', () => {
    cerca(consumo('prep-1', 250), { 'ins-a': 200, 'ins-d': 50 })
  })
  it('dash, pizca y a gusto no consumen y quedan listados', () => {
    const r = explotarReceta(cat, 'plato-dash')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.consumo).toEqual({ 'ins-a': { cantidad: 10, base: 'g' } })
    expect(r.completo).toBe(true)
    expect(r.no_consumen.map(n => n.linea)).toEqual([1, 2, 3])
  })
  it('sub-receta pedida en pizca no consume ni rompe', () => {
    const r = explotarReceta(cat, 'plato-sub-pizca')
    expect(r.ok && r.consumo).toEqual({ 'ins-a': { cantidad: 1, base: 'g' } })
    expect(r.ok && r.no_consumen).toEqual([{ ruta: ['plato-sub-pizca'], linea: 1, unidad: 'pizca', subreceta_id: 'prep-1' }])
  })
  it('sin costo cargado no impide el consumo', () => {
    const r = explotarReceta(cat, 'plato-sincosto')
    expect(r.ok && r.completo).toBe(true)
    expect(r.ok && r.consumo['ins-f'].cantidad).toBe(5)
  })
})

describe('faltantes en la explosión (nunca factor 1 ni 0)', () => {
  it.each([
    ['plato-falta', 'insumo_inexistente', 1],
    ['plato-sinconv', 'sin_conversion', 1],
    ['plato-rend0', 'rendimiento_invalido', 0],
    ['plato-rend15', 'rendimiento_invalido', 0],
    ['plato-ambigua', 'linea_ambigua', 0],
    ['plato-vacia', 'linea_ambigua', 0],
    ['plato-subno', 'receta_inexistente', 1],
    ['plato-submalo', 'rinde_invalido', 1],
    ['plato-prepml-sinconv', 'sin_conversion', 1],
    ['plato-cant0', 'cantidad_invalida', 0],
    ['plato-unidad-rara', 'unidad_desconocida', 0],
  ] as const)('%s ⇒ %s en la línea %s', (id, motivo, linea) => {
    const r = explotarReceta(cat, id)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.completo).toBe(false)
    expect(r.faltantes).toEqual([expect.objectContaining({ motivo, linea, ruta: [id] })])
  })
  it('la línea faltante no suma: sinconv consume solo los 10 g buenos', () => {
    cerca(consumo('plato-sinconv'), { 'ins-a': 10 })
  })
  it('un faltante dentro de una sub-receta trae la ruta completa', () => {
    const r = costoFicha(cat, costos, 'plato-subparcial')
    expect(r.ok && r.estado === 'incompleto' && r.faltantes).toEqual([
      { ruta: ['plato-subparcial', 'prep-sincosto'], linea: 1, motivo: 'sin_costo', insumo_id: 'ins-f' },
    ])
  })
})

describe('ciclos y profundidad: error tipado, no bucle', () => {
  it('A → B → A', () => {
    expect(explotarReceta(cat, 'ciclo-a')).toEqual({ ok: false, error: { codigo: 'ciclo', ruta: ['ciclo-a', 'ciclo-b', 'ciclo-a'] } })
    expect(costoFicha(cat, costos, 'ciclo-b')).toEqual({ ok: false, error: { codigo: 'ciclo', ruta: ['ciclo-b', 'ciclo-a', 'ciclo-b'] } })
  })
  it('A → A', () => {
    expect(explotarReceta(cat, 'ciclo-self')).toEqual({ ok: false, error: { codigo: 'ciclo', ruta: ['ciclo-self', 'ciclo-self'] } })
  })
  it('un plato que usa una preparación con ciclo también da error', () => {
    const r = explotarReceta(cat, 'plato-ciclo')
    expect(!r.ok && r.error.codigo).toBe('ciclo')
  })
  it(`profundidad ${PROFUNDIDAD_MAX} entra; ${PROFUNDIDAD_MAX + 1} es error`, () => {
    expect(explotarReceta(cat, 'n0').ok).toBe(true)
    const r = explotarReceta(cat, 'm0')
    expect(r).toEqual({ ok: false, error: { codigo: 'profundidad', ruta: ['m0', 'm1', 'm2', 'm3', 'm4', 'm5'] } })
  })
  it('un rombo (la misma preparación por dos caminos) no es ciclo', () => {
    expect(explotarReceta(cat, 'rombo').ok).toBe(true)
  })
  it.each([
    ['no-existe', 'receta_inexistente', undefined],
    ['raiz-rinde0', 'rinde_invalido', undefined],
    ['raiz-rinde-pizca', 'rinde_invalido', undefined],
    ['plato-1', 'porciones_invalidas', 0],
    ['plato-1', 'porciones_invalidas', -2],
  ] as const)('raíz %s ⇒ %s', (id, codigo, p) => {
    const r = explotarReceta(cat, id, p)
    expect(!r.ok && r.error.codigo).toBe(codigo)
  })
})

describe('costo de ficha', () => {
  it.each([
    ['plato-1', 200 + 15 + 200],
    ['prep-1', 800 + 400],
    ['plato-2', 120 + 100],
    ['prep-2', 400 + 480],
    ['plato-3', 220],
    ['plato-conv', 8],
    ['plato-rendnull', 30],
    ['plato-prepml-g', 250],
    ['plato-tanda', 150 + 20],
    ['rombo', 240],
    ['plato-dash', 20],
  ] as const)('%s = %s', (id, esperado) => {
    expect(total(id)).toBeCloseTo(esperado, 9)
  })
  it('sub-receta = costo de la tanda ÷ rinde × cantidad', () => {
    expect(total('plato-2') - 100).toBeCloseTo((total('prep-1') / 500) * 50, 9)
  })
  it('no costean: listados, la ficha sigue completa', () => {
    const r = costoFicha(cat, costos, 'plato-dash')
    expect(r.ok && r.estado).toBe('completo')
    expect(r.ok && r.no_costean.length).toBe(3)
    expect(r.ok && r.lineas.map(l => l.estado)).toEqual(['ok', 'no_costea', 'no_costea', 'no_costea'])
    expect(r.ok && r.lineas[1].costo).toBeNull()
  })
  it.each([
    ['plato-falta', 20, 'insumo_inexistente'],
    ['plato-sincosto', 20, 'sin_costo'],
    ['plato-sinconv', 20, 'sin_conversion'],
    ['plato-subno', 2, 'receta_inexistente'],
  ] as const)('%s ⇒ incompleto, parcial %s, faltante %s (nunca total 0)', (id, parcial, motivo) => {
    const r = costoFicha(cat, costos, id)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.estado).toBe('incompleto')
    expect(r).not.toHaveProperty('total')
    if (r.estado !== 'incompleto') return
    expect(r.es_parcial).toBe(true)
    expect(r.parcial).toBeCloseTo(parcial, 9)
    expect(r.faltantes.map(f => f.motivo)).toEqual([motivo])
  })
  it('ninguna línea costeable ⇒ incompleto con parcial 0 marcado, no «completo 0»', () => {
    const r = costoFicha(cat, {}, 'plato-1')
    expect(r.ok && r.estado).toBe('incompleto')
    expect(r.ok && r.estado === 'incompleto' && r.faltantes.length).toBe(3)
  })
  it('costo 0 o negativo no se acepta como costo', () => {
    const r = costoFicha(cat, { 'ins-a': { costo_base: 0 }, 'ins-b': { costo_base: -1 }, 'ins-c': { costo_base: 100 } }, 'plato-1')
    expect(r.ok && r.estado === 'incompleto' && r.faltantes.map(f => f.insumo_id)).toEqual(['ins-a', 'ins-b'])
  })
  it('sub-receta incompleta ⇒ la línea es «parcial» con su costo parcial', () => {
    const r = costoFicha(cat, costos, 'plato-subparcial')
    expect(r.ok && r.lineas).toEqual([
      { linea: 0, insumo_id: 'ins-c', estado: 'ok', costo: 100 },
      { linea: 1, subreceta_id: 'prep-sincosto', estado: 'parcial', costo: 10 },
    ])
  })
  it('costos estimados (promedio simple) quedan marcados', () => {
    const r = costoFicha(cat, costos, 'plato-estimado')
    expect(r.ok && r.estimados).toEqual(['ins-j'])
    expect(r.ok && r.estado === 'completo' && r.total).toBeCloseTo(22, 9)
  })
})

// ── propiedades ──────────────────────────────────────────────────────────────────────────────────────────────────
const COMPLETAS = ['plato-1', 'prep-1', 'plato-2', 'prep-2', 'plato-3', 'plato-conv', 'plato-prepml-g', 'plato-tanda', 'rombo', 'n0', 'plato-dash']

describe('propiedades', () => {
  it.each(COMPLETAS)('%s: doble de porciones ⇒ doble de consumo y de costo', id => {
    const r = recetas[id]
    for (const p of [r.rinde_cantidad, r.rinde_cantidad * 3.5, r.rinde_cantidad / 7]) {
      const uno = consumo(id, p)
      const dos = consumo(id, 2 * p)
      cerca(dos, Object.fromEntries(Object.entries(uno).map(([k, v]) => [k, 2 * v])))
      expect(total(id, 2 * p)).toBeCloseTo(2 * total(id, p), 9)
    }
  })
  it.each([...COMPLETAS, 'plato-falta', 'plato-sincosto', 'plato-subparcial'])('%s: costo de ficha = Σ de sus líneas', id => {
    for (const p of [undefined, 3]) {
      const r = costoFicha(cat, costos, id, p)
      if (!r.ok) throw new Error('error')
      const suma = r.lineas.reduce((s, l) => s + (l.costo ?? 0), 0)
      expect(r.estado === 'completo' ? r.total : r.parcial).toBeCloseTo(suma, 9)
      expect(r.lineas.map(l => l.linea)).toEqual(recetas[id].lineas.map((_, i) => i))
    }
  })
  it.each([['plato-2', 'plato-2-plano'], ['plato-3', 'plato-3-plano']])('%s (anidada) = %s (aplanada)', (a, b) => {
    for (const p of [1, 4]) {
      cerca(consumo(a, p), consumo(b, p))
      expect(total(a, p)).toBeCloseTo(total(b, p), 9)
    }
  })
  it('no muta el catálogo', () => {
    const antes = JSON.stringify(cat)
    explotarReceta(cat, 'plato-3', 7); costoFicha(cat, costos, 'rombo', 2)
    expect(JSON.stringify(cat)).toBe(antes)
  })
})

// ── Combos (mig 312): un plato que lleva otros platos, en porciones ──────────────────────────────────────────────────
describe('un plato lleva otros platos', () => {
  const p = (id: string, rinde: number, unidad: string, lineas: LineaReceta[]) => rec(id, rinde, unidad, lineas, { tipo: 'plato' })
  const catalogo: Catalogo = {
    insumos,
    recetas: Object.fromEntries([
      p('rollo', 1, 'porcion', [li('ins-a', 100, 'g'), li('ins-c', 2, 'ud')]),       // 400
      p('bandeja', 4, 'porcion', [li('ins-a', 400, 'g')]),                           // 800 la tanda, 200 la porción
      p('por-unidad', 8, 'ud', [li('ins-a', 800, 'g')]),
      p('sin-costo', 1, 'porcion', [li('ins-f', 10, 'g')]),
      p('combo', 1, 'porcion', [sub('rollo', 1, 'porcion'), sub('bandeja', 0.5, 'porcion'), li('ins-b', 20, 'ml')]),
      p('combo-doble', 1, 'porcion', [sub('rollo', 0.5, 'porcion'), sub('rollo', 0.5, 'porcion')]),
      p('combo-de-combos', 1, 'porcion', [sub('combo', 2, 'porcion')]),
      p('combo-unidad', 1, 'porcion', [sub('por-unidad', 1, 'porcion')]),
      p('combo-prep-ud', 1, 'porcion', [sub('prep-ud', 1, 'porcion')]),
      { ...p('prep-ud', 8, 'ud', [li('ins-a', 800, 'g')]), tipo: 'preparacion' as const },
      p('combo-en-ud', 1, 'porcion', [sub('rollo', 1, 'ud')]),
      p('combo-incompleto', 1, 'porcion', [sub('rollo', 1, 'porcion'), sub('sin-costo', 1, 'porcion')]),
      p('combo-ciclo', 1, 'porcion', [sub('combo-ciclo-2', 1, 'porcion')]),
      p('combo-ciclo-2', 1, 'porcion', [sub('combo-ciclo', 1, 'porcion')]),
    ].map(r => [r.id, r])),
  }
  it('consumo y costo: una porción entera, media de una tanda de 4 y lo propio, cada cosa una sola vez', () => {
    // ins-a: 100 + 400 × 0,5/4 = 150 · ins-c: 2 · ins-b: 20
    expect(explotarReceta(catalogo, 'combo')).toMatchObject({ ok: true, completo: true, consumo: {
      'ins-a': { cantidad: 150 }, 'ins-c': { cantidad: 2 }, 'ins-b': { cantidad: 20 } } })
    expect(costoFicha(catalogo, costos, 'combo')).toMatchObject({ estado: 'completo', total: 150 * 2 + 2 * 100 + 20 * 0.5 })
  })
  it('el mismo plato en dos medias líneas es uno entero', () => {
    expect(costoFicha(catalogo, costos, 'combo-doble')).toMatchObject({ estado: 'completo', total: 400 })
  })
  it('un combo dentro de otro multiplica', () => {
    expect(costoFicha(catalogo, costos, 'combo-de-combos')).toMatchObject({ estado: 'completo', total: 1020 })
  })
  it('8 unidades no son 8 porciones: sin «porcion» en la línea y en el rinde, incompleto (321: tampoco si el de adentro es una preparación)', () => {
    for (const id of ['combo-unidad', 'combo-en-ud', 'combo-prep-ud']) {
      expect(costoFicha(catalogo, costos, id)).toMatchObject({ estado: 'incompleto', faltantes: [{ motivo: 'rinde_invalido' }] })
    }
  })
  it('un componente incompleto deja incompleto al combo (nunca un total)', () => {
    const r = costoFicha(catalogo, costos, 'combo-incompleto')
    expect(r).toMatchObject({ estado: 'incompleto', parcial: 400, faltantes: [{ motivo: 'sin_costo', ruta: ['combo-incompleto', 'sin-costo'] }] })
    expect(r).not.toHaveProperty('total')
  })
  it('ciclo entre platos: error, no bucle', () => {
    expect(costoFicha(catalogo, costos, 'combo-ciclo')).toMatchObject({ ok: false, error: { codigo: 'ciclo' } })
  })
})
