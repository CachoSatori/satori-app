import { describe, it, expect } from 'vitest'
import {
  AvisoTurno, editarFila, filaTxt, fusionarFila, fusionarPozo, igualFila, limpiarFila, motivoEnEspanol, noSumaPropia, paraMandar, plata, pozoParaMandar,
  resolverFila, resolverPozo, type ChoqueFila, type FilaLocal, type PozoLocal,
} from './guardadoTurno'

type Num = number | ''
const f = (hours: Num, crc: Num = 0, usd: Num = 0, covered: string | null = null): FilaLocal => ({ hours, crc, usd, covered })
const s = (hours: number, crc = 0, usd = 0, covered: string | null = null) => ({ hours, crc, usd, covered })
const pozo = (efectivoCRC = 0, barraCRC = 0) => ({ efectivoCRC, efectivoUSD: 0, barraCRC, barraElecCRC: 0 })
const e = (local: FilaLocal | null, base: ReturnType<typeof s> | null, choques: ChoqueFila[] = []) => ({ local, base, choques })

describe('fusionarFila (pantalla · lo que había · lo que hay ahora): un cuadro que no toqué toma lo de la base; el que toqué, se conserva', () => {
  it.each([
    ['sin tocar: toma lo nuevo', f(6), s(6), s(7), f(7), []],
    ['tocado y la base igual: queda lo mío', f(5), s(6), s(6), f(5), []],
    ['cuadros distintos: quedan los dos', f(5), s(6), s(6, 100), f(5, 100), []],
    ['mismo cuadro, valores distintos: se pregunta por ese', f(5), s(6), s(7), f(5), ['hours']],
    ['choca un cuadro y el otro cargó además otro: se pregunta por uno y el otro entra (H2)', f(5), s(6), s(7, 45000), f(5, 45000), ['hours']],
    ['mismo cuadro, mismo valor: no choca', f(7), s(6), s(7), f(7), []],
    ['chocan dos cuadros: se preguntan los dos', f(5, 100), s(6), s(7, 200), f(5, 100), ['hours', 'crc']],
    ['le cambiaron el rol mientras le cargaba la propina: se pregunta por el rol (H1)', f(6, 40000), s(6), s(8, 0, 0, 'barman'), f(8, 40000), ['covered']],
    ['le cambiaron el rol y acá no toqué nada: entra solo', f(6), s(6), s(8, 0, 0, 'barman'), f(8, 0, 0, 'barman'), []],
    ['sin tocar y la desmarcaron: se desmarca', f(6), s(6), null, null, []],
    ['tocada y la desmarcaron: se pregunta por la persona', f(5), s(6), null, f(5), ['fila']],
    ['desmarcada acá y cambiada allá: se pregunta por la persona', null, s(6), s(7), null, ['fila']],
    ['desmarcada en los dos', null, s(6), null, null, []],
    ['recién marcada sin horas y el otro la cargó: vale la del otro', f('', '', ''), null, s(8, 900), f(8, 900, ''), []],
    ['marcada en los dos con horas distintas', f(5), null, s(8, 300), f(5, 300), ['hours']],
    ['marcada en los dos con otro rol', f(8), null, s(8, 0, 0, 'barman'), f(8), ['covered']],
    ['recién marcada sin horas: no se pierde al recargar', f(''), null, null, f(''), []],
    ['cuadro ilegible: no se pisa', f(6, Number.NaN), s(6), s(6), f(6, Number.NaN), []],
  ] as const)('%s', (_n, local, base, serv, queda, choques) => {
    const r = fusionarFila(e(local as FilaLocal | null, base), serv)
    expect(r.local).toEqual(queda)
    expect(r.choques).toEqual(choques)
    expect(r.base).toEqual(serv)                       // `base` es siempre lo último que se sabe
  })
  it('un choque sin contestar sigue preguntando en la próxima recarga, con el valor nuevo del otro', () => {
    const r = fusionarFila(e(f(5), s(7), ['hours']), s(7.5))
    expect(r).toEqual({ local: f(5), base: s(7.5), choques: ['hours'] })
    expect(fusionarFila(r, s(5)).choques).toEqual([])  // el otro terminó poniendo lo mismo
  })
  it('lo que queda en el cuadro es lo que guardó la base (dos decimales); un cuadro vacío no pasa a 0', () => {
    expect(fusionarFila(e(f(5.333, ''), s(5.33)), s(5.33)).local).toEqual(f(5.33, ''))
  })
})

describe('elegir en un choque no toca ningún otro cuadro', () => {
  const ch = fusionarFila(e(f(5), s(6)), s(7, 45000))
  it('«lo mío» deja mis horas y la propina que cargó el otro', () => {
    const r = resolverFila(ch, 'hours', true)
    expect(paraMandar(r, 'salonero')).toEqual(s(5, 45000))
  })
  it('«lo del otro» toma solo ese cuadro: la propina que yo escribí sigue', () => {
    const r = resolverFila(fusionarFila(e(f(5, 33000), s(6)), s(7)), 'hours', false)
    expect(r.local).toEqual(f(7, 33000))
    expect(paraMandar(r, 'salonero')).toEqual(s(7, 33000))
  })
  it('la persona entera: dejarla o desmarcarla', () => {
    const otro = fusionarFila(e(null, s(6)), s(7, 45000))
    expect(resolverFila(otro, 'fila', false)).toEqual(e(s(7, 45000), s(7, 45000)))
    expect(paraMandar(resolverFila(otro, 'fila', true), 'salonero')).toBeNull()
  })
  it('volver a marcar a quien el otro le cargó algo que acá no se vio: aparece lo que cargó, no se tapa', () => {
    const otro = fusionarFila(e(null, s(6)), s(7, 45000))
    expect(editarFila(otro, f(8, '', '', 'barman'))).toMatchObject({ local: { hours: 8, crc: 45000, covered: 'barman' }, choques: ['hours', 'covered'] })
  })
  it('escribir a mano lo mismo que el otro contesta la pregunta', () => {
    expect(limpiarFila(e(f(7), s(7), ['hours'])).choques).toEqual([])
    expect(limpiarFila(e(f(6.5), s(7), ['hours'])).choques).toEqual(['hours'])
  })
  it('pozo: choca un cuadro, los otros entran igual, y elegir no los toca', () => {
    const r = fusionarPozo({ local: { ...pozo(15000), barraCRC: '' }, base: pozo(20000), choques: [] }, pozo(18000, 30000))
    expect(r).toMatchObject({ choques: ['efectivoCRC'], local: { efectivoCRC: 15000, barraCRC: 30000 } })
    expect(pozoParaMandar(r)).toEqual({})
    expect(pozoParaMandar(resolverPozo(r, 'efectivoCRC', true))).toEqual({ efectivoCRC: 15000 })
    expect(resolverPozo(r, 'efectivoCRC', false).local).toMatchObject({ efectivoCRC: 18000, barraCRC: 30000 })
  })
})

describe('qué se manda', () => {
  it.each([['vacías', ''], ['0', 0], ['negativas', -1], ['ilegibles', Number.NaN]] as [string, Num][])('horas %s: no se manda el alta, y en una edición van los otros cuadros', (_n, h) => {
    expect(paraMandar(e(f(h, 500), null), 'salonero')).toBeUndefined()
    expect(paraMandar(e(f(h, 500), s(6)), 'salonero')).toEqual(s(6, 500))
    expect(paraMandar(e(f(h), s(6)), 'salonero')).toBeUndefined()
  })
  it('un monto negativo o ilegible no se manda', () => {
    expect(paraMandar(e(f(6, -5), s(6)), 'salonero')).toBeUndefined()
    expect(paraMandar(e(f(6, 0, Number.NaN), s(6)), 'salonero')).toBeUndefined()
  })
  it('el cuadro en choque espera; los demás van. Con el rol o la persona en choque no va nada', () => {
    expect(paraMandar(e(f(5, 900), s(7), ['hours']), 'salonero')).toEqual(s(7, 900))
    expect(paraMandar(e(f(5, 900), s(7, 0, 0, 'barman'), ['covered']), 'salonero')).toBeUndefined()
    expect(paraMandar(e(null, s(7), ['fila']), 'salonero')).toBeUndefined()
  })
  it('una propina propia en barra no se manda; las horas sí. En sala y en cocina la suma el reparto', () => {
    const l = f(7, 40000, 0, 'barman')
    expect(noSumaPropia(l, 'salonero')).toBe(true)
    expect(noSumaPropia(f(7, 0, 5), 'barback')).toBe(true)
    expect([noSumaPropia(f(7, 40000), 'salonero'), noSumaPropia(f(7, 40000), 'cocina'), noSumaPropia(f(7, 40000, 0, 'salonero'), 'barman'), noSumaPropia(f(7, '', ''), 'barman')]).toEqual([false, false, false, false])
    expect(paraMandar(e(l, s(8, 0, 0, 'barman')), 'salonero')).toEqual(s(7, 0, 0, 'barman'))
    expect(paraMandar(e(f(7, '', '', 'barman'), s(7, 40000, 0, 'barman')), 'salonero')).toEqual(s(7, 0, 0, 'barman'))
  })
  it('vacío y 0 son lo mismo en plata, no en horas', () => {
    expect(igualFila(f(6, ''), s(6))).toBe(true)
    expect(igualFila(f(''), s(0))).toBe(false)
  })
  it('del pozo va solo lo que cambió y es un monto válido', () => {
    const p = (local: PozoLocal) => pozoParaMandar({ local, base: pozo(), choques: [] })
    expect(p({ ...pozo(), efectivoCRC: 5, barraCRC: -1, efectivoUSD: Number.NaN, barraElecCRC: '' })).toEqual({ efectivoCRC: 5 })
    expect(p({ efectivoCRC: '', efectivoUSD: '', barraCRC: '', barraElecCRC: '' })).toEqual({})
  })
})

describe('textos', () => {
  it('los montos llevan ₡ o $, punto de miles y céntimos solo si los hay', () => {
    expect([plata(18000), plata(18000.5), plata(1250.05, true), plata(''), plata(Number.NaN)]).toEqual(['₡18.000', '₡18.000,50', '$1.250,05', '₡0', 'algo que no se puede leer'])
    expect(filaTxt(f(7, 45000, 20, 'barman'))).toBe('7 h · ₡45.000 y $20 · cubre Barman')
  })
  it('nunca muestra el texto crudo de la base', () => {
    for (const m of ['new row violates row-level security policy', 'violates check constraint "tip_entries_hours_worked_check"', 'TypeError: Failed to fetch', 'timeout', 'algo raro in English'])
      expect(motivoEnEspanol(new Error(m))).not.toMatch(/row|violates|fetch|timeout|English/)
    expect(motivoEnEspanol(new AvisoTurno('Hola.'))).toBe('Hola.')
  })
})
