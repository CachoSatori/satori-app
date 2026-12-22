// Finanzas · color por tipo de cuenta, año de Costa Rica y gastos sin real. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { todayCR } from '../../shared/utils'
import type { FinanceAccount } from '../../shared/api/finance'
import { aniosDisponibles, colorVariacion, gastosSinReal, GRIS, mesesEmpezados, periodoEnCurso, periodoTexto, ROJO, rotuloPresupuesto,
  rotuloReal, totalSeccion, valorConHijas, VERDE } from './finanzasLogica'

describe('color de la variación', () => {
  it.each([
    ['income', 100, VERDE], ['income', -100, ROJO],
    ['cogs', 100, ROJO], ['cogs', -100, VERDE],
    ['expenses', 100, ROJO], ['expenses', -100, VERDE],
    ['income', 0, GRIS], [null, 100, GRIS],
  ])('%s %d', (seccion, variacion, color) => expect(colorVariacion(seccion, variacion)).toBe(color))
})

describe('año según Costa Rica', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })
  it('31-dic-2026 a las 23:30 CR (ya es 2027 en UTC): el año actual sigue siendo 2026', () => {
    vi.setSystemTime(new Date('2027-01-01T05:30:00Z'))
    expect(aniosDisponibles(todayCR())).toEqual([2026, 2025, 2024, 2023])
  })
  it('1-ene-2027 a las 00:30 CR: aparece 2027 y es el primero', () => {
    vi.setSystemTime(new Date('2027-01-01T06:30:00Z'))
    expect(aniosDisponibles(todayCR())).toEqual([2027, 2026, 2025, 2024, 2023])
  })
})

describe('período', () => {
  it('meses empezados: el año en curso llega hasta hoy; uno pasado, entero; uno futuro, ninguno', () => {
    expect(mesesEmpezados(2026, 0, '2026-03-05')).toEqual([1, 2, 3])
    expect(mesesEmpezados(2025, 0, '2026-03-05')).toHaveLength(12)
    expect(mesesEmpezados(2026, 4, '2026-03-05')).toEqual([])
    expect(mesesEmpezados(2026, 2, '2026-03-05')).toEqual([2])
  })
  it('rótulos', () => {
    expect(periodoTexto(2026, 0)).toBe('Año 2026')
    expect(periodoTexto(2026, 12)).toBe('Dic 2026')
    expect(rotuloReal(2026, 0, '2026-12-21')).toBe('Real al 21-dic')
    expect(rotuloReal(2026, 11, '2026-12-21')).toBe('Real')
    expect(rotuloReal(2025, 12, '2026-12-21')).toBe('Real')
    expect(rotuloPresupuesto(2026, 0, '2026-12-21')).toBe('Presupuesto del año completo')
    expect(rotuloPresupuesto(2026, 12, '2026-12-21')).toBe('Presupuesto del mes completo')
    expect(rotuloPresupuesto(2026, 11, '2026-12-21')).toBe('Presupuesto')
  })
  it('en curso: el año y el mes de hoy; el 31-dic todavía, el 1-ene ya no', () => {
    expect([periodoEnCurso(2026, 0, '2026-12-31'), periodoEnCurso(2026, 12, '2026-12-31')]).toEqual([true, true])
    expect([periodoEnCurso(2026, 0, '2027-01-01'), periodoEnCurso(2026, 12, '2027-01-01'), periodoEnCurso(2026, 1, '2027-01-01')]).toEqual([false, false, false])
  })
})

describe('gastosSinReal', () => {
  const cuenta = (id: string, section: string, is_leaf = true): FinanceAccount => ({ id, code: null, name: id, parent_id: null, section, sort: 1, is_leaf })
  const cuentas = [cuenta('venta', 'income'), cuenta('comida', 'cogs'), cuenta('alquiler', 'expenses'), cuenta('grupo', 'expenses', false)]
  const celda = (account_id: string, month: number, amount = 10) => ({ account_id, year: 2026, month, amount })
  const bud = [celda('venta', 1), celda('comida', 1), celda('comida', 2), celda('alquiler', 1), celda('alquiler', 2), celda('alquiler', 3)]
  it('marca la cuenta a la que le falta un mes y desde cuál; no mira ingresos ni meses que no empezaron', () => {
    const act = [celda('comida', 1), celda('comida', 2), celda('alquiler', 1)]
    expect(gastosSinReal(cuentas, bud, act, [1, 2]).map(f => [f.cuenta.id, f.desde])).toEqual([['alquiler', 2]])
    expect(gastosSinReal(cuentas, bud, act, [1])).toEqual([])
  })
})

describe('encabezados con monto propio', () => {
  const c = (id: string, parent_id: string | null, is_leaf: boolean): FinanceAccount => ({ id, code: null, name: id, parent_id, section: 'expenses', sort: 1, is_leaf })
  const cuentas = [c('gastos', null, false), c('operativos', 'gastos', false), c('luz', 'operativos', true)]
  const hijas = { gastos: [cuentas[1]], operativos: [cuentas[2]] }
  const montos = { operativos: 30, luz: 12 }
  it('el encabezado suma lo propio más sus hijas, y la sección cuenta cada monto una sola vez', () => {
    expect(valorConHijas('operativos', hijas, montos)).toBe(42)
    expect(valorConHijas('gastos', hijas, montos)).toBe(42)
    expect(totalSeccion(cuentas, 'expenses', montos)).toBe(42)
    expect(totalSeccion(cuentas, 'income', montos)).toBe(0)
  })
})
