// Competencias: mínimos para calificar (dueño, 28-dic). Datos ficticios.
import { describe, it, expect } from 'vitest'
import {
  calificar, contarVentas, minimosDe, participa, plural, rankingCompetencia, resultadoCompetencia, textoMiEstado, textoMinimos,
  tieneMinimos, ventasDesdeElInicio, type FilaCompetencia,
} from './competenciaCalificacion'
import type { Comp, DiasMap, SaloneroDay } from '../../shared/types/ventas'

const comp = (x: Partial<Comp> = {}): Comp => ({
  id: 'c', nombre: 'Copa', tipo: 'semanal', inicio: '2026-12-01', fin: '2026-12-07', premio: '',
  prods: [{ name: 'BOTELLA A', pts: 12 }, { name: 'SHOT A', pts: 1 }], parts: ['ANA', 'BETO'],
  minPuntos: 30, minUnidades: 3, nombreUnidad: 'sake', ...x,
})
const M = minimosDe(comp())
const f = (sal: string, pts: number, uds: number): FilaCompetencia => ({ sal, pts, uds })
const dia = (s: Record<string, [string, number, number][]>): DiasMap[string] => ({
  fileName: '', uploadedAt: '', saloneros: Object.fromEntries(Object.entries(s).map(([n, prods]) => [n, {
    pax: 0, total: 0, com: 0, beb: 0, iCom: 0, iBeb: 0, iva: 0, serv: 0, promPax: 0, promPlato: 0, promBebida: 0, ratioCB: 0, ratioU: 0, bebPax: 0, prods,
  } as SaloneroDay])),
})

describe('mínimos', () => {
  it.each([undefined, null, 0, -3, NaN, '', 'x', '0'])('%s = sin mínimo', v => {
    const m = minimosDe({ minPuntos: v as number, minUnidades: v as number })
    expect(m).toEqual({ puntos: null, unidades: null })
    expect(tieneMinimos(m)).toBe(false)
  })
  it('justo en el mínimo califica; uno menos en cualquiera de los dos, no', () => {
    expect(calificar({ pts: 30, uds: 3 }, M).califica).toBe(true)
    expect(calificar({ pts: 29, uds: 3 }, M)).toEqual({ califica: false, faltanPuntos: 1, faltanUnidades: 0 })
    expect(calificar({ pts: 90, uds: 2 }, M)).toEqual({ califica: false, faltanPuntos: 0, faltanUnidades: 1 })
  })
  it('con uno solo cargado, el otro no cuenta', () => {
    expect(calificar({ pts: 30, uds: 1 }, minimosDe({ minPuntos: 30 })).califica).toBe(true)
    expect(calificar({ pts: 3, uds: 3 }, minimosDe({ minUnidades: 3 })).califica).toBe(true)
  })
})

describe('puntos y unidades', () => {
  it('un shot cuenta 1, igual que una botella', () => {
    expect(contarVentas(comp().prods, { 'BOTELLA A': { q: 2 }, 'SHOT A': { q: 3 }, OTRO: { q: 9 } })).toEqual({ pts: 27, uds: 5 })
  })
  it('mayúsculas y espacios en las puntas no cambian nada (como en la base); un espacio de más en el medio, sí', () => {
    const vend = { 'BOTELLA A': { q: 2 } }
    expect(contarVentas([{ name: ' botella a ', pts: 12 }], vend)).toEqual({ pts: 24, uds: 2 })
    expect(contarVentas([{ name: 'BOTELLA  A', pts: 12 }], vend)).toEqual({ pts: 0, uds: 0 })
  })
  it('producto repetido: los puntos suman como siempre, las unidades una sola vez', () => {
    expect(contarVentas([{ name: 'SHOT A', pts: 1 }, { name: 'shot a', pts: 2 }], { 'SHOT A': { q: 3 } })).toEqual({ pts: 9, uds: 3 })
  })
  it('renglón sin nombre no suma; formato viejo (solo el nombre) vale 1', () => {
    expect(contarVentas([{ name: ' ', pts: 5 }, 'SHOT A'], { 'SHOT A': { q: 2 }, '': { q: 7 } })).toEqual({ pts: 2, uds: 2 })
  })
})

describe('ranking y resultado', () => {
  it('ordena por puntos aunque el primero no califique; solo los días de la competencia; sin ventas = 0', () => {
    const dias = {
      '2026-11-30': dia({ BETO: [['BOTELLA A', 50, 0]] }),
      '2026-12-01': dia({ BETO: [['BOTELLA A', 3, 0]], ANA: [['BOTELLA A', 2, 0], ['SHOT A', 6, 0]] }),
      '2026-12-07': dia({ BETO: [] }),
      '2026-12-08': dia({ ANA: [['BOTELLA A', 50, 0]] }),
    }
    expect(rankingCompetencia(comp({ parts: ['ANA', 'BETO', ' ANA ', 'CARO'], minUnidades: 4 }), dias, {}))
      .toEqual([f('BETO', 36, 3), f('ANA', 30, 8), f('CARO', 0, 0)])
    expect(participa(comp({ parts: [' ANA '] }), 'ANA')).toBe(true)
  })
  it('gana el de más puntos ENTRE LOS QUE CALIFICAN, no el primero', () => {
    expect(resultadoCompetencia([f('A', 60, 2), f('B', 40, 4), f('C', 35, 9)], M)).toEqual({ tipo: 'ganador', fila: f('B', 40, 4) })
  })
  it('empate en puntos entre los que califican: no elige por unidades; el que empata sin calificar no entra', () => {
    expect(resultadoCompetencia([f('A', 40, 3), f('B', 40, 9), f('C', 40, 2)], M)).toEqual({ tipo: 'empate', filas: [f('A', 40, 3), f('B', 40, 9)] })
    expect(resultadoCompetencia([f('A', 40, 2), f('B', 40, 9)], M)).toEqual({ tipo: 'ganador', fila: f('B', 40, 9) })
  })
  it('nadie califica (también sin participantes) = no hay premio; sin mínimos no dice nada', () => {
    expect(resultadoCompetencia([f('A', 29, 9)], M)).toEqual({ tipo: 'nadie' })
    expect(resultadoCompetencia([], M)).toEqual({ tipo: 'nadie' })
    expect(resultadoCompetencia([f('A', 90, 9)], minimosDe({}))).toBeNull()
  })
  it('sin las ventas desde el primer día no hay con qué decidir', () => {
    expect(ventasDesdeElInicio(comp(), {})).toBe(false)
    expect(ventasDesdeElInicio(comp(), { '2026-12-02': dia({}) })).toBe(false)
    expect(ventasDesdeElInicio(comp(), { '2026-11-02': dia({}) })).toBe(true)
  })
})

describe('textos', () => {
  it.each([
    [36, 2, '36 puntos · te falta 1 sake para calificar'],
    [36, 1, '36 puntos · te faltan 2 sakes para calificar'],
    [29, 3, '29 puntos · te falta 1 punto para calificar'],
    [29, 2, '29 puntos · te faltan 1 punto y 1 sake para calificar'],
    [1, 1, '1 punto · te faltan 29 puntos y 2 sakes para calificar'],
    [30, 3, '30 puntos · ya calificás'],
  ])('%i puntos, %i unidades → %s', (pts, uds, texto) => {
    expect(textoMiEstado({ pts, uds }, comp(), false)).toBe(texto)
  })
  it('terminada', () => {
    expect(textoMiEstado({ pts: 36, uds: 2 }, comp(), true)).toBe('36 puntos · te faltó 1 sake para calificar')
    expect(textoMiEstado({ pts: 36, uds: 3 }, comp(), true)).toBe('36 puntos · calificaste')
  })
  it('sin nombre, «producto»; con mayúsculas o espacios, igual', () => {
    expect(textoMiEstado({ pts: 36, uds: 2 }, comp({ nombreUnidad: undefined }), false)).toContain('te falta 1 producto para')
    expect(textoMinimos(comp({ nombreUnidad: ' ', minPuntos: 0 }))).toBe('al menos 3 productos')
    expect(textoMinimos(comp({ nombreUnidad: ' SAKE ' }))).toBe('al menos 30 puntos y 3 sakes')
  })
  it.each([['sake', 'sakes'], ['copa de vino', 'copas de vino'], ['cóctel', 'cócteles'], ['postre especial', 'postres especiales'],
    ['roll', 'rolls'], ['jugo sin azúcar', 'jugos sin azúcar'], ['arroz', 'arroces'], ['shot', 'shots'], ['porción', 'porciones'], ['tapas', 'tapas'],
  ])('plural de %s = %s', (uno, varios) => expect(plural(uno)).toBe(varios))
})
