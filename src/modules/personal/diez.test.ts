import { describe, expect, it } from 'vitest'
import { armarPrueba, cambioReglaTxt, errorPeriodo, filasVista, horasTxt, quincenaAnterior, quincenaDe, type VistaServicio } from './diez'

describe('el período', () => {
  it('la quincena de un día, con fin de mes y año bisiesto', () => {
    expect(quincenaDe('2026-12-15')).toEqual({ desde: '2026-12-01', hasta: '2026-12-15' })
    expect(quincenaDe('2026-12-16')).toEqual({ desde: '2026-12-16', hasta: '2026-12-31' })
    expect(quincenaDe('2028-02-20').hasta).toBe('2028-02-29')
  })
  it('la anterior, también cruzando el año', () => {
    expect(quincenaAnterior('2027-01-06')).toEqual({ desde: '2026-12-16', hasta: '2026-12-31' })
    expect(quincenaAnterior('2026-12-31')).toEqual({ desde: '2026-12-01', hasta: '2026-12-15' })
  })
  it('se avisa antes de pedir: vacío, al revés o más de 62 días', () => {
    expect(errorPeriodo({ desde: '', hasta: '2026-12-01' })).toBeTruthy(); expect(errorPeriodo({ desde: '2026-12-02', hasta: '2026-12-01' })).toBeTruthy()
    expect(errorPeriodo({ desde: '2026-10-01', hasta: '2026-12-01' })).toBeNull(); expect(errorPeriodo({ desde: '2026-10-01', hasta: '2026-12-02' })).toBeTruthy()
  })
})

describe('lo que se prueba', () => {
  const P = { desde: '2026-12-16', hasta: '2026-12-31' }, uno = [{ ficha: 'a', participa: true }]
  it('sin cambios y con la regla rigiendo no se prueba nada', () => { expect(armarPrueba({ regla_desde: '2026-12-01' }, [], '2027-01-01', '', P)).toEqual({ prueba: null, simulado: false }) })
  it('una fecha dentro del período, o de antes, va tal cual', () => {
    expect(armarPrueba({ regla_desde: '2026-12-01' }, uno, '2026-12-20', '', P)).toEqual({ prueba: { desde: '2026-12-20', participan: uno }, simulado: false })
    expect(armarPrueba({ regla_desde: '2026-12-01' }, uno, '2026-11-20', '', P).prueba?.desde).toBe('2026-11-20')
  })
  it('una fecha posterior se prueba desde el primer día, y se avisa', () => { expect(armarPrueba({ regla_desde: '2026-12-01' }, uno, '2027-01-01', '', P)).toEqual({ prueba: { desde: '2026-12-16', participan: uno }, simulado: true }) })
  it('sin regla, o si rige después, también se prueba la regla', () => {
    expect(armarPrueba({ regla_desde: null }, [], '', '2026-12-16', P)).toEqual({ prueba: { regla_desde: '2026-12-16' }, simulado: false })
    expect(armarPrueba({ regla_desde: '2027-01-01' }, [], '', '2026-12-16', P)).toEqual({ prueba: { regla_desde: '2026-12-16' }, simulado: true })
  })
})

describe('en pantalla', () => {
  const p = (ficha: string, total: number) => ({ ficha, nombre: ficha, participa: 'si' as const, minutos: 60, minutos_participa: 60, exacto: total, total, dias: [] })
  const v = (ahora: ReturnType<typeof p>[] | null, nuevo: ReturnType<typeof p>[]) => ({ ahora: ahora && { personas: ahora }, nuevo: { personas: nuevo } }) as unknown as VistaServicio
  it('la diferencia es nuevo menos ahora; sin «ahora» no hay diferencia', () => {
    expect(filasVista(v([p('a', 100)], [p('a', 70)]))[0]).toMatchObject({ ahora: 100, nuevo: 70, diferencia: -30 })
    expect(filasVista(v(null, [p('a', 70)]))[0]).toMatchObject({ ahora: null, diferencia: null })
  })
  it('horas y minutos; el historial en palabras', () => {
    expect([horasTxt(360), horasTxt(75), horasTxt(0)]).toEqual(['6 h', '1 h 15 min', '0 h'])
    const c = { en: '', por: 'X', desde: '2026-12-16' }
    expect(cambioReglaTxt({ ...c, nombre: 'ANA', participa: false })).toBe('ANA: no participa desde el 16 dic 2026'); expect(cambioReglaTxt({ ...c, nombre: null, participa: null })).toMatch(/^Puso la regla/)
  })
})
