// R3 — importador de fichas: lector, lote y dudas. Todo FICTICIO (ningún plato ni insumo real).
import { describe, expect, it } from 'vitest'
import { armarLote, resumirLote, type ArchivoFicha } from './armarLote'
import { cantidad } from './celdas'
import { leerCocteles } from './leerCocteles'
import { leerFicha } from './leerFicha'
import { contarFichasTablero, leerGlosario } from './leerTablero'
import type { Grilla } from './tipos'

type Linea = [texto: string, unidad: unknown, cant: unknown, catalogo: string | null]

/** Grilla con la forma de una ficha 2027 (etiquetas en A, control en P/Q, ingredientes B/C/D/J, rinde en J/N). */
function ficha(o: {
  nombre: string; area?: 'Cocina' | 'Barra'; tipo?: string; estado?: string; alergRev?: string; estacion?: string
  lineas: Linea[]; rinde?: [unknown, unknown]; pasos?: string[]; pcc?: string[]; alergenos?: string
}): Grilla {
  const g: unknown[][] = Array.from({ length: 60 }, () => Array(17).fill(null))
  const p = (f: number, c: number, v: unknown) => { g[f][c] = v }
  p(0, 0, o.nombre)
  p(2, 0, 'Nombre de receta'); p(2, 1, o.nombre); p(2, 15, 'Área'); p(2, 16, o.area ?? 'Cocina')
  p(3, 0, 'Estación/Sección'); p(3, 1, o.estacion ?? 'Cocina caliente'); p(3, 15, 'Tipo'); p(3, 16, o.tipo ?? 'Plato')
  p(4, 0, 'Categoría'); p(4, 1, 'Pruebas'); p(4, 15, 'Alérgenos revisados'); p(4, 16, o.alergRev ?? 'No')
  p(5, 15, 'Estado'); p(5, 16, o.estado ?? 'Incompleta')
  p(7, 0, 'Tamaño porción (g/ml/u)'); p(7, 1, 'Personal')
  p(10, 0, 'Nº'); p(10, 1, 'Ingrediente / Especificación'); p(10, 9, 'Insumo del catálogo')
  o.lineas.forEach(([t, u, c, j], k) => { p(11 + k, 0, k + 1); p(11 + k, 1, t); p(11 + k, 2, u); p(11 + k, 3, c); p(11 + k, 9, j) })
  p(28, 9, 'Costo total de la receta ₡'); p(28, 13, 999)                     // costeo: no se lee
  p(29, 0, 'PROCEDIMIENTO'); p(29, 9, 'Rinde (número)'); p(29, 13, o.rinde?.[0] ?? 1)
  p(30, 0, 'Paso'); p(30, 9, 'Unidad del rinde'); p(30, 13, o.rinde?.[1] ?? 'porción')
  ;(o.pasos ?? ['Mezclar']).forEach((t, k) => { p(31 + k, 0, k + 1); p(31 + k, 1, t) })
  p(40, 0, 'MONTAJE, SERVICIO Y SEGURIDAD')
  p(42, 0, 'Vajilla / Montaje'); p(42, 1, 'Plato hondo'); p(42, 4, 'Alérgenos')
  p(43, 4, o.alergenos ?? '☐ Gluten  ☐ Huevo  ☐ Leche')
  p(46, 0, 'Puntos Críticos de Control')
  ;(o.pcc ?? ['• Temperatura']).forEach((t, k) => p(47 + k, 0, t))
  p(52, 0, 'Notas / Técnica clave'); p(53, 0, 'Nota ficticia')
  return g
}

const GLOSARIO = leerGlosario([[
  ['Insumo', 'Unidad base'],
  ['EJEMPLO · Ficticio', 'g'],
  ['Harina ficticia', 'g'], ['Agua ficticia', 'ml'], ['Huevo ficticio', 'u'], ['Lechuga ficticia', 'g'],
  ['SUB · Base ficticia', 'ml'],
]])

const arch = (id: string, g: Grilla, carpeta: 'completas' | 'incompletas' = 'incompletas', areaDrive: 'cocina' | 'barra' = 'cocina',
              titulo?: string): ArchivoFicha => ({ id, titulo: titulo ?? String(g[0][0]), carpeta, areaDrive, grilla: g })

describe('celdas: cantidad', () => {
  it('lee números, comas y fracciones; nunca una fecha ni un texto', () => {
    expect(cantidad(45)).toBe(45)
    expect(cantidad('2,5')).toBe(2.5)
    expect(cantidad('1 ½')).toBe(1.5)
    expect(cantidad('1 1/2')).toBe(1.5)
    expect(cantidad('¾')).toBe(0.75)
    expect(cantidad(new Date(2026, 1, 1))).toBeNull()      // «1/2» que la planilla volvió fecha
    expect(cantidad('al gusto')).toBeNull()
    expect(cantidad(0)).toBeNull()
    expect(cantidad('')).toBeNull()
  })
})

describe('leerFicha', () => {
  it('ubica todo por etiqueta y no lee el costeo', () => {
    const l = leerFicha(ficha({ nombre: 'Plato ficticio', lineas: [['Harina', 'g', 100, 'Harina ficticia']], pasos: ['Uno', 'Dos'] }))
    expect(l.nombre).toBe('Plato ficticio')
    expect(l.tipo).toBe('Plato')
    expect(l.lineas).toHaveLength(1)
    expect(l.lineas[0]).toMatchObject({ texto: 'Harina', unidadTexto: 'g', cantidadCruda: 100, catalogo: 'Harina ficticia' })
    expect(l.pasos.map(p => p.texto)).toEqual(['Uno', 'Dos'])
    expect(l.pcc).toEqual(['Temperatura'])
    expect(l.presentacion).toBe('Plato hondo')
    expect(l.alergenosTexto).toContain('Gluten')
    expect(JSON.stringify(l)).not.toContain('999')
  })
})

describe('leerGlosario', () => {
  it('salta EJEMPLO y SUB; «u» es ud; el mismo insumo con dos bases es duda y no se usa', () => {
    expect(GLOSARIO.insumos.map(i => i.nombre).sort()).toEqual(['Agua ficticia', 'Harina ficticia', 'Huevo ficticio', 'Lechuga ficticia'])
    expect(GLOSARIO.insumos.find(i => i.nombre === 'Huevo ficticio')?.unidad_base).toBe('ud')
    const g = leerGlosario([[['Insumo', 'Unidad base'], ['Sal ficticia', 'g']], [['Insumo', 'Unidad base'], ['sal  FICTICIA', 'ml']]])
    expect(g.insumos).toEqual([])
    expect(g.dudas.map(d => d.tipo)).toEqual(['glosario_base_distinta'])
  })
  it('cuenta las fichas del tablero', () => {
    expect(contarFichasTablero([['Todas'], ['Área', 'Tipo', 'Cat', 'Ficha'], ['Cocina', 'Plato', 'x', 'A'], ['Barra', 'Trago', 'y', 'B'], [null]])).toBe(2)
  })
})

describe('armarLote: dudas', () => {
  const unaFicha = (lineas: Linea[], extra: Partial<Parameters<typeof ficha>[0]> = {}) =>
    armarLote({ fichas: [arch('f1', ficha({ nombre: 'Plato ficticio', lineas, ...extra }))], glosario: GLOSARIO }).fichas[0]

  it('unidad desconocida o vacía: duda, línea inválida y unidad null (nunca «1» ni «ud»)', () => {
    for (const u of ['xyz', null, 'splash']) {
      const f = unaFicha([['Huevo', u, 1, 'Huevo ficticio']])
      expect(f.lineas[0].unidad).toBeNull()
      expect(f.lineas[0].valida).toBe(false)
      expect(f.dudas.map(d => d.tipo)).toContain('unidad_desconocida')
      expect(f.estado).toBe('por_completar')
    }
  })
  it('cantidad vacía o fecha: duda cantidad_invalida', () => {
    const f = unaFicha([['Harina', 'g', new Date(2026, 1, 1), 'Harina ficticia'], ['Agua', 'ml', null, 'Agua ficticia']])
    expect(f.dudas.filter(d => d.tipo === 'cantidad_invalida')).toHaveLength(2)
    expect(f.lineas.every(l => !l.valida)).toBe(true)
  })
  it('insumo fuera del glosario o línea sin catálogo: duda', () => {
    const f = unaFicha([['Algo', 'g', 5, 'Insumo inexistente'], ['Otro', 'g', 5, null]])
    expect(f.dudas.filter(d => d.tipo === 'insumo_fuera_glosario')).toHaveLength(2)
  })
  it('unidad de otra familia que el insumo (hoja vs g): duda', () => {
    const f = unaFicha([['Lechuga', 'hoja', 1, 'Lechuga ficticia']])
    expect(f.dudas.map(d => d.tipo).sort()).toEqual(['sin_ingredientes', 'unidad_incompatible'])
  })
  it('sub-receta sin ficha: entra referida vacía «por completar», la línea queda ligada y la ficha es dudosa', () => {
    const l = armarLote({ fichas: [arch('f1', ficha({ nombre: 'Plato ficticio', lineas: [['Salsa', 'g', 20, 'SUB · Salsa ficticia']] }))], glosario: GLOSARIO })
    const ref = l.fichas.find(f => f.referida)!
    expect(ref).toMatchObject({ id_origen: 'ref:cocina:salsa ficticia', tipo: 'preparacion', lineas: [], estado: 'por_completar' })
    expect(l.fichas[0].lineas[0]).toMatchObject({ sub: 'ref:cocina:salsa ficticia', valida: true })
    expect(l.fichas[0].dudas.map(d => d.tipo)).toContain('subreceta_sin_ficha')
    expect(l.conteo).toMatchObject({ archivos: 1, fichas: 1, referidas: 1 })
  })
  it('una línea que apunta a un plato (combo): duda subreceta_no_preparacion', () => {
    const l = armarLote({ glosario: GLOSARIO, fichas: [
      arch('a', ficha({ nombre: 'Plato A ficticio', lineas: [['Harina', 'g', 1, 'Harina ficticia']] })),
      arch('b', ficha({ nombre: 'Combo ficticio', tipo: 'Combo', lineas: [['A', 'porción', 1, 'FICHA · Plato A ficticio']] })),
    ] })
    const combo = l.fichas.find(f => f.id_origen === 'b')!
    expect(combo.lineas[0]).toMatchObject({ sub: 'a', valida: false })
    expect(combo.dudas.map(d => d.tipo)).toContain('subreceta_no_preparacion')
  })
  it('ciclo entre dos preparaciones: duda ciclo y las líneas del ciclo no entran', () => {
    const l = armarLote({ glosario: GLOSARIO, fichas: [
      arch('p1', ficha({ nombre: 'Base uno', tipo: 'Base', area: 'Barra', rinde: [1000, 'ml'], lineas: [['Dos', 'ml', 10, 'SUB · Base dos'], ['Agua', 'ml', 5, 'Agua ficticia']] }), 'completas', 'barra'),
      arch('p2', ficha({ nombre: 'Base dos', tipo: 'Base', area: 'Barra', rinde: [1000, 'ml'], lineas: [['Uno', 'ml', 10, 'SUB · Base uno'], ['Agua', 'ml', 5, 'Agua ficticia']] }), 'completas', 'barra'),
    ] })
    for (const f of l.fichas) {
      expect(f.dudas.map(d => d.tipo)).toContain('ciclo')
      expect(f.lineas.find(x => x.sub)?.valida).toBe(false)
    }
  })
  it('preparación sin rinde que costee: duda rinde_dudoso', () => {
    const f = unaFicha([['Harina', 'g', 1, 'Harina ficticia']], { tipo: 'Sub-receta', rinde: [30, 'servicio'] })
    expect(f.dudas.map(d => d.tipo)).toContain('rinde_dudoso')
    expect(f.cabecera.rinde_unidad).toBeNull()
  })
})

describe('armarLote: completa o «por completar»', () => {
  const completa = (id: string, nombre: string, lineas: Linea[], carpeta: 'completas' | 'incompletas' = 'completas', extra = {}) =>
    arch(id, ficha({ nombre, lineas, estado: 'Completa', alergRev: 'Sí', alergenos: '☑ Gluten ☐ Leche', ...extra }), carpeta)

  it('completa = carpeta Completas + «Completa» + alérgenos revisados + sin dudas; alérgenos solo entonces', () => {
    const l = armarLote({ glosario: GLOSARIO, fichas: [
      completa('ok', 'Completo ficticio', [['Harina', 'g', 10, 'Harina ficticia']]),
      completa('carp', 'Mal carpeta', [['Harina', 'g', 10, 'Harina ficticia']], 'incompletas'),
      arch('inc', ficha({ nombre: 'Incompleto', lineas: [['Harina', 'g', 10, 'Harina ficticia']], alergenos: '☑ Gluten' }), 'completas'),
    ] })
    const e = Object.fromEntries(l.fichas.map(f => [f.id_origen, f]))
    expect(e.ok.estado).toBe('completa')
    expect(e.ok.cabecera.alergenos).toEqual(['gluten'])
    expect(e.carp.estado).toBe('por_completar')
    expect(e.inc.estado).toBe('por_completar')
    expect(e.inc.cabecera.alergenos).toBeNull()                 // por confirmar (D7)
    expect(resumirLote(l)).toMatchObject({ archivos: 3, completas: 1, por_completar: 2, dudosas: 0, referidas: 0 })
  })
  it('un plato completo con una sub-receta por completar queda por completar', () => {
    const l = armarLote({ glosario: GLOSARIO, fichas: [
      completa('pl', 'Plato ficticio', [['Base', 'ml', 10, 'SUB · Base ficticia']]),
      arch('ba', ficha({ nombre: 'Base ficticia', tipo: 'Base', area: 'Barra', rinde: [500, 'ml'], lineas: [['Agua', 'ml', 500, 'Agua ficticia']] }), 'incompletas', 'barra'),
    ] })
    expect(l.fichas.find(f => f.id_origen === 'pl')!.estado).toBe('por_completar')
  })
  it('determinista: misma entrada (en otro orden) = mismo lote', () => {
    const a = [completa('x1', 'Uno ficticio', [['Harina', 'g', 10, 'Harina ficticia']]),
               arch('x2', ficha({ nombre: 'Dos ficticio', lineas: [['Salsa', 'g', 20, 'SUB · Salsa ficticia']] }))]
    expect(JSON.stringify(armarLote({ glosario: GLOSARIO, fichas: a })))
      .toBe(JSON.stringify(armarLote({ glosario: GLOSARIO, fichas: [...a].reverse() })))
  })
})

describe('recetario de cócteles: manda cuando difiere', () => {
  const tab: Grilla = [
    ['Módulo · Ficticio'],
    ['ID', 'Activo', 'Orden', 'Trago', 'Grupo', 'Cant.', 'Unidad', 'Ingrediente', 'Cant.', 'Unidad', 'Ingrediente', 'Cant.', 'Unidad', 'Ingrediente'],
    ['T-1', 'Sí', 1, 'Trago ficticio', 'x', '1 ½', 'oz', 'agua ficticia', new Date(2026, 1, 1), 'oz', 'base ficticia', null, null, null],
  ]
  const barra = (g: Grilla, id: string) => arch(id, g, 'incompletas', 'barra')
  const lote = () => armarLote({ glosario: GLOSARIO, cocteles: leerCocteles([tab]), fichas: [
    barra(ficha({ nombre: 'Trago ficticio', area: 'Barra', tipo: 'Trago', lineas: [['Agua ficticia (1 oz)', 'ml', 30, 'Agua ficticia'], ['Base ficticia (1 oz)', 'ml', 30, 'SUB · Base ficticia']] }), 't'),
    barra(ficha({ nombre: 'Base ficticia', area: 'Barra', tipo: 'Base', rinde: [500, 'ml'], lineas: [['Agua', 'ml', 500, 'Agua ficticia']] }), 'b'),
  ] }).fichas.find(f => f.id_origen === 't')!

  it('la cantidad distinta del recetario reemplaza la de la ficha (1 ½ oz = 45 ml de receta)', () => {
    const l0 = lote().lineas[0]
    expect(l0).toMatchObject({ fuente: 'recetario_cocteles', cantidad: 1.5, unidad: 'oz', valida: true })
  })
  it('una celda del recetario que la planilla volvió fecha deja la línea dudosa (no vuelve a la de la ficha)', () => {
    const f = lote()
    expect(f.lineas[1]).toMatchObject({ fuente: 'recetario_cocteles', cantidad: null, valida: false })
    expect(f.dudas).toContainEqual(expect.objectContaining({ tipo: 'cantidad_invalida', linea: 1 }))
  })
})
