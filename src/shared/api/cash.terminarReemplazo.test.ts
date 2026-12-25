import { describe, it, expect, vi, beforeEach } from 'vitest'

// Mig 241 · `terminarReemplazoPago` (RPC `terminar_reemplazo_pago`): el camino sin la RPC atómica pasa la foto del viejo
// al nuevo y borra el viejo en UNA transacción. Solo cae al borrado de siempre si la función no está en la base.
// Datos ficticios.

const h = vi.hoisted(() => ({ rpcSpy: vi.fn(), estado: vi.fn(async (): Promise<string> => 'ninguna') }))
const builder = (r: { data: unknown; error: { message: string; code?: string; details?: string } | null }) => {
  const b = { abortSignal: () => b, then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(r).then(res, rej) }
  return b
}
vi.mock('./supabase', () => ({ supabase: { rpc: h.rpcSpy, from: () => { throw new Error('nada va directo a la tabla') } } }))
vi.mock('../offline/outbox', () => ({ enqueue: vi.fn(), pendingOps: vi.fn(async () => []) }))
vi.mock('../offline/ordenEscrituras', async (orig) => ({ ...(await orig<object>()), estadoFilaAhora: h.estado }))

import { terminarReemplazoPago } from './cash'
import { BORRAR_PENDIENTE } from '../offline/ordenEscrituras'

const NOTA = 'Reemplazo por edición de pago a proveedor'
const llamadas = () => h.rpcSpy.mock.calls.map(c => c[0])

beforeEach(() => {
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true, writable: true })
  h.rpcSpy.mockReset(); h.estado.mockReset(); h.estado.mockResolvedValue('ninguna')
})

describe('terminarReemplazoPago (mig 241)', () => {
  it('llama terminar_reemplazo_pago con el viejo, el NUEVO y las credenciales; nunca la cascada sola', async () => {
    h.rpcSpy.mockReturnValue(builder({ data: { estado: 'listo', fotos: 1 }, error: null }))
    await terminarReemplazoPago('v-1', 'n-1', NOTA, 'gerencia@ejemplo.test', 'clave-ficticia')
    expect(h.rpcSpy).toHaveBeenCalledWith('terminar_reemplazo_pago', {
      p_viejo: 'v-1', p_nuevo: 'n-1', p_manager_email: 'gerencia@ejemplo.test', p_manager_password: 'clave-ficticia' })
    expect(llamadas()).toEqual(['terminar_reemplazo_pago'])
  })

  it('owner/manager (sin credenciales): no manda credenciales vacías', async () => {
    h.rpcSpy.mockReturnValue(builder({ data: { estado: 'listo' }, error: null }))
    await terminarReemplazoPago('v-1', 'n-1', NOTA)
    expect(h.rpcSpy).toHaveBeenCalledWith('terminar_reemplazo_pago', { p_viejo: 'v-1', p_nuevo: 'n-1' })
  })

  it('la función no está (PGRST202 / 42883) → el borrado de siempre (cascada) con la MISMA nota y credenciales', async () => {
    for (const code of ['PGRST202', '42883']) {
      h.rpcSpy.mockReset()
      h.rpcSpy.mockReturnValueOnce(builder({ data: null, error: { message: 'Could not find the function public.terminar_reemplazo_pago in the schema cache', code } }))
      h.rpcSpy.mockReturnValueOnce(builder({ data: null, error: null }))
      await terminarReemplazoPago('v-1', 'n-1', NOTA, 'gerencia@ejemplo.test', 'clave-ficticia')
      expect(llamadas(), code).toEqual(['terminar_reemplazo_pago', 'delete_movement_cascade'])
      expect(h.rpcSpy.mock.calls[1][1]).toEqual({ p_movement_id: 'v-1', p_note: NOTA, p_manager_email: 'gerencia@ejemplo.test', p_manager_password: 'clave-ficticia' })
    }
  })

  it('un «no» de la base (saldo a favor SA379, nuevo que falta P0002, permiso 42501, no es el reemplazo 22023) → error, SIN caer a la cascada', async () => {
    for (const code of ['SA379', 'P0002', '42501', '22023']) {
      h.rpcSpy.mockReset()
      h.rpcSpy.mockReturnValue(builder({ data: null, error: { message: `mensaje de la base ${code}`, code } }))
      await expect(terminarReemplazoPago('v-1', 'n-1', NOTA), code).rejects.toThrow(`mensaje de la base ${code}`)
      await expect(terminarReemplazoPago('v-1', 'n-1', NOTA), code).rejects.toMatchObject({ code })   // la pantalla decide la salida por el código
      expect(llamadas(), code).toEqual(['terminar_reemplazo_pago', 'terminar_reemplazo_pago'])
    }
  })

  it('(mig 317) el detalle de la base llega a la pantalla: distingue «ya se pagó» de «no es el reemplazo»', async () => {
    h.rpcSpy.mockReturnValue(builder({ data: null, error: { message: 'El pago anterior ya figura pagado', code: '22023', details: 'SA317' } }))
    await expect(terminarReemplazoPago('v-1', 'n-1', NOTA)).rejects.toMatchObject({ code: '22023', detalle: 'SA317' })
    expect(llamadas()).toEqual(['terminar_reemplazo_pago'])
  })

  it('sin red, o con el viejo todavía en la cola del aparato, no llama la base', async () => {
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true, writable: true })
    await expect(terminarReemplazoPago('v-1', 'n-1', NOTA)).rejects.toThrow(/requiere conexión/)
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true, writable: true })
    h.estado.mockResolvedValue('pendiente')
    await expect(terminarReemplazoPago('v-1', 'n-1', NOTA)).rejects.toThrow(BORRAR_PENDIENTE)
    expect(h.rpcSpy).not.toHaveBeenCalled()
  })

  it('la base no contesta y vence el tiempo → un solo reintento de la MISMA función (idempotente)', async () => {
    vi.useFakeTimers()
    try {
      const colgado = { abortSignal: () => colgado, then: () => new Promise(() => {}) }
      h.rpcSpy.mockReturnValueOnce(colgado)
      h.rpcSpy.mockReturnValueOnce(builder({ data: { estado: 'sin_viejo', nuevo_esta: true }, error: null }))
      const p = terminarReemplazoPago('v-1', 'n-1', NOTA)
      await vi.advanceTimersByTimeAsync(15_001)
      await p
      expect(llamadas()).toEqual(['terminar_reemplazo_pago', 'terminar_reemplazo_pago'])
    } finally { vi.useRealTimers() }
  })

  it('la nota de la base es la del aparato (NOTA_REEMPLAZO): la 238 reconoce el reemplazo por esa nota', async () => {
    const { readFileSync } = await import('node:fs')
    const { NOTA_REEMPLAZO } = await import('../../modules/cash/reemplazoPago')
    const sql = readFileSync('supabase/migrations/241_caja_reemplazo_foto_y_borrado_directo.sql', 'utf8')
    expect(sql).toContain(`c_nota  constant text := '${NOTA_REEMPLAZO}'`)
  })
})
