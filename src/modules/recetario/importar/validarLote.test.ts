import { describe, expect, it } from 'vitest'
import { resumirLote } from './armarLote'
import { loteFicticio } from './loteFicticio.testutil'
import { resumenPrevio, TOPE_BYTES, validarLote, validarLoteTexto } from './validarLote'

const txt = (x: unknown) => JSON.stringify(x)
const conFicha = (cambio: (f: Record<string, unknown>) => void) => {
  const l = loteFicticio() as unknown as { fichas: Record<string, unknown>[] }
  cambio(l.fichas[0])
  return l
}

describe('validarLote — un archivo que no es un lote no pasa', () => {
  it('el lote ficticio pasa', () => {
    const t = txt(loteFicticio())
    expect(validarLoteTexto(t, t.length).ok).toBe(true)
  })
  it.each([
    ['JSON roto', '{"formato": "satori-fichas-2027/v1", '],
    ['un array', '[1,2,3]'],
    ['otro formato', txt({ ...loteFicticio(), formato: 'otra-cosa/v1' })],
    ['sin fichas', txt({ ...loteFicticio(), fichas: undefined })],
    ['fichas vacías', txt({ ...loteFicticio(), fichas: [] })],
    ['sin glosario', txt({ ...loteFicticio(), glosario: 'no' })],
    ['sin conteo', txt({ ...loteFicticio(), conteo: null })],
    ['id repetido', txt((() => { const l = loteFicticio(); l.fichas[1].id_origen = l.fichas[0].id_origen; return l })())],
    ['id vacío', txt(conFicha(f => { f.id_origen = ' ' }))],
    ['área fuera de lista', txt(conFicha(f => { f.area = 'terraza' }))],
    ['tipo fuera de lista', txt(conFicha(f => { f.tipo = 'combo' }))],
    ['estado fuera de lista', txt(conFicha(f => { f.estado = 'lista' }))],
    ['unidad fuera de la tabla', txt(conFicha(f => { (f.lineas as Record<string, unknown>[])[0].unidad = '1' }))],
    ['cantidad como texto', txt(conFicha(f => { (f.lineas as Record<string, unknown>[])[0].cantidad = '1/2' }))],
    ['duda de tipo inventado', txt(conFicha(f => { f.dudas = [{ tipo: 'cualquiera', detalle: 'x' }] }))],
    ['glosario con base rara', txt({ ...loteFicticio(), glosario: [{ nombre: 'x', unidad_base: 'kg' }] })],
  ])('%s → no', (_n, t) => {
    const v = validarLoteTexto(t, t.length)
    expect(v.ok).toBe(false)
    if (!v.ok) expect(v.motivos.length).toBeGreaterThan(0)
  })
  it('más del tope de bytes → no (sin parsear)', () => {
    const v = validarLoteTexto(txt(loteFicticio()), TOPE_BYTES + 1)
    expect(v.ok).toBe(false)
  })
  it('validarLote de algo que no es objeto → no', () => {
    expect(validarLote(null).ok).toBe(false)
    expect(validarLote('satori-fichas-2027/v1').ok).toBe(false)
  })
})

describe('resumenPrevio — coincide con el lote', () => {
  it('conteos totales = resumirLote y por área suman lo mismo', () => {
    const l = loteFicticio()
    const r = resumenPrevio(l)
    const base = resumirLote(l)
    expect(r).toMatchObject(base)
    expect(r.fichas).toBe(4)
    expect(r.referidas).toBe(1)
    expect([r.completas, r.por_completar, r.dudosas]).toEqual([1, 1, 2])
    expect(r.por_area).toEqual([
      { area: 'cocina', fichas: 2, completas: 1, por_completar: 0, dudosas: 1 },
      { area: 'sushi', fichas: 1, completas: 0, por_completar: 0, dudosas: 1 },
      { area: 'barra', fichas: 1, completas: 0, por_completar: 1, dudosas: 0 },
    ])
    const suma = (k: 'fichas' | 'completas' | 'por_completar' | 'dudosas') => r.por_area.reduce((s, a) => s + a[k], 0)
    expect([suma('fichas'), suma('completas'), suma('por_completar'), suma('dudosas')]).toEqual([r.fichas, r.completas, r.por_completar, r.dudosas])
    expect(r.dudas_por_tipo).toEqual({ unidad_desconocida: 1, insumo_fuera_glosario: 1, subreceta_sin_ficha: 1 })
  })
})
