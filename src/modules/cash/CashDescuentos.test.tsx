// @vitest-environment happy-dom
// Mig 284, ronda 2 · Caja → Descuentos: la gerencia ve si el QR de un empleado está vigente, lo renueva o lo anula, pero
// nunca ve el QR (ni imagen ni token). El reporte separa «de la lista» y «vía gerencia».
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

const api = vi.hoisted(() => ({ getDescuentosResumen: vi.fn(), getDescuentosCruce: vi.fn(), getReporteEmpleados: vi.fn(), getDetalleEmpleado: vi.fn(), qrGerencia: vi.fn() }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/descuentos', async orig => ({ ...(await orig<typeof import('../../shared/api/descuentos')>()), ...api }))
vi.mock('../../shared/api/admin', () => ({ getAllEmployees: vi.fn().mockResolvedValue([
  { id: 'e1', full_name: 'Empleado Ficticio', role: 'cocina', profile_id: null, is_active: true, location_id: 'loc', pos_name: null, created_at: '', updated_at: '' },
]) }))

import CashDescuentos from './CashDescuentos'

describe('CashDescuentos', () => {
  beforeEach(() => {
    Object.values(api).forEach(m => m.mockReset())
    api.getDescuentosResumen.mockResolvedValue([]); api.getDescuentosCruce.mockResolvedValue([])
    api.getReporteEmpleados.mockResolvedValue([{ employee_id: 'e1', nombre: 'Empleado Ficticio', activo: true, usos: 3, descuento_crc: 9000, por_qr: 1, por_lista: 1, sin_factura: 0, por_gerencia: 1 }])
  })
  it('el estado del QR sin imagen ni token, y «sin QR» separado en lista / gerencia', async () => {
    api.qrGerencia.mockResolvedValue({ empleado_id: 'e1', nombre: 'Empleado Ficticio', vigente: true, desde: '2026-12-18T20:00:00Z' })
    const { container } = render(<CashDescuentos local="loc" />)
    expect(await screen.findByText('1 / 1')).toBeTruthy()
    fireEvent.click(await screen.findByText('Ver estado'))
    expect(await screen.findByText('QR vigente desde el 18/12')).toBeTruthy()
    expect(api.qrGerencia).toHaveBeenCalledWith('e1', 'estado')
    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).not.toMatch(/SATORI-EMP|[0-9a-f]{32}/)
  })
})
