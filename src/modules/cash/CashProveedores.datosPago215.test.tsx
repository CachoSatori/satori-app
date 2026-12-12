// @vitest-environment happy-dom
// Mig 215 (AUD-277): en Proveedores, los datos de pago (cuenta, método, moneda, ciclo, correo, WhatsApp, aviso) se ven de
// solo lectura para cajero y manager, con «Solo el dueño puede cambiar los datos de pago», y el botón de desactivar solo
// lo ve el dueño. Al guardar, cajero y manager NO mandan columnas de pago. Datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import type { Supplier } from '../../shared/types/database'

const m = vi.hoisted(() => ({ rol: 'cajero', escribir: vi.fn(async (p: unknown) => p),
  // Como el de verdad: owner y manager pasan sin pedir; al resto le pide la contraseña de gerencia (acá: la cancela).
  override: vi.fn(async () => ({ ok: false })) }))
vi.mock('../../shared/api/cash', () => ({ updateSupplier: m.escribir, deactivateSupplier: m.escribir, sendPagoProveedorEmail: vi.fn() }))
// (Proveedores PR 3) «+ Nuevo» abre el alta compartida: su API no toca la red en estas pruebas.
vi.mock('../../shared/api/proveedores', () => ({ buscarProveedor: vi.fn(async () => []), altaProveedor: vi.fn(), getProveedor: vi.fn() }))
vi.mock('../../shared/api/documents', () => ({ listLinkedDocs: vi.fn(async () => []) }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: m.rol, full_name: 'X' } }) }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => async () => {
  await m.override(); return { ok: m.rol === 'owner' || m.rol === 'manager' }
} }))
vi.mock('../../shared/FacturaVerify', () => ({ default: () => null }))

import CashProveedores from './CashProveedores'

const sup = { id: 'S', name: 'Proveedor de prueba', category: 'Otros', contact: '', moneda: 'CRC', ciclo_pago: 'Semanal',
  metodo_pago: 'Transferencia', cuenta_iban: 'CR00 0000 0000 0000 0000 1234', aliases: null, is_active: true,
  email: 'prov@ejemplo.test', whatsapp: '80000001', notificar_pago: 'email', created_at: '', updated_at: '' } as unknown as Supplier

const abrirEdicion = () => { fireEvent.click(screen.getByRole('button', { name: '✏' })) }
const iban = () => screen.getByPlaceholderText('CR00...') as HTMLInputElement

beforeEach(() => { cleanup(); m.escribir.mockClear(); m.override.mockClear() })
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
      expect(screen.getByRole('note').textContent).toContain('Solo el dueño o el contador pueden cambiar los datos de pago')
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

  // (Proveedores PR 3) El alta es el componente compartido (proveedor_alta, mig 245): cajero y manager eligen moneda,
  // ciclo y método; cuenta, correo, WhatsApp y aviso no aparecen (solo el dueño, 215). El dueño los ve.
  for (const rol of ['cajero', 'manager']) {
    it(`${rol}: en el alta puede elegir moneda, ciclo y método, pero no cuenta, correo ni WhatsApp`, async () => {
      pintar(rol)
      fireEvent.click(screen.getAllByRole('button', { name: /Nuevo Proveedor/ })[0])
      fireEvent.click(await screen.findByRole('button', { name: 'No emite factura electrónica' }))
      expect((screen.getByLabelText('Moneda') as HTMLSelectElement).disabled).toBe(false)
      expect((screen.getByLabelText('Ciclo de compra') as HTMLSelectElement).disabled).toBe(false)
      expect((screen.getByLabelText('Método de pago') as HTMLSelectElement).disabled).toBe(false)
      for (const l of ['IBAN', 'Email', 'WhatsApp', 'Notificar pagos']) expect(screen.queryByLabelText(l), l).toBeNull()
    })
  }

  it('dueño: en el alta ve cuenta, correo, WhatsApp y aviso', async () => {
    pintar('owner')
    fireEvent.click(screen.getAllByRole('button', { name: /Nuevo Proveedor/ })[0])
    fireEvent.click(await screen.findByRole('button', { name: 'No emite factura electrónica' }))
    for (const l of ['IBAN', 'Email', 'WhatsApp', 'Notificar pagos']) expect(screen.getByLabelText(l), l).toBeTruthy()
  })

  it('dueño: todo editable, sin aviso, y ve el botón de desactivar', () => {
    pintar('owner')
    expect(screen.getByRole('button', { name: 'Desactivar proveedor' })).toBeTruthy()
    abrirEdicion()
    expect(screen.queryByRole('note')).toBeNull()
    expect(iban().disabled).toBe(false)
  })

  // (PR 5, ronda 2) D-3: el contador desactiva desde la lista vieja igual que en /proveedores, sin contraseña de gerencia.
  // Mutación: volver a poner `requireManager()` en handleDelete → cae (al contador se la pide y no desactiva).
  it('contador: la «×» desactiva sin pedir la contraseña de gerencia', async () => {
    pintar('contador')
    vi.stubGlobal('confirm', vi.fn(() => true))
    fireEvent.click(screen.getByRole('button', { name: 'Desactivar proveedor' }))
    await waitFor(() => expect(m.escribir).toHaveBeenCalledWith('S'))
    expect(m.override).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})
