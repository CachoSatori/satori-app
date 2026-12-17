// @vitest-environment happy-dom
//
// Mig 274: tarjeta «🧾 Facturas sueltas · N» del Inicio. Con 0 no se dibuja; con más de 7 días, número en rojo; el cajero
// no la ve; el número se guarda 5 minutos en el equipo; si la lectura falla, «sin comprobar». Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const H = vi.hoisted(() => ({ resp: { data: null as unknown, error: null as unknown }, llamadas: 0 }))
vi.mock('../shared/api/supabase', () => ({
  supabase: { rpc: vi.fn(async () => { H.llamadas++; return H.resp }) },
}))
import { FacturasSueltasInicio } from './FacturasSueltasInicio'
import { claveMemoria, guardarMemoria, leerResumen } from '../shared/fe/sueltas'

beforeEach(() => { H.llamadas = 0; H.resp = { data: null, error: null }; localStorage.clear() })
afterEach(() => cleanup())

describe('274 · tarjeta del Inicio', () => {
  it('muestra el número, el detalle y «Ver →» lleva a la lista; sin viejas, número sin rojo', async () => {
    H.resp = { data: { total: 3, sin_foto: 2, emisor: 1, viejas: 0, locales: [] }, error: null }
    const onIr = vi.fn()
    render(<FacturasSueltasInicio rol="manager" usuario="u1" onIr={onIr} />)
    expect(await screen.findByText('2 sin foto · 1 de un emisor que no conocemos')).toBeTruthy()
    expect(screen.getByTestId('fe-sueltas-numero').textContent).toBe('3')
    expect(screen.getByTestId('fe-sueltas-numero').getAttribute('data-rojo')).toBe('no')
    fireEvent.click(screen.getByRole('button', { name: /Facturas sueltas/ }))
    expect(onIr).toHaveBeenCalledWith('/facturas-sueltas')
  })
  it('alguna con más de 7 días: número en rojo', async () => {
    H.resp = { data: { total: 1, sin_foto: 1, emisor: 0, viejas: 1 }, error: null }
    render(<FacturasSueltasInicio rol="owner" usuario="u1" onIr={() => {}} />)
    await waitFor(() => expect(screen.getByTestId('fe-sueltas-numero').getAttribute('data-rojo')).toBe('si'))
  })
  it('con 0 no se dibuja nada', async () => {
    H.resp = { data: { total: 0, sin_foto: 0, emisor: 0, viejas: 0 }, error: null }
    const { container } = render(<FacturasSueltasInicio rol="contador" usuario="u1" onIr={() => {}} />)
    await waitFor(() => expect(H.llamadas).toBe(1))
    expect(container.innerHTML).toBe('')
  })
  it('el cajero no la ve ni lee la base', async () => {
    const { container } = render(<FacturasSueltasInicio rol="cajero" usuario="u1" onIr={() => {}} />)
    await new Promise(r => setTimeout(r, 0))
    expect(H.llamadas).toBe(0)
    expect(container.innerHTML).toBe('')
  })
  it('si la lectura falla, dice «sin comprobar»', async () => {
    H.resp = { data: null, error: { code: 'XX000', message: 'caída' } }
    render(<FacturasSueltasInicio rol="owner" usuario="u1" onIr={() => {}} />)
    expect(await screen.findByText('sin comprobar')).toBeTruthy()
  })
  it('leído hace menos de 5 minutos en este equipo: no vuelve a la base', async () => {
    guardarMemoria('u1', Date.now(), leerResumen({ total: 4, sin_foto: 4, viejas: 0 }))
    render(<FacturasSueltasInicio rol="owner" usuario="u1" onIr={() => {}} />)
    expect(screen.getByTestId('fe-sueltas-numero').textContent).toBe('4')
    await new Promise(r => setTimeout(r, 0))
    expect(H.llamadas).toBe(0)
  })
  it('memoria vencida: vuelve a leer y la renueva', async () => {
    guardarMemoria('u1', Date.now() - 6 * 60 * 1000, leerResumen({ total: 4, sin_foto: 4 }))
    H.resp = { data: { total: 1, sin_foto: 0, emisor: 1, viejas: 0 }, error: null }
    render(<FacturasSueltasInicio rol="owner" usuario="u1" onIr={() => {}} />)
    await waitFor(() => expect(screen.getByTestId('fe-sueltas-numero').textContent).toBe('1'))
    expect(H.llamadas).toBe(1)
    expect(JSON.parse(localStorage.getItem(claveMemoria('u1')) ?? '{}').datos.total).toBe(1)
  })
})
