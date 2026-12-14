// @vitest-environment happy-dom
// (14-dic, decisión del dueño) Aviso de posible pago repetido al cargar un pago: mismo proveedor, monto y día CR.
// «Sí, es otro pago» sigue y deja la marca (mig 266); «Cancelar» no crea nada. Datos ficticios.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import type { CashMovement, CashSession, Supplier } from '../../shared/types/database'

const m = vi.hoisted(() => ({
  createSpy: vi.fn(async (x: Record<string, unknown>) => ({ ...x, id: 'mov-nuevo' })),
  confirmarSpy: vi.fn(async () => true),
}))
vi.mock('../../shared/api/cash', () => ({ createCashMovement: m.createSpy }))
vi.mock('../../shared/api/documents', async (orig) => {
  const actual = await orig<typeof import('../../shared/api/documents')>()
  return { ...actual, findDuplicate: async () => null, findDuplicateClave: async () => null, findFacturaParecida: async () => null }
})
vi.mock('../../shared/api/finance', () => ({ getFinanceAccounts: vi.fn(async () => []) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('./pagoRepetido', async (orig) => {
  const actual = await orig<typeof import('./pagoRepetido')>()
  return { ...actual, confirmarPagoRepetido: m.confirmarSpy }
})

import AgregarAsistente from './AgregarAsistente'

const sup: Supplier = { id: 'p1', name: 'Proveedor de prueba 2', category: null, contact: null, moneda: 'CRC', ciclo_pago: 'Semanal',
  metodo_pago: 'Efectivo', cuenta_iban: '', aliases: null, is_active: true, email: null, whatsapp: null, notificar_pago: 'no',
  created_at: '2026-06-29T00:00:00Z', updated_at: '2026-06-29T00:00:00Z' }
const session = { id: 's1', shift_type: 'AM', session_date: '2026-12-14' } as unknown as CashSession
const ayer = { id: 's0', shift_type: 'PM', session_date: '2026-12-13' } as unknown as CashSession
const previo = {
  id: 'mov-previo', session_id: 's1', created_by: 'u2', movement_type: 'egreso_mercaderia', status: 'aprobado',
  supplier_id: 'p1', supplier_name: 'Proveedor de prueba 2', amount_crc: 30000, amount_usd: 0, method: 'Transferencia',
  caja_origen: 'Banco', description: 'Ref ficticia 77', created_at: '2026-12-14T15:05:00Z',
} as unknown as CashMovement

function abrir(movimientos: CashMovement[] = [previo]) {
  render(<AgregarAsistente openSession={session} suppliers={[sup]} role="cajero" createdBy="u1" tc={600}
    onCreated={vi.fn()} onClose={vi.fn()} movimientos={movimientos} sessions={[session, ayer]} />)
  fireEvent.click(screen.getByRole('button', { name: /Carga manual/ }))
  fireEvent.change(screen.getByLabelText('Proveedor'), { target: { value: 'Proveedor de prueba 2' } })
}
const monto = (v: string) => fireEvent.change(screen.getByLabelText('Monto colones'), { target: { value: v } })
const confirmar = () => fireEvent.click(screen.getByRole('button', { name: /Confirmar y registrar/ }))

beforeEach(() => { m.createSpy.mockClear(); m.confirmarSpy.mockClear() })

describe('AgregarAsistente · posible pago repetido', () => {
  it('mismo proveedor, monto y día: avisa con hora, referencia y quién, y NO crea todavía', async () => {
    abrir(); monto('30000'); confirmar()
    const aviso = await screen.findByRole('alertdialog', { name: '¿Es repetido?' })
    expect(aviso.textContent).toMatch(/Ya hay un pago igual hoy/)
    expect(aviso.textContent).toMatch(/09:05 · ref\. «Ref ficticia 77» · cargado por otra persona/)
    expect(aviso.closest('.cd-modal')).not.toBeNull()
    expect(m.createSpy).not.toHaveBeenCalled()
  })

  it('«Sí, es otro pago»: crea el pago y deja la marca con el id nuevo y el igual', async () => {
    abrir(); monto('30000'); confirmar()
    fireEvent.click(await screen.findByRole('button', { name: 'Sí, es otro pago' }))
    await waitFor(() => expect(m.createSpy).toHaveBeenCalledTimes(1))
    expect(m.createSpy.mock.calls[0][0]).toMatchObject({ supplier_id: 'p1', amount_crc: 30000 })
    await waitFor(() => expect(m.confirmarSpy).toHaveBeenCalledWith('mov-nuevo', ['mov-previo'], expect.any(String)))
  })

  it('«Cancelar»: no crea nada y el aviso se va', async () => {
    abrir(); monto('30000'); confirmar()
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancelar' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(m.createSpy).not.toHaveBeenCalled()
    expect(m.confirmarSpy).not.toHaveBeenCalled()
  })

  it('cambiar el monto con el aviso abierto lo cierra y «Confirmar» vuelve a evaluar', async () => {
    abrir(); monto('30000'); confirmar()
    await screen.findByRole('alertdialog')
    monto('30002')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    confirmar()
    await waitFor(() => expect(m.createSpy).toHaveBeenCalledTimes(1))
    expect(m.createSpy.mock.calls[0][0]).toMatchObject({ amount_crc: 30002 })
    expect(m.confirmarSpy).not.toHaveBeenCalled()
  })

  it('₡2 de diferencia: sin aviso, crea directo y sin marca', async () => {
    abrir(); monto('30002'); confirmar()
    await waitFor(() => expect(m.createSpy).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(m.confirmarSpy).not.toHaveBeenCalled()
  })

  it('el igual es de OTRO día (turno de ayer): sin aviso', async () => {
    abrir([{ ...previo, session_id: 's0' } as CashMovement]); monto('30000'); confirmar()
    await waitFor(() => expect(m.createSpy).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})
