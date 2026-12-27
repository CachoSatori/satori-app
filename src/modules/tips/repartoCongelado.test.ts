// Un turno cerrado conserva los puntos y puestos con que se cerró. Todo ficticio.
import { describe, expect, it } from 'vitest'
import type { UserRole } from '../../shared/types/database'
import { calcTurno, type DraftLine } from '../../shared/utils/tipCalculations'
import { congelar, repartirEdicion, textoPuesto, type EntradaCerrada, type FilaEdicion, type PozosEdicion, type RepartoCongelado, type TurnoCerrado } from './repartoCongelado'

type Puntos = Partial<Record<UserRole, number>>
const DE_ENTONCES: Puntos = { salonero: 10, barman: 5, barback: 4, runner: 3, cocina: 5, cajero: 3, manager: 3 }
const tabla = (p: Puntos) => Object.entries(p).map(([role, points]) => ({ role: role as UserRole, points: points! }))
interface P { id: string; rol: UserRole; h: number; cubre?: UserRole; crc?: number; usd?: number }

/** Cierra un turno como lo hace la app: con los puntos de ese día. */
function cerrar(ps: P[], pozo: { ef?: number; usd?: number; barra?: number; elec?: number; tc?: number } = {}, puntos: Puntos = DE_ENTONCES) {
  const { ef = 0, usd = 0, barra = 0, elec = 0, tc = 500 } = pozo
  const { totals, updatedLines } = calcTurno(ps.map((p): DraftLine => ({ employeeId: p.id, employeeName: p.id, role: p.cubre ?? p.rol, active: true, hours: p.h,
    propina_crc: p.crc ?? 0, propina_usd: p.usd ?? 0, pts_rol: puntos[p.cubre ?? p.rol] ?? 0, pts_val: 0, take_home: 0 })), ef, usd, barra + elec, tc)
  const entradas = ps.map((p, i): EntradaCerrada => ({ employee_id: p.id, hours_worked: p.h, tip_amount_crc: p.crc ?? 0, tip_amount_usd: p.usd ?? 0, covered_role: p.cubre ?? null,
    points: Math.round(updatedLines[i].pts_val * 1e4) / 1e4, payout_crc: Math.round(updatedLines[i].take_home) }))
  const turno: TurnoCerrado = { fecha: '2026-11-10', pool_efectivo_crc: ef, pool_efectivo_usd: usd, pool_barra_crc: barra, pool_barra_electronico_crc: elec, exchange_rate: tc, pool_total_crc: totals.totalPool }
  return { turno, entradas, rolHoy: new Map(ps.map(p => [p.id, p.rol])) }
}
type Turno = ReturnType<typeof cerrar>
const con = (t: Turno, hoy: Partial<Record<string, UserRole>>) => new Map([...t.rolHoy, ...Object.entries(hoy) as [string, UserRole][]])

/** El formulario recién abierto, con las filas en otro orden y con 0 como vacío, igual que la pantalla. */
const abrir = (c: RepartoCongelado): FilaEdicion[] => c.lineas.map(({ entrada: e }): FilaEdicion => ({ employeeId: e.employee_id, employeeName: e.employee_id,
  coveredRole: (e.covered_role ?? '') as UserRole | '', active: true, hours: e.hours_worked, propina_crc: e.tip_amount_crc || '', propina_usd: e.tip_amount_usd || '' })).reverse()
const pozos = (t: TurnoCerrado): PozosEdicion => ({ efectivoCRC: t.pool_efectivo_crc || '', efectivoUSD: t.pool_efectivo_usd || '', barraCRC: t.pool_barra_crc || '', barraElecCRC: t.pool_barra_electronico_crc || '' })
const cambiar = (fs: FilaEdicion[], id: string, c: Partial<FilaEdicion>) => fs.map(f => f.employeeId === id ? { ...f, ...c } : f)
/** Alguien que no estaba, con su puesto ya confirmado. */
const nueva = (id: string, confirmado: UserRole | null, hours: number): FilaEdicion => ({ employeeId: id, employeeName: id, confirmado, coveredRole: '', active: true, hours, propina_crc: '', propina_usd: '' })
const despues = (r: ReturnType<typeof repartirEdicion>) => Object.fromEntries(r.cambios.map(c => [c.employeeId, c.despues]))

const COMPLETO: P[] = [
  { id: 'ana', rol: 'salonero', h: 7.25, crc: 31250.5, usd: 12.35 }, { id: 'beto', rol: 'salonero', h: 6, crc: 18000 }, { id: 'caro', rol: 'barman', h: 8 },
  { id: 'dani', rol: 'barback', h: 5.5 }, { id: 'eli', rol: 'runner', h: 7.33 }, { id: 'fer', rol: 'cocina', h: 8 }, { id: 'gabi', rol: 'runner', h: 6, cubre: 'barman' }, { id: 'hugo', rol: 'cajero', h: 8, crc: 2500 },
]
const TURNOS: Array<[string, Turno]> = [
  ['completo, con barra, cobertura y dólares', cerrar(COMPLETO, { ef: 43210, usd: 17.5, barra: 9000, elec: 6543, tc: 505.37 })],
  ['sin barra', cerrar([{ id: 'ana', rol: 'salonero', h: 5, crc: 10000 }, { id: 'fer', rol: 'cocina', h: 5 }, { id: 'eli', rol: 'runner', h: 5 }], { ef: 20001 })],
  ['barra sin nadie que la cobre', cerrar([{ id: 'ana', rol: 'salonero', h: 5, crc: 10000 }], { ef: 1000, barra: 4000 })],
  ['puntos con decimales', cerrar([{ id: 'ana', rol: 'salonero', h: 7.33 }, { id: 'eli', rol: 'runner', h: 6.67 }], { ef: 55555 }, { salonero: 9.5, runner: 3.25 })],
]
// Lo que puede haber cambiado desde el cierre: nada, los puestos, los puntos, o alguien que esta vista no puede leer.
const HOY: Array<[string, (t: Turno) => ReadonlyMap<string, UserRole>, Puntos]> = [
  ['nada cambió', t => t.rolHoy, DE_ENTONCES],
  ['a todos les cambiaron el puesto', t => new Map([...t.rolHoy.keys()].map(k => [k, 'manager' as UserRole])), DE_ENTONCES],
  ['cambiaron los puntos', t => t.rolHoy, { salonero: 7, barman: 9, barback: 2, runner: 6, cocina: 1, cajero: 8, manager: 2 }],
  ['no se puede leer a nadie', () => new Map(), DE_ENTONCES],
]

describe('guardar sin tocar nada no cambia nada, al colón', () => {
  it.each(TURNOS.flatMap(([a, t]) => HOY.map(([b, r, p]) => [`${a} · ${b}`, t, r(t), p] as const)))('%s', (_, t, rolHoy, puntos) => {
    const c = congelar(t.turno, t.entradas, rolHoy, tabla(puntos))
    expect(c).toMatchObject({ reproduce: true, bloqueo: null })
    const r = repartirEdicion(c, abrir(c), pozos(t.turno), t.turno.exchange_rate, rolHoy)
    expect(despues(r)).toEqual(Object.fromEntries(t.entradas.map(e => [e.employee_id, e.payout_crc])))
    expect(r.cambios.filter(x => x.tocada || x.antes !== x.despues)).toEqual([])
    expect(r.totals.totalPool).toBe(t.turno.pool_total_crc)
    const pts = new Map(r.updatedLines.map(l => [l.employeeId, Math.round(l.pts_val * 1e4) / 1e4]))
    for (const e of t.entradas) expect(pts.get(e.employee_id)).toBe(e.points)
    expect(r.avisos).toEqual([])
  })
})

describe('corregir a una persona no usa los puestos ni los puntos de hoy', () => {
  // General 60.000 · Ana 8 h × 10, Beto 8 h × 10, Eli (runner) 8 h × 5 → 240.000 … 300 por punto
  const t = cerrar([{ id: 'ana', rol: 'salonero', h: 8 }, { id: 'beto', rol: 'salonero', h: 8 }, { id: 'eli', rol: 'runner', h: 8 }], { ef: 60000 }, { salonero: 10, runner: 5 })
  const editar = (rolHoy: ReadonlyMap<string, UserRole>, puntos: Puntos) => {
    const c = congelar(t.turno, t.entradas, rolHoy, tabla(puntos))
    return despues(repartirEdicion(c, cambiar(abrir(c), 'beto', { hours: 4 }), pozos(t.turno), 500, rolHoy))
  }
  // Beto a 4 h: 80 + 40 + 40 = 160 puntos → 375 por punto.
  const BIEN = { ana: 30000, beto: 15000, eli: 15000 }
  it('nada cambió', () => { expect(editar(t.rolHoy, { salonero: 10, runner: 5 })).toEqual(BIEN) })
  it('Eli hoy es salonero: conserva sus puntos de runner', () => { expect(editar(con(t, { eli: 'salonero' }), { salonero: 10, runner: 5 })).toEqual(BIEN) })
  it('el runner vale hoy 9 puntos: conserva los 5 de ese turno', () => { expect(editar(t.rolHoy, { salonero: 10, runner: 9 })).toEqual(BIEN) })
  it('los dos cambios juntos', () => { expect(editar(con(t, { ana: 'barman', eli: 'cocina' }), { salonero: 6, runner: 9, barman: 2, cocina: 1 })).toEqual(BIEN) })
  it('marca a quien le cambia sin que lo hayan tocado', () => {
    const c = congelar(t.turno, t.entradas, t.rolHoy, tabla({ salonero: 10, runner: 5 }))
    const r = repartirEdicion(c, cambiar(abrir(c), 'beto', { hours: 4 }), pozos(t.turno), 500, t.rolHoy)
    expect(r.cambios).toEqual([
      { employeeId: 'ana', nombre: 'ana', antes: 24000, despues: 30000, tocada: false },
      { employeeId: 'beto', nombre: 'beto', antes: 24000, despues: 15000, tocada: true },
      { employeeId: 'eli', nombre: 'eli', antes: 12000, despues: 15000, tocada: false }])
  })
  it('sacar a alguien: «después» vacío, y el pozo va a los demás', () => {
    const c = congelar(t.turno, t.entradas, t.rolHoy, tabla({ salonero: 10, runner: 5 }))
    const r = repartirEdicion(c, cambiar(abrir(c), 'eli', { active: false }), pozos(t.turno), 500, t.rolHoy)
    expect(r.cambios.find(x => x.employeeId === 'eli')).toMatchObject({ antes: 12000, despues: null, tocada: true })
    expect(despues(r)).toMatchObject({ ana: 30000, beto: 30000 })
  })
})

describe('el pozo de barra lo cobra quien lo cobró', () => {
  const t = cerrar([{ id: 'ana', rol: 'salonero', h: 8 }, { id: 'caro', rol: 'barman', h: 8 }, { id: 'fer', rol: 'cocina', h: 8 }], { ef: 60000, barra: 10000 })
  it('hoy están cruzados (barman ↔ cocina, los dos valen 5): la barra sigue siendo de Caro', () => {
    const hoy = con(t, { caro: 'cocina', fer: 'barman' })
    const c = congelar(t.turno, t.entradas, hoy, tabla(DE_ENTONCES))
    expect(c.lineas.map(l => l.rol)).toEqual(['salonero', 'barman', 'cocina'])
    const r = repartirEdicion(c, cambiar(abrir(c), 'ana', { hours: 4 }), pozos(t.turno), 500, hoy)
    expect(despues(r)).toEqual({ ana: 20000, caro: 30000, fer: 20000 })   // 40+40+40 puntos → 500; Caro + 10.000 de barra
  })
})

describe('el puesto no se sabe y la corrección hace que importe', () => {
  // S en salón, X en cocina, Z en barra, sin propina de barra. Cocina y Barman valen 5: lo guardado no los distingue.
  const t = cerrar([{ id: 's', rol: 'salonero', h: 8 }, { id: 'x', rol: 'cocina', h: 8 }, { id: 'z', rol: 'barman', h: 8 }], { ef: 60000 })
  const conBarra = { ...pozos(t.turno), barraCRC: 8000 }
  const abierto = (hoy: ReadonlyMap<string, UserRole>) => { const c = congelar(t.turno, t.entradas, hoy, tabla(DE_ENTONCES)); return { c, filas: abrir(c) } }

  it.each<[string, Partial<Record<string, UserRole>>]>([['cruzados: X hoy barman, Z hoy cocina', { x: 'barman', z: 'cocina' }], ['solo cambió X', { x: 'barman' }], ['nadie cambió', {}]])(
    '%s: al cargar barra pide confirmar a los dos, con el de hoy primero, y paga a quien se diga', (_, cambios) => {
      const hoy = con(t, cambios), { c, filas } = abierto(hoy)
      const r = repartirEdicion(c, filas, conBarra, 500, hoy)
      expect(r.porConfirmar.map(p => [p.employeeId, p.opciones[0], [...p.opciones].sort(), p.elegido])).toEqual(['x', 'z'].map(id => [id, hoy.get(id), ['barman', 'cocina'], null]))
      expect(r.falta).toMatch(/^Falta confirmar el puesto de x y z:/)
      const uno = cambiar(filas, 'x', { confirmado: 'cocina' })
      expect(repartirEdicion(c, uno, conBarra, 500, hoy).falta).toMatch(/^Falta confirmar el puesto de z:/)
      const dos = repartirEdicion(c, cambiar(uno, 'z', { confirmado: 'barman' }), conBarra, 500, hoy)
      expect(dos.falta).toBeNull()
      expect(despues(dos)).toEqual({ s: 30000, x: 15000, z: 23000 })   // los 8.000 de barra, a Z
      expect(dos.porConfirmar.map(p => p.elegido)).toEqual(['cocina', 'barman'])   // se puede cambiar de idea
    })
  it('si la corrección no cambia la plata según el puesto, no pregunta', () => {
    const hoy = con(t, { x: 'barman', z: 'cocina' }), { c, filas } = abierto(hoy)
    for (const f of [filas, cambiar(filas, 'x', { hours: 3 }), cambiar(filas, 's', { propina_crc: 9000 }), cambiar(filas, 'z', { active: false }), [...filas, nueva('ivo', 'cocina', 4)]]) {
      const r = repartirEdicion(c, f, pozos(t.turno), 500, hoy)
      expect(r.falta).toBeNull()
      expect(r.porConfirmar.filter(p => p.employeeId !== 'ivo')).toEqual([])
    }
  })
  it('con barra ya cobrada lo dice lo pagado: no pregunta', () => {
    const b = cerrar([{ id: 's', rol: 'salonero', h: 8 }, { id: 'x', rol: 'cocina', h: 8 }, { id: 'z', rol: 'barman', h: 8 }], { ef: 60000, barra: 4000 })
    const hoy = con(b, { x: 'barman', z: 'cocina' }), c = congelar(b.turno, b.entradas, hoy, tabla(DE_ENTONCES))
    const r = repartirEdicion(c, abrir(c), { ...pozos(b.turno), barraCRC: 8000 }, 500, hoy)
    expect(r.porConfirmar).toEqual([])
    expect(despues(r)).toEqual({ s: 30000, x: 15000, z: 23000 })
  })
  it('hoy tiene un puesto que no pudo ser: ofrece los posibles', () => {
    const hoy = con(t, { x: 'salonero' }), { c, filas } = abierto(hoy)
    expect(textoPuesto(c.lineas[1])).toBe('Barman o Cocina')
    expect(repartirEdicion(c, filas, conBarra, 500, hoy).porConfirmar[0]).toMatchObject({ employeeId: 'x', opciones: ['barman', 'cocina'], hoy: 'salonero' })
  })
  it('deja de cubrir Runner y hoy tiene otro puesto: se pregunta el suyo de ese día, y cobra según la respuesta', () => {
    const u = cerrar([{ id: 's', rol: 'salonero', h: 8 }, { id: 'z', rol: 'barman', h: 8 }, { id: 'x', rol: 'cocina', h: 8, cubre: 'runner' }], { ef: 72000, barra: 8000 })
    for (const puestoHoy of ['barman', 'cocina'] as const) {
      const hoy = con(u, { x: puestoHoy }), c = congelar(u.turno, u.entradas, hoy, tabla(DE_ENTONCES))
      const sinCubrir = cambiar(abrir(c), 'x', { coveredRole: '' })
      const r = repartirEdicion(c, sinCubrir, pozos(u.turno), 500, hoy)
      expect(r.falta).toMatch(/^Falta confirmar el puesto de x:/)
      expect(r.porConfirmar).toMatchObject([{ employeeId: 'x', hoy: puestoHoy, elegido: null }])
      expect(r.porConfirmar[0].opciones[0]).toBe(puestoHoy)
      expect([...r.porConfirmar[0].opciones].sort()).toEqual(Object.keys(DE_ENTONCES).sort())
      const dicho = (confirmado: UserRole) => repartirEdicion(c, cambiar(sinCubrir, 'x', { confirmado }), pozos(u.turno), 500, hoy)
      expect([despues(dicho('cocina')), dicho('cocina').falta]).toEqual([{ s: 36000, z: 26000, x: 18000 }, null])
      expect(despues(dicho('barman'))).toEqual({ s: 36000, z: 22000, x: 22000 })
      expect(dicho('cocina').puestos.get('x')).toMatchObject({ rol: 'cocina', pts: 5, pendiente: false })
    }
  })
  it('alguien que no estaba: el puesto de hoy se sugiere, no se usa', () => {
    const { c, filas } = abierto(t.rolHoy), hoy = con(t, { ivo: 'salonero' })
    const r = repartirEdicion(c, [...filas, nueva('ivo', null, 8)], pozos(t.turno), 500, hoy)
    expect(r.falta).toMatch(/^Falta confirmar el puesto de ivo:/)
    expect(r.porConfirmar[0]).toMatchObject({ hoy: 'salonero', elegido: null })
    expect(repartirEdicion(c, [...filas, { ...nueva('ivo', null, 8), coveredRole: 'runner' }], pozos(t.turno), 500, hoy).porConfirmar).toEqual([])
  })
  it('dos en duda a la vez y además cambiaron los puntos: pregunta con qué valor entra el nuevo', () => {
    const u = cerrar([{ id: 'a', rol: 'runner', h: 8 }, { id: 'b', rol: 'barback', h: 8 }, { id: 'c', rol: 'salonero', h: 8 }], { ef: 80000 },
      { salonero: 4, barman: 2, barback: 2, runner: 4, cajero: 4, manager: 4, cocina: 3 })
    const hoy = con(u, { b: 'runner' }), c = congelar(u.turno, u.entradas, hoy, tabla({ salonero: 2, barman: 2, barback: 2, runner: 4, cajero: 4, manager: 4, cocina: 3 }))
    const f = [...abrir(c), nueva('n', 'salonero', 8)]
    expect(repartirEdicion(c, f, pozos(u.turno), 500, hoy).falta).toMatch(/^Falta confirmar el puesto de .*c/)
    const r = repartirEdicion(c, cambiar(cambiar(cambiar(f, 'a', { confirmado: 'runner' }), 'b', { confirmado: 'barback' }), 'c', { confirmado: 'salonero' }), pozos(u.turno), 500, hoy)
    expect([r.falta, despues(r).n]).toEqual([null, 22857])
  })
  it('lo que se contesta de otros descarta el puesto sugerido: no se paga con él', () => {
    const u = cerrar([{ id: 'a', rol: 'barback', h: 8 }, { id: 'b', rol: 'barman', h: 8 }, { id: 'c', rol: 'runner', h: 8 }], { ef: 60000 })
    const hoy = con(u, { a: 'manager', b: 'cajero', c: 'salonero' }), c = congelar(u.turno, u.entradas, hoy, tabla({ ...DE_ENTONCES, barback: 3 }))
    expect(c.lineas[2].rol).toBe('barback')   // hoy Barback vale los 3 de C, pero ese día A era Barback y entró con 4
    const r = repartirEdicion(c, cambiar(cambiar(abrir(c), 'a', { confirmado: 'barback' }), 'b', { confirmado: 'barman' }), { ...pozos(u.turno), barraCRC: 8000 }, 500, hoy)
    expect([r.falta, despues(r)]).toEqual([null, { a: 24000, b: 29000, c: 15000 }])
  })
  it('cruzados y además cambió el valor de Barman: a los dos se les ofrece su puesto real', () => {
    const hoy = con(t, { x: 'barman', z: 'cocina' }), c = congelar(t.turno, t.entradas, hoy, tabla({ ...DE_ENTONCES, barman: 6 }))
    const r = repartirEdicion(c, abrir(c), conBarra, 500, hoy)
    const de = Object.fromEntries(r.porConfirmar.map(p => [p.employeeId, p.opciones]))
    expect(de.x).toContain('cocina'); expect(de.z).toContain('barman')
  })
  it('decide con qué puntos entra alguien nuevo: también pregunta, aunque haya dos que pudieron darlos', () => {
    // Runner valía 5 y hoy vale 9; Cocina vale hoy 5. ¿E y F eran runners (nuevo runner: 5) o cocina (nuevo runner: 9)?
    const u = cerrar([{ id: 'ana', rol: 'salonero', h: 8 }, { id: 'e', rol: 'runner', h: 8 }, { id: 'f', rol: 'runner', h: 8 }], { ef: 60000 }, { salonero: 10, runner: 5 })
    const c = congelar(u.turno, u.entradas, u.rolHoy, tabla({ salonero: 10, runner: 9, cocina: 5 }))
    const f = [...abrir(c), nueva('ivo', 'runner', 8)]
    const r = repartirEdicion(c, f, pozos(u.turno), 500, u.rolHoy)
    // Con el valor de Runner en duda, tampoco se da por hecho que Ana (10) no fuera la runner.
    expect(r.porConfirmar.filter(p => !p.elegido).map(p => p.employeeId)).toEqual(['ana', 'e', 'f'])
    const dichos = (rol: UserRole) => repartirEdicion(c, cambiar(cambiar(cambiar(f, 'ana', { confirmado: 'salonero' }), 'e', { confirmado: rol }), 'f', { confirmado: rol }), pozos(u.turno), 500, u.rolHoy)
    const pts = (rol: UserRole) => dichos(rol).draft.find(d => d.employeeId === 'ivo')!.pts_rol
    expect([pts('runner'), pts('cocina')]).toEqual([5, 9])
    expect([dichos('runner').falta, dichos('cocina').falta]).toEqual([null, null])
    // Con uno solo dicho runner ya alcanza. Lo contestado sigue a la vista, para poder corregirlo.
    const uno = repartirEdicion(c, cambiar(f, 'e', { confirmado: 'runner' }), pozos(u.turno), 500, u.rolHoy)
    expect(uno.falta).toBeNull()
    expect(uno.porConfirmar.map(p => [p.employeeId, p.elegido])).toEqual([['e', 'runner'], ['ivo', 'runner']])
    // Dos puestos que no pueden ser a la vez: Ana entró con 10 y E con 5.
    const mal = repartirEdicion(c, cambiar(cambiar(f, 'ana', { confirmado: 'runner' }), 'e', { confirmado: 'runner' }), pozos(u.turno), 500, u.rolHoy)
    expect(mal.falta).toMatch(/^Los puestos que marcaste no pueden ser \(ana y e\)/)
  })
})

describe('agregar a alguien o cambiar la cobertura', () => {
  const t = cerrar([{ id: 'ana', rol: 'salonero', h: 8 }, { id: 'eli', rol: 'runner', h: 8 }], { ef: 60000 }, { salonero: 10, runner: 5 })
  const HOY_VALE: Puntos = { salonero: 7, runner: 9, cocina: 5 }
  const c = congelar(t.turno, t.entradas, t.rolHoy, tabla(HOY_VALE))
  it('entra con los puntos de ese puesto en ese turno, sin aviso', () => {
    const r = repartirEdicion(c, [...abrir(c), nueva('ivo', 'salonero', 4)], pozos(t.turno), 500, t.rolHoy)
    expect(r.draft.find(d => d.employeeId === 'ivo')!.pts_rol).toBe(10)
    expect(r.avisos).toEqual([])
    expect(r.cambios.find(x => x.employeeId === 'ivo')).toMatchObject({ antes: null, despues: 15000, tocada: true })
  })
  it('nadie lo tenía: los de hoy, con aviso', () => {
    const k = congelar(t.turno, t.entradas, t.rolHoy, tabla({ salonero: 10, runner: 5, cocina: 4 }))
    const r = repartirEdicion(k, [...abrir(k), nueva('ivo', 'cocina', 8)], pozos(t.turno), 500, t.rolHoy)
    expect(r.falta).toBeNull()
    expect(r.draft.find(d => d.employeeId === 'ivo')!.pts_rol).toBe(4)
    expect(r.avisos).toEqual(['ivo: no quedó guardado que alguien estuviera como Cocina en ese turno: entra con los puntos de hoy (4 por hora).'])
  })
  it('sin marcar no avisa ni aparece en el antes y después', () => {
    const r = repartirEdicion(c, [...abrir(c), { ...nueva('ivo', 'cocina', 8), active: false }], pozos(t.turno), 500, t.rolHoy)
    expect(r.avisos).toEqual([]); expect(r.cambios).toHaveLength(2)
  })
  it('Eli pasa a cubrir salón: los 10 de ese turno, no los 7 de hoy; y al deshacerlo vuelve a sus 5', () => {
    const pts = (f: FilaEdicion[]) => repartirEdicion(c, f, pozos(t.turno), 500, t.rolHoy).draft.find(d => d.employeeId === 'eli')!.pts_rol
    const cubre = cambiar(abrir(c), 'eli', { coveredRole: 'salonero' })
    expect(pts(cubre)).toBe(10)
    expect(pts(cambiar(cubre, 'eli', { coveredRole: '' }))).toBe(5)
  })
  it('una cobertura guardada sirve de referencia para ese puesto', () => {
    const s = cerrar([{ id: 'ana', rol: 'salonero', h: 8 }, { id: 'eli', rol: 'runner', h: 8, cubre: 'barback' }], { ef: 1000, barra: 100 }, { salonero: 10, barback: 4 })
    const k = congelar(s.turno, s.entradas, s.rolHoy, tabla({ barback: 8 }))
    const r = repartirEdicion(k, [...abrir(k), nueva('ivo', 'barback', 8)], pozos(s.turno), 500, s.rolHoy)
    expect(r.draft.find(d => d.employeeId === 'ivo')!.pts_rol).toBe(4)
    expect(r).toMatchObject({ avisos: [], falta: null })
  })
})

describe('lo que no se puede reproducir no se edita', () => {
  const t = cerrar(COMPLETO, { ef: 40000, barra: 8000 })
  const bloqueo = (turno: Partial<TurnoCerrado>, entradas = t.entradas) => congelar({ ...t.turno, ...turno }, entradas, t.rolHoy, tabla(DE_ENTONCES))
  it('la carga inicial (antes del 19-may) queda en solo lectura aunque la cuenta diera', () => {
    expect(bloqueo({ fecha: '2026-05-18' })).toMatchObject({ bloqueo: 'anterior', reproduce: false })
    expect(bloqueo({ fecha: '2026-05-19' }).bloqueo).toBeNull()
  })
  it('lo pagado difiere en ₡1 de una sola persona', () => {
    expect(bloqueo({}, t.entradas.map((e, i) => i === 0 ? { ...e, payout_crc: e.payout_crc! + 1 } : e))).toMatchObject({ bloqueo: 'no_reproduce', reproduce: false })
    const [, s] = TURNOS[1]   // sin barra: la diferencia no se puede leer como «estaba en barra»
    expect(congelar(s.turno, s.entradas.map((e, i) => i === 0 ? { ...e, payout_crc: e.payout_crc! + 1 } : e), s.rolHoy, tabla(DE_ENTONCES)).bloqueo).toBe('no_reproduce')
  })
  it('falta un pago, los puntos o el pozo', () => {
    expect(bloqueo({}, t.entradas.map((e, i) => i ? e : { ...e, payout_crc: null })).bloqueo).toBe('sin_dato')
    expect(bloqueo({}, t.entradas.map((e, i) => i ? e : { ...e, points: null })).bloqueo).toBe('sin_dato')
    expect(bloqueo({ pool_total_crc: null }).bloqueo).toBe('sin_dato')
    expect(bloqueo({}, []).bloqueo).toBe('sin_dato')
  })
  it('pozo sin repartir porque nadie tenía puntos: pagado 0 no es «reproduce»', () => {
    const z = cerrar([{ id: 'ana', rol: 'salonero', h: 8 }, { id: 'beto', rol: 'salonero', h: 6 }], { ef: 30000 }, { salonero: 0 })
    expect(z.entradas.map(e => e.payout_crc)).toEqual([0, 0])
    expect(congelar(z.turno, z.entradas, z.rolHoy, tabla(DE_ENTONCES))).toMatchObject({ bloqueo: 'sin_puntos', reproduce: false })
    // Solo barra, sin pozo general: se pagó por horas y sí se reproduce.
    const b = cerrar([{ id: 'caro', rol: 'barman', h: 8 }], { barra: 5000 }, { barman: 0 })
    expect(congelar(b.turno, b.entradas, b.rolHoy, tabla(DE_ENTONCES)).bloqueo).toBeNull()
  })
  it('las partes no suman el pozo guardado: se sabe el puesto, pero la base no aceptaría el cambio', () => {
    expect(bloqueo({ pool_efectivo_crc: 35000 })).toMatchObject({ bloqueo: 'pozo', reproduce: true })
  })
})

describe('lo que se manda tiene que ser lo que se reparte', () => {
  const t = cerrar([{ id: 's', rol: 'salonero', h: 8, crc: 4000 }, { id: 'z', rol: 'barman', h: 8 }, { id: 'x', rol: 'cocina', h: 8 }], { ef: 60000, barra: 8000 })
  const c = congelar(t.turno, t.entradas, t.rolHoy, tabla(DE_ENTONCES))
  const falta = (f: FilaEdicion[], p: PozosEdicion = pozos(t.turno), k = c) => repartirEdicion(k, f, p, 500, t.rolHoy).falta
  it.each<[string, Partial<FilaEdicion>]>([['colones', { propina_crc: 9000 }], ['dólares', { propina_usd: 18 }]])('propina propia de alguien de barra, en %s: no guarda y dice de quién', (_, monto) => {
    const f = falta(cambiar(abrir(c), 'z', monto))
    expect(f).toMatch(/^No se puede guardar: lo cargado suma ₡81.000 y se reparte ₡72.000\./)
    expect(f).toContain('z (Barman) tiene propina propia')
  })
  it('un solo colón también frena; pasado a la barra, o de otro puesto, guarda', () => {
    expect(falta(cambiar(abrir(c), 'z', { propina_crc: 1 }))).toMatch(/^No se puede guardar/)
    expect(falta(abrir(c), { ...pozos(t.turno), barraElecCRC: 9000 })).toBeNull()
    expect(falta(cambiar(abrir(c), 's', { propina_crc: 13000 }))).toBeNull()
    expect(falta(abrir(c))).toBeNull()
  })
  it('no depende de quién la tenga: barra cargada sin nadie de barra tampoco guarda', () => {
    expect(falta(cambiar(abrir(c), 'z', { active: false }))).toMatch(/^No se puede guardar: .*Revisá los montos/)
  })
})

describe('el puesto del turno que guarda la base (mig 325)', () => {
  const t = cerrar([{ id: 'ana', rol: 'salonero', h: 8, crc: 10000 }, { id: 'beto', rol: 'barman', h: 8 }, { id: 'fer', rol: 'cocina', h: 8 }], { ef: 40000 })
  const guardadas = t.entradas.map((e, i) => ({ ...e, rol_cierre: ['salonero', 'barman', 'cocina'][i], pts_rol_cierre: [10, 5, 5][i] }))
  const cruzados = con(t, { ana: 'barman', beto: 'cocina', fer: 'barman' })
  const conBarra = { ...pozos(t.turno), barraCRC: 8000 }
  const corregir = (entradas: EntradaCerrada[], f: (x: FilaEdicion[]) => FilaEdicion[] = x => x, pz: PozosEdicion = conBarra) => {
    const c = congelar(t.turno, entradas, cruzados, tabla(DE_ENTONCES))
    return repartirEdicion(c, f(abrir(c)), pz, 500, cruzados)
  }
  const dichos = (r: ReturnType<typeof repartirEdicion>) => [...r.puestos].filter(([, d]) => d.elegido).map(([id]) => id)
  it('manda sobre el de hoy, no se pregunta y no hay nada que confirmar', () => {
    const c = congelar(t.turno, guardadas, cruzados, tabla({ salonero: 7, barman: 1, cocina: 2 }))   // también cambiaron los puntos
    expect(c.lineas.map(l => [l.rol, l.origen, l.pts_rol, l.alternativas.length])).toEqual([['salonero', 'guardado', 10, 1], ['barman', 'guardado', 5, 1], ['cocina', 'guardado', 5, 1]])
    const r = corregir(guardadas)
    expect(r).toMatchObject({ falta: null, porConfirmar: [] }); expect(dichos(r)).toEqual([])
    expect(r.cambios.find(x => x.employeeId === 'beto')).toMatchObject({ antes: 12500, despues: 20500 })
  })
  it('sin guardar se pregunta; solo lo que dijo la persona va como confirmado', () => {
    expect(corregir(t.entradas).porConfirmar.map(p => p.employeeId).sort()).toEqual(['beto', 'fer'])
    const uno = corregir(t.entradas, x => cambiar(x, 'beto', { confirmado: 'barman' }))
    expect(dichos(uno)).toEqual(['beto']); expect(uno.falta).toContain('fer')
    expect(dichos(corregir(guardadas, x => cambiar(x, 'beto', { confirmado: 'cocina' })))).toEqual([])
  })
  it('de salón a barra con propina propia: se corrige, con su propina en el pozo', () => {
    const r = corregir(guardadas, x => cambiar(x, 'fer', { hours: 4 }), pozos(t.turno))
    expect(r.falta).toBeNull(); expect(r.totals.totalPool).toBe(50000)
  })
})

describe('qué puesto se muestra', () => {
  const t = cerrar(COMPLETO, { ef: 40000, barra: 8000 })
  it('el que cubrió, el único que vale esos puntos, o los posibles', () => {
    const hoy = con(t, { ana: 'cocina', dani: 'salonero', eli: 'salonero' })
    const l = Object.fromEntries(congelar(t.turno, t.entradas, hoy, tabla(DE_ENTONCES)).lineas.map(x => [x.entrada.employee_id, textoPuesto(x)]))
    expect(l).toMatchObject({ ana: 'Salonero', dani: 'Barback', eli: 'Runner, Cajero o Encargado', gabi: 'Barman', hugo: 'Cajero', caro: 'Barman', fer: 'Cocina' })
  })
  it('si no se sabe si cambió la persona o el valor del puesto, nombra los dos', () => {
    const s = cerrar([{ id: 'ana', rol: 'salonero', h: 8 }, { id: 'eli', rol: 'runner', h: 8 }], { ef: 60000 }, { salonero: 10, runner: 5 })
    const c = congelar(s.turno, s.entradas, s.rolHoy, tabla({ salonero: 7, runner: 9, cocina: 5 }))
    expect(c.lineas.map(textoPuesto)).toEqual(['Salonero', 'Runner o Cocina'])
  })
})
