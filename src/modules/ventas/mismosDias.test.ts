import { afterEach, describe, expect, it, vi } from 'vitest'
import { mesAnteriorDe, mismosDias, netaEnRango, textoMismosDias } from './mismosDias'

/** Días 1 a `n` del mes, con venta pareja de 1000. */
const mes = (ym: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({ fecha: `${ym}-${String(i + 1).padStart(2, '0')}`, ventaNeta: 1000 }))

afterEach(() => vi.useRealTimers())

describe('mismosDias', () => {
  it.each([
    // [caso, mes, base, días con ventas, hoy, texto, días que suma la base (tiene el mes entero)]
    ['mes a medias', '2026-12', '2026-11', 22, '2026-12-22', '1 al 22 de diciembre contra 1 al 22 de noviembre', 22],
    ['hoy todavía sin ventas: hasta ayer', '2026-12', '2026-11', 21, '2026-12-22', '1 al 21 de diciembre contra 1 al 21 de noviembre', 21],
    ['primer día del mes', '2026-12', '2026-11', 1, '2026-12-01', '1 de diciembre contra 1 de noviembre', 1],
    ['en curso, día 31 contra un mes de 30', '2026-12', '2026-11', 31, '2026-12-31', '1 al 31 de diciembre contra 1 al 30 de noviembre', 30],
    ['en curso, 30 de marzo contra febrero', '2027-03', '2027-02', 30, '2027-03-30', '1 al 30 de marzo contra 1 al 28 de febrero', 28],
    ['en curso, marzo contra febrero bisiesto', '2028-03', '2028-02', 30, '2028-03-30', '1 al 30 de marzo contra 1 al 29 de febrero', 29],
    ['cerrado de 30 contra uno de 31: enteros', '2026-11', '2026-10', 30, '2026-12-22', '1 al 30 de noviembre contra 1 al 31 de octubre', 31],
    ['cerrado, febrero contra enero: enteros', '2027-02', '2027-01', 28, '2027-03-01', '1 al 28 de febrero contra 1 al 31 de enero', 31],
    ['cerrado con el último día sin abrir: entero igual', '2026-12', '2026-11', 24, '2027-01-02', '1 al 31 de diciembre contra 1 al 30 de noviembre', 30],
    ['año nuevo', '2027-01', '2026-12', 5, '2027-01-05', '1 al 5 de enero de 2027 contra 1 al 5 de diciembre de 2026', 5],
    ['mismo mes del año anterior', '2026-12', '2025-12', 22, '2026-12-22', '1 al 22 de diciembre de 2026 contra 1 al 22 de diciembre de 2025', 22],
  ])('%s', (_, ym, base, n, hoy, texto, diasBase) => {
    const c = mismosDias(ym, base, mes(ym, n), hoy)!
    expect(textoMismosDias(c)).toBe(texto)
    const [y, m] = base.split('-').map(Number)
    expect(netaEnRango(mes(base, new Date(Date.UTC(y, m, 0)).getUTCDate()), c.base)).toBe(diasBase * 1000)
  })

  it('sin ventas todavía no compara', () => {
    expect(mismosDias('2026-12', '2026-11', [], '2026-12-01')).toBeNull()
    expect(netaEnRango(mes('2026-11', 30), undefined)).toBe(0)
  })

  it('el mes cierra a medianoche de Costa Rica, no a la de UTC', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-01T05:30:00Z'))   // 23:30 CR del 30-nov: noviembre sigue en curso
    expect(mismosDias('2026-11', '2026-10', mes('2026-11', 30))!.base.hasta).toBe('2026-10-30')
    vi.setSystemTime(new Date('2026-12-01T06:30:00Z'))   // 00:30 CR del 1-dic: ya cerró
    expect(mismosDias('2026-11', '2026-10', mes('2026-11', 30))!.base.hasta).toBe('2026-10-31')
  })

  it('mesAnteriorDe cruza el año', () => {
    expect(mesAnteriorDe('2027-01')).toBe('2026-12')
    expect(mesAnteriorDe('2026-12')).toBe('2026-11')
  })
})
