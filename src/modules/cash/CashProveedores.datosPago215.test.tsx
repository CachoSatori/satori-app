// @vitest-environment happy-dom
// Mig 215 (AUD-277): en Proveedores, los datos de pago (cuenta, método, moneda, ciclo, correo, WhatsApp, aviso) se ven de
// solo lectura para cajero y manager, con «Solo el dueño puede cambiar los datos de pago», y el botón de desactivar solo
// lo ve el dueño. Al guardar, cajero y manager NO mandan columnas de pago. Datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import type { Supplier } from '../../shared/types/database'

const m = vi.hoisted(() => ({ rol: 'cajero', escribir: vi.fn(async (p: unknown) => p) }))
vi.mock('../../shared/api/cash', () => ({ upsertSupplier: m.escribir, deactivateSupplier: m.escribir, sendPagoProveedorEmail: vi.fn() }))
vi.mock('../../shared/api/documents', () => ({ listLinkedDocs: vi.fn(async () => []) }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: m.rol, full_name: 'X' } }) }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => vi.fn(async () => ({ ok: true })) }))
vi.mock('../../shared/FacturaVerify', () => ({ default: () => null }))

import CashProveedores from './CashProveedores'

const sup = { id: 'S', name: 'Proveedor de prueba', category: 'Otros', contact: '', moneda: 'CRC', ciclo_pago: 'Semanal',
  metodo_pago: 'Transferencia', cuenta_iban: 'CR00 0000 0000 0000 0000 1234', aliases: null, is_active: true,
  email: 'prov@ejemplo.test', whatsapp: '80000001', notificar_pago: 'email', created_at: '', updated_at: '' } as unknown as Supplier

const abrirEdicion = () => { fireEvent.click(screen.getByRole('button', { name: '✏' })) }
const iban = () => screen.getByPlaceholderText('CR00...') as HTMLInputElement

beforeEach(() => { cleanup(); m.escribir.mockClear() })
const pintar = (rol: string) => {
  m.rol = rol
  render(<CashProveedores suppliers={[sup]} movements={[]} credits={[]} applications={[]} onRefresh={vi.fn()} />)
}

describe('Proveedores — datos de pago solo el dueño (mig 215)', () => {
  for (const rol of ['cajero', 'manager']) {
    it(`${rol}: edición con datos de pago de solo lectura, aviso con voseo y sin botón de desactivar`, async () => {
      pintar(rol)
      expect(screen.queryByRole('button', { name: 'Desactivar proveedor' })).toBeNull()
      abrirEdicion()
      expect(screen.getByRole('note').textContent).toContain('Solo el dueño puede cambiar los datos de pago')
      expect(iban().disabled).toBe(true)
      expect((screen.getByPlaceholderText('proveedor@correo.com') as HTMLInputElement).disabled).toBe(true)
      expect((screen.getByPlaceholderText('8 dígitos (sin 506)') as HTMLInputElement).disabled).toBe(true)
      expect((screen.getByPlaceholderText('ej: Pescadería Ejemplo') as HTMLInputElement).disabled).toBe(false)
      fireEvent.change(screen.getByPlaceholderText('ej: Pescadería Ejemplo'), { target: { value: 'Proveedor de prueba 2' } })
      fireEvent.click(screen.getByRole('button', { name: 'Guardar proveedor' }))
      await waitFor(() => expect(m.escribir).toHaveBeenCalledTimes(1))
      const enviado = m.escribir.mock.calls[0][0] as Record<string, unknown>
      expect(enviado.name).toBe('Proveedor de prueba 2')
      for (const c of ['cuenta_iban', 'metodo_pago', 'moneda', 'ciclo_pago', 'email', 'whatsapp', 'notificar_pago', 'is_active'])
        expect(enviado, c).not.toHaveProperty(c)
    })
  }

  it('cajero: en el alta puede elegir moneda, ciclo y método, pero no cuenta, correo ni WhatsApp', () => {
    pintar('cajero')
    fireEvent.click(screen.getAllByRole('button', { name: /Nuevo Proveedor/ })[0])
    expect(iban().disabled).toBe(true)
    expect(screen.getByRole('note').textContent).toContain('El resto lo podés cargar vos')
    const selects = screen.getAllByRole('combobox') as HTMLSelectElement[]
    const moneda = selects.find(s => [...s.options].some(o => o.value === 'USD'))!
    expect(moneda.disabled).toBe(false)
  })

  it('dueño: todo editable, sin aviso, y ve el botón de desactivar', () => {
    pintar('owner')
    expect(screen.getByRole('button', { name: 'Desactivar proveedor' })).toBeTruthy()
    abrirEdicion()
    expect(screen.queryByRole('note')).toBeNull()
    expect(iban().disabled).toBe(false)
  })
})
