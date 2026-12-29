// Contrato con la 311 (estático): nombres, argumentos, permisos y las claves que lee la app.
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const H = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { rpc: H.rpc } }))
import { leerAlergenos, quitarAlergeno, sumarAlergenos } from './recetarioAlergenos'

import { jefeFichas } from './recetarioJefe'

const JEFE = { local: 'l', area: 'cocina', jefes: [], fichas: [{ id: 'f', nombre: 'Plato A' }, { id: 'g', nombre: 'Plato B' }] }
const sql = readFileSync('supabase/migrations/311_alergenos_sin_confirmar.sql', 'utf8')
const X = { tipo: 'ficha' as const, id: 'r', huella: 'h' }
beforeEach(() => H.rpc.mockReset())

describe('contrato 311', () => {
  it('cada llamada manda los argumentos de la función; sacar dice cuál y con qué huella', async () => {
    H.rpc.mockImplementation(async (fn: string) => ({ data: fn === 'recetario_jefe_fichas' ? JEFE : null, error: null }))
    await sumarAlergenos(X, ['soja']); await quitarAlergeno(X, { id: 7, alergeno: 'mani' })
    await jefeFichas({ credencial: 'c' }, 'cocina', 'e')
    H.rpc.mock.calls.splice(2, 1)      // recetario_jefe_fichas: su contrato es el de la 292
    expect(H.rpc.mock.calls).toHaveLength(3)
    for (const [fn, args] of H.rpc.mock.calls) {
      const firma = sql.match(new RegExp(`create function public\\.${fn}\\(([^)]*)\\)`))![1].split(',').map(a => a.trim().split(/\s+/)[0])
      expect(Object.keys(args), fn).toEqual(firma)
    }
    expect(H.rpc.mock.calls[1][1]).toEqual({ p_sumado: 7, p_alergeno: 'mani', p_huella: 'h' })
  })
  it('la respuesta trae las claves que lee la app; para anon, solo la del jefe', () => {
    for (const k of ['puede_sumar', 'items', 'tipo', 'id', 'nombre', 'publicada', 'recetas', 'lleva', 'nombran', 'huella', 'sumados', 'alergeno', 'nombran']) expect(sql, k).toContain(`'${k}',`)
    expect(sql.match(/grant [^;]*\banon\b/g)).toEqual(['grant execute on function public.recetario_alergenos_jefe(text, text, uuid, text) to anon'])
  })
  it('no hay marca de «revisado» en la base ni en la pantalla (decisión del dueño, 23-dic): no puede quedar vieja', () => {
    for (const f of ['supabase/migrations/311_alergenos_sin_confirmar.sql', 'src/modules/recetario/alergenos/AlergenosReceta.tsx', 'src/modules/recetario/alergenos/alergenosLogica.ts', 'src/shared/api/recetarioAlergenos.ts'])
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/revisad|revisar/i)
  })
  it('sin respuesta o con una rara: error, nunca una lista vacía', async () => {
    H.rpc.mockRejectedValueOnce(new Error('red')); expect((await leerAlergenos()).ok).toBe(false)
    for (const r of [{ data: null, error: null }, { data: null, error: { code: 'PGRST202' } }]) { H.rpc.mockResolvedValueOnce(r); expect((await leerAlergenos()).ok).toBe(false) }
  })
  it('la tablet: las fichas y después sus alérgenos; si estos fallan, las fichas llegan igual y sin leer', async () => {
    let falla = false
    H.rpc.mockImplementation(async (fn: string) => fn === 'recetario_jefe_fichas' ? { data: JEFE, error: null } : falla ? { data: null, error: { code: 'PGRST202', message: 'x' } } : { data: [{ id: 'f', lleva: ['soja'], nombran: null }], error: null })
    const alergenos = async () => { const r = await jefeFichas({ credencial: 'c' }, 'cocina', 'e'); return r.ok ? r.data.fichas!.map(f => f.alergenos) : r }
    expect(await alergenos()).toEqual([{ lleva: ['soja'], nombran: null }, null])
    expect(H.rpc.mock.calls.map(c => c[0])).toEqual(['recetario_jefe_fichas', 'recetario_alergenos_jefe'])
    falla = true; expect(await alergenos()).toEqual([null, null])
  })
})
