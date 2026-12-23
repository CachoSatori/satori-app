// Contrato con la 311 (estático): nombres, argumentos, permisos y las claves que lee la app.
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const H = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { rpc: H.rpc } }))
import { leerAlergenos, marcarRevisado, quitarAlergeno, sumarAlergenos } from './recetarioAlergenos'

const sql = readFileSync('supabase/migrations/311_alergenos_sin_confirmar.sql', 'utf8')
const X = { tipo: 'ficha' as const, id: 'r', huella: 'h' }
beforeEach(() => H.rpc.mockReset())

describe('contrato 311', () => {
  it('cada llamada manda los argumentos de la función; sacar dice cuál y con qué huella', async () => {
    H.rpc.mockResolvedValue({ data: null, error: null })
    await sumarAlergenos(X, ['soja']); await quitarAlergeno(X, { id: 7, alergeno: 'mani' }); await marcarRevisado(X)
    expect(H.rpc.mock.calls).toHaveLength(3)
    for (const [fn, args] of H.rpc.mock.calls) {
      const firma = sql.match(new RegExp(`create function public\\.${fn}\\(([^)]*)\\)`))![1].split(',').map(a => a.trim().split(/\s+/)[0])
      expect(Object.keys(args), fn).toEqual(firma)
    }
    expect(H.rpc.mock.calls[1][1]).toEqual({ p_sumado: 7, p_alergeno: 'mani', p_huella: 'h' })
  })
  it('la respuesta trae las claves que lee la app; nada es para anon', () => {
    for (const k of ['puede_sumar', 'items', 'tipo', 'id', 'nombre', 'publicada', 'recetas', 'lleva', 'nombran', 'huella', 'sumados', 'alergeno', 'revisado_en']) expect(sql, k).toContain(`'${k}',`)
    expect(sql).not.toMatch(/grant [^;]*\banon\b/)
  })
  it('sin respuesta o con una rara: error, nunca una lista vacía', async () => {
    H.rpc.mockRejectedValueOnce(new Error('red')); expect((await leerAlergenos()).ok).toBe(false)
    for (const r of [{ data: null, error: null }, { data: null, error: { code: 'PGRST202' } }]) { H.rpc.mockResolvedValueOnce(r); expect((await leerAlergenos()).ok).toBe(false) }
  })
})
