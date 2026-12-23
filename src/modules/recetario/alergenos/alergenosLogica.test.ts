import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ALERGENOS, faltanDeLineas, fichaTexto, filtrarInsumos, parsearAlergenos, type AlergenosFicha } from './alergenosLogica'
import { parsearResultadoLote, resultadoTexto } from '../publicar/publicarLogica'

const F: AlergenosFicha = { publicada: true, confirmada: false, contiene: [], faltan: 0, preparaciones: 0, dudas: false }
const insumo = (id: string, mas: object = {}) => ({ id, nombre: `Ingrediente ${id}`, alergenos: [], confirmado: false, confirmado_en: null, confirmado_por: null, recetas: 1, publicadas: 0, ...mas })
const ficha = (receta: string, mas: object = {}) => ({ receta, ...F, ...mas })

describe('alérgenos · «sin confirmar» nunca se lee como «no tiene»', () => {
  it('cualquier ficha que no esté confirmada empieza con «falta confirmar» y no dice «ninguno»', () => {
    const casos = [null, undefined, F, { ...F, faltan: 1 }, { ...F, faltan: 3, contiene: ['soja'] }, { ...F, preparaciones: 2 }, { ...F, dudas: true }, { ...F, publicada: false }]
    for (const c of casos) {
      const t = fichaTexto(c)
      expect(t.ok).toBe(false)
      expect(t.texto).toMatch(/^falta confirmar/)
      expect(t.texto).not.toMatch(/ningun|no tiene/i)
    }
    expect(fichaTexto({ ...F, faltan: 3, contiene: ['soja', 'gluten'] }).texto).toBe('falta confirmar (3 ingredientes sin confirmar). Ya se sabe que contiene gluten, soja')
  })
  it('confirmada: «ninguno» o la lista', () => {
    expect(fichaTexto({ ...F, confirmada: true })).toEqual({ ok: true, texto: 'ninguno de los 14, con todos sus ingredientes confirmados' })
    expect(fichaTexto({ ...F, confirmada: true, contiene: ['mani'] })).toEqual({ ok: true, texto: 'contiene maní (confirmado)' })
  })
  it('una respuesta que no se entiende no se lee a medias', () => {
    expect(parsearAlergenos({ insumos: [insumo('a')], fichas: [ficha('r')] })?.insumos[0].confirmado).toBe(false)
    for (const mala of [null, {}, { insumos: [] }, { insumos: [insumo('a', { confirmado: undefined })], fichas: [] }, { insumos: [insumo('a', { alergenos: null })], fichas: [] },
      { insumos: [], fichas: [ficha('r', { faltan: undefined })] }]) expect(parsearAlergenos(mala)).toBeNull()
    expect(parsearAlergenos({ insumos: [], fichas: [ficha('r', { confirmada: 'true' })] })?.fichas.get('r')?.confirmada).toBe(false)
  })
  it('propuesta del jefe: falta lo sin confirmar, lo nuevo, la preparación sin confirmar y lo desconocido', () => {
    const d = parsearAlergenos({ insumos: [insumo('a', { confirmado: true }), insumo('b')], fichas: [ficha('p', { confirmada: true }), ficha('q')] })
    const l = (clave: string) => ({ clave, nombre: clave })
    expect(faltanDeLineas(['i:a', 'i:b', 's:p', 's:q', 'n:nuevo', 'i:otro', 's:otra'].map(l), d)).toEqual(['i:b', 's:q', 'n:nuevo', 'i:otro', 's:otra'])
    expect(faltanDeLineas([l('i:a')], null)).toBeNull()
  })
  it('filtra sin acentos y respeta el orden de la base', () => {
    const d = parsearAlergenos({ insumos: [insumo('b', { nombre: 'Ají' }), insumo('a', { nombre: 'Ajo' }), insumo('c', { confirmado: true })], fichas: [] })!
    expect(filtrarInsumos(d.insumos, 'faltan', 'AJI').map(x => x.id)).toEqual(['b'])
    expect(filtrarInsumos(d.insumos, 'faltan', '').map(x => x.id)).toEqual(['b', 'a'])
    expect(filtrarInsumos(d.insumos, 'confirmados', '').map(x => x.id)).toEqual(['c'])
  })
  it('la lista es la misma que la de la base (246)', () => {
    const sql = readFileSync('supabase/migrations/246_recetario_esquema.sql', 'utf8')
    const base = [...sql.match(/select p is null or p <@ array\[([^\]]+)\]/)![1].matchAll(/'(\w+)'/g)].map(m => m[1])
    expect(ALERGENOS.map(a => a[0]).sort()).toEqual(base.sort())
  })
  it('publicar frenado por la 311: se explica en palabras', () => {
    const r = parsearResultadoLote({ lote: 'l', publicadas: 0, filas: [{ propuesta: 'p', resultado: 'error', detalle: 'P0311: Falta confirmar…' }, { propuesta: 'q', resultado: 'error', detalle: '22023: otra' }] })!
    expect(r.filas.map(f => f.resultado)).toEqual(['falta_confirmar_alergenos', 'error'])
    expect(resultadoTexto('falta_confirmar_alergenos')).toMatchObject({ ok: false, texto: expect.stringContaining('«Alérgenos»') })
  })
})
