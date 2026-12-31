import { describe, expect, it } from 'vitest'
import { armarPrueba, cambioReglaTxt, conCambio, errorPeriodo, filasVista, horasTxt, quincenaAnterior, quincenaDe, tramosTxt, type Prueba, type Tramo, type VistaServicio } from './diez'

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
  const P = { desde: '2026-12-01', hasta: '2026-12-15' }, t = (desde: string, participa: boolean): Tramo => ({ desde, participa })
  const R = (regla_desde: string | null, ...ps: [string, ...Tramo[]][]) => ({ regla_desde, personas: ps.map(([ficha, ...tramos]) => ({ ficha, tramos })) })
  const si = [{ ficha: 'a', participa: true }]
  it('todo rige y no hay cambios: no se prueba nada', () => { expect(armarPrueba(R('2026-11-01', ['a', t('2026-12-01', true)]), [], '2026-12-16', '', P)).toEqual({ prueba: null, simulado: null, despues: false }) })
  it('fechas por defecto (rige el 16, se mira 1–15): lo mismo antes y después de guardar', () => {
    const antes = armarPrueba(R(null, ['a']), si, '2026-12-16', '2026-12-16', P), despues = armarPrueba(R('2026-12-16', ['a', t('2026-12-16', true)]), [], '2026-12-16', '', P)
    expect(antes).toEqual({ prueba: { regla_desde: P.desde, desde: P.desde, participan: si }, simulado: 'personas', despues: false }); expect(despues).toEqual(antes)
  })
  it('un cambio adentro de esos días va con su fecha, y lo que empieza después se avisa', () => {
    expect(armarPrueba(R('2026-11-01', ['a'], ['b', t('2027-01-01', false)]), si, '2026-12-10', '', P)).toEqual({ prueba: { desde: '2026-12-10', participan: si }, simulado: null, despues: true })
  })
  it('la regla: adentro va con su fecha; más vieja que la guardada, manda', () => {
    expect(armarPrueba(R(null), [], '', '2026-12-05', P)).toEqual({ prueba: { regla_desde: '2026-12-05' }, simulado: null, despues: false }); expect(armarPrueba(R('2026-12-10'), [], '', '2026-12-05', P).prueba).toEqual({ regla_desde: '2026-12-05' })
    expect(armarPrueba(R('2027-01-01'), [], '', '', P)).toEqual({ prueba: { regla_desde: P.desde }, simulado: 'regla', despues: false })
  })
  it('todas las combinaciones de tramos y cambios: cada día vale lo mismo antes y después de guardar', () => {
    // la base: gana el «desde» más nuevo hasta ese día; con la misma fecha, la prueba
    const vale = (tramos: Tramo[], pr: Prueba | null, f: string, dia: string) => { const x = pr?.participan?.find(y => y.ficha === f); return conCambio(tramos, x ? t(pr!.desde!, x.participa) : null).filter(y => y.desde <= dia).at(-1)?.participa ?? null }
    const fechas = ['2026-11-20', '2026-12-01', '2026-12-08', '2026-12-16', '2027-01-01'], uno = fechas.flatMap(f => [t(f, true), t(f, false)])
    const juegos: Tramo[][] = [[], ...uno.map(x => [x]), ...uno.flatMap(x => uno.filter(y => y.desde > x.desde).map(y => [x, y]))]
    let n = 0
    for (const a of juegos) for (const b of juegos.slice(0, 11)) for (const c of uno) {
      const antes = armarPrueba(R('2026-01-01', ['a', ...a], ['b', ...b]), [{ ficha: 'a', participa: c.participa }], c.desde, '', P), a2 = conCambio(a, c), luego = armarPrueba(R('2026-01-01', ['a', ...a2], ['b', ...b]), [], c.desde, '', P)
      for (const dia of ['2026-12-01', '2026-12-07', '2026-12-08', '2026-12-15']) { n++; if (vale(a, antes.prueba, 'a', dia) !== vale(a2, luego.prueba, 'a', dia) || vale(b, antes.prueba, 'b', dia) !== vale(b, luego.prueba, 'b', dia)) throw new Error(JSON.stringify({ a, b, c, dia })) }
      expect([luego.simulado, luego.despues]).toEqual([antes.simulado, antes.despues])
    }
    expect(n).toBeGreaterThan(20000)
  })
  it('los tramos en palabras: repetir lo mismo no es un tramo', () => { expect(tramosTxt([t('2026-12-01', true), t('2026-12-16', true), t('2027-01-01', false)])).toBe('Sí desde el 1 dic 2026 · No desde el 1 ene 2027'); expect(tramosTxt([])).toBe('') })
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
