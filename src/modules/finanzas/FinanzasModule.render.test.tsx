// @vitest-environment happy-dom
// Finanzas: cada tarjeta dice Real y Presupuesto; el real que falta o no se leyó se dice, nunca parece un cero. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

const api = vi.hoisted(() => ({ cuentas: vi.fn(), budget: vi.fn(), manual: vi.fn(), vivo: vi.fn(), porId: vi.fn(), docs: vi.fn() }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { role: 'owner' } }) }))
vi.mock('../../shared/api/finance', () => ({
  getFinanceAccounts: api.cuentas, getFinanceBudget: api.budget, getFinanceActuals: api.manual, getLiveActuals: api.vivo }))
vi.mock('../../shared/api/movimientosLivianos', () => ({ getMovimientosPorId: api.porId }))
vi.mock('../../shared/api/documents', () => ({ listLinkedDocs: api.docs }))
vi.mock('../../shared/FacturaVerify', () => ({ default: () => null }))
import FinanzasModule from './FinanzasModule'

const cuenta = (id: string, name: string, section: string, sort: number) => ({ id, code: null, name, parent_id: null, section, sort, is_leaf: true })
const celda = (account_id: string, amount: number, year = 2026) => ({ account_id, year, month: 1, amount })
const BUD = [celda('ventas_salon', 1000), celda('comida', 300), celda('alquiler', 200)]

const CUENTAS = [cuenta('ventas_salon', 'Ventas ficticias', 'income', 1), cuenta('comida', 'Comida ficticia', 'cogs', 2), cuenta('alquiler', 'Alquiler ficticio', 'expenses', 3)]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-20T18:00:00Z') })
  api.cuentas.mockResolvedValue(CUENTAS)
  api.budget.mockImplementation(async (y: number) => (y === 2026 ? BUD : []))
  api.manual.mockResolvedValue([])
  api.docs.mockResolvedValue([]); api.porId.mockResolvedValue([])
  api.vivo.mockResolvedValue([celda('ventas_salon', 900), celda('comida', 350), celda('alquiler', 150)])
})
afterEach(() => { cleanup(); vi.useRealTimers() })

const montar = async () => { render(<MemoryRouter><FinanzasModule /></MemoryRouter>); await screen.findByRole('group', { name: 'Ingresos' }) }
const montarEneroCerrado = async () => { vi.setSystemTime(new Date('2026-02-10T18:00:00Z')); await montar(); await userEvent.selectOptions(screen.getAllByRole('combobox')[1], '1') }
const tarjeta = (n: string) => (screen.getByRole('group', { name: n }).textContent ?? '').replace(/\s+/g, ' ')
const fila = (n: string) => within(screen.getByText(n).closest('tr')!).getAllByRole('cell')
const gris = 'rgb(107, 98, 80)', verde = 'rgb(74, 124, 89)', rojo = 'rgb(194, 59, 34)'
const rgb = (c: string) => (c.startsWith('#') ? `rgb(${[1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)).join(', ')})` : c)

describe('Finanzas · real y presupuesto', () => {
  it('cada tarjeta: Real y Presupuesto rotulados, con el período', async () => {
    await montar()
    expect(tarjeta('Ingresos')).toMatch(/Año 2026.*Real al 20-ene₡ 900.*Presupuesto del año completo₡ 1.?000/)
    expect(tarjeta('Utilidad bruta')).toMatch(/₡ 550Presupuesto del año completo₡ 700/)
    expect(tarjeta('Utilidad neta')).toMatch(/₡ 400Presupuesto del año completo₡ 500/)
  })

  it('variación con el período cerrado: vender menos, rojo; costo de más, rojo; gasto de menos, verde', async () => {
    await montarEneroCerrado()
    expect(tarjeta('Ingresos')).toContain('Real₡ 900Presupuesto₡')
    expect(rgb(fila('Ventas ficticias')[3].style.color)).toBe(rojo)
    expect(rgb(fila('Comida ficticia')[3].style.color)).toBe(rojo)
    expect(rgb(fila('Alquiler ficticio')[3].style.color)).toBe(verde)
  })

  it('período en curso: la variación va en gris y el presupuesto dice que es del período completo', async () => {
    await montar()
    for (const n of ['Ventas ficticias', 'Comida ficticia', 'Alquiler ficticio']) expect(rgb(fila(n)[3].style.color)).toBe(gris)
    expect(fila('Ventas ficticias')[3].textContent).toBe('₡ -100')
    await userEvent.selectOptions(screen.getAllByRole('combobox')[1], '1')
    expect(screen.getByRole('columnheader', { name: 'Presupuesto del mes completo' })).toBeTruthy()
    expect(rgb(fila('Ventas ficticias')[3].style.color)).toBe(gris)
  })

  it('un grupo con parte de sus gastos sin cargar: variación con número y en gris, aunque el mes esté cerrado', async () => {
    api.cuentas.mockResolvedValue([...CUENTAS.slice(0, 2), { ...cuenta('grupo', 'Grupo ficticio', 'expenses', 3), is_leaf: false },
      { ...CUENTAS[2], parent_id: 'grupo', sort: 4 }, { ...cuenta('luz', 'Luz ficticia', 'expenses', 5), parent_id: 'grupo' }])
    api.budget.mockResolvedValue([...BUD, celda('luz', 40)])
    await montarEneroCerrado()
    expect(fila('Grupo ficticio')[3].textContent).toBe('₡ -90')
    expect(rgb(fila('Grupo ficticio')[3].style.color)).toBe(gris)
    expect(rgb(fila('Alquiler ficticio')[3].style.color)).toBe(verde)
  })

  it('real cargado en un encabezado: se ve en su fila, en su grupo y en la utilidad, una sola vez', async () => {
    const enc = (id: string, name: string, parent_id: string | null, sort: number) => ({ ...cuenta(id, name, 'expenses', sort), parent_id, is_leaf: false })
    api.cuentas.mockResolvedValue([...CUENTAS.slice(0, 2), enc('todos', 'Todos los gastos', null, 3), { ...CUENTAS[2], parent_id: 'todos', sort: 4 }, enc('a7100', 'Operativo directo', 'todos', 5)])
    api.vivo.mockResolvedValue([celda('ventas_salon', 900), celda('comida', 350), celda('alquiler', 150), celda('a7100', 60)])
    await montar()
    expect(fila('Operativo directo')[2].textContent).toBe('₡ 60')
    expect(fila('Todos los gastos')[2].textContent).toBe('₡ 210')
    expect(tarjeta('Gastos')).toContain('₡ 210')
    expect(tarjeta('Utilidad neta')).toContain('₡ 340')
  })

  it('lo cargado a mano se suma a lo automático de la misma cuenta y mes', async () => {
    api.manual.mockResolvedValue([celda('alquiler', 25)])
    await montar()
    expect(fila('Alquiler ficticio')[2].textContent).toBe('₡ 175')
    expect(tarjeta('Utilidad neta')).toContain('₡ 375')
  })

  it('falta un costo: tampoco se muestra la utilidad bruta', async () => {
    api.vivo.mockResolvedValue([celda('ventas_salon', 900), celda('alquiler', 150)])
    await montar()
    expect(tarjeta('Utilidad bruta')).toContain('Faltan gastosPresupuesto')
    expect(fila('Utilidad Bruta')[2].textContent).toBe('Faltan gastos')
  })

  it('el PoS sin ventas: «Sin ventas registradas», no «₡ 0», y sin utilidad', async () => {
    api.vivo.mockResolvedValue([celda('comida', 350), celda('alquiler', 150)])
    await montar()
    for (const n of ['Ingresos', 'Utilidad bruta', 'Utilidad neta']) expect(tarjeta(n)).toContain('Sin ventas registradas')
    expect(fila('Ventas ficticias').slice(2).map(c => c.textContent)).toEqual(['Sin cargar', '—'])
  })

  it('utilidad real negativa: se ve con su signo y en rojo', async () => {
    api.vivo.mockResolvedValue([celda('ventas_salon', 400), celda('comida', 350), celda('alquiler', 150)])
    await montar()
    expect(tarjeta('Utilidad neta')).toContain('₡ -100')
    expect(rgb(fila('Utilidad Neta')[2].style.color)).toBe(rojo)
  })

  it('falta un gasto real: lo dice y no muestra la utilidad que lo incluye', async () => {
    api.vivo.mockResolvedValue([celda('ventas_salon', 900), celda('comida', 350)])
    await montar()
    expect(screen.getByRole('status').textContent).toMatch(/Una cuenta con presupuesto y sin gasto real en algún mes de 2026: Alquiler ficticio \(desde ene\)\. Son del mes en curso.*Los de hoy van en Caja, como siempre\./)
    expect(tarjeta('Utilidad neta')).toContain('Faltan gastosPresupuesto del año completo')
    expect(tarjeta('Utilidad bruta')).toContain('₡ 550')
    expect(tarjeta('Gastos')).toContain('Sin cargarPresupuesto del año completo₡ 200')   // no «₡ 0»
    expect(fila('Alquiler ficticio')[2].textContent).toBe('Sin cargar')
    expect(rgb(fila('Alquiler ficticio')[3].style.color)).toBe(gris)
    expect(fila('Utilidad Neta')[2].textContent).toBe('Faltan gastos')
  })

  it('«Faltan gastos»: cada cuenta dice su propio mes, y lo atrasado no se manda a cargar en Caja', async () => {
    vi.setSystemTime(new Date('2026-03-20T18:00:00Z'))
    const en = (id: string, ...meses: number[]) => meses.map(month => ({ ...celda(id, 10), month }))
    api.budget.mockResolvedValue([...en('ventas_salon', 1, 2, 3), ...en('comida', 1, 2, 3), ...en('alquiler', 1, 2, 3)])
    api.vivo.mockResolvedValue([...en('ventas_salon', 1, 2, 3), ...en('comida', 1, 3), ...en('alquiler', 1, 2)])
    await montar()
    const aviso = () => screen.getByRole('status').textContent
    expect(aviso()).toContain('2 cuentas con presupuesto y sin gasto real en algún mes de 2026: Comida ficticia (desde feb), Alquiler ficticio (desde mar).')
    expect(aviso()).toContain('Hay gastos de meses anteriores sin registrar. No los cargues en Caja con fecha vieja: cambiarías cierres ya hechos. Todavía no hay una pantalla para cargarlos.')
    expect(aviso()).not.toContain('como siempre')
    await userEvent.selectOptions(screen.getAllByRole('combobox')[1], '2')
    expect(aviso()).toContain('en Feb 2026: Comida ficticia. Son gastos de meses anteriores')
    await userEvent.selectOptions(screen.getAllByRole('combobox')[1], '3')
    expect(aviso()).toContain('en Mar 2026: Alquiler ficticio. Son del mes en curso')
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
    api.vivo.mockResolvedValue([celda('ventas_salon', 50, 2027)])
    await montar()
    expect(api.vivo).toHaveBeenLastCalledWith(2027)
    expect(screen.getByRole('status').textContent).toContain('Sin presupuesto cargado para 2027')
    expect(tarjeta('Ingresos')).toMatch(/Año 2027.*₡ 50Presupuesto del año completoSin cargar/)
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

describe('Finanzas · facturas para verificar', () => {
  it('pide solo los movimientos que tienen documento y los lista del más nuevo al más viejo', async () => {
    api.docs.mockResolvedValue([{ id: 'd1', linked_movement_id: 'm1' }, { id: 'd2', linked_movement_id: 'm2' }, { id: 'd3', linked_movement_id: null }])
    const mov = (id: string, created_at: string, supplier_name: string) => ({ id, created_at, supplier_name, description: '', amount_crc: 1000, method: 'SINPE', status: 'aprobado' })
    api.porId.mockResolvedValue([mov('m1', '2026-01-05T18:00:00Z', 'Proveedor ficticio viejo'), mov('m2', '2026-01-09T18:00:00Z', 'Proveedor ficticio nuevo')])
    await montar()
    await screen.findByText(/Facturas para verificar \(2\)/)
    expect(api.porId).toHaveBeenLastCalledWith(['m1', 'm2'])
    expect(screen.getAllByText(/^Proveedor ficticio/).map(x => x.textContent)).toEqual(['Proveedor ficticio nuevo', 'Proveedor ficticio viejo'])
  })
})
