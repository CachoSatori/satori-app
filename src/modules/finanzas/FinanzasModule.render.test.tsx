// @vitest-environment happy-dom
// Finanzas: cada tarjeta dice Real y Presupuesto; el real que falta o no se leyó se dice, nunca parece un cero. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

const api = vi.hoisted(() => ({ cuentas: vi.fn(), budget: vi.fn(), manual: vi.fn(), vivo: vi.fn() }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { role: 'owner' } }) }))
vi.mock('../../shared/api/finance', () => ({
  getFinanceAccounts: api.cuentas, getFinanceBudget: api.budget, getFinanceActuals: api.manual, getLiveActuals: api.vivo }))
vi.mock('../../shared/api/cash', () => ({ getAllCashMovements: async () => [] }))
vi.mock('../../shared/api/documents', () => ({ listLinkedDocs: async () => [] }))
vi.mock('../../shared/FacturaVerify', () => ({ default: () => null }))
import FinanzasModule from './FinanzasModule'

const cuenta = (id: string, name: string, section: string, sort: number) => ({ id, code: null, name, parent_id: null, section, sort, is_leaf: true })
const celda = (account_id: string, amount: number, year = 2026) => ({ account_id, year, month: 1, amount })
const BUD = [celda('venta', 1000), celda('comida', 300), celda('alquiler', 200)]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-20T18:00:00Z') })
  api.cuentas.mockResolvedValue([cuenta('venta', 'Ventas ficticias', 'income', 1), cuenta('comida', 'Comida ficticia', 'cogs', 2), cuenta('alquiler', 'Alquiler ficticio', 'expenses', 3)])
  api.budget.mockImplementation(async (y: number) => (y === 2026 ? BUD : []))
  api.manual.mockResolvedValue([])
  api.vivo.mockResolvedValue([celda('venta', 900), celda('comida', 350), celda('alquiler', 150)])
})
afterEach(() => { cleanup(); vi.useRealTimers() })

const montar = async () => { render(<MemoryRouter><FinanzasModule /></MemoryRouter>); await screen.findByRole('group', { name: 'Ingresos' }) }
const tarjeta = (n: string) => (screen.getByRole('group', { name: n }).textContent ?? '').replace(/\s+/g, ' ')
const fila = (n: string) => within(screen.getByText(n).closest('tr')!).getAllByRole('cell')
const gris = 'rgb(107, 98, 80)', verde = 'rgb(74, 124, 89)', rojo = 'rgb(194, 59, 34)'
const rgb = (c: string) => (c.startsWith('#') ? `rgb(${[1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)).join(', ')})` : c)

describe('Finanzas · real y presupuesto', () => {
  it('cada tarjeta: Real y Presupuesto rotulados, con el período', async () => {
    await montar()
    expect(tarjeta('Ingresos')).toMatch(/Año 2026.*Real al 20-ene₡ 900.*Presupuesto₡ 1.?000/)
    expect(tarjeta('Utilidad bruta')).toMatch(/₡ 550Presupuesto₡ 700/)
    expect(tarjeta('Utilidad neta')).toMatch(/₡ 400Presupuesto₡ 500/)
  })

  it('variación: vender menos, rojo; costo de más, rojo; gasto de menos, verde', async () => {
    await montar()
    expect(rgb(fila('Ventas ficticias')[3].style.color)).toBe(rojo)
    expect(rgb(fila('Comida ficticia')[3].style.color)).toBe(rojo)
    expect(rgb(fila('Alquiler ficticio')[3].style.color)).toBe(verde)
  })

  it('utilidad real negativa: se ve con su signo y en rojo', async () => {
    api.vivo.mockResolvedValue([celda('venta', 400), celda('comida', 350), celda('alquiler', 150)])
    await montar()
    expect(tarjeta('Utilidad neta')).toContain('₡ -100')
    expect(rgb(fila('Utilidad Neta')[2].style.color)).toBe(rojo)
  })

  it('falta un gasto real: lo dice y no muestra la utilidad que lo incluye', async () => {
    api.vivo.mockResolvedValue([celda('venta', 900), celda('comida', 350)])
    await montar()
    expect(screen.getByRole('status').textContent).toMatch(/Faltan gastos reales.*Una cuenta.*Alquiler ficticio/)
    expect(tarjeta('Utilidad neta')).toContain('Faltan gastosPresupuesto')
    expect(tarjeta('Utilidad bruta')).toContain('₡ 550')
    expect(tarjeta('Gastos')).toContain('Sin cargarPresupuesto₡ 200')   // no «₡ 0»
    expect(fila('Alquiler ficticio')[2].textContent).toBe('Sin cargar')
    expect(rgb(fila('Alquiler ficticio')[3].style.color)).toBe(gris)
    expect(fila('Utilidad Neta')[2].textContent).toBe('Faltan gastos')
  })

  it('falla la lectura del real: aviso visible, ningún guion en Real, y «Reintentar» lo trae', async () => {
    api.vivo.mockRejectedValueOnce(new Error('sin señal'))
    await montar()
    expect(screen.getByRole('alert').textContent).toContain('No se pudo leer el real de 2026')
    for (const n of ['Ingresos', 'Costo de ventas', 'Gastos', 'Utilidad neta']) expect(tarjeta(n)).toContain('No se pudo leer')
    expect(fila('Ventas ficticias')[2].textContent).toBe('No se leyó')
    expect(fila('Utilidad Neta')[2].textContent).toBe('No se pudo leer')
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await screen.findByRole('group', { name: 'Ingresos' })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(tarjeta('Ingresos')).toContain('₡ 900')
  })

  it('falla el presupuesto o las cuentas: aviso y ninguna tarjeta en cero', async () => {
    api.budget.mockRejectedValue(new Error('sin señal'))
    render(<MemoryRouter><FinanzasModule /></MemoryRouter>)
    expect((await screen.findByRole('alert')).textContent).toContain('No se pudo leer Finanzas 2026')
    expect(screen.queryByRole('group', { name: 'Ingresos' })).toBeNull()
  })

  it('1-ene-2027 a las 00:30 CR: arranca en 2027, sin presupuesto, y lo dice', async () => {
    vi.setSystemTime(new Date('2027-01-01T06:30:00Z'))
    api.vivo.mockResolvedValue([celda('venta', 50, 2027)])
    await montar()
    expect(api.vivo).toHaveBeenLastCalledWith(2027)
    expect(screen.getByRole('status').textContent).toContain('Sin presupuesto cargado para 2027')
    expect(tarjeta('Ingresos')).toMatch(/Año 2027.*₡ 50PresupuestoSin cargar/)
    expect(tarjeta('Utilidad neta')).toContain('Sin comprobar')
    expect(fila('Ventas ficticias')[3].textContent).toBe('—')
  })

  it('31-dic-2026 a las 23:30 CR: sigue en 2026', async () => {
    vi.setSystemTime(new Date('2027-01-01T05:30:00Z'))
    await montar()
    expect(api.vivo).toHaveBeenLastCalledWith(2026)
    expect(screen.queryByRole('option', { name: '2027' })).toBeNull()
  })
})
