// Propinas de un período (propinas.ts) y su comparación quincenal (decisión del dueño, 15-dic-2026).
//   · IGUALDAD contra el sagrado: el pozo del período === Σ calcHistory(...).totalPool de sus sesiones, al peso,
//     del período y del comparado (covered_role, USD, barra electrónica).
//   · Qué sesiones caen en la quincena y en la misma quincena del mes anterior (rangos de periodo.ts, hora CR):
//     Q1, Q2, cambio de año y febrero (28 y 29).
// Datos FICTICIOS (repo público): ids y montos inventados, sin nombres reales.
import { describe, it, expect } from 'vitest'
import { resumenPropinas, comparadoDe, type SesionFila, type EntryFila, type EmpleadoFila } from './propinas'
import { planReporte } from './periodo'
import { calcHistory } from '../../../src/shared/utils/tipCalculations'
import type { UserRole } from '../../../src/shared/types/database'

const EMPS: EmpleadoFila[] = [
  { id: 's1', full_name: 'ANA PRUEBA', role: 'salonero' },
  { id: 's2', full_name: 'LUIS EJEMPLO', role: 'salonero' },
  { id: 'b1', full_name: 'RAUL FICTICIO', role: 'barman' },
  { id: 'bb', full_name: 'TOMAS DEMO', role: 'barback' },
  { id: 'k1', full_name: 'CARLA DEMO', role: 'cocina' },
  { id: 'c1', full_name: 'IVAN MUESTRA', role: 'cajero' },
]

let n = 0
type E = { emp: string; crc?: number; usd?: number; covered?: UserRole | null; payout?: number }
function sesion(fecha: string, turno: 'AM' | 'PM', cols: Partial<SesionFila>, es: E[]): { s: SesionFila; e: EntryFila[] } {
  const id = `ses-${++n}`
  return {
    s: { id, session_date: fecha, shift_type: turno, pool_total_crc: null, pool_efectivo_crc: 0, pool_efectivo_usd: 0, pool_barra_crc: 0,
      pool_barra_electronico_crc: 0, exchange_rate: 640, ...cols },
    e: es.map((x) => ({ employee_id: x.emp, session_id: id, payout_crc: x.payout ?? 1000, tip_amount_crc: x.crc ?? 0,
      tip_amount_usd: x.usd ?? 0, covered_role: x.covered ?? null })),
  }
}

// Q2 de noviembre de 2026 (16–30) y Q2 de diciembre (16–31), con bordes y una sesión fuera de los dos rangos.
const SESIONES = [
  sesion('2026-11-15', 'PM', { pool_efectivo_crc: 999_000 }, [{ emp: 's1', crc: 1 }]),              // fuera (es Q1)
  sesion('2026-11-16', 'AM', { pool_efectivo_crc: 40_000 }, [{ emp: 's1', crc: 12_000 }, { emp: 'k1' }]),
  sesion('2026-11-16', 'PM', { pool_efectivo_crc: 60_000, pool_barra_crc: 9_000 }, [{ emp: 's2', crc: 20_000 }, { emp: 'b1' }]),
  sesion('2026-11-30', 'PM', { pool_efectivo_crc: 30_000, pool_efectivo_usd: 20, exchange_rate: 650 }, [{ emp: 's1', usd: 10 }, { emp: 'c1', crc: 3_000 }]),
  sesion('2026-12-16', 'AM', { pool_efectivo_crc: 50_000, pool_barra_electronico_crc: 7_000 }, [{ emp: 's1', crc: 15_000 }, { emp: 'bb' }]),
  // covered_role cruza sala↔barra: el barman que cubrió salonero suma su propina; el salonero que cubrió barra no.
  sesion('2026-12-24', 'PM', { pool_efectivo_crc: 80_000, pool_barra_crc: 11_000 }, [
    { emp: 'b1', covered: 'salonero', crc: 25_000 }, { emp: 's2', covered: 'barman', crc: 9_000 }, { emp: 's1', crc: 14_000 }]),
  sesion('2026-12-31', 'PM', { pool_efectivo_crc: 70_000 }, [{ emp: 's2', crc: 18_000, usd: 5 }]),
  sesion('2027-01-01', 'AM', { pool_efectivo_crc: 888_000 }, [{ emp: 's1', crc: 1 }]),              // fuera (año nuevo)
]
const todasS = SESIONES.map((x) => x.s), todasE = SESIONES.flatMap((x) => x.e)

/** Lo que hace la lectura de index.ts: sesiones con session_date entre desde y hasta (inclusive) y sus entries. */
function delRango(r: { desde: string; hasta: string }): { s: SesionFila[]; e: EntryFila[] } {
  const s = todasS.filter((x) => x.session_date >= r.desde && x.session_date <= r.hasta)
  const ids = new Set(s.map((x) => x.id))
  return { s, e: todasE.filter((x) => ids.has(x.session_id)) }
}

const rolePoints = (['salonero', 'barman', 'barback', 'runner', 'cocina', 'cajero', 'manager'] as UserRole[]).map((role) => ({ role, points: 1 }))

/** ORÁCULO (sagrado): Σ calcHistory(...).totalPool de las sesiones. Barra = efectivo + electrónica. */
function oraculo(s: SesionFila[], e: EntryFila[]): number {
  return s.reduce((acc, x) => acc + calcHistory(
    e.filter((y) => y.session_id === x.id).map((y) => ({
      employee_id: y.employee_id, hours_worked: 5, tip_amount_crc: y.tip_amount_crc ?? 0, tip_amount_usd: y.tip_amount_usd ?? 0,
      points: 1, payout_crc: y.payout_crc, covered_role: (y.covered_role ?? null) as UserRole | null,
    })),
    EMPS.map((m) => ({ id: m.id, full_name: m.full_name, role: m.role as UserRole })),
    rolePoints,
    { pool_efectivo_crc: x.pool_efectivo_crc ?? 0, pool_efectivo_usd: x.pool_efectivo_usd ?? 0,
      pool_barra_crc: (x.pool_barra_crc ?? 0) + (x.pool_barra_electronico_crc ?? 0), exchange_rate: x.exchange_rate ?? 640 },
  ).totalPool, 0)
}

describe('sin pozo guardado: el recálculo === Σ calcHistory.totalPool (sagrado), al peso', () => {
  const plan = planReporte('quincena', '2026-12', 'q2')
  const act = delRango(plan.rango), ant = delRango(plan.rangoComparado)

  it('quincena reportada (Q2 de diciembre, con covered_role y barra electrónica)', () => {
    const r = resumenPropinas(act.s, act.e, EMPS)
    expect(act.s).toHaveLength(3)
    expect(r.pool).toBe(oraculo(act.s, act.e))
    // A mano: 50.000+15.000+7.000 · 80.000+25.000+14.000+11.000 · 70.000+18.000+5·640 = 72.000 + 130.000 + 91.200.
    expect(r.pool).toBe(293_200)
  })
  it('quincena comparada (Q2 de noviembre, con USD a su tipo de cambio)', () => {
    const r = resumenPropinas(ant.s, ant.e, EMPS)
    expect(r.pool).toBe(oraculo(ant.s, ant.e))
    // 40.000+12.000 · 60.000+20.000+9.000 · 30.000+20·650+10·650+3.000 = 52.000 + 89.000 + 52.500.
    expect(r.pool).toBe(193_500)
  })
  it('todas las sesiones juntas también cuadran (la suma no pierde ni duplica)', () => {
    expect(resumenPropinas(todasS, todasE, EMPS).pool).toBe(oraculo(todasS, todasE))
  })
})

describe('manda el pozo guardado al cerrar (regla 16)', () => {
  const es: E[] = [{ emp: 's1', crc: 15_000, payout: 60_000 }, { emp: 'b1', payout: 40_000 }]
  const am = sesion('2026-12-16', 'AM', { pool_total_crc: 100_000, pool_efectivo_crc: 50_000 }, es)      // el recálculo da 65.000
  const pm = sesion('2026-12-20', 'PM', { pool_total_crc: null, pool_efectivo_crc: 30_000 }, [{ emp: 's2', crc: 5_000 }])
  const cero = sesion('2026-12-21', 'PM', { pool_total_crc: 0, pool_efectivo_crc: 7_000 }, [])
  const r = resumenPropinas([am.s, pm.s, cero.s], [...am.e, ...pm.e], EMPS)

  it('total, turnos, semanas y días salen del guardado; uno sin guardar cae al recálculo, no a cero; un 0 guardado es 0', () => {
    expect([r.pool, r.amPool, r.pmPool]).toEqual([135_000, 100_000, 35_000])
    expect(r.semanas.map((s) => [s.sem, s.total])).toEqual([['3', 135_000]])
    expect(r.diasSem.find((d) => d.dia === 'Miércoles')?.avg).toBe(100_000)
  })
  it('el % de cada sector es sobre el pozo guardado', () => {
    const solo = resumenPropinas([am.s], am.e, EMPS)
    expect(solo.sectores.map((s) => [s.rol, s.pct])).toEqual([['salonero', 60], ['barman', 40]])
  })
})

describe('días con registro y comparado', () => {
  it('dos turnos el mismo día cuentan un día; ordenados', () => {
    const r = delRango(planReporte('quincena', '2026-11', 'q2').rango)
    const p = resumenPropinas(r.s, r.e, EMPS)
    expect(p.turnos).toBe(3)
    expect(p.fechasConRegistro).toEqual(['2026-11-16', '2026-11-30'])
    expect(comparadoDe(p)).toEqual({ pool: 193_500, dias: 2, sectores: p.sectores.map(({ rol, total }) => ({ rol, total })) })
  })
  it('el comparado no lleva nada por persona (solo pozo, días y sectores)', () => {
    const c = comparadoDe(resumenPropinas(todasS, todasE, EMPS))
    expect(Object.keys(c).sort()).toEqual(['dias', 'pool', 'sectores'])
    expect(JSON.stringify(c)).not.toMatch(/PRUEBA|EJEMPLO|FICTICIO|DEMO|MUESTRA/)
  })
  it('sin sesiones: todo en cero y sin días (el correo dice «sin datos»)', () => {
    const p = resumenPropinas([], [], EMPS)
    expect(comparadoDe(p)).toEqual({ pool: 0, dias: 0, sectores: [] })
  })
})

describe('qué sesiones entran en la quincena y en la misma del mes anterior (periodo.ts)', () => {
  const pozo = (r: { desde: string; hasta: string }) => { const x = delRango(r); return resumenPropinas(x.s, x.e, EMPS) }

  it('Q2 de diciembre vs Q2 de noviembre: el 15 y el 1-ene quedan afuera; el 16 y el 31 adentro', () => {
    const plan = planReporte('quincena', '2026-12', 'q2')
    expect(pozo(plan.rango).fechasConRegistro).toEqual(['2026-12-16', '2026-12-24', '2026-12-31'])
    expect(pozo(plan.rangoComparado).fechasConRegistro).toEqual(['2026-11-16', '2026-11-30'])
  })
  it('Q1 de enero de 2027 (cambio de año) vs Q1 de diciembre de 2026', () => {
    const plan = planReporte('quincena', '2027-01', 'q1')
    expect(plan.rangoComparado).toEqual({ desde: '2026-12-01', hasta: '2026-12-15' })
    expect(pozo(plan.rango).fechasConRegistro).toEqual(['2027-01-01'])
    expect(pozo(plan.rangoComparado).turnos).toBe(0)   // sin datos del lado comparado
  })
  it('Q1 de diciembre vs Q1 de noviembre: el 15 entra, el 16 no', () => {
    const plan = planReporte('quincena', '2026-12', 'q1')
    expect(pozo(plan.rangoComparado).fechasConRegistro).toEqual(['2026-11-15'])
    expect(pozo(plan.rangoComparado).pool).toBe(999_001)
  })
  it('febrero: Q2 de marzo compara contra 16–28 (2026) y 16–29 (2028, bisiesto)', () => {
    const feb = [sesion('2026-02-28', 'PM', { pool_efectivo_crc: 10_000 }, []), sesion('2026-03-01', 'PM', { pool_efectivo_crc: 5_000 }, []),
      sesion('2028-02-29', 'PM', { pool_efectivo_crc: 20_000 }, []), sesion('2028-03-01', 'PM', { pool_efectivo_crc: 7_000 }, [])]
    const s = feb.map((x) => x.s)
    const en = (r: { desde: string; hasta: string }) => resumenPropinas(s.filter((x) => x.session_date >= r.desde && x.session_date <= r.hasta), [], EMPS)
    const m26 = planReporte('quincena', '2026-03', 'q2'), m28 = planReporte('quincena', '2028-03', 'q2')
    expect(en(m26.rangoComparado).pool).toBe(10_000)   // 2026-02-28 sí; 2026-03-01 no (es Q1 de marzo)
    expect(en(m28.rangoComparado).pool).toBe(20_000)   // 2028-02-29 sí
    expect(en(planReporte('quincena', '2026-02', 'q2').rango).fechasConRegistro).toEqual(['2026-02-28'])
  })
})
