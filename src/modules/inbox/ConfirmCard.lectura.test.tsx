// @vitest-environment happy-dom
// (5-dic) Bandeja → Confirmar documento con la misma lógica de lectura que Caja (lecturaFactura.ts):
//  · «Revisar clave» cuando la clave FE leída no cierra — NO bloquea Confirmar;
//  · «Requiere revisión» (marcado por la IA) ≠ «Confianza baja»; la confianza baja sola avisa y no bloquea.
// Datos ficticios.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import type { DocumentRow, DocExtract } from '../../shared/api/documents'

const m = vi.hoisted(() => ({ createCash: vi.fn(async (x: Record<string, unknown>) => ({ ...x, id: 'mov-2' })) }))
vi.mock('../../shared/api/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/api/documents', async (orig) => {
  const actual = await orig<typeof import('../../shared/api/documents')>()
  return { ...actual, signedUrl: async () => null, setDocEstado: vi.fn(async () => undefined), insertInboxMovement: vi.fn() }
})
vi.mock('../../shared/api/cash', () => ({
  getSuppliers: vi.fn(), getAllCashMovements: vi.fn(), updateMovementStatus: vi.fn(),
  getOpenCashSession: async () => ({ id: 's1', shift_type: 'PM' }), createCashMovement: m.createCash,
}))
vi.mock('../../shared/api/finance', () => ({ getFinanceAccounts: async () => [] }))
vi.mock('../../shared/api/exchangeRate', () => ({ getCurrentRate: async () => 600 }))
vi.mock('../../shared/api/inventoryIngest', () => ({ listDocsNeedingInventory: async () => [] }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'cajero' } }) }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => async () => ({ ok: true }) }))

import type { Supplier } from '../../shared/types/database'
import { ConfirmCard } from './InboxModule'
import { conFechaCR } from '../../shared/api/documents'
// (Proveedores PR 3) La Bandeja ya no crea proveedores con el nombre leído: el de la lectura existe.
const SUPS = [{ id: 'p1', name: 'Proveedor Ficticio', is_active: true }] as unknown as Supplier[]

// Clave ficticia de 50 dígitos: emisión 13-nov-2026, cédula 000000000001, consecutivo …0000000042.
const CLAVE_OK = `506131126${'0'.repeat(11)}1${'0'.repeat(18)}42` + `1${'2'.repeat(8)}`
const leido = (extra: Partial<DocExtract>): DocExtract => conFechaCR({
  tipo: 'factura', proveedor: 'Proveedor Ficticio', clave_fe: null, fecha: '2026-11-13', moneda: 'CRC', metodo_pago: null,
  banco: null, referencia: null, subtotal: null, total: 1000, items: [], cuenta_qb_sugerida: null, confianza: 0.9, ...extra,
} as DocExtract, '2026-11-13')
const doc = (raw: DocExtract): DocumentRow => ({ id: 'd1', image_path: 'docs/f.jpg', sha256: 'x', clave_fe: raw.clave_fe, tipo: raw.tipo,
  raw_json: raw, estado: 'nuevo', linked_movement_id: null, created_by: 'u1', created_at: '2026-11-13T20:00:00Z' })
function abrir(raw: DocExtract) {
  const onDone = vi.fn()
  render(<ConfirmCard doc={doc(raw)} accounts={[]} suppliers={SUPS} pendientes={[]} tc={600} createdBy="u1" role="cajero"
    onClose={vi.fn()} onDone={onDone} onDiscard={vi.fn()} />)
  return { onDone, boton: () => screen.getByRole('button', { name: /^✓ Confirmar/ }) as HTMLButtonElement }
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-14T05:30:00Z')); m.createCash.mockClear() })
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('Bandeja · Revisar clave (no bloquea)', () => {
  it('clave corta → «Revisar clave» y Confirmar sigue andando', async () => {
    const { boton, onDone } = abrir(leido({ clave_fe: '506123' }))
    expect(screen.getByTestId('revisar-clave').textContent).toContain('Revisar clave: la clave no tiene 50 dígitos')
    expect(boton().disabled).toBe(false)
    fireEvent.click(boton())
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(m.createCash).toHaveBeenCalledTimes(1)
  })

  it('cédula leída que no coincide con la de la clave → la nombra', () => {
    abrir(leido({ clave_fe: CLAVE_OK, proveedor_cedula: '3101999999', numero_documento: '42' }))
    expect(screen.getByTestId('revisar-clave').textContent).toContain('la cédula de la clave no coincide')
  })

  it('clave que cierra con lo leído → sin aviso', () => {
    abrir(leido({ clave_fe: CLAVE_OK, proveedor_cedula: '1', numero_documento: '42' }))
    expect(screen.queryByTestId('revisar-clave')).toBeNull()
  })
})

describe('Bandeja · Requiere revisión ≠ Confianza baja', () => {
  it('requiere_revision con confianza alta → «Requiere revisión», no «Confianza baja»; sigue pidiendo el tilde', () => {
    const { boton } = abrir(leido({ requiere_revision: true, confianza: 0.95 }))
    const caja = screen.getByTestId('requiere-revision').textContent ?? ''
    expect(caja).toContain('Requiere revisión — la lectura marcó algo para revisar')
    expect(caja).not.toContain('Confianza baja')
    expect(boton().disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox'))
    expect(boton().disabled).toBe(false)
  })

  it('confianza baja sola → avisa y NO bloquea', () => {
    const { boton } = abrir(leido({ confianza: 0.2 }))
    expect(screen.getByTestId('aviso-lectura').textContent).toContain('Confianza baja')
    expect(screen.queryByTestId('requiere-revision')).toBeNull()
    expect(boton().disabled).toBe(false)
  })

  it('ítems que no suman el total → lo dice dentro de «Requiere revisión»', () => {
    abrir(leido({ items: [{ descripcion: 'x', cantidad: 1, total: 10 }] as DocExtract['items'] }))
    expect(screen.getByTestId('requiere-revision').textContent).toContain('Los ítems no suman el total leído')
  })
})
