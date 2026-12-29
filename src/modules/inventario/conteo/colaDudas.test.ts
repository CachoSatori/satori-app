// @vitest-environment happy-dom
// 314 · sin señal no se pierde una respuesta, y reintentar no la duplica.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { almacenRespuestas, anotarRespuesta, mandarRespuestas, type RespuestaDuda, type ResultadoRespuesta } from './colaDudas'

const r = (duda: string, x: Partial<RespuestaDuda> = {}): RespuestaDuda => ({ duda, huella: 'h', area: 'barra', empleado: 'e', quien: 'Jefa F.', nombre: 'Cerveza B', causa: 'llego', cantidad: null, otro: null, en: '2026-12-28T15:00:00Z', ...x })
beforeEach(() => localStorage.clear())

describe('respuestas en el aparato', () => {
  it('sin señal queda todo, también al volver a abrir la app; con señal sale una vez cada una', async () => {
    const alm = almacenRespuestas('l')
    anotarRespuesta(alm, r('d1')); anotarRespuesta(alm, r('d2'))
    const red = vi.fn(async (): Promise<ResultadoRespuesta> => ({ tipo: 'red' }))
    await mandarRespuestas(alm, red)
    expect(red).toHaveBeenCalledTimes(1)                                  // se frena en la primera
    expect(almacenRespuestas('l').leer().map(x => x.duda)).toEqual(['d1', 'd2'])
    const ok = vi.fn(async (): Promise<ResultadoRespuesta> => ({ tipo: 'ok' }))
    await mandarRespuestas(almacenRespuestas('l'), ok); await mandarRespuestas(almacenRespuestas('l'), ok)
    expect(ok).toHaveBeenCalledTimes(2)
    expect(almacenRespuestas('l').leer()).toEqual([])
  })
  it('una por duda: vale la última; la que se cambió mientras salía la vieja no se pierde', async () => {
    const alm = almacenRespuestas('l')
    anotarRespuesta(alm, r('d1')); anotarRespuesta(alm, r('d1', { causa: 'no_se', en: '2026-12-28T15:01:00Z' }))
    expect(alm.leer().map(x => x.causa)).toEqual(['no_se'])
    await mandarRespuestas(alm, async () => { anotarRespuesta(alm, r('d1', { causa: 'antes_mal', en: '2026-12-28T15:02:00Z' })); return { tipo: 'ok' } })
    expect(alm.leer().map(x => x.causa)).toEqual(['antes_mal'])
  })
  it('si la base no la acepta, queda a la vista con el motivo y no traba a las demás', async () => {
    const alm = almacenRespuestas('l'); anotarRespuesta(alm, r('d1')); anotarRespuesta(alm, r('d2'))
    const mandar = vi.fn(async (x: RespuestaDuda): Promise<ResultadoRespuesta> => (x.duda === 'd1' ? { tipo: 'rechazo', motivo: 'No va.' } : { tipo: 'ok' }))
    await mandarRespuestas(alm, mandar); await mandarRespuestas(alm, mandar)
    expect(mandar).toHaveBeenCalledTimes(2)
    expect(alm.leer()).toMatchObject([{ duda: 'd1', rechazo: 'No va.' }])
  })
  it('contestó sobre un número que ya cambió: sale de la cola (la base la guarda en la historia)', async () => {
    const alm = almacenRespuestas('l'); anotarRespuesta(alm, r('d1'))
    expect((await mandarRespuestas(alm, async () => ({ tipo: 'cambio' }))).get('d1')).toEqual({ tipo: 'cambio' })
    expect(alm.leer()).toEqual([])
  })
  it('sin almacenamiento, no se rompe', () => {
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: () => {}, setItem: () => { throw new Error('lleno') } })
    const alm = almacenRespuestas('otro'); anotarRespuesta(alm, r('d1'))
    expect(alm.leer().map(x => x.duda)).toEqual(['d1'])
    vi.unstubAllGlobals()
  })
  it('memoria llena con una ya guardada: la nueva no se pierde mientras la app esté abierta', async () => {
    const alm = almacenRespuestas('l'); anotarRespuesta(alm, r('d1'))
    const real = globalThis.localStorage; const escribir = vi.fn(() => { throw new Error('lleno') })
    vi.stubGlobal('localStorage', { getItem: (k: string) => real.getItem(k), removeItem: (k: string) => real.removeItem(k), setItem: escribir })
    anotarRespuesta(alm, r('d2')); expect(escribir).toHaveBeenCalled(); expect(alm.leer().map(x => x.duda)).toEqual(['d1', 'd2']); vi.unstubAllGlobals()
    const ok = vi.fn(async (): Promise<ResultadoRespuesta> => ({ tipo: 'ok' })); await mandarRespuestas(alm, ok)
    expect(ok).toHaveBeenCalledTimes(2); expect(almacenRespuestas('l').leer()).toEqual([])
  })
})
