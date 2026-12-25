// Corregir un turno cerrado: qué se dice según lo que conteste la base. Nunca «guardado» sin saberlo. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const H = vi.hoisted(() => ({ rpc: vi.fn(), cola: vi.fn(async () => 0), filtros: [] as unknown[][] }))
vi.mock('./supabase', () => {
  const q: Record<string, unknown> = { order: async () => ({ data: [], error: null }) }
  for (const k of ['select', 'eq']) q[k] = (...a: unknown[]) => { if (k === 'eq') H.filtros.push(a); return q }
  return { supabase: { rpc: (f: string, a: unknown) => ({ abortSignal: () => H.rpc(f, a) }), from: () => q } }
})
vi.mock('../offline/outbox', async orig => ({ ...await orig<object>(), pendingCount: H.cola }))
import { COLA_PENDIENTE, correccionesDelDia, corregirTurno, ErrorCorreccion, INCIERTO, leerPrevia, SIN_SENAL, type PedidoCorreccion } from './propinaCorreccion'

const P: PedidoCorreccion = { id: 'i', sesion: 's', huella: 'h', personas: [], quitar: ['q'], motivo: 'm', eleccion: 'ya_pagado', confirmaMonto: true,
  pozos: { pool_efectivo_crc: 0, pool_efectivo_usd: 0, pool_barra_crc: 0, pool_barra_electronico_crc: 0, pool_total_crc: 0 } }
const PREVIA = { huella: 'h', turno: {}, entradas: [], caja: {} }
const error = async (p: Promise<unknown>) => { try { await p } catch (e) { return e as ErrorCorreccion } throw new Error('no falló') }
beforeEach(() => { vi.clearAllMocks(); H.cola.mockResolvedValue(0) })
afterEach(() => { vi.unstubAllGlobals() })

describe('corregirTurno', () => {
  it('manda todo en UNA llamada, con el id del pedido', async () => {
    H.rpc.mockResolvedValue({ data: { caso: 'dia_cerrado', diferencia: 5, eleccion: 'ya_pagado', movimiento_id: null, repetido: false }, error: null })
    expect(await corregirTurno(P)).toMatchObject({ diferencia: 5 })
    expect(H.rpc.mock.calls).toEqual([['propina_turno_corregir', { p_id: 'i', p_session: 's', p_huella: 'h', p_personas: [], p_quitar: ['q'], p_pozos: P.pozos, p_motivo: 'm', p_eleccion: 'ya_pagado', p_confirma_monto: true }]])
  })
  it.each([['PC001', true], ['PC007', true], ['PC002', false], ['PC006', false], ['PC008', false], ['42501', false], ['22023', false]])('%s: el mensaje de la base tal cual (cambio: %s)', async (code, cambio) => {
    H.rpc.mockResolvedValue({ data: null, error: { code, message: 'Mensaje claro.' }, status: 400 })
    expect(await error(corregirTurno(P))).toMatchObject({ message: 'Mensaje claro.', cambio, incierto: false })
  })
  it('sin respuesta o 5xx: no sabe si quedó, y lo dice', async () => {
    H.rpc.mockRejectedValue(new TypeError('Failed to fetch'))
    expect(await error(corregirTurno(P))).toMatchObject({ message: INCIERTO, incierto: true })
    H.rpc.mockResolvedValue({ data: null, error: { code: '', message: 'Bad gateway' }, status: 502 })
    expect(await error(corregirTurno(P))).toMatchObject({ incierto: true })
  })
  it('caja ocupada, función que falta u otro error: no quedó guardado, sin mostrar el error crudo', async () => {
    for (const [code, dice] of [['55P03', 'Otro aparato'], ['PGRST202', 'todavía no está'], ['23503', 'No se guardó nada']]) {
      H.rpc.mockResolvedValue({ data: null, error: { code, message: 'relation xyz' }, status: 400 })
      const e = await error(corregirTurno(P))
      expect(e.message).toContain(dice); expect(e.message).not.toContain('xyz'); expect(e.incierto).toBe(false)
    }
  })
  it('sin señal: ni lo intenta ni lo encola', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    expect((await error(corregirTurno(P))).message).toBe(SIN_SENAL)
    expect(H.rpc).not.toHaveBeenCalled()
  })
})
it('el cartel del cierre pide SU local y SU día; sin local no adivina', async () => {
  H.filtros = []
  await correccionesDelDia('2026-12-20', 'local-a')
  expect(H.filtros).toEqual(expect.arrayContaining([['location_id', 'local-a'], ['dia_caja', '2026-12-20'], ['caso', 'dia_cerrado']]))
  await expect(correccionesDelDia('2026-12-20', undefined)).rejects.toThrow()
})
describe('leerPrevia', () => {
  it('con cosas de este aparato sin mandar, no deja (entrarían después y pisarían la corrección)', async () => {
    H.cola.mockResolvedValue(1)
    expect((await error(leerPrevia('s'))).message).toBe(COLA_PENDIENTE)
    expect(H.rpc).not.toHaveBeenCalled()
  })
  it('lee; con una respuesta incompleta o un fallo no inventa', async () => {
    H.rpc.mockResolvedValueOnce({ data: PREVIA, error: null })
    expect(await leerPrevia('s')).toEqual(PREVIA)
    H.rpc.mockResolvedValueOnce({ data: null, error: null })
    expect((await error(leerPrevia('s'))).message).toContain('No se pudo leer')
    H.rpc.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await error(leerPrevia('s'))).toMatchObject({ incierto: false, message: expect.stringContaining('No se pudo leer') })
  })
})
