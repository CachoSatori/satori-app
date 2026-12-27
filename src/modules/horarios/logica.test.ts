// Horarios · reglas y cola, puro. Las cuentas repiten los casos de la batería SQL (324_pruebas.sql, R01–R03, F02–F04 y M02): si una de
// las dos cambia sola, la pantalla diría una cosa y la base otra.
import { describe, expect, it } from 'vitest'
import {
  aplicarOps, avisosDe, cambioEnPalabras, candidatos, cuentas, filasDe, horario, indiceDia, lunesDe, nombresCortos, nuevaOp, picoDe, rotuloSemana, sePisan, sumarDias, temporadaDe, trasEnviar, vaciadoEnPalabras,
} from './logica'
import type { Op, Puesto, Turno, TurnoFuera, Vista } from './tipos'

const L = '2027-01-04'
const PUESTOS: Puesto[] = [{ id: 'barra', area: 'barra', nombre: 'Barra', orden: 10 }, { id: 'salon', area: 'salon', nombre: 'Salón', orden: 20 }, { id: 'caja', area: 'caja', nombre: 'Caja', orden: 40 }]
let k = 0
const t = (d: number, puesto_id: string, h: string, empleado_id: string | null, x: Partial<Turno> = {}): Turno => {
  const [entrada, salida] = h.split('-')
  return { id: `t${++k}`, dia: sumarDias(L, d), puesto_id, entrada, salida, tipo: 'normal', plaza: 1, empleado_id, version: 1, ...x }
}
const vista = (turnos: Turno[], x: Partial<Vista> = {}): Vista => ({
  local: 'uno', lunes: L, hoy: L, acceso: 'edita', semana: null, turnos, puestos: PUESTOS, limites: { max_turnos: 6, max_dobles: 1 }, fuera: [],
  personas: [{ id: 'ana', nombre: 'Ana Ficticia', puestos: ['salon'] }, { id: 'beto', nombre: 'Beto Ficticio', puestos: ['salon'] }, { id: 'caro', nombre: 'Caro Ficticia', puestos: ['barra'] }], ...x,
})
const M = '11:00-16:00', N = '16:00-22:00', R = '18:00-23:00'

describe('fechas y temporadas', () => {
  it('la temporada es la del lunes, en los bordes', () => {
    expect(['2026-12-14', '2026-12-21', '2027-04-26', '2027-05-03', '2027-05-31', '2027-06-07', '2027-08-30', '2027-09-06'].map(temporadaDe))
      .toEqual(['baja', 'alta', 'alta', 'baja', 'baja', 'media', 'media', 'baja'])
  })
  it('lunes a domingo, y el rótulo cruza el año', () => {
    expect(lunesDe('2027-01-03')).toBe('2026-12-28')
    expect(indiceDia('2027-01-03')).toBe(6)
    expect(rotuloSemana('2026-12-28')).toBe('28 dic–3 ene')
    expect(rotuloSemana(L)).toBe('4–10 ene')
    expect(horario({ entrada: '17:30', salida: '00:00' })).toBe('17:30–0')
  })
})

describe('lo que se pisa', () => {
  it('pegados no se pisan; uno que cruza la medianoche se pisa con la madrugada del día siguiente', () => {
    expect(sePisan(t(0, 'salon', M, 'ana'), t(0, 'barra', N, 'ana'))).toBe(false)
    expect(sePisan(t(0, 'salon', N, 'ana'), t(0, 'barra', R, 'ana'))).toBe(true)
    expect(sePisan(t(0, 'salon', '18:00-02:00', 'ana'), t(1, 'salon', '01:00-05:00', 'ana'))).toBe(true)
    expect(sePisan(t(0, 'salon', '18:00-02:00', 'ana'), t(1, 'salon', M, 'ana'))).toBe(false)
  })
})

describe('cuentas (las mismas que la base)', () => {
  const de = (ts: Turno[], p = 'caro', fuera: TurnoFuera[] = []) => { const c = cuentas(vista(ts, { fuera })).get(p)!; return `${c.turnos}/${c.dobles}` }
  const dias = [0, 1, 2, 3, 4, 5]
  it('mañana + refuerzo de barra, seis días: 6 turnos y ningún doble', () => {
    expect(de(dias.flatMap(d => [t(d, 'barra', M, 'caro'), t(d, 'barra', R, 'caro', { tipo: 'refuerzo' })]))).toBe('6/0')
  })
  it('on call y prueba no cuentan; el refuerzo con mañana de otra área sí es doble', () => {
    expect(de([t(6, 'salon', M, 'caro', { tipo: 'on_call' }), t(6, 'salon', R, 'caro', { tipo: 'prueba' })])).toBe('0/0')
    expect(de([t(0, 'salon', M, 'ana'), t(0, 'salon', '17:00-23:00', 'ana'), t(1, 'salon', M, 'ana'), t(1, 'barra', R, 'ana', { tipo: 'refuerzo' })], 'ana')).toBe('4/2')
  })
  it('mira el otro local, y la semana anterior solo para los días seguidos', () => {
    const f = (d: number, otro_local: boolean): TurnoFuera => ({ empleado_id: 'ana', dia: sumarDias(L, d), entrada: '11:00', salida: '16:00', tipo: 'normal', area: 'salon', otro_local })
    expect(de([t(0, 'salon', N, 'ana')], 'ana', [f(0, true)])).toBe('2/1')
    const c = cuentas(vista([t(0, 'salon', N, 'ana')], { fuera: [-1, -2, -3, -4, -5, -6].map(d => f(d, false)) })).get('ana')!
    expect([c.turnos, c.seguidos]).toEqual([1, 7])
  })
  it('un turno que cruza la medianoche suma entero en el día en que abre', () => {
    const c = cuentas(vista([t(6, 'salon', '18:00-01:00', 'ana')])).get('ana')!
    expect([c.turnos, c.minutos]).toEqual([1, 420])
  })
})

describe('avisos', () => {
  it('el 7.º turno y el 2.º doble piden motivo; los sin confirmar por el abogado, no', () => {
    const siete = [0, 1, 2, 3, 4, 5, 6].map(d => t(d, 'salon', M, 'ana'))
    const a = avisosDe(vista(siete))
    expect(a.filter(x => x.pideMotivo).map(x => x.texto)).toEqual(['Ana: 7 turnos (máximo 6)'])
    expect(a.filter(x => !x.pideMotivo).map(x => x.regla)).toEqual(['seguidos'])
    const dobles = [0, 1].flatMap(d => [t(d, 'salon', M, 'beto'), t(d, 'salon', N, 'beto')])
    expect(avisosDe(vista(dobles)).filter(x => x.pideMotivo).map(x => x.regla)).toEqual(['dobles'])
    expect(avisosDe(vista(dobles.slice(0, 3)))).toEqual([])
  })
})

it('más gente que la dotación de la temporada solo avisa, sin pedir motivo; lo vacío no cuenta', () => {
  const v = vista([t(0, 'barra', M, 'caro'), t(0, 'barra', M, 'ana'), t(1, 'barra', M, 'caro'), t(1, 'barra', M, null)], { dotacion: [{ puesto_id: 'barra', manana: true, dias: [1, 1, 1, 1, 1, 1, 1] }] })
  expect(avisosDe(v)).toEqual([{ empleado_id: '', regla: 'dotacion', pideMotivo: false, texto: 'lun 4: 2 en Barra de mañana (la plantilla dice 1)' }])
})

describe('a quién poner', () => {
  it('primero a quien le faltan turnos; el que se pisa, al final y con «pasar acá»; el que no cubre el puesto, después', () => {
    const celda = t(0, 'salon', '17:00-23:00', null), deBeto = t(0, 'salon', N, 'beto')
    const c = candidatos(vista([celda, deBeto, t(1, 'salon', M, 'ana')]), [celda])
    expect(c.map(x => [x.persona.id, x.estado])).toEqual([['ana', 'bien'], ['beto', 'pisa'], ['caro', 'ojo']])
    expect(c[1].pasar?.id).toBe(deBeto.id)
    expect(c[2].nota).toContain('no suele cubrir')
  })
  it('con seis turnos avisa que sería el séptimo, sin frenar; en varios días cuenta todos', () => {
    const seis = [0, 1, 2, 3, 4, 5].map(d => t(d, 'salon', M, 'ana')), libre = t(6, 'salon', M, null)
    expect(candidatos(vista([...seis, libre]), [libre]).find(x => x.persona.id === 'ana')).toMatchObject({ estado: 'ojo', nota: '6 de 6 · sería el 7.º' })
    const libres = [0, 1, 2, 3, 4, 5, 6].map(d => t(d, 'salon', M, null))
    expect(candidatos(vista(libres), libres).find(x => x.persona.id === 'ana')?.estado).toBe('ojo')
    expect(candidatos(vista(libres), libres.slice(0, 6)).find(x => x.persona.id === 'ana')?.estado).toBe('bien')
  })
  it('ocupada en otro local: no se puede, ni «pasar acá»', () => {
    const celda = t(0, 'salon', R, null)
    const c = candidatos(vista([celda], { fuera: [{ empleado_id: 'ana', dia: L, entrada: '16:00', salida: '22:00', tipo: 'normal', area: 'salon', otro_local: true }] }), [celda]).find(x => x.persona.id === 'ana')!
    expect(c).toMatchObject({ estado: 'pisa', pasar: undefined })
    expect(c.nota).toContain('en otro local')
  })
})

describe('la grilla', () => {
  it('una fila por puesto, horario y plaza; dos con la misma plaza no se tapan', () => {
    const f = filasDe([t(0, 'salon', N, 'ana'), t(0, 'salon', N, 'beto'), t(1, 'salon', N, 'ana'), t(0, 'barra', M, 'caro')], PUESTOS, L)
    expect(f.map(x => [x.puesto.nombre, x.celdas.filter(Boolean).length])).toEqual([['Barra', 1], ['Salón', 2], ['Salón', 1]])
  })
  it('nombres cortos: con inicial si se repiten, completos si ni así alcanza', () => {
    const n = nombresCortos([{ id: '1', nombre: 'Ana Prueba' }, { id: '2', nombre: 'Ana Ficticia' }, { id: '3', nombre: 'Leo Rojo' }, { id: '4', nombre: 'Leo Rosa' }, { id: '5', nombre: 'Gabi' }])
    expect([...n.values()]).toEqual(['Ana P.', 'Ana F.', 'Leo Rojo', 'Leo Rosa', 'Gabi'])
  })
  it('el pico de venta, en porcentaje', () => {
    expect(picoDe({ 12: 10, 18: 20, 19: 25, 20: 18, 21: 5 })).toEqual({ desde: 18, pct: 63 })
    expect(picoDe({})).toBeNull()
  })
})

describe('la cola del borrador', () => {
  const a = t(0, 'salon', N, null, { id: 'a', version: 3 })
  it('dos cambios a la misma celda van encadenados, y se ve el último', () => {
    let cola: Op[] = []
    cola = [...cola, nuevaOp(cola, { ...a, empleado_id: 'ana' }, 'guardar', 'o1')]
    cola = [...cola, nuevaOp(cola, { ...a, empleado_id: 'beto' }, 'guardar', 'o2')]
    expect(cola.map(o => [o.base, o.tras])).toEqual([[3, null], [3, 'o1']])
    expect(aplicarOps([a], cola)[0].empleado_id).toBe('beto')
    expect(aplicarOps([a], [...cola, nuevaOp(cola, a, 'quitar', 'o3')])).toEqual([])
  })
  it('lo tecleado mientras viajaba la tanda se apoya en la versión nueva', () => {
    const o1 = nuevaOp([], { ...a, empleado_id: 'ana' }, 'guardar', 'o1'), o2 = nuevaOp([o1], { ...a, empleado_id: 'beto' }, 'guardar', 'o2'), o3 = nuevaOp([o1, o2], { ...a, empleado_id: 'caro' }, 'guardar', 'o3')
    const r = trasEnviar([o1, o2, o3], [o1], [{ op: 'o1', turno: 'a', estado: 'ok', por: null }], [{ ...a, version: 4 }])
    expect(r.cola.map(o => [o.op, o.base, o.tras])).toEqual([['o2', 4, null], ['o3', 3, 'o2']])
    expect(r.topes).toEqual([])
  })
  it('un choque se informa y no se reintenta solo; uno posterior que entró lo tapa', () => {
    const o1 = nuevaOp([], { ...a, empleado_id: 'ana' }, 'guardar', 'o1'), o2 = nuevaOp([o1], { ...a, empleado_id: 'beto' }, 'guardar', 'o2')
    const choque = { op: 'o1', turno: 'a', estado: 'choque', por: null } as const
    expect(trasEnviar([o1], [o1], [choque], [a])).toMatchObject({ cola: [], topes: [{ turno: 'a', estado: 'choque' }] })
    expect(trasEnviar([o1, o2], [o1, o2], [{ ...choque, estado: 'frena', por: 'se_pisa' }, { op: 'o2', turno: 'a', estado: 'ok', por: null }], [a]).topes).toEqual([])
  })
})

it('lo que no quedó como estaba, en palabras', () => {
  const x = { nombre: 'Ana Ficticia', dia: L, puesto: 'Salón', entrada: '16:00', salida: '22:00' }
  expect((['baja', 'otro_local', 'se_pisa', 'puesto'] as const).map(por => vaciadoEnPalabras({ ...x, por }))).toEqual([
    'Salón 16–22 del lun 4, sin cubrir: Ana está de baja', 'Salón 16–22 del lun 4, sin cubrir: Ana ya no es de este local',
    'Salón 16–22 del lun 4, sin cubrir: Ana ya tiene otro turno a esa hora', 'Salón 16–22 del lun 4 (Ana): no se copió, ese puesto ya no se usa'])
  expect(vaciadoEnPalabras({ ...x, nombre: null, por: 'puesto' })).toBe('Salón 16–22 del lun 4: no se copió, ese puesto ya no se usa')
})

it('el rastro en palabras', () => {
  const f = { dia: L, puesto: 'Salón', entrada: '16:00', salida: '22:00', tipo: 'normal' as const }
  const c = (x: object) => cambioEnPalabras({ accion: 'cambiar', antes: null, despues: null, avisos: null, motivo: 'x', por: null, en: '', ...x })
  expect(c({ antes: { ...f, empleado: 'Ana' }, despues: { ...f, empleado: 'Beto' } })).toBe('Salón 16–22 del lun 4: Ana → Beto')
  expect(c({ antes: { ...f, empleado: 'Ana' }, despues: { ...f, entrada: '17:00', empleado: 'Ana' } })).toBe('Salón 16–22 del lun 4 pasó a Salón 17–22 del lun 4: Ana')
  expect(c({ accion: 'quitar', antes: { ...f, empleado: null } })).toBe('Quitó Salón 16–22 del lun 4')
})
