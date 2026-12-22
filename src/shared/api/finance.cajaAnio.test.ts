// Finanzas · el real lee TODOS los movimientos de Caja del año de Costa Rica: por páginas, sin total parcial. Datos ficticios.
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface Fila { id: string; created_at: string; amount_crc: number; [k: string]: unknown }
const base = vi.hoisted(() => ({ filas: [] as unknown[], paginas: 0, fallaEn: 0, alPedir: null as ((pagina: number) => void) | null }))
// PostgREST de mentira: filtra, ordena por los criterios pedidos y corta en 1.000 sin avisar (max_rows de staging).
vi.mock('./supabase', () => ({ supabase: { from: () => {
  const filtros: ((f: Fila) => boolean)[] = [], orden: { c: string; asc: boolean }[] = []
  let r: [number, number] = [0, Infinity]
  const ms = (x: unknown) => Date.parse(String(x))
  const q = {
    select: () => q,
    gte: (c: string, v: string) => { filtros.push(f => ms(f[c]) >= ms(v)); return q },
    lt: (c: string, v: string) => { filtros.push(f => ms(f[c]) < ms(v)); return q },
    lte: (c: string, v: string) => { filtros.push(f => ms(f[c]) <= ms(v)); return q },
    order: (c: string, o: { ascending: boolean }) => { orden.push({ c, asc: o.ascending }); return q },
    range: (a: number, b: number) => { r = [a, b]; return q },
    then: (ok: (x: unknown) => unknown) => {
      base.paginas++
      base.alPedir?.(base.paginas)
      if (base.paginas === base.fallaEn) return Promise.resolve({ data: null, error: { message: 'sin señal' } }).then(ok)
      const filas = (base.filas as Fila[]).filter(f => filtros.every(g => g(f))).sort((x, y) => {
        for (const { c, asc } of orden) { const d = String(x[c]).localeCompare(String(y[c])); if (d) return asc ? d : -d }
        return (base.paginas % 2 ? 1 : -1) * x.id.localeCompare(y.id)   // empate sin desempate: cada página lo ordena distinto
      })
      return Promise.resolve({ data: filas.slice(r[0], Math.min(r[1] + 1, r[0] + 1000)), error: null }).then(ok)
    },
  }
  return q
} } }))
vi.mock('../../modules/ventas/ventasFuente', () => ({ ventasDelRango: async () => ({ dias: {} }) }))
import { getLiveActuals } from './finance'

const mov = (n: number, created_at: string, amount_crc = 1): Fila => ({ id: String(n).padStart(6, '0'), created_at, amount_crc,
  movement_type: 'egreso_operativo', subcategory: '', description: null, status: 'pagado', account_id: 'a7760' })
const total = async (year: number, month?: number) => (await getLiveActuals(year))
  .filter(c => c.account_id === 'a7760' && (month === undefined || c.month === month)).reduce((s, c) => s + c.amount, 0)

beforeEach(() => { base.filas = []; base.paginas = 0; base.fallaEn = 0; base.alPedir = null })

describe('getLiveActuals · Caja del año', () => {
  it('más filas que una página: el total incluye la última (todas con la misma hora: desempata el id)', async () => {
    base.filas = [...Array.from({ length: 1200 }, (_, i) => mov(i + 1, '2026-06-10T12:00:00Z', i + 1)), mov(0, '2026-01-05T12:00:00Z', 5000)]
    expect(await total(2026)).toBe(725_600)   // 1 + 2 + … + 1200, más 5000
    expect(base.paginas).toBe(3)
  })
  it('justo una página llena: pide la siguiente y no repite', async () => {
    base.filas = Array.from({ length: 500 }, (_, i) => mov(i, '2026-06-10T12:00:00Z'))
    expect(await total(2026)).toBe(500)
  })
  it('entra un movimiento entre una página y la otra: la fila que se repite cuenta una vez', async () => {
    base.filas = Array.from({ length: 700 }, (_, i) => mov(i, '2026-06-10T12:00:00Z', i + 1))
    base.alPedir = p => { if (p === 2) base.filas.push(mov(9999, '2026-06-11T12:00:00Z', 1_000_000)) }
    expect(await total(2026)).toBe(245_350)   // 1 + 2 + … + 700
  })
  it('un movimiento rechazado no suma', async () => {
    base.filas = [mov(1, '2026-06-10T12:00:00Z', 10), { ...mov(2, '2026-06-10T12:00:00Z', 500), status: 'rechazado' }]
    expect(await total(2026)).toBe(10)
  })
  it.each([1, 2])('falla la página %i: falla todo, sin total parcial', async n => {
    base.filas = Array.from({ length: 700 }, (_, i) => mov(i, '2026-06-10T12:00:00Z'))
    base.fallaEn = n
    await expect(getLiveActuals(2026)).rejects.toThrow('sin señal')
  })
  it('bordes del año en hora de Costa Rica', async () => {
    base.filas = [
      mov(1, '2026-01-01T05:59:59Z', 1),     // 31-dic-2025 23:59:59 CR
      mov(2, '2026-01-01T06:00:00Z', 10),    // 1-ene-2026 00:00 CR
      mov(3, '2027-01-01T00:00:00Z', 100),   // 31-dic-2026 18:00 CR
      mov(4, '2027-01-01T05:59:59.500Z', 1000), // 31-dic-2026 23:59:59,5 CR
      mov(5, '2027-01-01T06:00:00Z', 10000), // 1-ene-2027 00:00 CR
    ]
    expect(await total(2026, 1)).toBe(10)
    expect(await total(2026, 12)).toBe(1100)
    expect(await total(2027, 1)).toBe(10000)
    expect(await total(2027, 12)).toBe(0)
    expect(await total(2025, 12)).toBe(1)
  })
})
