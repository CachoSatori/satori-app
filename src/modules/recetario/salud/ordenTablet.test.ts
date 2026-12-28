// El orden de la tablet del jefe sale de lo ligado y viaja sin plata. Códigos, nombres y montos ficticios.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({ vinculos: vi.fn(), ventas: vi.fn(), guardar: vi.fn() }))
vi.mock('../../../shared/api/recetarioVinculos', () => ({ leerVinculos: H.vinculos, leerVendidos: H.ventas }))
vi.mock('../../../shared/api/recetasEncuesta', () => ({ recetasPrioridad: H.guardar }))
import { guardarOrden, ordenDeLoLigado, TOPE_ORDEN_MS } from './ordenTablet'
import { parsearVinculos, type Vinculos } from '../venta/ventaLogica'
import type { VentasProductosRpc } from '../../../shared/api/posNdf'

const venta = (codigo: string, montoCts: number, familia = 1) =>
  ({ codigo, nombre: `CODIGO ${codigo}`, familia, canal: 'salon', unidades: 1, montoCts, facturas: 1, categoria: 'comida', unidadesCero: 0 })
const VENTAS = { productos: [venta('1', 50_000), venta('2', 30_000), venta('3', 15_000), venta('4', 5_000), venta('5', 77_000, 6)], catalogo: [], netaCts: 100_000 } as unknown as VentasProductosRpc
const vinc = (...x: [codigo: string, receta: string | null, desde?: string][]): Vinculos => parsearVinculos({ local: 'l', hoy: '2026-12-20', lotes: [],
  codigos: x.map(([codigo, receta_id, desde], i) => ({ id: `v${i}`, codigo, destino: receta_id ? 'receta' : 'no_gasta', receta_id, receta: receta_id, desde: desde ?? null })) })!

beforeEach(() => {
  for (const f of Object.values(H)) f.mockReset()
  H.guardar.mockResolvedValue({ ok: true, data: 1 }); H.ventas.mockResolvedValue(VENTAS)
})

describe('de lo ligado a la prioridad', () => {
  it('suma los códigos de una ficha; lo no ligado y «no gasta» no llevan ficha pero cuentan en la base', () => {
    expect(ordenDeLoLigado(vinc(['1', 'ra'], ['3', 'ra'], ['2', null]), VENTAS)).toEqual([{ receta_id: 'ra', venta_pct: 0.65, codigos: 2 }])
  })
  it('vale el vínculo de hoy, no el que empieza después', () => {
    expect(ordenDeLoLigado(vinc(['1', 'vieja'], ['1', 'nueva', '2026-12-10'], ['1', 'futura', '2027-01-05']), VENTAS)).toEqual([{ receta_id: 'nueva', venta_pct: 0.5, codigos: 1 }])
  })
})

describe('guardar', () => {
  it('lee, guarda solo partes de la venta y nunca un monto', async () => {
    H.vinculos.mockResolvedValue({ ok: true, dato: vinc(['1', 'ra'], ['2', 'rb']) })
    expect(await guardarOrden('l', '2026-11-20', '2026-12-19')).toBe(true)
    expect(H.ventas).toHaveBeenCalledWith('l', '2026-11-20', '2026-12-19')
    expect(H.guardar.mock.calls).toEqual([['l', [{ receta_id: 'ra', venta_pct: 0.5, codigos: 1 }, { receta_id: 'rb', venta_pct: 0.3, codigos: 1 }], expect.any(AbortSignal)]])
  })
  it('sin nada ligado no borra el orden que había', async () => {
    expect(await guardarOrden('l', 'a', 'b', { vinculos: vinc(['1', null]), ventas: VENTAS })).toBe(true)
    expect(H.guardar).not.toHaveBeenCalled()
  })
  it('sin señal o rechazada por la base: false', async () => {
    H.vinculos.mockResolvedValue({ ok: false, error: 'Sin señal' })
    expect(await guardarOrden('l', 'a', 'b')).toBe(false)
    H.guardar.mockResolvedValue({ ok: false, error: 'x' })
    expect(await guardarOrden('l', 'a', 'b', { vinculos: vinc(['1', 'ra']), ventas: VENTAS })).toBe(false)
  })
  it('uno colgado se corta a los 30 s, se dice (false) y no traba al que sigue', async () => {
    vi.useFakeTimers()
    try {
      H.guardar.mockImplementationOnce(() => new Promise(() => {}))
      const a = guardarOrden('l', 'a', 'b', { vinculos: vinc(['1', 'ra']), ventas: VENTAS })
      const b = guardarOrden('l', 'a', 'b', { vinculos: vinc(['1', 'rb']), ventas: VENTAS })
      await vi.advanceTimersByTimeAsync(TOPE_ORDEN_MS - 1)
      expect(H.guardar).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      expect((H.guardar.mock.calls[0][2] as AbortSignal).aborted).toBe(true)
      expect([await a, await b]).toEqual([false, true])
    } finally { vi.useRealTimers() }
  })
  it('si lo colgado era la lectura, no guarda después algo viejo', async () => {
    vi.useFakeTimers()
    try {
      let llega = () => {}
      H.vinculos.mockImplementationOnce(() => new Promise(ok => { llega = () => ok({ ok: true, dato: vinc(['1', 'ra']) }) }))
      const a = guardarOrden('l', 'a', 'b')
      await vi.advanceTimersByTimeAsync(TOPE_ORDEN_MS)
      expect(await a).toBe(false)
      llega(); await vi.advanceTimersByTimeAsync(10)
      expect(H.guardar).not.toHaveBeenCalled()
    } finally { vi.useRealTimers() }
  })
  it('dos seguidas van una atrás de la otra: queda la última pedida', async () => {
    let soltar = () => {}
    H.guardar.mockImplementationOnce(() => new Promise(ok => { soltar = () => ok({ ok: true, data: 1 }) }))
    const a = guardarOrden('l', 'a', 'b', { vinculos: vinc(['1', 'ra']), ventas: VENTAS })
    const b = guardarOrden('l', 'a', 'b', { vinculos: vinc(['1', 'rb']), ventas: VENTAS })
    await vi.waitFor(() => expect(H.guardar).toHaveBeenCalledTimes(1))
    await Promise.resolve()
    expect(H.guardar).toHaveBeenCalledTimes(1)
    soltar(); await Promise.all([a, b])
    expect(H.guardar.mock.calls.map(c => c[1][0].receta_id)).toEqual(['ra', 'rb'])
  })
})
