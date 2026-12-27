// ── Un turno de propinas CERRADO se corrige con los puntos y puestos con que se cerró (PURO, fuera de sagrados) ──
//
// Antes «✏ Editar» volvía a repartir a TODOS con el puesto de la persona y los puntos del puesto DE HOY: si a alguien le
// cambiaron el puesto, corregir las horas de otra persona le cambiaba su propina.
//
// La base no guarda el puesto del turno, pero sí lo suficiente para deducirlo:
//   · puntos por hora = `points / hours_worked` de cada fila;
//   · cobró pozo de barra quien recibió más que sus puntos × la tasa (tasa = (pozo guardado − barra) / Σ puntos);
//   · el puesto lo decide puestoDelTurno.ts, el único lugar que lo hace.
// Antes de dejar editar se reparte con eso (`calcTurno`, el sagrado) y se compara con lo pagado: si no da igual al
// colón, el turno no se edita. No se inventa nada.
//
// Si no se sabe el puesto de alguien y la corrección hace que importe, se pide confirmarlo antes de guardar.

import { BAR_ROLES, calcTurno, formatCRC, ROL_LABELS, type DraftLine, type PoolTotals } from '../../shared/utils/tipCalculations'
import type { UserRole } from '../../shared/types/database'
import { decidirPuestos, esBarra, nombrarPuestos, puestosPosibles, type DatoPuesto, type PersonaEnTurno, type PuestoDecidido, type PuestoPorConfirmar, type PuntosRol } from './puestoDelTurno'
export type { PuestoPorConfirmar } from './puestoDelTurno'

/** Primer turno cargado con la app. Los anteriores son la carga inicial: ahí `points` no son puntos. */
export const PRIMER_TURNO_APP = '2026-05-19'

export interface EntradaCerrada {
  employee_id:    string
  hours_worked:   number
  tip_amount_crc: number
  tip_amount_usd: number
  points:         number | null
  payout_crc:     number | null
  covered_role?:  string | null
}
export interface TurnoCerrado {
  /** AAAA-MM-DD. Sin fecha no se sabe si es de la carga inicial: se decide solo por lo guardado. */
  fecha?:                      string | null
  pool_efectivo_crc:           number
  pool_efectivo_usd:           number
  pool_barra_crc:              number
  pool_barra_electronico_crc?: number | null
  exchange_rate:               number
  pool_total_crc?:             number | null
}

/** De dónde sale el puesto. `varios`: hay más de uno posible. `hoy`: no se puede deducir y no hay nada que contradiga el de hoy. */
export type OrigenPuesto = 'cubrio' | 'puntos' | 'varios' | 'hoy' | 'ninguno'

export interface LineaCongelada {
  entrada:    EntradaCerrada
  /** Puntos por hora con que se cerró. */
  pts_rol:    number
  /** Puesto con que entra al reparto. Si hay más de uno posible es una sugerencia, no un dato: el de hoy si vale esos puntos; si no, uno que sí los vale. */
  rol:        UserRole
  origen:     OrigenPuesto
  /** Los más probables, para la etiqueta: el de hoy y los que hoy valen esos puntos. */
  posibles:   UserRole[]
  /** Todos los que pudo tener según ese turno (puestoDelTurno.ts). Más de uno = no se sabe cuál fue. */
  alternativas: UserRole[]
}
export type Bloqueo = 'anterior' | 'sin_dato' | 'sin_puntos' | 'no_reproduce' | 'pozo'
export interface RepartoCongelado {
  lineas:     LineaCongelada[]
  /** true = repartir con esto da exactamente lo pagado, persona por persona. */
  reproduce:  boolean
  /** Por qué no se puede corregir desde la app (null = se puede). */
  bloqueo:    Bloqueo | null
  puntosHoy:  PuntosRol
}

export const TEXTO_BLOQUEO: Record<Bloqueo, string> = {
  anterior:     'Este turno es anterior a la app y no se puede volver a repartir. Queda solo para consultar.',
  sin_dato:     'A este turno le falta guardado lo que se pagó, y no se puede volver a repartir. Queda solo para consultar.',
  sin_puntos:   'Este turno se cerró sin puntos: su pozo no se le repartió a nadie, y con lo guardado no se sabe cómo repartirlo. Queda solo para consultar. Si hay que corregirlo, avisá al dueño.',
  no_reproduce: 'Con los puntos guardados de este turno no da lo que se pagó. Corregirlo desde acá le cambiaría la propina a todos, así que queda solo para consultar. Si hay que corregirlo, avisá al dueño.',
  pozo:         'El pozo guardado de este turno no es la suma de su efectivo, sus propinas y su barra, y la base no aceptaría el cambio. Queda solo para consultar. Si hay que corregirlo, avisá al dueño.',
}

const num = (v: unknown) => Number(v) || 0
const hay = (v: unknown) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))
const barraDe = (t: Pick<TurnoCerrado, 'pool_barra_crc' | 'pool_barra_electronico_crc'>) => num(t.pool_barra_crc) + num(t.pool_barra_electronico_crc)
/** `points` se guarda con 4 decimales: más allá es ruido de la división. */
const redondeo4 = (n: number) => Math.round(n * 10000) / 10000

/**
 * Con qué puesto se muestra y se comprueba el turno, de los posibles: el de hoy si vale esos puntos; si no, uno que los valga.
 * Es para leer: si decide plata, manda puestoDelTurno.ts. `mismoValor`: puestos que otra persona tuvo con el valor de hoy.
 */
function sugerirPuesto(d: DatoPuesto, alternativas: UserRole[], puntosHoy: PuntosRol, mismoValor: ReadonlySet<UserRole>): Omit<LineaCongelada, 'entrada' | 'pts_rol'> {
  if (d.cubrio) return { rol: d.cubrio, origen: 'cubrio', posibles: [], alternativas }
  const valen = (r: UserRole) => puntosHoy.some(p => p.role === r && Number(p.points) === d.pts)
  const posibles = alternativas.filter(r => valen(r) || (r === d.hoy && !mismoValor.has(r)))
  if (d.hoy && posibles.includes(d.hoy) && valen(d.hoy)) return { rol: d.hoy, origen: 'puntos', posibles: [], alternativas }
  if (posibles.length === 1) return { rol: posibles[0], origen: valen(posibles[0]) ? 'puntos' : 'hoy', posibles: [], alternativas }
  if (posibles.length > 1) return { rol: posibles.find(valen) ?? posibles[0], origen: 'varios', posibles, alternativas }
  if (d.enBarra) return { rol: 'barman', origen: 'varios', posibles: [...BAR_ROLES], alternativas }
  return { rol: alternativas[0], origen: 'ninguno', posibles: [], alternativas }
}

/**
 * Lo que se sabe de cómo se repartió un turno cerrado.
 * @param rolHoy puesto actual de cada persona que esta vista puede leer: solo desempata, nunca manda sobre lo pagado.
 */
export function congelar(turno: TurnoCerrado, entradas: readonly EntradaCerrada[], rolHoy: ReadonlyMap<string, UserRole>, puntosHoy: PuntosRol): RepartoCongelado {
  const nada = (bloqueo: Bloqueo): RepartoCongelado => ({ lineas: [], reproduce: false, bloqueo, puntosHoy })
  if (turno.fecha && turno.fecha < PRIMER_TURNO_APP) return nada('anterior')
  if (!entradas.length || !hay(turno.pool_total_crc) || entradas.some(e => !hay(e.points) || !hay(e.payout_crc) || !(num(e.hours_worked) > 0))) return nada('sin_dato')

  const tc = num(turno.exchange_rate), barra = barraDe(turno), pozo = Number(turno.pool_total_crc)
  const totalPuntos = entradas.reduce((s, e) => s + Number(e.points), 0)
  // Pozo para repartir y nadie con puntos: pagado 0 = repartido 0, pero eso no es reproducir. Al agregar a uno, se lo llevaría entero.
  if (pozo - barra > 0 && !(totalPuntos > 0)) return nada('sin_puntos')
  const tasa = totalPuntos > 0 ? (pozo - barra) / totalPuntos : 0
  const porHora = entradas.map(e => redondeo4(Number(e.points) / Number(e.hours_worked)))
  const datos = entradas.map((e, i): DatoPuesto => ({
    pts: porHora[i], cubrio: (e.covered_role || null) as UserRole | null, hoy: rolHoy.get(e.employee_id),
    // Con pozo de barra, lo dice lo pagado. Sin él, solo se sabe que quien tenía propina propia no estaba en barra.
    enBarra: barra > 0 ? Number(e.payout_crc) - Number(e.points) * tasa > 0.5 + 1e-6
      : num(e.tip_amount_crc) > 0 || num(e.tip_amount_usd) > 0 ? false : null,
  }))
  const posibles = puestosPosibles(datos, puntosHoy)
  const mismoValor = new Set(datos.flatMap(d => {
    const r = d.cubrio ?? d.hoy
    return r && puntosHoy.some(p => p.role === r && Number(p.points) === d.pts) ? [r] : []
  }))
  const lineas = entradas.map((entrada, i): LineaCongelada => ({ entrada, pts_rol: porHora[i], ...sugerirPuesto(datos[i], posibles[i], puntosHoy, mismoValor) }))

  // La prueba: el reparto de siempre, con lo deducido, tiene que dar lo pagado. El pozo es el guardado: si sus partes no
  // lo suman, la diferencia entra como efectivo solo para esta cuenta.
  const draft = lineas.map(l => lineaDraft(l, l.entrada.employee_id))
  const partes = calcTurno(draft, num(turno.pool_efectivo_crc), num(turno.pool_efectivo_usd), barra, tc)
  const falta = pozo - partes.totals.totalPool
  const { updatedLines } = Math.abs(falta) > 1
    ? calcTurno(draft, num(turno.pool_efectivo_crc) + falta, num(turno.pool_efectivo_usd), barra, tc) : partes
  const reproduce = updatedLines.every((l, i) => Math.round(l.take_home) === Number(entradas[i].payout_crc))
  return { lineas, reproduce, bloqueo: !reproduce ? 'no_reproduce' : Math.abs(falta) > 1 ? 'pozo' : null, puntosHoy }
}

const lineaDraft = (l: LineaCongelada, nombre: string): DraftLine => ({
  employeeId: l.entrada.employee_id, employeeName: nombre, role: l.rol, active: true, hours: Number(l.entrada.hours_worked),
  propina_crc: num(l.entrada.tip_amount_crc), propina_usd: num(l.entrada.tip_amount_usd), pts_rol: l.pts_rol, pts_val: 0, take_home: 0,
})

/** Etiqueta del puesto de ese turno. */
export function textoPuesto(l: Pick<LineaCongelada, 'rol' | 'origen' | 'posibles'>): string {
  if (l.origen === 'varios') return nombrarPuestos(l.posibles)
  return l.origen === 'ninguno' ? 'Puesto sin guardar' : ROL_LABELS[l.rol]
}

// ── Edición ──

export interface FilaEdicion {
  employeeId:   string
  employeeName: string
  coveredRole:  UserRole | ''
  active:       boolean
  hours:        number | ''
  propina_crc:  number | ''
  propina_usd:  number | ''
  /** Puesto que confirmó quien corrige, cuando había más de uno posible. */
  confirmado?:  UserRole | null
}
export interface PozosEdicion { efectivoCRC: number | ''; efectivoUSD: number | ''; barraCRC: number | ''; barraElecCRC: number | '' }
/** Lo pagado antes y después. `null` = no estaba, o ya no está. */
export interface CambioPersona { employeeId: string; nombre: string; antes: number | null; despues: number | null; tocada: boolean }
export interface RepartoEdicion {
  draft:        DraftLine[]
  totals:       PoolTotals
  updatedLines: DraftLine[]
  cambios:      CambioPersona[]
  /** Con qué puntos entró quien no los tenía en ese turno. */
  avisos:       string[]
  porConfirmar: PuestoPorConfirmar[]
  /** Con qué puesto entró cada fila. */
  puestos:      ReadonlyMap<string, PuestoDecidido>
  /** Qué hay que resolver antes de guardar. */
  falta:        string | null
}

const mismaFila = (f: FilaEdicion, e: EntradaCerrada) => f.active && Number(f.hours) === Number(e.hours_worked)
  && (f.coveredRole || null) === (e.covered_role || null)
  && num(f.propina_crc) === num(e.tip_amount_crc) && num(f.propina_usd) === num(e.tip_amount_usd)

/** Una fila del formulario, como la mira puestoDelTurno.ts. */
export function personaDe(c: RepartoCongelado, f: FilaEdicion, tc: number, rolHoy: ReadonlyMap<string, UserRole>): PersonaEnTurno {
  const l = c.lineas.find(x => x.entrada.employee_id === f.employeeId)
  return { id: f.employeeId, nombre: f.employeeName, activa: f.active, horas: num(f.hours), propina: num(f.propina_crc) + num(f.propina_usd) * tc,
    cubre: f.coveredRole || null, dicho: f.confirmado ?? null, hoy: rolHoy.get(f.employeeId) ?? null,
    linea: l ? { pts: l.pts_rol, cubrio: (l.entrada.covered_role || null) as UserRole | null, rol: l.rol, alternativas: l.alternativas } : null }
}

/** El reparto de lo que hay en el formulario, con los puntos y puestos del turno. */
export function repartirEdicion(c: RepartoCongelado, filas: readonly FilaEdicion[], pozos: PozosEdicion, tc: number, rolHoy: ReadonlyMap<string, UserRole>): RepartoEdicion {
  const deTurno = new Map(c.lineas.map(l => [l.entrada.employee_id, l]))
  const orden = new Map(c.lineas.map((l, i) => [l.entrada.employee_id, i]))
  // Mismo orden que la comprobación: la misma cuenta, con los mismos decimales.
  const ordenadas = [...filas].sort((a, b) => (orden.get(a.employeeId) ?? Infinity) - (orden.get(b.employeeId) ?? Infinity) || 0)
  const barra = num(pozos.barraCRC) + num(pozos.barraElecCRC)
  const { de: puestos, porConfirmar, falta: faltaPuesto } = decidirPuestos(ordenadas.map(f => personaDe(c, f, tc, rolHoy)), barra, c.puntosHoy)
  const avisos: string[] = []
  const draft = ordenadas.map((f): DraftLine => {
    const { rol, pts, puntosDeHoy, pendiente } = puestos.get(f.employeeId)!
    if (f.active && puntosDeHoy && !pendiente) avisos.push(`${f.employeeName}: no quedó guardado que alguien estuviera como ${ROL_LABELS[rol]} en ese turno: entra con los puntos de hoy (${pts} por hora).`)
    return { employeeId: f.employeeId, employeeName: f.employeeName, role: rol, active: f.active, hours: f.hours,
      propina_crc: f.propina_crc, propina_usd: f.propina_usd, pts_rol: pts, pts_val: 0, take_home: 0 }
  })
  const { totals, updatedLines } = calcTurno(draft, num(pozos.efectivoCRC), num(pozos.efectivoUSD), barra, tc)

  const despues = new Map(updatedLines.filter(l => l.active).map(l => [l.employeeId, Math.round(l.take_home)]))
  const cambios = ordenadas.filter(f => f.active || deTurno.has(f.employeeId)).map((f): CambioPersona => {
    const e = deTurno.get(f.employeeId)?.entrada
    return { employeeId: f.employeeId, nombre: f.employeeName, antes: e ? Number(e.payout_crc) : null, despues: despues.get(f.employeeId) ?? null,
      tocada: !e || !mismaFila(f, e) }
  })
  const falta = faltaPuesto ?? noSeReparteTodo(pozos, tc, updatedLines) ?? rechazoDeLaBase(filas, draft, pozos, tc, rolHoy, totals.totalPool)
  return { draft, totals, updatedLines, cambios, avisos, porConfirmar, puestos, falta }
}

/**
 * El freno general, con lo que se manda y no con cómo se cargó: el efectivo, la barra y lo electrónico de cada persona tienen
 * que ser lo que se reparte. Si sobra algo, Caja lo pagaría y no le tocaría a nadie. Sin redondear: no hay resto que perdonar.
 */
function noSeReparteTodo(pozos: PozosEdicion, tc: number, lineas: readonly DraftLine[]): string | null {
  const activas = lineas.filter(l => l.active)
  const propina = (l: DraftLine) => num(l.propina_crc) + num(l.propina_usd) * tc
  const cargado = num(pozos.efectivoCRC) + num(pozos.efectivoUSD) * tc + num(pozos.barraCRC) + num(pozos.barraElecCRC) + activas.reduce((s, l) => s + propina(l), 0)
  const repartido = activas.reduce((s, l) => s + l.take_home, 0)
  if (Math.abs(cargado - repartido) < 0.01) return null
  const enBarra = activas.filter(l => esBarra(l.role) && propina(l) !== 0).map(l => `${l.employeeName} (${ROL_LABELS[l.role]})`)
  const porque = enBarra.length ? ` ${enBarra.join(' y ')} tiene propina propia, y la de barra va en «Barra electrónico ₡», no en la persona: pasala ahí y borrá la suya.` : ' Revisá los montos, las horas y los puestos.'
  return `No se puede guardar: lo cargado suma ${formatCRC(cargado)} y se reparte ${formatCRC(repartido)}. La diferencia no la cobraría nadie.${porque}`
}

/**
 * La base (mig 318) vuelve a sumar el pozo con el puesto DE HOY: si alguien pasó de salón a barra (o al revés) y ese día
 * tenía propina propia, rechaza el cambio. No guarda mal, pero su mensaje no explica por qué. Acá se dice antes.
 */
function rechazoDeLaBase(filas: readonly FilaEdicion[], draft: readonly DraftLine[], pozos: PozosEdicion, tc: number, rolHoy: ReadonlyMap<string, UserRole>, total: number): string | null {
  const rolReparto = new Map(draft.map(d => [d.employeeId, d.role]))
  const propina = (f: FilaEdicion) => num(f.propina_crc) + num(f.propina_usd) * tc
  const paraLaBase = (f: FilaEdicion) => f.coveredRole || rolHoy.get(f.employeeId) || rolReparto.get(f.employeeId)!
  const activas = filas.filter(f => f.active)
  const suma = num(pozos.efectivoCRC) + num(pozos.efectivoUSD) * tc + num(pozos.barraCRC) + num(pozos.barraElecCRC)
    + activas.reduce((s, f) => s + (esBarra(paraLaBase(f)) ? 0 : propina(f)), 0)
  if (!(Math.abs(suma - total) > 1)) return null
  const quien = activas.filter(f => propina(f) > 0 && esBarra(paraLaBase(f)) !== esBarra(rolReparto.get(f.employeeId)))
    .map(f => `${f.employeeName} (hoy ${ROL_LABELS[paraLaBase(f)]}, ese día en ${esBarra(rolReparto.get(f.employeeId)) ? 'barra' : 'salón'})`)
  return `Por ahora este turno no se puede guardar: ${quien.join(' y ')} cambió de puesto y ese día tenía propina propia. La base todavía suma el pozo con el puesto de hoy y no aceptaría el cambio. Lo pagado sigue como está. Avisá al dueño.`
}
