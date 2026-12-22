// Finanzas · color por tipo de cuenta, año de Costa Rica y gastos sin real. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { todayCR } from '../../shared/utils'
import type { FinanceAccount } from '../../shared/api/finance'
import { aniosDisponibles, colorVariacion, gastosSinReal, GRIS, mesesEmpezados, periodoTexto, ROJO, rotuloReal, VERDE } from './finanzasLogica'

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
  })
})

describe('gastosSinReal', () => {
  const cuenta = (id: string, section: string, is_leaf = true): FinanceAccount => ({ id, code: null, name: id, parent_id: null, section, sort: 1, is_leaf })
  const cuentas = [cuenta('venta', 'income'), cuenta('comida', 'cogs'), cuenta('alquiler', 'expenses'), cuenta('grupo', 'expenses', false)]
  const celda = (account_id: string, month: number, amount = 10) => ({ account_id, year: 2026, month, amount })
  const bud = [celda('venta', 1), celda('comida', 1), celda('comida', 2), celda('alquiler', 1), celda('alquiler', 2), celda('alquiler', 3), celda('grupo', 1)]
  it('marca la cuenta a la que le falta un mes; no mira ingresos, grupos ni meses que no empezaron', () => {
    const act = [celda('comida', 1), celda('comida', 2), celda('alquiler', 1)]
    expect(gastosSinReal(cuentas, bud, act, [1, 2]).map(a => a.id)).toEqual(['alquiler'])
    expect(gastosSinReal(cuentas, bud, act, [1])).toEqual([])
  })
})
