// Contrato con la 311 (estático): nombres, argumentos, permisos y la forma de la respuesta que lee la pantalla.
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const H = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { rpc: H.rpc } }))
import { confirmarAlergenos, leerAlergenos } from './recetarioAlergenos'

const sql = readFileSync('supabase/migrations/311_alergenos_sin_confirmar.sql', 'utf8')
beforeEach(() => H.rpc.mockReset())

describe('contrato 311', () => {
  it('confirmar manda los argumentos de la función', async () => {
    H.rpc.mockResolvedValue({ data: {}, error: null })
    expect(await confirmarAlergenos('i', ['soja'], [], true)).toEqual({ ok: true, dato: true })
    const [fn, args] = H.rpc.mock.calls[0]
    const firma = sql.match(new RegExp(`create function public\\.${fn}\\(([^)]*)\\)`))![1].split(',').map(a => a.trim().split(/\s+/)[0])
    expect(Object.keys(args)).toEqual(firma)
  })
  it('la respuesta de la base trae las claves que lee la app', () => {
    const cuerpo = sql.slice(sql.indexOf('create function public.recetario_alergenos()'), sql.indexOf('-- ── 5.'))
    for (const k of ['puede_confirmar', 'insumos', 'fichas', 'id', 'nombre', 'alergenos', 'confirmado', 'confirmado_en', 'confirmado_por', 'recetas', 'publicadas',
      'receta', 'publicada', 'confirmada', 'contiene', 'faltan', 'preparaciones', 'dudas']) expect(cuerpo, k).toContain(`'${k}',`)
  })
  it('confirma solo el owner y nada es para anon', () => {
    expect(sql).toMatch(/_recetario_rol\(\), ''\) <> 'owner' then\s+raise exception 'Los alérgenos/)
    expect(sql).not.toMatch(/grant execute[^;]*\banon\b/)
  })
  it('sin respuesta o con una rara: error, nunca una lista vacía', async () => {
    H.rpc.mockRejectedValueOnce(new Error('red')); expect((await leerAlergenos()).ok).toBe(false)
    H.rpc.mockResolvedValueOnce({ data: null, error: null }); expect((await leerAlergenos()).ok).toBe(false)
    H.rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'no existe' } }); expect((await leerAlergenos()).ok).toBe(false)
  })
})
