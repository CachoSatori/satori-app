// @vitest-environment happy-dom
// Inventario → 📨 Facturas electrónicas → «Comprobantes sin receptor» (mig 242): por rol (solo el owner acepta o quita; el
// contador ve sin botones; el resto no ve nada), lo que manda a la base, la cuenta sugerida y los avisos. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { SinReceptor } from '../../shared/fe/sinReceptor'

const H = vi.hoisted(() => ({ datos: null as unknown, aceptar: null as unknown, quitar: null as unknown }))
const api = vi.hoisted(() => ({
  getSinReceptor: vi.fn(async () => H.datos),
  aceptarSinReceptor: vi.fn(async () => H.aceptar),
  quitarSinReceptor: vi.fn(async () => H.quitar),
}))
vi.mock('../../shared/api/feSinReceptor', () => api)

import InvFeSinReceptor from './InvFeSinReceptor'

const emisor = (o: Partial<SinReceptor['emisores'][number]> = {}): SinReceptor['emisores'][number] => ({
  cedula: '310100000777', nombre: 'Aseguradora ficticia', comprobantes: 3, aceptables: 2, otros_motivos: 1, lineas: 3,
  desde: '2026-06-11', hasta: '2026-11-11', monedas: ['USD'], decision: null, ...o,
})
const datos = (o: Partial<SinReceptor> = {}): SinReceptor => ({
  rol: 'owner', emisores: [emisor()], cuentas: [{ id: 'servicios', nombre: 'Servicios' }, { id: 'seguros', nombre: 'Seguros' }],
  locales: [{ id: 'local-a', nombre: 'Local A' }], ...o,
})

beforeEach(() => {
  H.datos = { ok: true, data: datos() }
  H.aceptar = { ok: true, data: { resultado: 'aceptado', comprobantes: 2, quedan_afuera: 1 } }
  H.quitar = { ok: true, data: { resultado: 'quitado' } }
  window.confirm = vi.fn(() => true)
  window.prompt = vi.fn(() => 'era de otra empresa')
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('InvFeSinReceptor', () => {
  it('owner: ve el emisor, cuántos quedan afuera, local y «Seguros» ya puestos, y acepta con nota', async () => {
    render(<InvFeSinReceptor rol="owner" />)
    expect(await screen.findByText('Aseguradora ficticia')).toBeTruthy()
    expect(screen.getByText(/Cédula 310100000777 · 3 comprobantes · 2026-06-11 a 2026-11-11 · USD/)).toBeTruthy()
    expect(screen.getByText(/1 queda afuera aunque se acepte/)).toBeTruthy()
    expect((screen.getByLabelText('Cuenta para Aseguradora ficticia') as HTMLSelectElement).value).toBe('seguros')
    expect((screen.getByLabelText('Local para Aseguradora ficticia') as HTMLSelectElement).value).toBe('local-a')
    fireEvent.change(screen.getByLabelText('Nota para Aseguradora ficticia'), { target: { value: 'pólizas' } })
    fireEvent.click(screen.getByRole('button', { name: 'Aceptar al P&L del local' }))
    await waitFor(() => expect(api.aceptarSinReceptor).toHaveBeenCalledWith('local-a', '310100000777', 'seguros', 'pólizas'))
    expect(await screen.findByText(/2 comprobantes entran al P&L de Local A/)).toBeTruthy()
    expect(api.getSinReceptor).toHaveBeenCalledTimes(2)   // vuelve a leer
  })
  it('owner: si cancela la confirmación no manda nada; con 0 aceptables el botón no se puede tocar', async () => {
    window.confirm = vi.fn(() => false)
    render(<InvFeSinReceptor rol="owner" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Aceptar al P&L del local' }))
    expect(api.aceptarSinReceptor).not.toHaveBeenCalled()
    cleanup()
    H.datos = { ok: true, data: datos({ emisores: [emisor({ aceptables: 0, otros_motivos: 3 })] }) }
    render(<InvFeSinReceptor rol="owner" />)
    expect((await screen.findByRole('button', { name: 'Aceptar al P&L del local' }) as HTMLButtonElement).disabled).toBe(true)
  })
  it('con dos locales no elige uno solo: hay que elegirlo', async () => {
    H.datos = { ok: true, data: datos({ locales: [{ id: 'local-a', nombre: 'Local A' }, { id: 'local-b', nombre: 'Local B' }] }) }
    render(<InvFeSinReceptor rol="owner" />)
    const boton = await screen.findByRole('button', { name: 'Aceptar al P&L del local' }) as HTMLButtonElement
    expect(boton.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Local para Aseguradora ficticia'), { target: { value: 'local-b' } })
    expect(boton.disabled).toBe(false)
  })
  it('aceptado: lo dice con local, cuenta y fecha; el owner lo quita con motivo (cancelar el motivo no manda nada)', async () => {
    H.datos = { ok: true, data: datos({ emisores: [emisor({ decision: { id: 'd1', location_id: 'local-a', cuenta: 'seguros',
      en: '2026-12-09T15:00:00Z', rol: 'owner', nota: null, gasto_vigente: true } })] }) }
    window.prompt = vi.fn(() => null)
    render(<InvFeSinReceptor rol="owner" />)
    expect((await screen.findByTestId('fe-sin-receptor-aceptado')).textContent).toContain('Aceptado al P&L de Local A · cuenta Seguros · desde el 2026-12-09')
    fireEvent.click(screen.getByRole('button', { name: 'Quitar del P&L' }))
    expect(api.quitarSinReceptor).not.toHaveBeenCalled()
    window.prompt = vi.fn(() => 'era de otra empresa')
    fireEvent.click(screen.getByRole('button', { name: 'Quitar del P&L' }))
    await waitFor(() => expect(api.quitarSinReceptor).toHaveBeenCalledWith('d1', 'era de otra empresa'))
    expect(await screen.findByText(/salieron del P&L/)).toBeTruthy()
  })
  it('aceptado pero la decisión de gasto cambió: lo avisa', async () => {
    H.datos = { ok: true, data: datos({ emisores: [emisor({ decision: { id: 'd1', location_id: 'local-a', cuenta: 'seguros',
      en: null, rol: 'owner', nota: null, gasto_vigente: false } })] }) }
    render(<InvFeSinReceptor rol="contador" />)
    expect(await screen.findByText(/entran al P&L sin esta cuenta/)).toBeTruthy()
  })
  it('contador: ve la lista sin botones ni selectores', async () => {
    render(<InvFeSinReceptor rol="contador" />)
    expect(await screen.findByText('Aseguradora ficticia')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByLabelText(/Cuenta para/)).toBeNull()
    expect(screen.getByText(/Lo decide el dueño \(owner\)/)).toBeTruthy()
  })
  it('manager y otros roles: no ven nada ni consultan la base', async () => {
    for (const rol of ['manager', 'cajero', '']) {
      const { container } = render(<InvFeSinReceptor rol={rol} />)
      expect(container.textContent).toBe('')
      cleanup()
    }
    expect(api.getSinReceptor).not.toHaveBeenCalled()
  })
  it('error de la base: lo dice; lista vacía: no muestra la sección', async () => {
    H.datos = { ok: false, error: 'Solo el owner y el contador' }
    render(<InvFeSinReceptor rol="owner" />)
    expect((await screen.findByTestId('fe-sin-receptor-error')).textContent).toContain('Solo el owner y el contador')
    cleanup()
    H.datos = { ok: true, data: datos({ emisores: [] }) }
    const { container } = render(<InvFeSinReceptor rol="owner" />)
    await waitFor(() => expect(api.getSinReceptor).toHaveBeenCalledTimes(2))
    expect(container.querySelector('[data-testid="fe-sin-receptor"]')).toBeNull()
  })
})
