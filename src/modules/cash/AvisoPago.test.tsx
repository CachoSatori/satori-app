// @vitest-environment happy-dom
// (mig 317) «Rechazar el pago nuevo» desde el aviso, con la api REAL sobre una base simulada que respeta el WHERE.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'

const H = vi.hoisted(() => ({ B: null as unknown as ReturnType<typeof import('../../test/baseMovimientos.testutil').crearBase>, gerencia: true }))
vi.mock('../../shared/api/supabase', async () => { H.B = (await import('../../test/baseMovimientos.testutil')).crearBase(); return { supabase: H.B.supabase } })
vi.mock('../../shared/offline/outbox', () => ({ enqueue: (o: unknown) => H.B.outbox.enqueue(o), pendingOps: async () => [] }))
vi.mock('../../shared/offline/ordenEscrituras', async orig => ({
  ...(await orig<typeof import('../../shared/offline/ordenEscrituras')>()), estadoFilaAhora: (k: string) => H.B.estadoFilaAhora(k),
}))
vi.mock('../../shared/ManagerOverride', () => ({ useManagerOverride: () => async () => ({ ok: H.gerencia }) }))

import AvisoPago from './AvisoPago'
import { mensajeCambioSuelto, pagoQueSobra } from './reemplazoPago'
import { ponerLinea } from '../../test/baseMovimientos.testutil'

const montar = (sobra: string | undefined = 'nuevo') => {
  H.B.db.set('viejo', { id: 'viejo', status: 'aprobado', updated_at: 'v0' }); H.B.db.set('nuevo', { id: 'nuevo', status: 'pendiente', updated_at: 'v0' })
  const onRefresh = vi.fn()
  render(<AvisoPago aviso={{ texto: 'El pago anterior ya figura pagado. Hay que rechazar el nuevo.', sobra }} onCerrar={vi.fn()} onRefresh={onRefresh} />)
  return onRefresh
}
const tocar = () => fireEvent.click(screen.getByRole('button', { name: 'Rechazar el pago nuevo' }))
beforeEach(() => { H.B.reiniciar(); H.gerencia = true; ponerLinea(true) })
afterEach(() => { cleanup(); ponerLinea(true); if (H.B.db.size) expect(H.B.estado('viejo')).toBe('aprobado'); expect(H.B.cola).toEqual([]) })

describe('Rechazar el pago que sobra', () => {
  it('rechaza solo el nuevo, relee y lo dice', async () => {
    const r = montar(); tocar()
    expect(await screen.findByText('El pago nuevo quedó rechazado.')).toBeTruthy()
    expect(H.B.estado('nuevo')).toBe('rechazado'); expect(r).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Rechazar el pago nuevo' })).toBeNull()
  })
  it('si al nuevo también lo pagaron, no lo toca y lo dice', async () => {
    montar(); H.B.cambiar('nuevo', { status: 'aprobado' }); tocar()
    expect((await screen.findByRole('alert')).textContent).toContain('ya figura pagado: no se rechazó')
    expect(H.B.estado('nuevo')).toBe('aprobado')
  })
  it('sin señal: no cambia nada, no queda en cola y se puede reintentar', async () => {
    montar(); ponerLinea(false); tocar()
    expect((await screen.findByRole('alert')).textContent).toContain('No se guardó nada para después')
    ponerLinea(true); tocar()
    await waitFor(() => expect(H.B.estado('nuevo')).toBe('rechazado'))
  })
  it('sin la autorización de gerencia no hace nada', async () => {
    H.gerencia = false; const r = montar(); tocar(); await new Promise(x => setTimeout(x, 10))
    expect(H.B.escrituras).toEqual([]); expect(r).not.toHaveBeenCalled()
  })
  it('se ofrece solo si al anterior ya lo pagaron: si lo rechazaron, el nuevo puede ser el bueno', () => {
    const e = (st: string) => Object.assign(new Error(`El pago anterior ya figura ${st}: no se terminó el cambio y no se borró nada.`), { code: '22023', detalle: 'SA317' })
    expect(pagoQueSobra(e('pagado'), 'n')).toBe('n'); expect(pagoQueSobra(e('rechazado'), 'n')).toBeUndefined()
    expect(pagoQueSobra(Object.assign(new Error('Ese pago nuevo no es el reemplazo'), { code: '22023' }), 'n')).toBeUndefined()
    expect(mensajeCambioSuelto(e('pagado'))).toContain('hay que rechazarlo, o se paga dos veces')
  })
})
