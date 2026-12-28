// @vitest-environment happy-dom
// (mig 310) Ficha del proveedor → «Pedidos». La app propone los días y NO los carga sola: los confirma una persona. Ficticio.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../../shared/api/supabase', () => ({ supabase: { rpc } }))
import DiasDePedido from './DiasDePedido'
import { diasParaPedir } from '../inventario/conteo/quePedirLogica'

const P = { supplier_id: 's1', nombre: 'Proveedor de prueba 1', activado: false, dias: null as number[] | null, demora: null as number | null, pide: null, llega: null, productos: 5, facturas: 21,
  propuesta: [2, 4], por_dia: [{ dia: 1, semanas: 1 }, { dia: 2, semanas: 11 }, { dia: 4, semanas: 9 }] }
let fila: typeof P | null
beforeEach(() => {
  fila = { ...P }
  rpc.mockImplementation(async (f: string, a: { p_dias: number[]; p_demora: number | null }) => {
    if (f === 'inv_que_pedir_dias') { fila = { ...P, activado: a.p_dias.length > 0, dias: a.p_dias.length ? a.p_dias : null, demora: a.p_demora }; return { data: {}, error: null } }
    return { data: { hoy: '2026-12-14', semanas: 13, proveedores: fila ? [fila] : [] }, error: null }
  })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); rpc.mockReset() })
const escrituras = () => rpc.mock.calls.filter(c => c[0] === 'inv_que_pedir_dias')
const guardar = () => screen.getByRole('button', { name: 'Guardar días de pedido' }) as HTMLButtonElement

describe('Días de pedido', () => {
  it('propone martes y jueves con sus semanas, pero no los marca ni guarda sola', async () => {
    render(<DiasDePedido supplierId="s1" local="local-a" />)
    expect(await screen.findByText(/martes y jueves \(martes 11, jueves 9\)/)).toBeTruthy()
    expect(screen.queryAllByRole('button', { pressed: true })).toHaveLength(0)
    expect(guardar().disabled).toBe(true); expect(escrituras()).toHaveLength(0)
  })
  const demora = (v: string) => fireEvent.change(screen.getByLabelText('¿Cuánto tarda en llegar?'), { target: { value: v } })
  it('sin la demora no propone días; con ella, los de factura menos la demora; recién ahí guarda, en ese local', async () => {
    render(<DiasDePedido supplierId="s1" local="local-a" />)
    expect(await screen.findByText(/Elegí cuánto tarda en llegar y la app propone/)).toBeTruthy(); expect(screen.queryByRole('button', { name: 'Usar estos días' })).toBeNull()
    demora('1'); fireEvent.click(screen.getByRole('button', { name: 'Usar estos días' })); fireEvent.click(guardar())   // factura martes y jueves
    expect(await screen.findByText('✓ Guardado')).toBeTruthy()
    expect(escrituras()).toEqual([['inv_que_pedir_dias', { p_local: 'local-a', p_supplier: 's1', p_dias: [1, 3], p_demora: 1 }]])
    expect(screen.getByText(/✓ Sale en Proveedores → «Qué pedir hoy»/)).toBeTruthy()
  })
  it('activado desde la lista (lunes y miércoles, demora 1): la ficha está de acuerdo y no ofrece cambiarlo', async () => {
    fila = { ...P, activado: true, dias: diasParaPedir(P.propuesta, 1), demora: 1 }
    render(<DiasDePedido supplierId="s1" local="local-a" />)
    expect((await screen.findAllByRole('button', { pressed: true })).map(b => b.textContent)).toEqual(['lunes', 'miércoles'])
    expect(screen.queryByRole('button', { name: 'Usar estos días' })).toBeNull(); expect(guardar().disabled).toBe(true)
    demora('2'); fireEvent.click(screen.getByRole('button', { name: 'Usar estos días' }))
    expect(screen.getAllByRole('button', { pressed: true }).map(b => b.textContent)).toEqual(['martes', 'domingo'])
  })
  it('sacar de «Qué pedir» pregunta y manda sin días', async () => {
    fila = { ...P, activado: true, dias: [2], demora: 0 }
    const pregunta = vi.fn(() => false); vi.stubGlobal('confirm', pregunta); window.confirm = pregunta
    render(<DiasDePedido supplierId="s1" local="local-a" />)
    const b = await screen.findByRole('button', { name: 'Sacar de «Qué pedir»' })
    fireEvent.click(b); expect(escrituras()).toHaveLength(0)
    pregunta.mockReturnValue(true); fireEvent.click(b)
    await waitFor(() => expect(escrituras()[0][1]).toEqual({ p_local: 'local-a', p_supplier: 's1', p_dias: [], p_demora: null }))
  })
  it('sin facturas lo dice; si la base lo rechaza, no dice «Guardado»', async () => {
    fila = null
    render(<DiasDePedido supplierId="s1" local="local-a" />)
    expect(await screen.findByText(/No hay facturas electrónicas de este proveedor/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'lunes' })); fireEvent.change(screen.getByLabelText('¿Cuánto tarda en llegar?'), { target: { value: '0' } })
    rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'sin acceso' } }); fireEvent.click(guardar())
    expect((await screen.findByRole('alert')).textContent).toContain('No tenés acceso'); expect(screen.queryByText('✓ Guardado')).toBeNull()
  })
})
