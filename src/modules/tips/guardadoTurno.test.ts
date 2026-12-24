import { describe, it, expect } from 'vitest'
import { AvisoTurno, cambiosPozo, filaGuardable, fusionarFila, fusionarPozo, igualFila, motivoEnEspanol, type FilaLocal } from './guardadoTurno'

const f = (hours: number | '', crc: number | '' = 0, usd: number | '' = 0, covered: string | null = null): FilaLocal => ({ hours, crc, usd, covered })
const s = (hours: number, crc = 0, usd = 0, covered: string | null = null) => ({ hours, crc, usd, covered })
const pozo = (efectivoCRC = 0) => ({ efectivoCRC, efectivoUSD: 0, barraCRC: 0, barraElecCRC: 0 })

describe('fusionarFila (pantalla · lo que había · lo que hay ahora)', () => {
  it.each([
    ['sin tocar: toma lo nuevo', f(6), s(6), s(7, 100), f(7, 100), false],
    ['tocada acá, igual allá: se conserva', f(5), s(6), s(6), f(5), false],
    ['campos distintos: quedan los dos', f(5), s(6), s(6, 100), f(5, 100), false],
    ['mismo campo, valores distintos: choca y no pisa la pantalla', f(5), s(6), s(7), f(5), true],
    ['mismo campo, mismo valor: no choca', f(7), s(6), s(7), f(7), false],
    ['sin tocar y la desmarcaron: se desmarca', f(6), s(6), null, null, false],
    ['tocada y la desmarcaron: choca', f(5), s(6), null, f(5), true],
    ['desmarcada acá y cambiada allá: choca', null, s(6), s(7), null, true],
    ['recién marcada sin horas y el otro la cargó: vale la del otro', f(''), null, s(8), f(8), false],
    ['marcada en los dos con horas distintas: choca', f(5), null, s(8), f(5), true],
    ['recién marcada sin horas: no se pierde al recargar', f(''), null, null, f(''), false],
  ] as const)('%s', (_n, local, base, serv, queda, choca) => {
    const r = fusionarFila(local, base, serv)
    expect(r.choca).toBe(choca)
    expect(r.local).toEqual(queda)
  })
  it('con choque, la base vieja se conserva: el próximo guardado no pisa', () => {
    expect(fusionarFila(f(5), s(6), s(7)).base).toEqual(s(6))
  })
})

describe('qué se guarda', () => {
  it('horas vacías, 0, negativas o ilegibles no se mandan', () => {
    expect([f(''), f(0), f(-1), f(Number.NaN), f(6, -5), f(6, Number.NaN)].map(filaGuardable)).toEqual([false, false, false, false, false, false])
    expect(filaGuardable(f(0.25))).toBe(true)
  })
  it('vacío y 0 son lo mismo en plata, no en horas', () => {
    expect(igualFila(f(6, ''), s(6))).toBe(true)
    expect(igualFila(f(''), s(0))).toBe(false)
  })
  it('del pozo va solo lo que cambió y es un monto válido', () => {
    expect(cambiosPozo({ ...pozo(), efectivoCRC: 5, barraCRC: -1, efectivoUSD: Number.NaN, barraElecCRC: '' }, pozo())).toEqual({ efectivoCRC: 5 })
    expect(cambiosPozo({ efectivoCRC: '', efectivoUSD: '', barraCRC: '', barraElecCRC: '' }, pozo())).toEqual({})
  })
  it('pozo: choque en un cuadro, los otros se actualizan igual', () => {
    const r = fusionarPozo({ ...pozo(5) }, pozo(1), { ...pozo(2), barraCRC: 9 })
    expect(r).toMatchObject({ choca: true, local: { efectivoCRC: 5, barraCRC: 9 }, base: { efectivoCRC: 1, barraCRC: 9 } })
  })
})

describe('motivoEnEspanol', () => {
  it('nunca muestra el texto crudo de la base', () => {
    for (const m of ['new row violates row-level security policy', 'violates check constraint "tip_entries_hours_worked_check"', 'TypeError: Failed to fetch', 'algo raro in English'])
      expect(motivoEnEspanol(new Error(m))).not.toMatch(/row|violates|fetch|English/)
    expect(motivoEnEspanol(new AvisoTurno('Hola.'))).toBe('Hola.')
  })
})
