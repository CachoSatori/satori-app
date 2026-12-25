// @vitest-environment happy-dom
// 316 · la cola de mermas: nada se pierde, nada sale dos veces, «Deshacer» no deja una merma que nadie ve. Datos ficticios.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { almacenMermas, claveMermas, deshacerMerma, EN_VIAJE_MS, encolarMerma, enEspera, ESPERA_MS, mandarMermas, reactivarMermas, reintentarMerma, sinResolver, type ItemMerma, type MandarMermas } from './colaMerma'
const T0 = Date.parse('2026-12-09T16:00:00Z')
const it0 = (id: string, mas: Partial<ItemMerma> = {}): ItemMerma => ({ id, area: 'cocina', empleado: 'e', producto: 'p', nombre: 'P', tecleado: 1, enKilos: false, cantidad: 1, unidad: 'ud', motivo: 'se_cayo', nota: null, anotada_en: new Date(T0).toISOString(), intentos: 0, ...mas })
const alm = almacenMermas('l')
const ids = () => alm.leer().map(x => x.id)
const despues = () => new Date(T0 + ESPERA_MS + 1)
const ok = { tipo: 'ok' as const, cantidad: 1, momento: 'M' }
const m = { anotar: vi.fn<MandarMermas['anotar']>(), anular: vi.fn<MandarMermas['anular']>() }
beforeEach(() => { localStorage.clear(); m.anotar.mockReset().mockResolvedValue(ok); m.anular.mockReset().mockResolvedValue({ tipo: 'ok' }) })
afterEach(() => vi.restoreAllMocks())

describe('cola de mermas', () => {
  it('sale en orden y se vacía', async () => {
    encolarMerma(alm, it0('a')); encolarMerma(alm, it0('b'))
    expect((await mandarMermas(alm, m, despues)).filas.map(x => x.item.id)).toEqual(['a', 'b']); expect(ids()).toEqual([])
  })
  it('sin señal: se frena en la primera, queda todo, y reintenta con el MISMO id', async () => {
    encolarMerma(alm, it0('a')); encolarMerma(alm, it0('b')); m.anotar.mockResolvedValue({ tipo: 'red' })
    expect((await mandarMermas(alm, m, despues)).sinSenal).toBe(true); expect(ids()).toEqual(['a', 'b']); expect(m.anotar).toHaveBeenCalledTimes(1)
    m.anotar.mockResolvedValue(ok); await mandarMermas(alm, m, despues)
    expect(m.anotar.mock.calls.map(c => c[0].id)).toEqual(['a', 'a', 'b'])
  })
  it('los segundos de «Deshacer»: no sale; deshacer ahí la saca y nunca llegó a la base', async () => {
    encolarMerma(alm, it0('a')); await mandarMermas(alm, m, () => new Date(T0 + 3000)); expect(m.anotar).not.toHaveBeenCalled()
    expect(deshacerMerma(alm, 'a')).toBe('sacada'); await mandarMermas(alm, m, despues); expect(m.anotar).not.toHaveBeenCalled()
  })
  it('un reloj que saltó para atrás no la frena', () => { expect([enEspera(it0('a'), T0 + 3000), enEspera(it0('a'), T0 - 3_600_000), enEspera(it0('a'), T0 + ESPERA_MS), enEspera(it0('a', { intentos: 1 }), T0 + 10)]).toEqual([true, false, false, false]) })
  const intentada = async () => { encolarMerma(alm, it0('a')); m.anotar.mockResolvedValue({ tipo: 'red' }); await mandarMermas(alm, m, despues); m.anotar.mockClear(); m.anotar.mockResolvedValue(ok); expect(deshacerMerma(alm, 'a')).toBe('anular') }
  it('deshacer una que ya se intentó mandar: si había llegado, se anula; no se manda de nuevo', async () => {
    await intentada(); const r = await mandarMermas(alm, m, despues)
    expect(m.anotar).not.toHaveBeenCalled(); expect(m.anular).toHaveBeenCalledWith('cocina', 'e', 'a', 'deshecha'); expect(r.filas[0].anulada).toBe(true); expect(ids()).toEqual([])
  })
  it('si nunca había llegado, se saca y no queda nada; pero no mientras el envío perdido todavía puede llegar', async () => {
    await intentada(); m.anular.mockResolvedValue({ tipo: 'no_esta' })
    await mandarMermas(alm, m, () => new Date(despues().getTime() + EN_VIAJE_MS - 1)); expect(ids()).toEqual(['a'])
    const r = await mandarMermas(alm, m, () => new Date(despues().getTime() + EN_VIAJE_MS)); expect(ids()).toEqual([]); expect(r.filas).toEqual([]); expect(m.anotar).not.toHaveBeenCalled()
  })
  it('lo que falta resolver se cuenta por separado, y en los segundos de «Deshacer» no', () => {
    const c = [it0('1'), it0('2', { intentos: 1 }), it0('3', { rechazo: 'x' }), it0('4', { rechazo: 'x', deshecha: true }), it0('5', { rechazo: 'x', porCredencial: true }), it0('6', { deshecha: true, intentos: 1 })]
    expect(sinResolver(c, false)).toEqual({ noGuardadas: 1, noDeshechas: 1, porHabilitar: 1, porMandar: 1, porDeshacer: 1 }); expect(sinResolver(c, true).porMandar).toBe(2)
  })
  it('la deshacen mientras está saliendo: se anula igual', async () => {
    encolarMerma(alm, it0('a')); m.anotar.mockImplementation(async () => { expect(deshacerMerma(alm, 'a')).toBe('anular'); return ok })
    await mandarMermas(alm, m, despues); expect(m.anular).toHaveBeenCalledTimes(1); expect(ids()).toEqual([])
  })
  it('se deshizo y se cortó la señal antes de anular: queda y termina después', async () => {
    encolarMerma(alm, it0('a', { intentos: 1, deshecha: true })); m.anular.mockResolvedValue({ tipo: 'red' }); await mandarMermas(alm, m, despues); expect(ids()).toEqual(['a'])
    m.anular.mockResolvedValue({ tipo: 'ok' }); await mandarMermas(alm, m, despues); expect(ids()).toEqual([])
  })
  it('deshecha y no aceptada: no hay nada que anular; no se pudo anular: se dice', async () => {
    encolarMerma(alm, it0('a')); m.anotar.mockImplementation(async () => { deshacerMerma(alm, 'a'); return { tipo: 'rechazo', motivo: 'no' } }); await mandarMermas(alm, m, despues); expect(ids()).toEqual([])
    encolarMerma(alm, it0('b', { intentos: 1, deshecha: true })); m.anular.mockResolvedValue({ tipo: 'rechazo', motivo: 'Ya no se anula.' }); await mandarMermas(alm, m, despues)
    expect(alm.leer()[0].rechazo).toBe('Ya no se anula.')
  })
  it('rechazada: queda con el motivo, no se reintenta sola y no frena a las demás', async () => {
    encolarMerma(alm, it0('a')); encolarMerma(alm, it0('b')); m.anotar.mockResolvedValueOnce({ tipo: 'rechazo', motivo: 'ese producto ya no se cuenta' })
    await mandarMermas(alm, m, despues); expect(alm.leer()).toMatchObject([{ id: 'a', rechazo: 'ese producto ya no se cuenta' }])
    await mandarMermas(alm, m, despues); expect(m.anotar).toHaveBeenCalledTimes(2)
    reintentarMerma(alm, 'a'); await mandarMermas(alm, m, despues); expect(ids()).toEqual([])
  })
  it('tablet sin habilitar: espera; al habilitarla sale con el mismo id', async () => {
    encolarMerma(alm, it0('a')); m.anotar.mockResolvedValueOnce({ tipo: 'rechazo', motivo: 'x', credencial: true }); await mandarMermas(alm, m, despues)
    expect(alm.leer()[0].porCredencial).toBe(true); reactivarMermas(alm); await mandarMermas(alm, m, despues); expect(m.anotar.mock.calls[1][0].id).toBe('a'); expect(ids()).toEqual([])
  })
  it('una por local: lo de un local no sale con la credencial de otro', () => { encolarMerma(alm, it0('a')); expect(almacenMermas('otro').leer()).toEqual([]); expect(claveMermas('l')).not.toBe(claveMermas('otro')) })
  it('la tablet no pudo guardar: lo dice (no se pierde callado)', () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('lleno') }, removeItem: () => undefined })
    expect(encolarMerma(alm, it0('z'))).toBe(false); vi.unstubAllGlobals()
  })
})
