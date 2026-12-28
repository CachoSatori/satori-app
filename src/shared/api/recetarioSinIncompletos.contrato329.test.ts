// Mig 329 · la base no publica una ficha sin lo que lleva: lo que contesta se entiende en la pantalla que ya existe (sin cambio de app), y
// ninguna migración posterior vuelve a crear esas funciones sin el freno.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { fraseDeshacer, fraseLote, parsearDeshacer, parsearResultadoLote, resultadoTexto } from '../../modules/recetario/publicar/publicarLogica'

vi.mock('./supabase', () => ({ supabase: {} }))
import { errorEnPalabras } from './recetarioPublicar'

const dir = path.resolve(__dirname, '../../../supabase/migrations')
const sql = fs.readFileSync(path.join(dir, '329_recetario_sin_incompletos.sql'), 'utf8')

describe('contrato 329: ninguna ficha publicada sin lo que lleva', () => {
  it('«falta_preparacion»: no cuenta como publicada y dice qué falta', () => {
    expect(sql).toContain("'resultado', 'falta_preparacion',")
    expect(sql).toContain("'22023: lleva ' || v_falta || ', sin publicar. Publicá primero lo que lleva'")
    const r = parsearResultadoLote({ lote: 'l', publicadas: 1, repetido: false, filas: [{ propuesta: 'p', resultado: 'publicada' },
      { propuesta: 'q', receta: 'r', resultado: 'falta_preparacion', detalle: '22023: lleva «Salsa ficticia», sin publicar. Publicá primero lo que lleva' }] })!
    expect(resultadoTexto(r.filas[1].resultado, r.filas[1].detalle)).toEqual({ ok: false, texto: 'No se publicó: lleva «Salsa ficticia», sin publicar. Publicá primero lo que lleva' })
    expect(fraseLote(r)).toMatch(/1 ficha publicada; 1 no se publicó/)
  })
  it('deshacer: el motivo se muestra entero; las descartadas no se cuentan como devueltas', () => {
    expect(sql).toContain("'deshechos', v_ok - v_desc,")
    expect(sql).toContain("raise exception 'No se deshizo nada: %', v_mal using errcode = '22023'")
    expect(errorEnPalabras({ code: '22023', message: 'No se deshizo nada: volvería a valer la «Plato» de antes, que lleva «Salsa», sin publicar' }, 'x').error)
      .toBe('No se deshizo nada: volvería a valer la «Plato» de antes, que lleva «Salsa», sin publicar.')
    expect(fraseDeshacer(parsearDeshacer({ lote: 'l', deshechos: 1, cambiados_despues: 0, ya_deshecho: false, descartadas: 1 })!)).toBe('1 ficha volvió a «Para publicar».')
  })
  it('ninguna migración posterior vuelve a crear esas funciones sin el freno', () => {
    const pide: Record<string, string> = { recetario_version_publicar: '_recetario_sin_publicar(', recetario_propuestas_publicar: 'falta_preparacion',
      inv_receta_lote_deshacer: '_recetario_deshacer_incompleta(', recetario_importar_lote: '_recetario_sin_publicar(',
      _inv_vinculos_lote_deshacer: '_recetario_quien_lleva(', recetario_receta_guardar: '_recetario_sin_rinde(' }
    const faltan = (f: string, t: string): string[] => Number(f.slice(0, 3)) <= 329 ? [] : Object.entries(pide)
      .filter(([fn, freno]) => new RegExp(`create\\s+(?:or\\s+replace\\s+)?function\\s+public\\.${fn}\\s*\\(`, 'i').test(t) && !t.includes(freno)).map(([fn]) => `${f}: ${fn}`)
    expect(fs.readdirSync(dir).filter(f => f.endsWith('.sql')).flatMap(f => faltan(f, fs.readFileSync(path.join(dir, f), 'utf8')))).toEqual([])
    for (const fn of Object.keys(pide)) expect(faltan('330_x.sql', `create or replace function public.${fn}(p uuid)`)).toEqual([`330_x.sql: ${fn}`])
  })
})
