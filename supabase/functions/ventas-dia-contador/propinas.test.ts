// Propinas por empleado para el contador (16-dic): montos = lo REPARTIDO (payout guardado), igual que
// Propinas → Quincenal (repartoPagado de la app); borde de quincena, bajas, sin turnos, sin dato guardado,
// y el Excel se abre con SheetJS. Datos ficticios.
import { describe, it, expect, vi } from 'vitest'
import * as XLSX from 'xlsx'
vi.mock('../../../src/shared/api/supabase', () => ({ supabase: null }))
import { repartoPagado } from '../../../src/modules/tips/repartoPagado'
import { ROLE_LABELS } from '../../../src/shared/constants'
import type { UserRole } from '../../../src/shared/types/database'
import { armarPropinas, ETIQUETA_ROL, localDeNombre, SIN_FICHA, type EmpleadoP, type EntradaP } from './propinas.ts'
import { aXlsxPropinas, COLUMNAS_PROPINAS_FIJAS, FILA_ENCABEZADO_XLSX, letra } from './archivos.ts'
import { propinasDeQuincena } from './lecturaPropinas.ts'

const Q1 = { desde: '2026-12-01', hasta: '2026-12-15' }
const Q2 = { desde: '2026-12-16', hasta: '2026-12-31' }
const EMP: EmpleadoP[] = [
  { id: 'e1', full_name: 'Ana Ficticia', role: 'salonero', is_active: true },
  { id: 'e2', full_name: 'Beto Ficticio', role: 'barman', is_active: true },
  { id: 'e3', full_name: 'Caro Ficticia', role: 'salonero', is_active: false },   // dada de baja
  { id: 'e4', full_name: 'Dani Ficticio', role: 'runner', is_active: true },
]
const SES = [
  { id: 's1', session_date: '2026-12-01', pool_total_crc: 30000, pool_efectivo_crc: 20000, pool_efectivo_usd: 0, pool_barra_crc: 10000, exchange_rate: 500 },
  { id: 's2', session_date: '2026-12-15', pool_total_crc: 20001, pool_efectivo_crc: 15001, pool_efectivo_usd: 0, pool_barra_crc: 5000, exchange_rate: 500 },
  { id: 's3', session_date: '2026-12-16', pool_total_crc: 9999, pool_efectivo_crc: 9999, pool_efectivo_usd: 0, pool_barra_crc: 0, exchange_rate: 500 },
]
const ent = (session_id: string, employee_id: string, payout_crc: number | null, covered_role: string | null = null, hours_worked = 6): EntradaP & { tip_amount_crc: number; tip_amount_usd: number; points: number | null } =>
  ({ session_id, employee_id, payout_crc, hours_worked, covered_role, tip_amount_crc: 0, tip_amount_usd: 0, points: null })
const ENT = [
  ent('s1', 'e1', 10000.4), ent('s1', 'e2', 10000), ent('s1', 'e3', 9999.6),
  ent('s2', 'e1', 7500.5), ent('s2', 'e2', 5000), ent('s2', 'e4', 7500, 'salonero', 5.5),
  ent('s3', 'e1', 9999),
]

describe('armarPropinas: igual a lo repartido', () => {
  const p = armarPropinas(SES, ENT, EMP, Q1)
  it('cada persona = Σ de su payout guardado de la quincena, como Propinas → Quincenal (repartoPagado)', () => {
    // La pantalla: por turno, repartoPagado(...).rows[].payout_crc, sumado por empleado (TipQuincenal).
    const pantalla = new Map<string, number>()
    for (const s of SES.filter(x => x.session_date <= Q1.hasta)) {
      const c = repartoPagado(s, ENT.filter(e => e.session_id === s.id).map(e => ({ ...e, hours_worked: e.hours_worked ?? 0, covered_role: e.covered_role as UserRole | null })),
        EMP.map(e => ({ id: e.id, full_name: e.full_name, role: e.role as UserRole })), [{ role: 'salonero', points: 10 }, { role: 'runner', points: 5 }])
      for (const r of c.rows) pantalla.set(r.employeeName, (pantalla.get(r.employeeName) ?? 0) + r.payout_crc)
    }
    expect(Object.fromEntries(p.filas.map(f => [f.nombre, f.total]))).toEqual(Object.fromEntries(pantalla))
    expect(p.pagado).toBe([...pantalla.values()].reduce((a, b) => a + b, 0))
  })
  it('totales, pozo guardado y redondeo a colones por entrada', () => {
    expect(p.filas.map(f => [f.nombre, f.total])).toEqual([
      ['Ana Ficticia', 10000 + 7501], ['Beto Ficticio', 15000], ['Caro Ficticia', 10000], ['Dani Ficticio', 7500],
    ])
    expect(p.pagado).toBe(50001)
    expect(p.pozo).toBe(50001)
    expect(p.turnos).toBe(2)
  })
  it('columnas por rol efectivo (covered_role ?? rol), turnos, días y horas', () => {
    expect(p.roles).toEqual(['salonero', 'barman'])
    const dani = p.filas.find(f => f.nombre === 'Dani Ficticio')!
    expect(dani.porRol).toEqual({ salonero: 7500 })
    const ana = p.filas.find(f => f.nombre === 'Ana Ficticia')!
    expect([ana.turnos, ana.dias, ana.horas]).toEqual([2, 2, 12])
  })
  it('empleado dado de baja: sale con lo que cobró y la marca', () => {
    expect(p.filas.find(f => f.nombre === 'Caro Ficticia')).toMatchObject({ baja: true, total: 10000 })
    expect(p.filas.filter(f => f.baja)).toHaveLength(1)
  })
  it('borde: el 15 entra en la 1.ª, el 16 en la 2.ª (y nada se cuenta dos veces)', () => {
    const p2 = armarPropinas(SES, ENT, EMP, Q2)
    expect(p2.turnos).toBe(1)
    expect(p2.filas).toEqual([expect.objectContaining({ nombre: 'Ana Ficticia', total: 9999 })])
    expect(p.pagado + p2.pagado).toBe(armarPropinas(SES, ENT, EMP, { desde: '2026-12-01', hasta: '2026-12-31' }).pagado)
  })
  it('quincena sin turnos: vacío, sin error', () => {
    const v = armarPropinas(SES, ENT, EMP, { desde: '2026-11-16', hasta: '2026-11-30' })
    expect(v).toEqual({ filas: [], roles: [], turnos: 0, pagado: 0, pozo: 0, pozoSinDato: 0, sinDato: 0 })
  })
  it('sin payout guardado: suma 0 y se cuenta; sin ficha: rótulo propio', () => {
    const r = armarPropinas([SES[0]], [ent('s1', 'e1', null), ent('s1', 'zz', 500)], EMP, Q1)
    expect(r.sinDato).toBe(1)
    expect(r.filas.find(f => f.nombre === 'Ana Ficticia')!.total).toBe(0)
    expect(r.filas.find(f => f.nombre === SIN_FICHA)!.total).toBe(500)
  })
  it('las etiquetas de rol son las de la app', () => expect(ETIQUETA_ROL).toEqual(ROLE_LABELS))
})

describe('localDeNombre', () => {
  const L = [{ id: 'a', name: 'Satori Santa Teresa' }, { id: 'b', name: 'Nosara' }]
  it('por slug exacto o terminado en -local', () => {
    expect(localDeNombre(L, 'santa-teresa')).toBe('a')
    expect(localDeNombre(L, 'nosara')).toBe('b')
    expect(localDeNombre(L, 'teresa-x')).toBeNull()
  })
  it('ambiguo → null (no adivina)', () => expect(localDeNombre([...L, { id: 'c', name: 'Otra Santa Teresa' }], 'santa-teresa')).toBeNull())
})

describe('Excel de propinas', () => {
  const p = armarPropinas(SES, ENT, EMP, Q1)
  const wb = XLSX.read(aXlsxPropinas(p, '2026-12-1', 'Título', 'Sub'), { type: 'array', cellFormula: true })
  const ws = wb.Sheets[wb.SheetNames[0]]
  it('hoja, encabezado, una fila por persona y TOTAL = lo repartido (con fórmula)', () => {
    expect(wb.SheetNames).toEqual(['Propinas 2026-12-1'])
    const enc = FILA_ENCABEZADO_XLSX
    const cols = [...COLUMNAS_PROPINAS_FIJAS, 'Salonero (₡)', 'Barman (₡)', 'Total (₡)']
    cols.forEach((c, j) => expect(ws[`${letra(j)}${enc}`].v).toBe(c))
    expect(ws[`A${enc + 1}`].v).toBe('Ana Ficticia')
    expect(ws[`B${enc + 3}`].v).toBe('Baja')
    const tot = ws[`H${enc + 5}`]
    expect(ws[`A${enc + 5}`].v).toBe('TOTAL')
    expect(tot.v).toBe(50001)
    expect(tot.f).toBe(`SUM(H${enc + 1}:H${enc + 4})`)
  })
  it('sin turnos: el Excel abre y lo dice', () => {
    const v = armarPropinas([], [], [], Q1)
    const w = XLSX.read(aXlsxPropinas(v, '2026-12-1', 'T', 'S'), { type: 'array' })
    const s = w.Sheets[w.SheetNames[0]]
    expect(XLSX.utils.sheet_to_csv(s)).toMatch(/Sin turnos cerrados en la quincena/)
  })
  it('si no cuadra con el pozo, lo dice con la diferencia', () => {
    const r = armarPropinas([SES[0]], [ent('s1', 'e1', 30001)], EMP, Q1)
    const w = XLSX.read(aXlsxPropinas(r, 'k', 'T', 'S'), { type: 'array' })
    expect(XLSX.utils.sheet_to_csv(w.Sheets[w.SheetNames[0]])).toMatch(/Diferencia repartido − pozo: ₡1 /)
  })
  it('letra(): A, Z, AA', () => expect([letra(0), letra(25), letra(26)]).toEqual(['A', 'Z', 'AA']))
})

describe('lectura (sin red): filtros y columnas', () => {
  it('turnos cerrados del local y la quincena; employees solo id, nombre, rol y activo', async () => {
    const llamadas: Array<{ t: string; ops: string[] }> = []
    const datos: Record<string, Record<string, unknown>[]> = {
      locations: [{ id: 'L1', name: 'Satori Santa Teresa' }],
      tip_sessions: [SES[0]], tip_entries: [ENT[0]], employees: [EMP[0]],
    }
    const sb = { from: (t: string) => {
      const reg = { t, ops: [] as string[] }; llamadas.push(reg)
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'gte', 'lte', 'in', 'order']) q[m] = (...a: unknown[]) => { reg.ops.push(`${m}:${JSON.stringify(a)}`); return q }
      q.range = async () => ({ data: datos[t], error: null })
      return q
    } }
    const r = await propinasDeQuincena(sb, Q1, 'santa-teresa')
    expect(r.pagado).toBe(10000)
    const ses = llamadas.find(l => l.t === 'tip_sessions')!.ops
    expect(ses).toEqual(expect.arrayContaining(['eq:["status","closed"]', 'eq:["location_id","L1"]', 'gte:["session_date","2026-12-01"]', 'lte:["session_date","2026-12-15"]']))
    expect(llamadas.find(l => l.t === 'employees')!.ops[0]).toBe('select:["id, full_name, role, is_active"]')
    await expect(propinasDeQuincena(sb, Q1, 'nosara')).rejects.toThrow(/local/)
  })
})

describe('ronda 2 del verificador', () => {
  it('homónimos: el puesto solo cuando chocan; si aún chocan, el final del id', () => {
    const emp: EmpleadoP[] = [
      { id: 'id-aaaa', full_name: 'Ana Ficticia', role: 'salonero', is_active: true },
      { id: 'id-bbbb', full_name: 'Ana Ficticia', role: 'barman', is_active: true },
      { id: 'id-cccc', full_name: 'Ana Ficticia', role: 'barman', is_active: false },
      { id: 'id-dddd', full_name: 'Beto Ficticio', role: 'salonero', is_active: true },
    ]
    const p = armarPropinas([SES[0]], emp.map((e, k) => ent('s1', e.id, 100 * (k + 1))), emp, Q1)
    const nombres = p.filas.map(f => f.nombre).sort()
    expect(nombres).toEqual(['Ana Ficticia (Barman · bbbb)', 'Ana Ficticia (Barman · cccc)', 'Ana Ficticia (Salonero)', 'Beto Ficticio'])
    expect(new Set(nombres).size).toBe(4)
  })
})
