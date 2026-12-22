// Contrato con la mig 305: qué pide la app, qué columnas usa y qué hace si la base todavía no tiene la función.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({ rpc: vi.fn(), vieja: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { rpc: H.rpc } }))
vi.mock('./tips', () => ({ getAttendanceHistory: H.vieja }))
import { getMisPropinas, mesesAtras } from './misPropinas'

const SQL = readFileSync(join(process.cwd(), 'supabase/migrations/305_lectura_cierres_e_historia.sql'), 'utf8')
const FILA = { session_date: '2026-12-01', shift_type: 'AM', employee_id: 'e1', hours_worked: 6.5, payout_crc: '1000',
               tip_amount_crc: 200, tip_amount_usd: '2.50', exchange_rate: 500 }

beforeEach(() => { H.rpc.mockReset(); H.vieja.mockReset(); vi.useRealTimers() })

describe('mis_propinas (mig 305)', () => {
  it('pide desde 12 meses atrás en día de Costa Rica (23:30 CR) y arma las filas', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-22T05:30:00Z') })
    H.rpc.mockResolvedValue({ data: [FILA], error: null })
    expect(await getMisPropinas()).toEqual([{ ...FILA, payout_crc: 1000, tip_amount_usd: 2.5, points: null }])
    expect(H.rpc).toHaveBeenCalledWith('mis_propinas', { p_desde: '2025-12-21' })
    expect(H.vieja).not.toHaveBeenCalled()
  })
  it('la base devuelve exactamente las columnas que la app usa, sin el pozo', () => {
    const cols = /returns table \(([\s\S]*?)\)\nlanguage/.exec(SQL)![1].split(',').map(c => c.trim().split(/\s+/)[0])
    expect(cols).toEqual(Object.keys(FILA))
  })
  it('sin la función en la base (la app llegó antes): usa la lectura de siempre', async () => {
    H.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'x' } })
    H.vieja.mockResolvedValue([{ ...FILA, points: 1 }])
    expect(await getMisPropinas(12)).toHaveLength(1)
    expect(H.vieja).toHaveBeenCalledWith(12)
  })
  it('otro error se dice: nunca una lista vacía ni la lectura vieja', async () => {
    H.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'no' } })
    await expect(getMisPropinas()).rejects.toThrow('no')
    expect(H.vieja).not.toHaveBeenCalled()
  })
  it('mesesAtras no se pasa de mes', () => {
    expect(mesesAtras('2028-02-29', 12)).toBe('2027-02-28')
    expect(mesesAtras('2026-03-31', 1)).toBe('2026-02-28')
    expect(mesesAtras('2026-01-15', 12)).toBe('2025-01-15')
  })
})
