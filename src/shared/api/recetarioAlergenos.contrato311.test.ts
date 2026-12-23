// Contrato con la 311 (estático): nombres, argumentos, permisos y la forma de la respuesta que lee la pantalla.
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const H = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { rpc: H.rpc } }))
import { confirmarAlergenos, declararFicha, leerAlergenos, leerFichaAlergenos, quitarDeclaracion } from './recetarioAlergenos'

const sql = readFileSync('supabase/migrations/311_alergenos_sin_confirmar.sql', 'utf8')
beforeEach(() => H.rpc.mockReset())

describe('contrato 311', () => {
  it('cada llamada manda los argumentos de la función', async () => {
    H.rpc.mockResolvedValue({ data: {}, error: null })
    expect(await confirmarAlergenos('i', ['soja'], { nombre: 'Uno', alergenos: [] })).toEqual({ ok: true, dato: true })
    await declararFicha({ receta: 'r', version: 'v', huella: 'h' }, [], [], [])
    await quitarDeclaracion('r')
    await leerFichaAlergenos('r')
    expect(H.rpc.mock.calls).toHaveLength(4)
    for (const [fn, args] of H.rpc.mock.calls) {
      const firma = sql.match(new RegExp(`create function public\\.${fn}\\(([^)]*)\\)`))![1].split(',').map(a => a.trim().split(/\s+/)[0])
      expect(Object.keys(args), fn).toEqual(firma)
    }
    expect(H.rpc.mock.calls[0][1].p_nombre).toBe('Uno')
  })
  it('la respuesta de la base trae las claves que lee la app', () => {
    const cuerpo = sql.slice(sql.indexOf('create function public.recetario_alergenos()'), sql.indexOf('-- El owner declara la lista ENTERA'))
    for (const k of ['puede_confirmar', 'insumos', 'fichas', 'id', 'nombre', 'alergenos', 'confirmado', 'confirmado_en', 'confirmado_por', 'recetas', 'publicadas',
      'receta', 'publicada', 'confirmada', 'contiene', 'faltan', 'preparaciones', 'dudas', 'en_texto', 'activa', 'version', 'huella', 'en_escrito', 'lleva', 'textos', 'propia', 'origen', 'pasos', 'cuidado', 'notas', 'nombra', 'puede_declarar']) expect(cuerpo, k).toContain(`'${k}',`)
  })
  it('confirma y declara solo el owner y nada es para anon', () => {
    expect(sql.match(/_recetario_rol\(\), ''\) <> 'owner' then/g)).toHaveLength(3)
    expect(sql).toMatch(/_recetario_rol\(\), ''\) <> 'owner' then\s+raise exception 'Los alérgenos/)
    expect(sql).not.toMatch(/grant execute[^;]*\banon\b/)
  })
  it('sin respuesta o con una rara: error, nunca una lista vacía', async () => {
    H.rpc.mockRejectedValueOnce(new Error('red')); expect((await leerAlergenos()).ok).toBe(false)
    H.rpc.mockResolvedValueOnce({ data: null, error: null }); expect((await leerAlergenos()).ok).toBe(false)
    H.rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'no existe' } }); expect((await leerAlergenos()).ok).toBe(false)
  })
})
