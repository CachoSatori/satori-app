// @vitest-environment happy-dom
// Mig 284 · aviso de descuentos del PoS sin registrar en Caja (decisión del dueño 18-dic, D1).
// Muerde: cuenta y lista los sin registrar; registrar uno lo manda con ESE ticket y, al recargar, deja de aparecer;
// el aviso no lee ni escribe nada de la caja ni del cierre (solo las funciones de la 284).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'

const api = vi.hoisted(() => ({ getDescuentosCruce: vi.fn(), registrarDescuentoEmpleado: vi.fn(), anotarDescuentoClub: vi.fn(), leerQrEmpleado: vi.fn() }))
const from = vi.hoisted(() => vi.fn())
vi.mock('../../shared/api/supabase', () => ({ supabase: { from, rpc: vi.fn() } }))
vi.mock('../../shared/api/descuentos', async orig => ({ ...(await orig<typeof import('../../shared/api/descuentos')>()), ...api }))
vi.mock('../../shared/api/admin', () => ({ getAllEmployees: vi.fn().mockResolvedValue([
  { id: 'e1', full_name: 'Empleado Ficticio', role: 'cocina', profile_id: null, is_active: true, location_id: 'loc', pos_name: null, created_at: '', updated_at: '' },
  { id: 'e2', full_name: 'Empleado Otro Local', role: 'cocina', profile_id: null, is_active: true, location_id: 'otro', pos_name: null, created_at: '', updated_at: '' },
]) }))

import AvisoDescuentos from './AvisoDescuentos'
import type { DescuentoPos } from '../../shared/api/descuentos'

const f = (x: Partial<DescuentoPos>): DescuentoPos => ({
  ticket_id: 't', numero_factura: '1', jornada: '2026-12-18', hora: '2026-12-18T19:05:00Z', turno: 'manana', area: 'S', mesa: '9',
  total_crc: 9000, descuento_crc: 3000, pct: 30, banda: '30', tipo_probable: 'Empleado', registrado: false, registro: null,
  registro_id: null, registro_exacto: null, ...x,
})

describe('AvisoDescuentos', () => {
  beforeEach(() => {
    Object.values(api).forEach(m => m.mockReset())
    from.mockReset()
  })

  it('sin descuentos no muestra nada', async () => {
    api.getDescuentosCruce.mockResolvedValue([])
    const { container } = render(<AvisoDescuentos local="loc" />)
    await waitFor(() => expect(api.getDescuentosCruce).toHaveBeenCalled())
    expect(container.textContent).toBe('')
  })

  it('cuenta los sin registrar (no los registrados ni «otro»), dice que no cambia el cierre y lista mesa, hora, % y tipo', async () => {
    api.getDescuentosCruce.mockResolvedValue([f({ ticket_id: 'a' }), f({ ticket_id: 'b', banda: '10', pct: 10, descuento_crc: 1000, tipo_probable: 'Tarjeta de referente', mesa: '5' }),
      f({ ticket_id: 'c', registrado: true }), f({ ticket_id: 'd', banda: 'otro', pct: 4 })])
    render(<AvisoDescuentos local="loc" />)
    expect(await screen.findByText(/Hay 2 descuentos del PoS sin registrar/)).toBeTruthy()
    expect(screen.getByText(/no frena el cierre ni cambia sus números/)).toBeTruthy()
    fireEvent.click(screen.getByText('Ver y registrar'))
    expect(screen.getByText('13:05 · Área S · Mesa 9 · 30 % · Empleado · ₡3.000')).toBeTruthy()
    expect(screen.getByText('13:05 · Área S · Mesa 5 · 10 % · Tarjeta de referente · ₡1.000')).toBeTruthy()
    expect(screen.getByText(/Otros descuentos \(1\)/)).toBeTruthy()
  })

  it('30 % sin QR: elige de la lista (solo su local), nota obligatoria, registra ESE ticket y al recargar deja de aparecer', async () => {
    api.getDescuentosCruce.mockResolvedValueOnce([f({ ticket_id: 'a' })]).mockResolvedValueOnce([f({ ticket_id: 'a', registrado: true, registro: 'empleado' })])
    api.registrarDescuentoEmpleado.mockResolvedValue({ id: 'u1', nombre: 'Empleado Ficticio', repetido: false })
    render(<AvisoDescuentos local="loc" />)
    fireEvent.click(await screen.findByText('Ver y registrar'))
    fireEvent.click(screen.getByText('Registrar'))
    fireEvent.click(screen.getByText('Sin QR: elegir de la lista'))
    await screen.findByText('Empleado Ficticio')
    expect(screen.queryByText('Empleado Otro Local')).toBeNull()
    fireEvent.change(screen.getByLabelText('Empleado'), { target: { value: 'e1' } })
    const boton = screen.getByText('Registrar descuento de empleado') as HTMLButtonElement
    expect(boton.disabled).toBe(true)   // sin nota no
    expect(screen.queryByText('Escribí al menos 5 letras.')).toBeNull()   // vacío: sin aviso
    fireEvent.change(screen.getByPlaceholderText('Ej.: se le apagó el celular'), { target: { value: 'Se' } })
    expect(boton.disabled).toBe(true)
    expect(screen.getByText('Escribí al menos 5 letras.')).toBeTruthy()   // menores (#584): el botón no queda gris sin explicar por qué
    fireEvent.change(screen.getByPlaceholderText('Ej.: se le apagó el celular'), { target: { value: 'Se le apagó el celular' } })
    expect(boton.disabled).toBe(false)
    expect(screen.queryByText('Escribí al menos 5 letras.')).toBeNull()
    fireEvent.click(boton)
    await waitFor(() => expect(api.registrarDescuentoEmpleado).toHaveBeenCalled())
    expect(api.registrarDescuentoEmpleado.mock.calls[0][0]).toMatchObject({ local: 'loc', ticket: 'a', empleado: 'e1', nota: 'Se le apagó el celular' })
    expect(await screen.findByText(/todos registrados/)).toBeTruthy()
    expect(screen.queryByText(/sin registrar/)).toBeNull()
  })

  it('no toca tablas de la caja ni del cierre: nada de supabase.from', async () => {
    api.getDescuentosCruce.mockResolvedValue([f({ ticket_id: 'a' })])
    render(<AvisoDescuentos local="loc" />)
    await screen.findByText(/Hay 1 descuento/)
    expect(from).not.toHaveBeenCalled()
  })
})

describe('el aviso queda afuera del cierre (D1: no cambia su lógica ni sus números)', () => {
  it('ni el cierre ni los sagrados importan nada de descuentos', () => {
    for (const f of ['src/modules/cash/CashCierre.tsx', 'src/modules/cash/cashUtils.ts', 'src/modules/cash/cierrePozo.ts', 'src/modules/cash/pozo.ts',
                     'src/modules/cash/CashTurno.tsx']) {
      expect(readFileSync(f, 'utf8')).not.toMatch(/descuentos|AvisoDescuentos|pos_descuento/i)
    }
  })
  it('el aviso no importa la API de caja', () => {
    const src = readFileSync('src/modules/cash/AvisoDescuentos.tsx', 'utf8')
    expect(src).not.toMatch(/shared\/api\/cash|cashUtils|cierre(Pozo|Stats)|from\('cash_/)
  })
})
