// @vitest-environment happy-dom
// Mig 318 · aviso del dueño en el Inicio y cartel en el Cierre del día. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
const H = vi.hoisted(() => ({ porVer: vi.fn(), marcar: vi.fn(), delDia: vi.fn() }))
vi.mock('../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../shared/api/propinaCorreccion', async orig => ({ ...await orig<object>(), correccionesPorVer: H.porVer, marcarCorreccionVista: H.marcar, correccionesDelDia: H.delDia }))
import PropinaCorregidaCierre from '../modules/cash/PropinaCorregidaCierre'
import { PropinasCorregidasInicio } from './PropinasCorregidasInicio'

const c = (id: string, diferencia: number, eleccion: string | null) => ({ id, local: 'x', fecha: '2026-12-20', turno: 'PM', pagado_antes: 40000, electronico_despues: 40000 + diferencia, diferencia, eleccion,
  motivo: `motivo ${id}`, quien: 'Encargada Ficticia', en: '2026-12-25T18:00:00Z' })
beforeEach(() => { vi.clearAllMocks(); H.marcar.mockResolvedValue(null) })
afterEach(() => { cleanup() })
const plano = () => document.body.textContent!.replace(/\s/g, ' ')

describe('Inicio', () => {
  it('muestra turno, de cuánto a cuánto, qué pasó, motivo y quién; «Visto» saca solo esa', async () => {
    H.porVer.mockResolvedValue([c('1', 5000, 'efectivo_hoy'), c('2', 0, null)])
    const avisa = vi.fn()
    render(<PropinasCorregidasInicio onEstado={avisa} />)
    await screen.findByText(/motivo 1/)
    expect(plano()).toMatch(/De ₡\s?40\.000 a ₡\s?45\.000 · Se pagaron ₡\s?5\.000 más en efectivo/)
    expect(plano()).toContain('Sin cambio en Caja'); expect(plano()).toContain('Encargada Ficticia')
    expect(avisa).toHaveBeenLastCalledWith('hay', '2')
    fireEvent.click(screen.getByText(/motivo 1/).closest('button')!)
    await waitFor(() => expect(screen.queryByText(/motivo 1/)).toBeNull())
    expect(H.marcar.mock.calls).toEqual([['1']])
    expect(avisa).toHaveBeenLastCalledWith('hay', '1')
  })
  it('si «Visto» no se guardó, sigue ahí y lo dice', async () => {
    H.porVer.mockResolvedValue([c('1', 5000, 'ya_pagado')]); H.marcar.mockRejectedValue(new Error('x'))
    render(<PropinasCorregidasInicio />)
    fireEvent.click((await screen.findByText(/motivo 1/)).closest('button')!)
    expect((await screen.findByRole('alert')).textContent).toContain('No se pudo marcar')
    expect(screen.getByText(/motivo 1/)).toBeTruthy()
  })
  it('si no se pudo leer avisa «fallo», nunca «nada»', async () => {
    H.porVer.mockRejectedValue(new Error('x')); const avisa = vi.fn()
    render(<PropinasCorregidasInicio onEstado={avisa} />)
    await waitFor(() => expect(avisa).toHaveBeenLastCalledWith('fallo', '0'))
  })
})
describe('Cierre del día ya cerrado', () => {
  it('dice qué se corrigió y que los números no cambian', async () => {
    H.delDia.mockResolvedValue([c('1', -5000, 'devuelto_efectivo')])
    render(<PropinaCorregidaCierre fecha="2026-12-20" local="local-a" />)
    await screen.findByText('Propina corregida después del cierre')
    expect(H.delDia).toHaveBeenCalledWith('2026-12-20', 'local-a')
    expect(plano()).toMatch(/Devolvieron ₡\s?5\.000 en efectivo\. Motivo: motivo 1.*Los números de este cierre no cambian/)
  })
  it('sin correcciones no muestra nada; si no se pudo leer, lo dice', async () => {
    H.delDia.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('x'))
    const r = render(<PropinaCorregidaCierre fecha="2026-12-20" local="local-a" />)
    await waitFor(() => expect(H.delDia).toHaveBeenCalled())
    expect(screen.queryByTestId('propina-corregida')).toBeNull()
    r.rerender(<PropinaCorregidaCierre fecha="2026-12-21" local="local-a" />)
    expect((await screen.findByTestId('propina-corregida')).textContent).toContain('No se pudo leer')
  })
})
