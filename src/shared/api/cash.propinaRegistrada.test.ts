// ¿Ese turno ya tiene su propina registrada en Caja? Se pregunta a la base, sin copia guardada. Datos ficticios.
import { beforeEach, expect, it, vi } from 'vitest'
type Fila = Record<string, unknown>
const H = vi.hoisted(() => ({ tablas: {} as Record<string, unknown[]>, falla: '' }))
vi.mock('./supabase', () => ({ supabase: { from: (t: string) => {
  const f: ((x: Fila) => boolean)[] = []
  const r = () => (H.falla === t ? { data: null, error: { message: 'sin red' } } : { data: (H.tablas[t] as Fila[]).filter(x => f.every(g => g(x))), error: null })
  const q = {
    select: () => q, limit: () => q,
    eq: (c: string, v: unknown) => { f.push(x => x[c] === v); return q }, neq: (c: string, v: unknown) => { f.push(x => x[c] !== v); return q },
    maybeSingle: async () => { const x = r(); return { ...x, data: x.data?.[0] ?? null } },
    then: (ok: (x: unknown) => unknown) => Promise.resolve(r()).then(ok),
  }
  return q
} } }))
vi.mock('../offline/cache', () => ({ cachedFetch: async () => { throw new Error('no va por la copia guardada') } }))
import { propinaRegistradaEnServidor } from './cash'

const D = 'Propinas turno 2026-08-10 Noche'
const mov = (c: Fila = {}) => ({ id: 'm', subcategory: 'Propinas por turno', description: D, location_id: 'a', status: 'aprobado', ...c })
const hay = (...m: Fila[]) => { H.tablas.cash_movements = m; return propinaRegistradaEnServidor('t', D) }
beforeEach(() => { H.falla = ''; H.tablas = { tip_sessions: [{ id: 't', location_id: 'a' }, { id: 'u', location_id: 'b' }], cash_movements: [] } })

it('pagado o pendiente: sí', async () => { expect(await hay(mov())).toBe('registrada'); expect(await hay(mov({ status: 'pendiente' }))).toBe('registrada') })
it.each([['sin movimientos', []], ['rechazado', [mov({ status: 'rechazado' })]], ['otro turno', [mov({ description: 'Propinas turno 2026-08-10 Mediodía' })]],
  ['otro local', [mov({ location_id: 'b' })]], ['otra cosa con el mismo texto', [mov({ subcategory: 'Otros' })]]])('%s: no', async (_n, m) => { expect(await hay(...m)).toBe('libre') })
it.each(['tip_sessions', 'cash_movements'])('si falla %s, falla: nunca «no está»', async t => { H.falla = t; await expect(hay(mov())).rejects.toThrow() })
it('sin sesión de usuario la base devuelve vacío sin error: tampoco es «no está»', async () => { H.tablas.tip_sessions = []; await expect(hay()).rejects.toThrow() })
it('turno borrado: lo dice, porque los demás turnos sí se ven', async () => { H.tablas.tip_sessions = [{ id: 'u', location_id: 'a' }]; expect(await hay()).toBe('sin_turno') })
