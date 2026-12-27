// Qué filas entran al correo de propinas (lecturaPropinas.ts): turnos cerrados, del local y del período, con el pozo guardado.
// La base simulada filtra de verdad y devuelve solo las columnas pedidas. Datos FICTICIOS.
import { describe, expect, it } from 'vitest'
import { calcPropinas } from './lecturaPropinas'
import { LOCAL } from './ventasPos'

type Fila = Record<string, unknown>
const turno = (id: string, session_date: string, o: Fila = {}): Fila => ({ id, session_date, status: 'closed', location_id: LOCAL, shift_type: 'PM', exchange_rate: 640,
  pool_total_crc: 100_000, pool_efectivo_crc: 10_000, pool_efectivo_usd: 0, pool_barra_crc: 0, pool_barra_electronico_crc: 0, ...o })
const pago = (session_id: string, o: Fila = {}): Fila => ({ session_id, employee_id: 'e1', payout_crc: 100_000, tip_amount_crc: 2_000, tip_amount_usd: 0, covered_role: null, ...o })
const TABLAS: Record<string, Fila[]> = {
  tip_sessions: [turno('a', '2026-11-01'), turno('b', '2026-11-30', { pool_total_crc: null }), turno('antes', '2026-10-31'), turno('despues', '2026-12-01'),
    turno('abierto', '2026-11-15', { status: 'open' }), turno('ajeno', '2026-11-15', { location_id: 'otro-local' })],
  tip_entries: [pago('a'), pago('b', { payout_crc: 12_000 }), pago('ajeno', { payout_crc: 999_000 })],
  employees: [{ id: 'e1', full_name: 'PERSONA FICTICIA', role: 'salonero' }],
}
function base(falla = '') {
  return { from: (t: string) => {
    let filas = TABLAS[t], cols: string[] = []
    const q = {
      select: (c: string) => { cols = c.split(',').map((x) => x.trim()); return q },
      eq: (c: string, v: unknown) => { filas = filas.filter((f) => f[c] === v); return q },
      in: (c: string, v: unknown[]) => { filas = filas.filter((f) => v.includes(f[c])); return q },
      gte: (c: string, v: string) => { filas = filas.filter((f) => String(f[c]) >= v); return q },
      lte: (c: string, v: string) => { filas = filas.filter((f) => String(f[c]) <= v); return q },
      then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve(t === falla ? { data: null, error: { message: 'falló' } }
        : { data: filas.map((f) => Object.fromEntries(cols.map((c) => [c, f[c]]))), error: null }).then(ok, ko),
    }
    return q
  } }
}
const NOV = { desde: '2026-11-01', hasta: '2026-11-30' }

describe('calcPropinas', () => {
  it('turnos cerrados del mes y del local, con el pozo guardado; el que no lo tiene, recalculado', async () => {
    const p = await calcPropinas(base(), NOV)
    expect([p.turnos, p.pool]).toEqual([2, 112_000])   // 100.000 guardado + (10.000 + 2.000)
    expect(p.topProp.map((x) => x.take)).toEqual([112_000])
    expect(p.fechasConRegistro).toEqual(['2026-11-01', '2026-11-30'])
  })
  it('sin turnos: vacío', async () => expect((await calcPropinas(base(), { desde: '2026-09-01', hasta: '2026-09-30' })).turnos).toBe(0))
  it.each(['tip_sessions', 'tip_entries', 'employees'])('si falla %s, corta: no sale un correo a medias', async (t) => {
    await expect(calcPropinas(base(t), NOV)).rejects.toThrow(`lectura ${t}`)
  })
})
