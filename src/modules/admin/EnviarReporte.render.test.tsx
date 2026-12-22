// @vitest-environment happy-dom
//
// Admin → «Enviar reporte»: un toque no manda nada (antes «Ventas», «Propinas» y «Ambos» mandaban un correo real).
// La Edge va simulada: ninguna prueba manda un correo.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const fn = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('../../shared/api/supabase', () => ({ supabase: { functions: { invoke: fn.invoke } } }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'p1', role: 'owner' } }) }))
vi.mock('../../shared/api/admin', () => ({ getAllEmployees: async () => [], getAllProfiles: async () => [] }))
vi.mock('../../shared/api/tips', () => ({ getRoleTipPoints: async () => [] }))
vi.mock('./EmployeeList', () => ({ default: ({ onRefresh }: { onRefresh: () => void }) => <button onClick={onRefresh}>recargar</button> }))
vi.mock('./UserApprovals', () => ({ default: () => null }))
vi.mock('./LocalesConfig', () => ({ default: () => null }))
vi.mock('./PantallasPausaConfig', () => ({ default: () => null }))

import AdminModule from './AdminModule'

const OK = { data: { ok: true, month: 'Noviembre 2026', enviados: ['ventas'], sin_datos: [] }, error: null }
const boton = (name: string) => screen.getByRole('button', { name })
const tocar = (name: string) => fireEvent.click(boton(name))
const hastaConfirmar = async (opcion: string) => {
  render(<MemoryRouter><AdminModule /></MemoryRouter>)
  fireEvent.click(await screen.findByRole('button', { name: 'Enviar reporte' }))
  tocar(opcion)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-01-01T05:30:00Z'))   // 23:30 CR del 31-dic: el último mes terminado es noviembre
  fn.invoke.mockReset().mockResolvedValue(OK)
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('Admin · Enviar reporte', () => {
  it('ningún botón de la franja manda con un toque', async () => {
    render(<MemoryRouter><AdminModule /></MemoryRouter>)
    await screen.findByText('recargar')
    for (const b of screen.getAllByRole('button').filter(b => /reporte|ventas|propinas|ambos/i.test(b.textContent ?? ''))) fireEvent.click(b)
    expect(fn.invoke).not.toHaveBeenCalled()
  })

  it.each([
    ['Ventas', 'Enviar ahora el reporte de ventas de noviembre 2026.', 'Sale un correo', 'ventas'],
    ['Propinas', 'Enviar ahora el reporte de propinas de noviembre 2026.', 'Sale un correo', 'propinas'],
    ['Ambos', 'Enviar ahora los reportes de ventas y de propinas de noviembre 2026.', 'Salen dos correos', 'ambos'],
  ])('«%s»: dice qué y a quién, y manda eso mismo', async (opcion, titulo, cuantos, tipo) => {
    await hastaConfirmar(opcion)
    fireEvent.click(boton(opcion))   // doble toque en la opción: tampoco manda
    expect(fn.invoke).not.toHaveBeenCalled()
    const aviso = screen.getByText(titulo).parentElement!
    expect(aviso.textContent).toContain(`${cuantos} a la dirección de reportes del negocio`)
    tocar('Enviar ahora')
    await screen.findByText(/^✓/)
    expect(fn.invoke.mock.calls).toEqual([['monthly-report', { body: { tipo, month: '2026-11' } }]])
    expect(screen.queryByRole('button', { name: 'Enviar ahora' })).toBeNull()
  })

  it('doble toque en «Enviar ahora» manda una sola vez, aunque el módulo se recargue en el medio', async () => {
    let responder = (_v: typeof OK) => { void _v }
    fn.invoke.mockReturnValue(new Promise(r => { responder = r }))
    await hastaConfirmar('Ventas')
    const b = boton('Enviar ahora')
    act(() => { b.click(); b.click() })   // los dos antes de repintar
    tocar('recargar')
    expect(((await screen.findByRole('button', { name: 'Enviando…' })) as HTMLButtonElement).disabled).toBe(true)
    await act(async () => responder(OK))
    expect(screen.getByText('✓ Reporte ventas enviado — Noviembre 2026')).toBeTruthy()
    expect(fn.invoke).toHaveBeenCalledTimes(1)
  })

  it('cancelar no manda nada, ni antes ni después de elegir', async () => {
    await hastaConfirmar('Ambos')
    tocar('Cancelar')
    expect(screen.queryByRole('button', { name: 'Enviar ahora' })).toBeNull()
    tocar('Enviar reporte'); tocar('Cancelar')
    expect(screen.queryByRole('button', { name: 'Ventas' })).toBeNull()
    expect(fn.invoke).not.toHaveBeenCalled()
  })

  it.each([
    ['respuesta de error', () => Promise.resolve({ data: { ok: false, error: 'Solo un owner activo puede pedir el reporte' }, error: null }), /✗ Solo un owner activo/],
    ['se cae la llamada', () => Promise.reject(new Error('x')), /✗ No se pudo confirmar el envío/],
  ])('el error se ve y se puede reintentar: %s', async (_, respuesta, texto) => {
    fn.invoke.mockImplementationOnce(respuesta)
    await hastaConfirmar('Ventas')
    tocar('Enviar ahora')
    expect((await screen.findByRole('alert')).textContent).toMatch(texto)
    tocar('Enviar ahora')
    await screen.findByText(/^✓/)
    expect(fn.invoke).toHaveBeenCalledTimes(2)
  })
})
