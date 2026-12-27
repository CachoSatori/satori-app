// Búsqueda al azar: turnos y correcciones ficticios, comparando TODAS las elecciones posibles de puesto. Si aparece un camino
// nuevo donde el puesto de hoy decide callado, cae acá sin que nadie tenga que imaginarlo.
// Más corridas: AZAR=200000 AZAR_SEMILLA=7 npx vitest run src/modules/tips/puestoDelTurno.azar.test.ts
import { describe, expect, it } from 'vitest'
import type { UserRole } from '../../shared/types/database'
import { BAR_ROLES, calcTurno, NO_PROPINA_ROLES, ROL_ORDER, type DraftLine } from '../../shared/utils/tipCalculations'
import { congelar, repartirEdicion, type EntradaCerrada, type FilaEdicion, type RepartoCongelado, type TurnoCerrado } from './repartoCongelado'

const CASOS = Number(process.env.AZAR ?? 700), SEMILLA = Number(process.env.AZAR_SEMILLA ?? 691)
const TC = 500
type Tabla = Record<string, number>
interface Verdad { id: string; propio: UserRole; hoy: UserRole; cubre: UserRole | null }

function azar(semilla: number) {
  let a = semilla >>> 0
  const n = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const de = <T,>(xs: readonly T[]) => xs[Math.floor(n() * xs.length)]
  return { si: (p: number) => n() < p, de }
}
const REAL: Tabla = { salonero: 10, barman: 5, barback: 4, runner: 3, cocina: 5, cajero: 3, manager: 3 }

/** Reparte como lo haría la app sabiendo la verdad. */
const repartir = (ls: ReadonlyArray<{ id: string; rol: UserRole; pts: number; h: number; crc: number }>, ef: number, barra: number) =>
  calcTurno(ls.map((l): DraftLine => ({ employeeId: l.id, employeeName: l.id, role: l.rol, active: true, hours: l.h, propina_crc: l.crc, propina_usd: '', pts_rol: l.pts, pts_val: 0, take_home: 0 })), ef, 0, barra, TC)

interface Caso { c: RepartoCongelado; filas: FilaEdicion[]; ef: number; barra: number; rolHoy: Map<string, UserRole>; verdad: Map<string, Verdad>; entonces: Tabla; hoy: Tabla; barraAntes: number }

function inventar(r: ReturnType<typeof azar>, cambianPuntos: boolean, guardado = false): Caso | null {
  const entonces: Tabla = r.si(0.5) ? { ...REAL } : Object.fromEntries(ROL_ORDER.map(x => [x, r.de([2, 3, 4, 5])]))
  const hoy = { ...entonces }
  if (cambianPuntos) for (let k = r.de([1, 1, 2]); k--;) hoy[r.de(ROL_ORDER)] = r.de([1, 2, 3, 4, 5, 6])
  const persona = (id: string, cubre: boolean): Verdad => {
    const propio = r.de(ROL_ORDER)
    return { id, propio, hoy: r.si(0.5) ? propio : r.de(ROL_ORDER), cubre: cubre && r.si(0.3) ? r.de(ROL_ORDER.filter(x => x !== propio)) : null }
  }
  const gente = ['a', 'b', 'c', 'd'].slice(0, r.de([2, 3, 3, 4])).map(id => persona(id, true))
  const enBarra = gente.some(p => BAR_ROLES.includes(p.cubre ?? p.propio))
  const ef = r.de([72000, 80000, 43210]), barraAntes = enBarra && r.si(0.35) ? 8000 : 0
  const antes = gente.map(p => { const rol = p.cubre ?? p.propio
    return { id: p.id, rol, pts: entonces[rol], h: r.de([4, 6, 8]), crc: !NO_PROPINA_ROLES.includes(rol) && r.si(0.3) ? 9000 : 0 } })
  const { totals, updatedLines } = repartir(antes, ef, barraAntes)
  const entradas = antes.map((l, i): EntradaCerrada => ({ employee_id: l.id, hours_worked: l.h, tip_amount_crc: l.crc, tip_amount_usd: 0, covered_role: gente[i].cubre,
    points: Math.round(updatedLines[i].pts_val * 1e4) / 1e4, payout_crc: Math.round(updatedLines[i].take_home),
    ...(guardado ? { rol_cierre: l.rol, pts_rol_cierre: l.pts } : {}) }))
  const turno: TurnoCerrado = { fecha: '2026-11-10', pool_efectivo_crc: ef, pool_efectivo_usd: 0, pool_barra_crc: barraAntes, exchange_rate: TC, pool_total_crc: totals.totalPool }
  const nuevos = ['m', 'n'].slice(0, r.de([0, 0, 1, 2])).map(id => persona(id, false))
  const todos = [...gente, ...nuevos], rolHoy = new Map(todos.map(p => [p.id, p.hoy]))
  const c = congelar(turno, entradas, rolHoy, ROL_ORDER.map(role => ({ role, points: hoy[role] })))
  if (c.bloqueo) return null

  let filas = entradas.map((e): FilaEdicion => ({ employeeId: e.employee_id, employeeName: e.employee_id, coveredRole: (e.covered_role ?? '') as UserRole | '', active: true,
    hours: e.hours_worked, propina_crc: e.tip_amount_crc || '', propina_usd: '' }))
  let barra = barraAntes
  for (let k = r.de([0, 1, 1, 2, 3]); k--;) {
    const id = r.de(gente).id, p = gente.find(x => x.id === id)!, f = filas.find(x => x.employeeId === id)!
    const cambio: Partial<FilaEdicion> = {}
    switch (r.de(['barra', 'barra', 'horas', 'sacar', 'propia', 'cubre', 'cubre'])) {
      case 'barra': barra = r.de([0, 8000, 5000]); break
      case 'horas': cambio.hours = r.de([3, 5, 7]); break
      case 'sacar': cambio.active = false; break
      case 'cubre': cambio.coveredRole = f.coveredRole ? '' : r.de(ROL_ORDER.filter(x => x !== p.propio)); break
      case 'propia': cambio.propina_crc = 7000; break
    }
    filas = filas.map(x => x.employeeId === id ? { ...x, ...cambio } : x)
  }
  // Barra y cocina no cargan propina propia: la pantalla borra esos cuadros. La mitad de las veces se deja, como si no lo hiciera.
  if (r.si(0.5)) filas = filas.map(f => NO_PROPINA_ROLES.includes((f.coveredRole || gente.find(p => p.id === f.employeeId)!.propio) as UserRole) ? { ...f, propina_crc: '' } : f)
  filas = [...filas, ...nuevos.map((p): FilaEdicion => ({ employeeId: p.id, employeeName: p.id, coveredRole: '', active: true, hours: r.de([4, 8]), propina_crc: r.si(0.2) ? 7000 : '', propina_usd: '' }))]
  return { c, filas, ef, barra, rolHoy, verdad: new Map(todos.map(p => [p.id, p])), entonces, hoy, barraAntes }
}

/** La plata y los puntos de cada uno (es lo que se guarda) si los puestos fueran esos. `delTurno`: el que tuvo cada persona del turno. */
function plata(k: Caso, delTurno: ReadonlyMap<string, UserRole>, propio: ReadonlyMap<string, UserRole>, vale: (r: UserRole) => number): string {
  const ls = k.filas.filter(f => f.active).map(f => {
    const l = k.c.lineas.find(x => x.entrada.employee_id === f.employeeId)
    const sigue = !!l && (l.entrada.covered_role ?? '') === f.coveredRole
    const rol = sigue ? delTurno.get(f.employeeId)! : f.coveredRole || propio.get(f.employeeId)!
    return { id: f.employeeId, rol, pts: sigue ? l.pts_rol : vale(rol), h: Number(f.hours), crc: Number(f.propina_crc) || 0 }
  })
  const { totals, updatedLines } = repartir(ls, k.ef, k.barra)
  return JSON.stringify([Math.round(totals.totalPool), updatedLines.map(l => [l.employeeId, Math.round(l.take_home), l.pts_val])])
}

/** Todas las elecciones posibles, a lo bruto, que respetan lo ya contestado. Devuelve los repartos distintos. */
function todas(k: Caso, dicho: ReadonlyMap<string, UserRole>): Set<string> {
  const sinPuesto = k.filas.filter(f => f.active && !f.coveredRole && k.c.lineas.find(l => l.entrada.employee_id === f.employeeId)?.entrada.covered_role !== null)
  const salidas = new Set<string>(), vistos = new Set<string>()
  const lineas = k.c.lineas.map(l => ({ id: l.entrada.employee_id, pts: l.pts_rol, puede: l.entrada.covered_role ? l.alternativas : [dicho.get(l.entrada.employee_id) ?? null].flatMap(d => d ? [d] : l.alternativas) }))
  const propios = (i: number, delTurno: Map<string, UserRole>, valor: Map<UserRole, number>, propio: Map<string, UserRole>) => {
    if (i === sinPuesto.length) { salidas.add(plata(k, delTurno, propio, r => valor.get(r) ?? k.hoy[r])); return }
    const id = sinPuesto[i].employeeId, d = dicho.get(id)
    for (const r of d ? [d] : ROL_ORDER) propios(i + 1, delTurno, valor, new Map(propio).set(id, r))
  }
  const mundos = (i: number, delTurno: Map<string, UserRole>, valor: Map<UserRole, number>) => {
    if (i === lineas.length) {
      // `calcTurno` solo mira si el puesto es de barra: dos mundos con los mismos lados y los mismos valores pagan igual.
      const clave = JSON.stringify([[...delTurno.values()].map(r => BAR_ROLES.includes(r)), ROL_ORDER.map(r => valor.get(r))])
      if (!vistos.has(clave)) { vistos.add(clave); propios(0, delTurno, valor, new Map()) }
      return
    }
    for (const r of lineas[i].puede) if ((valor.get(r) ?? lineas[i].pts) === lineas[i].pts) mundos(i + 1, new Map(delTurno).set(lineas[i].id, r), new Map(valor).set(r, lineas[i].pts))
  }
  mundos(0, new Map(), new Map())
  return salidas
}

/** Corrige contestando la verdad, de a una pregunta, y mira en cada paso. Devuelve qué salió mal, o null. */
function probar(k: Caso): { mal: string | null; preguntas: number } {
  const dicho = new Map<string, UserRole>()
  for (let preguntas = 0; ; preguntas++) {
    const filas = k.filas.map(f => ({ ...f, confirmado: dicho.get(f.employeeId) ?? null }))
    const r = repartirEdicion(k.c, filas, { efectivoCRC: k.ef, efectivoUSD: '', barraCRC: k.barra, barraElecCRC: '' }, TC, k.rolHoy)
    if (preguntas > k.filas.length) return { mal: 'no termina de preguntar', preguntas }
    const pendientes = r.porConfirmar.filter(p => !p.elegido)
    const frena = /^(Falta confirmar|Los puestos que|No se puede guardar: en ese turno)/.test(r.falta ?? '')
    const posibles = todas(k, dicho)
    if (!pendientes.length) {
      if (frena) return { mal: `frena sin preguntar: ${r.falta}`, preguntas }
      if (posibles.size !== 1) return { mal: 'calló: hay elecciones que cambian la plata', preguntas }
      // Lo que se manda (efectivo, barra y lo propio de cada persona) contra lo que cobran: si no da, tiene que frenar; si da, no.
      const activas = r.updatedLines.filter(l => l.active)
      const manda = k.ef + k.barra + activas.reduce((s, l) => s + (Number(l.propina_crc) || 0), 0), cobran = activas.reduce((s, l) => s + Math.round(l.take_home), 0)
      const descuadra = Math.abs(manda - cobran) > activas.length, freno = /lo cargado suma/.test(r.falta ?? '')
      if (descuadra !== freno) return { mal: descuadra ? 'deja guardar plata que nadie cobra' : 'frena un reparto que cuadra', preguntas }
      const da = JSON.stringify([Math.round(r.totals.totalPool), r.updatedLines.filter(l => l.active).map(l => [l.employeeId, Math.round(l.take_home), l.pts_val])])
      if (!posibles.has(da)) return { mal: 'reparte de una forma que ninguna elección da', preguntas }
      const delTurno = new Map(k.c.lineas.map(l => { const v = k.verdad.get(l.entrada.employee_id)!; return [v.id, v.cubre ?? v.propio] as const }))
      const bien = plata(k, delTurno, new Map([...k.verdad].map(([id, v]) => [id, v.propio])), x => ([...delTurno.values()].includes(x) ? k.entonces[x] : k.hoy[x]))
      return { mal: da === bien ? null : 'paga distinto que con los puestos verdaderos', preguntas }
    }
    if (!frena) return { mal: 'pregunta y deja guardar', preguntas }
    if (posibles.size === 1) return { mal: 'pregunta de más: ninguna elección cambia nada', preguntas }
    const p = pendientes[0], v = k.verdad.get(p.employeeId)!
    if (!p.opciones.includes(v.propio)) return { mal: 'no ofrece el puesto verdadero', preguntas }
    dicho.set(v.id, v.propio)
  }
}

/** ¿El turno deja ver el puesto verdadero de todos? No, si cambiaron los puntos y nada de ese turno lo muestra. */
const verdadALaVista = (k: Caso) => k.c.lineas.every(l => { const v = k.verdad.get(l.entrada.employee_id)!; return l.alternativas.includes(v.cubre ?? v.propio) })

describe('ninguna elección de puesto cambia la plata sin que se pregunte', () => {
  // Con el puesto y los puntos que la base guarda al cerrar (mig 325) no queda ese límite: `sinRastro` tiene que ser 0.
  it.each([['los puntos de los puestos no cambiaron', false, false], ['cambiaron los puntos de uno o dos puestos', true, false],
    ['no cambiaron, con el puesto guardado al cerrar', false, true], ['cambiaron, con el puesto guardado al cerrar', true, true]] as const)('%s', (_, cambian, guardado) => {
    const r = azar(SEMILLA + Number(cambian)), males: Record<string, number> = {}
    let corridos = 0, conPregunta = 0, sinRastro = 0, primero: unknown = null
    while (corridos < CASOS) {
      const k = inventar(r, cambian, guardado)
      if (!k) continue
      corridos++
      const { mal, preguntas } = probar(k)
      if (preguntas) conPregunta++
      if (!mal) continue
      // El único límite declarado: cambiaron los puntos y nada de ese turno lo muestra.
      if (cambian && /verdadero/.test(mal) && !verdadALaVista(k)) { sinRastro++; continue }
      males[mal] = (males[mal] ?? 0) + 1
      primero ??= { mal, lineas: k.c.lineas, filas: k.filas, barra: k.barra, verdad: [...k.verdad.values()], entonces: k.entonces, hoy: k.hoy }
    }
    if (process.env.AZAR) process.stderr.write(`${JSON.stringify({ corridos, conPregunta, sinRastro, males })}\n`)
    expect(males, JSON.stringify(primero)).toEqual({})
    expect(conPregunta).toBeGreaterThan(CASOS / 10)
    if (!cambian || guardado) expect(sinRastro).toBe(0)
  }, 60_000 + CASOS * 40)
})
