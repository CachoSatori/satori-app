import { describe, expect, it } from 'vitest'
import { parsearVentasMix, type VentasMixRpc } from '../../shared/api/ventasMix'
import { cambioPorPersona, mixPorPersona, promedioEquipo, tapasDelLocal, tapasPorSalonero, K_EQUIPO } from './mixPorPersona'

// La forma de la 255, con datos ficticios (los de la batería 255_pruebas.sql, caso del 14-ene-2030).
const CRUDO = {
  clases: ['tapa', 'roll', 'nigiri_sashimi', 'combo', 'plato', 'mediodia'],
  turnos: [
    { turno: 'mañana', mesas: 4, mesas_con_pax: 3, personas: 6, mesas_con_tapa: 2, sin_pax: 1, sin_pax_sin_pedido: 1,
      fuera_duenos: 0, fuera_regalia: 0, fuera_menu: 0, inferidas: 1, u_tapa: 3, u_comida: 7, neta_tapa_cts: 1050000, neta_comida_cts: 4850000 },
    { turno: 'noche', mesas: 2, mesas_con_pax: 2, personas: 6, mesas_con_tapa: 2, sin_pax: 0, sin_pax_sin_pedido: 0,
      fuera_duenos: 1, fuera_regalia: 1, fuera_menu: 1, inferidas: 0, u_tapa: 4, u_comida: 8, neta_tapa_cts: 2450000, neta_comida_cts: 5950000 },
  ],
  grupos: [
    { turno: 'mañana', tamano: '1', principal: false, mesas: 1, personas: 1, tapa: 1, roll: 0, nigiri_sashimi: 0, combo: 0, plato: 0, mediodia: 0,
      i_tapa: 0, i_roll: 0, i_nigiri_sashimi: 0, i_combo: 0, i_plato: 0, i_mediodia: 0 },
    { turno: 'mañana', tamano: '2', principal: true, mesas: 1, personas: 2, tapa: 0, roll: 0, nigiri_sashimi: 0, combo: 2, plato: 0, mediodia: 1,
      i_tapa: 1, i_roll: 0, i_nigiri_sashimi: 0, i_combo: 0, i_plato: 0, i_mediodia: 0 },
    { turno: 'mañana', tamano: '3-4', principal: false, mesas: 1, personas: 3, tapa: 0, roll: 1, nigiri_sashimi: 0, combo: 0, plato: 0, mediodia: 0,
      i_tapa: 0, i_roll: 0, i_nigiri_sashimi: 0, i_combo: 0, i_plato: 0, i_mediodia: 0 },
    { turno: 'noche', tamano: '2', principal: false, mesas: 1, personas: 2, tapa: 1, roll: 0, nigiri_sashimi: 0, combo: 0, plato: 0, mediodia: 0,
      i_tapa: 0, i_roll: 0, i_nigiri_sashimi: 0, i_combo: 0, i_plato: 0, i_mediodia: 0 },
    { turno: 'noche', tamano: '3-4', principal: true, mesas: 1, personas: 4, tapa: 3, roll: 2, nigiri_sashimi: 1, combo: 0, plato: 1, mediodia: 0,
      i_tapa: 0, i_roll: 0, i_nigiri_sashimi: 0, i_combo: 0, i_plato: 0, i_mediodia: 0 },
  ],
  saloneros: [
    ['971', '2030-01-14', 2, 1, 2, 5, 700000, 3500000],
    ['972', '2030-01-14', 1, 1, 3, 7, 2100000, 5600000],
    ['972', '2030-01-15', 1, 1, 1, 1, 350000, 350000],
  ],
  cuadre: { tapa: 7, roll: 3, incluidas: 4 },
}

const rpc: VentasMixRpc = parsearVentasMix(CRUDO)

describe('parsearVentasMix', () => {
  it('lee turnos, grupos, saloneros y cuadre', () => {
    expect(rpc.turnos).toHaveLength(2)
    expect(rpc.grupos[1].unidades.combo).toBe(2)
    expect(rpc.grupos[1].incluidas.tapa).toBe(1)
    expect(rpc.saloneros[0]).toMatchObject({ login: '971', diaCR: '2030-01-14', mesas: 2, uComida: 5 })
    expect(rpc.cuadre.incluidas).toBe(4)
  })
  it('una forma rara tira (nunca se inventa un número)', () => {
    expect(() => parsearVentasMix({ turnos: [] })).toThrow()
    expect(() => parsearVentasMix(null)).toThrow()
  })
})

describe('mixPorPersona (N1–N4)', () => {
  it('Todo: N1 solo sobre mesas con personas; N2 y N3 sobre todas las mesas', () => {
    const m = mixPorPersona(rpc)
    expect(m.mesas).toBe(6)
    expect(m.personas).toBe(12)
    expect(m.cobertura).toBeCloseTo(5 / 6)
    expect(m.pctMesasConTapa).toBeCloseTo(4 / 6)
    const tapa = m.clases.find(c => c.clase === 'tapa')!
    // personas de los grupos = 1 + 2 + 3 + 2 + 4 = 12; tapas vendidas en mesas con pax = 1 + 0 + 0 + 1 + 3 = 5
    expect(tapa.unidades).toBe(5)
    expect(tapa.porPersona).toBeCloseTo(5 / 12)
    expect(tapa.incluidas).toBe(1)
  })
  it('un combo suma 2 a combo y 0 a roll; el bento suma a mediodía, no a tapa (criterio 5, lo que llega)', () => {
    const m = mixPorPersona(rpc, 'mañana')
    expect(m.clases[0].clase).toBe('mediodia')           // mañana: mediodía primero
    const tam2 = m.porTamano.find(t => t.tamano === '2')!
    expect(tam2.clases.find(c => c.clase === 'combo')!.unidades).toBe(2)
    expect(tam2.clases.find(c => c.clase === 'roll')!.unidades).toBe(0)
    expect(tam2.clases.find(c => c.clase === 'tapa')!.unidades).toBe(0)
  })
  it('N4: tamaño y con/sin principal suman lo mismo que el total', () => {
    const m = mixPorPersona(rpc)
    expect(m.porTamano.reduce((s, t) => s + t.mesas, 0)).toBe(5)
    expect(m.porPrincipal.reduce((s, t) => s + t.personas, 0)).toBe(12)
    expect(m.porPrincipal.find(p => p.principal)!.mesas).toBe(2)
  })
  it('noche: afuera y sin muestra suficiente en gris', () => {
    const m = mixPorPersona(rpc, 'noche')
    expect(m.fuera).toEqual({ duenos: 1, regalia: 1, menu: 1 })
    expect(m.muestraChica).toBe(true)
    expect(m.coberturaBaja).toBe(false)
  })
  it('cobertura baja (< 80 %) marca N1 en gris', () => {
    const r = { ...rpc, turnos: rpc.turnos.map(t => ({ ...t, mesas: 100, mesasConPax: 70 })) }
    expect(mixPorPersona(r).coberturaBaja).toBe(true)
  })
  it('sin datos: nada de 0 inventados', () => {
    const m = mixPorPersona({ turnos: [], grupos: [], saloneros: [], cuadre: {} })
    expect(m.cobertura).toBeNull()
    expect(m.clases.every(c => c.porPersona === null)).toBe(true)
  })
  it('cambio contra la base: sin base o base 0 = sin comparación', () => {
    expect(cambioPorPersona(0.5, 0.4)).toBeCloseTo(25)
    expect(cambioPorPersona(0.5, null)).toBeNull()
    expect(cambioPorPersona(0.5, 0)).toBeNull()
  })
})

describe('N5–N7', () => {
  it('por salonero con la regla de nombres de «Equipo» (dos días, una fila)', () => {
    const t = tapasPorSalonero(rpc, { '971': 'Ana Ficticia', '972': 'Beto Ficticio' })
    expect([...t.keys()].sort()).toEqual(['Ana Ficticia', 'Beto Ficticio'])
    const b = t.get('Beto Ficticio')!
    expect(b.mesas).toBe(2)
    expect(b.n5).toBeCloseTo((4 / 8) * 10)
    expect(b.n6).toBeCloseTo((2450000 / 5950000) * 100)
    expect(b.n7).toBe(100)
    const a = t.get('Ana Ficticia')!
    expect(a.n5).toBeCloseTo(4)
    expect(a.n7).toBe(50)
  })
  it('del local: suma los turnos (todas las mesas, no solo las de meseros)', () => {
    const l = tapasDelLocal(rpc)
    expect(l.n5).toBeCloseTo((7 / 15) * 10)
    expect(l.n7).toBeCloseTo((4 / 6) * 100)
    expect(tapasDelLocal(rpc, 'mañana').mesas).toBe(4)
  })
  it('promedio del equipo solo con 4 o más personas (regla de la 194)', () => {
    const t = tapasPorSalonero(rpc, {})
    expect(promedioEquipo(t)).toBeNull()
    const cinco = new Map([...Array(5)].map((_, i) => [`P${i}`, { ...t.get('971 · sin asignar')!, n5: i }]))
    const r = promedioEquipo(cinco)!
    expect(r.de).toBe(5)
    expect(r.promedio.n5).toBe(2)
  })
  it('el corte es 4, no 3 (cambiar el 4 por otro número hace caer esta prueba)', () => {
    const base = tapasPorSalonero(rpc, {}).get('971 · sin asignar')!
    const de = (n: number) => new Map<string, typeof base>([...Array(n)].map((_, i) => [`P${i}`, { ...base, n5: i }]))
    expect(K_EQUIPO).toBe(4)
    expect(promedioEquipo(de(3))).toBeNull()
    expect(promedioEquipo(de(4))?.de).toBe(4)
    // una persona sin mesas no cuenta para llegar a 4
    const tres = de(3)
    tres.set('Sin mesas', { ...base, mesas: 0 })
    expect(promedioEquipo(tres)).toBeNull()
  })
})

// Mig 263: la clase «postre» y N8/N9. Datos ficticios (los de la batería 263_pruebas.sql, día 14-ene-2030).
describe('postres (mig 263)', () => {
  const CON_POSTRES = parsearVentasMix({
    turnos: [
      { turno: 'mañana', mesas: 2, mesas_con_pax: 2, personas: 4, mesas_con_tapa: 1, mesas_con_postre: 1, sin_pax: 0, sin_pax_sin_pedido: 0,
        fuera_duenos: 0, fuera_regalia: 0, fuera_menu: 0, inferidas: 0, u_tapa: 1, u_comida: 5, neta_tapa_cts: 1, neta_comida_cts: 2, u_postre: 2 },
      { turno: 'noche', mesas: 1, mesas_con_pax: 1, personas: 4, mesas_con_tapa: 0, mesas_con_postre: 1, sin_pax: 0, sin_pax_sin_pedido: 0,
        fuera_duenos: 1, fuera_regalia: 0, fuera_menu: 0, inferidas: 0, u_tapa: 0, u_comida: 2, neta_tapa_cts: 0, neta_comida_cts: 1, u_postre: 1 },
    ],
    grupos: [
      { turno: 'mañana', tamano: '2', principal: false, mesas: 2, personas: 4, tapa: 1, roll: 2, nigiri_sashimi: 0, combo: 0, plato: 0, mediodia: 0,
        postre: 2, i_tapa: 0, i_roll: 0, i_nigiri_sashimi: 0, i_combo: 0, i_plato: 0, i_mediodia: 0, i_postre: 1 },
      { turno: 'noche', tamano: '3-4', principal: true, mesas: 1, personas: 4, tapa: 0, roll: 0, nigiri_sashimi: 0, combo: 0, plato: 1, mediodia: 0,
        postre: 1, i_tapa: 0, i_roll: 0, i_nigiri_sashimi: 0, i_combo: 0, i_plato: 0, i_mediodia: 0, i_postre: 0 },
    ],
    saloneros: [
      ['971', '2030-01-14', 2, 1, 1, 5, 1, 2, 1, 2],
      ['972', '2030-01-14', 1, 0, 0, 2, 0, 1, 1, 1],
    ],
    cuadre: { postre: 4, tapa: 1 },
  })
  it('«Postres» es una clase del mix, con su rótulo, al final', () => {
    const m = mixPorPersona(CON_POSTRES)
    expect(m.clases.map(c => c.clase)).toEqual(['tapa', 'roll', 'nigiri_sashimi', 'combo', 'plato', 'mediodia', 'postre'])
    const p = m.clases.find(c => c.clase === 'postre')!
    expect(p.unidades).toBe(3)
    expect(p.porPersona).toBeCloseTo(3 / 8)
    expect(p.incluidas).toBe(1)
    expect(mixPorPersona(CON_POSTRES, 'noche').clases.find(c => c.clase === 'postre')!.porPersona).toBeCloseTo(1 / 4)
  })
  it('N8 (postres cada 10 productos) y N9 (mesas con postre) por salonero y del local', () => {
    const t = tapasPorSalonero(CON_POSTRES, { '971': 'Ana Ficticia' })
    const a = t.get('Ana Ficticia')!
    expect(a.n8).toBeCloseTo((2 / 5) * 10)
    expect(a.n9).toBe(50)
    const l = tapasDelLocal(CON_POSTRES)
    expect(l.n8).toBeCloseTo((3 / 7) * 10)
    expect(l.n9).toBeCloseTo((2 / 3) * 100)
  })
  it('una base sin la 263 (arreglo de 8 valores, sin claves de postre): postres en 0, nada se rompe', () => {
    const viejo = tapasPorSalonero(rpc, {}).get('971 · sin asignar')!
    expect(viejo.uPostre).toBe(0)
    expect(viejo.n8).toBe(0)
    expect(mixPorPersona(rpc).clases.find(c => c.clase === 'postre')!.unidades).toBe(0)
  })
  it('el promedio del equipo suma N8 y N9, con la misma regla de 4', () => {
    const base = tapasPorSalonero(CON_POSTRES, {}).get('971 · sin asignar')!
    const de = (n: number) => new Map<string, typeof base>([...Array(n)].map((_, i) => [`P${i}`, { ...base, n8: i, n9: 10 * i }]))
    expect(promedioEquipo(de(3))).toBeNull()
    expect(promedioEquipo(de(4))!.promedio).toMatchObject({ n8: 1.5, n9: 15 })
  })
})
