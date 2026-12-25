// @vitest-environment happy-dom
// (E11, regla en Movimientos) El selector de estado cambia el pago solo si sigue como se veía. Pantalla y api REALES sobre una
// base simulada que respeta el WHERE. `montar` muestra una lista; `B.cambiar` es el otro aparato, sin que la lista se entere.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react'
import type { CashMovement } from '../../shared/types/database'

const H = vi.hoisted(() => ({ B: null as unknown as ReturnType<typeof import('../../test/baseMovimientos.testutil').crearBase>, gerencia: true }))
vi.mock('../../shared/api/supabase', async () => { H.B = (await import('../../test/baseMovimientos.testutil')).crearBase(); return { supabase: H.B.supabase } })
vi.mock('../../shared/offline/outbox', () => ({ enqueue: (o: unknown) => H.B.outbox.enqueue(o), pendingOps: async () => [] }))
vi.mock('../../shared/offline/ordenEscrituras', async orig => ({
  ...(await orig<typeof import('../../shared/offline/ordenEscrituras')>()), estadoFilaAhora: (k: string) => H.B.estadoFilaAhora(k),
}))
vi.mock('../../shared/api/finance', () => ({ getFinanceAccounts: async () => [] }))
vi.mock('../../shared/api/documents', () => ({ listDocsForMovements: async () => [] }))
vi.mock('../../shared/api/facturas', () => ({ movementAttachments: (): string[] => [] }))
vi.mock('../../shared/hooks/useAuth', () => ({ useAuth: () => ({ profile: { id: 'u1', role: 'manager' } }) }))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => async () => ({ ok: H.gerencia }) }))
vi.mock('./deletionNote', () => ({ useDeletionNote: () => async () => 'nota' }))
vi.mock('../../shared/FacturaThumbs', () => ({ default: () => null }))
vi.mock('../../shared/FacturaVerify', () => ({ default: () => null }))

import CashMovimientos from './CashMovimientos'
import { ponerLinea } from '../../test/baseMovimientos.testutil'

type Estado = 'pendiente' | 'aprobado' | 'rechazado'
const mov = (status: Estado, mas: Partial<CashMovement> = {}) => ({
  id: 'm1', session_id: null, status, amount_crc: 5000, amount_usd: 0, movement_type: 'egreso_mercaderia', description: 'Factura 1',
  subcategory: '', shift: '', method: 'Efectivo', caja_origen: 'Caja Fuerte', supplier_id: 'A', supplier_name: 'Proveedor de prueba 1',
  employee_name: '', account_id: null, created_at: new Date().toISOString(), updated_at: 'v0', proveedor_notificado_at: null, ...mas,
} as unknown as CashMovement)

const montar = (m: CashMovement) => {
  H.B.db.set(m.id, { ...m } as never)
  const onRefresh = vi.fn()
  render(<CashMovimientos movements={[m]} sessions={[]} onRefresh={onRefresh} />)
  return onRefresh
}
const elegir = (a: 'Pagado' | 'Pendiente') => {
  const fila = screen.getByDisplayValue('Factura 1').closest('tr')!
  const sel = within(fila).getAllByRole('combobox').find(s => within(s).queryByRole('option', { name: 'Pendiente' }))!
  fireEvent.change(sel, { target: { value: a } })
}
const aviso = async () => (await screen.findByRole('dialog', { name: 'Cambio de estado' })).textContent!
const sinAviso = async (refrescos: ReturnType<typeof vi.fn>) => {
  await waitFor(() => expect(refrescos).toHaveBeenCalled())
  expect(screen.queryByRole('dialog')).toBeNull()
}

beforeEach(() => { H.B.reiniciar(); H.gerencia = true; ponerLinea(true) })
afterEach(() => { cleanup(); ponerLinea(true) })

describe('Lo de siempre sigue andando', () => {
  it.each([['pendiente', 'Pagado', 'aprobado'], ['aprobado', 'Pendiente', 'pendiente'], ['rechazado', 'Pendiente', 'pendiente']] as const)(
    '%s → %s: cambia, sin aviso y sin correo', async (de, a, queda) => {
      const r = montar(mov(de))
      elegir(a)
      await sinAviso(r)
      expect(H.B.estado('m1')).toBe(queda)
      expect(H.B.db.get('m1')).toMatchObject({ method: 'Efectivo', caja_origen: 'Caja Fuerte' })
      expect(H.B.funciones).toEqual([])
    })

  it('una propina pendiente se sigue saldando por banco', async () => {
    const r = montar(mov('pendiente', { subcategory: 'Propinas por turno', supplier_id: null, caja_origen: 'Registradora' }))
    elegir('Pagado')
    await sinAviso(r)
    expect(H.B.db.get('m1')).toMatchObject({ status: 'aprobado', method: 'Transferencia', caja_origen: 'Banco' })
  })

  it('cambió algo que no importa acá (la descripción, el sello del correo): entra igual', async () => {
    const r = montar(mov('aprobado'))
    H.B.cambiar('m1', { description: 'Otra referencia', proveedor_notificado_at: '2026-12-24T18:00:00Z' })
    elegir('Pendiente')
    await sinAviso(r)
    expect(H.B.estado('m1')).toBe('pendiente')
  })

  it('sin la autorización de gerencia no se escribe nada', async () => {
    H.gerencia = false
    const r = montar(mov('pendiente'))
    elegir('Pagado')
    await sinAviso(r)
    expect(H.B.escrituras).toEqual([])
  })
})

describe('Otro aparato lo cambió desde que se cargó la lista', () => {
  it.each([
    ['pendiente', 'Pagado', 'rechazado', 'Se veía pendiente, pero ahora figura rechazado. No se pagó.'],
    ['aprobado', 'Pendiente', 'rechazado', 'Se veía pagado, pero ahora figura rechazado. Quedó como está.'],
    ['rechazado', 'Pendiente', 'aprobado', 'Se veía rechazado, pero ahora figura pagado. Quedó como está.'],
    ['pendiente', 'Pagado', 'aprobado', 'Ya figura pagado: pudo ser este mismo aparato, si se cortó la señal, u otro. No hay que pagarlo de nuevo.'],
  ] as const)('se veía %s, se eligió %s y estaba %s: no se escribe, se dice cómo está y se relee', async (se_veia, a, esta, dice) => {
    const r = montar(mov(se_veia))
    H.B.cambiar('m1', { status: esta, method: 'SINPE' })
    elegir(a)
    expect(await aviso()).toContain(dice)
    expect(H.B.db.get('m1')).toMatchObject({ status: esta, method: 'SINPE' })
    expect(H.B.escrituras).toEqual([])
    expect(r).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it.each([['pendiente', 'Pagado', 'rechazado'], ['aprobado', 'Pendiente', 'rechazado'], ['rechazado', 'Pendiente', 'aprobado']] as const)(
    'lo cambian justo entre la lectura y la escritura (%s → %s): el WHERE lo frena', async (de, a, otro) => {
      montar(mov(de))
      H.B.antesDeEscribir = () => H.B.cambiar('m1', { status: otro })
      elegir(a)
      expect(await aviso()).toContain('pero ahora figura')
      expect(H.B.estado('m1')).toBe(otro)
    })

  it('le corrigen el monto justo en ese momento, con el mismo estado: tampoco se paga', async () => {
    montar(mov('pendiente'))
    H.B.antesDeEscribir = () => H.B.cambiar('m1', { amount_crc: 9000 })
    elegir('Pagado')
    expect(await aviso()).toContain('Lo cambiaron justo en ese momento.')
    expect(H.B.estado('m1')).toBe('pendiente')
  })

  it.each([['el monto', { amount_crc: 9000 }], ['los dólares', { amount_usd: 7 }], ['el proveedor', { supplier_id: 'B' }]])(
    'le cambiaron %s: no se paga ni se revierte', async (_q, c) => {
      montar(mov('pendiente'))
      H.B.cambiar('m1', c)
      elegir('Pagado')
      expect(await aviso()).toContain('Le cambiaron el monto o el proveedor')
      expect(H.B.estado('m1')).toBe('pendiente')
    })

  it('le aplicaron saldo a favor: no se paga entero y manda a Pendientes; uno reversado no cuenta', async () => {
    montar(mov('pendiente'))
    H.B.creditos = [{ credit_id: 'c1', applied_to_movement_id: 'm1', amount_applied: 2000, reversed: false }]
    elegir('Pagado')
    expect(await aviso()).toContain('Tiene un saldo a favor aplicado')
    expect(H.B.estado('m1')).toBe('pendiente')
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
    H.B.creditos[0].reversed = true
    elegir('Pagado')
    await waitFor(() => expect(H.B.estado('m1')).toBe('aprobado'))
  })

  it('con saldo a favor aplicado sí se puede volver a «Pendiente»: ese freno es solo para pagar', async () => {
    const r = montar(mov('aprobado'))
    H.B.creditos = [{ credit_id: 'c1', applied_to_movement_id: 'm1', amount_applied: 2000, reversed: false }]
    elegir('Pendiente')
    await sinAviso(r)
    expect(H.B.estado('m1')).toBe('pendiente')
  })

  it('lo borraron: lo dice', async () => {
    montar(mov('pendiente'))
    H.B.db.clear()
    elegir('Pagado')
    expect(await aviso()).toContain('Ya no está en la lista de pagos')
  })
})

describe('La señal', () => {
  it.each([['eco', 'pendiente', 'Pagado', 'pagado'], ['reenvio', 'pendiente', 'Pagado', 'pagado'],
    ['eco', 'aprobado', 'Pendiente', 'pendiente'], ['reenvio', 'rechazado', 'Pendiente', 'pendiente']] as const)(
    'entró y se perdió la respuesta (%s, %s → %s): dice que ya está, no que falló', async (red, de, a, queda) => {
      montar(mov(de)); H.B.red = red
      elegir(a)
      const t = await aviso()
      expect(t).toContain(`Ya figura ${queda}: pudo ser este mismo aparato, si se cortó la señal, u otro.`)
      expect(t).not.toMatch(/No se cambió|falló|No sabemos/)
      expect(screen.queryByRole('alert')).toBeNull()
    })

  it('sin señal: no se escribe ni queda guardado para después', async () => {
    montar(mov('pendiente')); ponerLinea(false)
    elegir('Pagado')
    expect(await aviso()).toContain('No se guardó nada para después')
    expect(H.B.cola).toEqual([]); expect(H.B.escrituras).toEqual([])
  })

  it('no se pudo leer antes: no se escribe', async () => {
    montar(mov('pendiente')); H.B.leer = 'nunca'
    elegir('Pagado')
    expect(await aviso()).toContain('No se pudo leer cómo está ahora: no se cambió nada.')
    expect(H.B.escrituras).toEqual([]); expect(H.B.cola).toEqual([])
  })

  it.each([['pendiente', 'Pagado', 'sigue pendiente'], ['aprobado', 'Pendiente', 'sigue pagado']] as const)(
    'se cortó y no entró (%s → %s): dice cómo sigue y no lo encola', async (de, a, dice) => {
      montar(mov(de)); H.B.red = 'corte'
      elegir(a)
      expect(await aviso()).toContain(dice)
      expect(H.B.estado('m1')).toBe(de); expect(H.B.cola).toEqual([])
    })

  it('no se sabe si entró: lo dice', async () => {
    montar(mov('pendiente')); H.B.red = 'eco'; H.B.leer = 'solo_antes'
    elegir('Pagado')
    expect(await aviso()).toContain('No sabemos si entró')
  })

  it('un cambio de este aparato sin subir frena: no se adelanta a la cola', async () => {
    montar(mov('pendiente')); H.B.aparato.set('m1', 'pendiente')
    elegir('Pagado')
    expect(await aviso()).toContain('todavía no se subieron')
    expect(H.B.escrituras).toEqual([])
  })

  it('se ve «Pagado» por un cambio de este aparato que todavía no subió: no lo confunde con el de otro', async () => {
    montar(mov('aprobado')); H.B.cambiar('m1', { status: 'pendiente' }); H.B.aparato.set('m1', 'pendiente')
    elegir('Pendiente')
    expect(await aviso()).toContain('todavía no se subieron')
  })

  it('sin permiso en la base (0 filas): lo dice; antes parecía hecho', async () => {
    montar(mov('aprobado')); H.B.red = 'rls'
    elegir('Pendiente')
    expect(await aviso()).toContain('Sigue pagado: tu usuario no tiene permiso para cambiarlo.')
  })
})
