// ── Un turno de propinas CERRADO se corrige con los puntos y puestos con que se cerró (PURO, fuera de sagrados) ──
//
// Antes «✏ Editar» volvía a repartir a TODOS con el puesto de la persona y los puntos del puesto DE HOY: si a alguien le
// cambiaron el puesto, corregir las horas de otra persona le cambiaba su propina.
//
// La base no guarda el puesto del turno, pero sí lo suficiente para deducirlo:
//   · puntos por hora = `points / hours_worked` de cada fila;
//   · cobró pozo de barra quien recibió más que sus puntos × la tasa (tasa = (pozo guardado − barra) / Σ puntos);
//   · el puesto = el que cubrió; si no, el que tiene esos puntos por hora y ese lado (barra o sala).
// Antes de dejar editar se reparte con eso (`calcTurno`, el sagrado) y se compara con lo pagado: si no da igual al
// colón, el turno no se edita. No se inventa nada.
//
// Límite (hasta que el puesto quede guardado en la fila): si dos puestos valen lo mismo no se sabe cuál fue. Eso solo
// afecta la etiqueta (se muestran los posibles), nunca la plata.

import { BAR_ROLES, calcTurno, ROL_LABELS, ROL_ORDER, type DraftLine, type PoolTotals } from '../../shared/utils/tipCalculations'
import type { UserRole } from '../../shared/types/database'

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
export type PuntosRol = ReadonlyArray<{ role: UserRole; points: number }>

/** De dónde sale el puesto. `varios`: hay más de uno posible. `hoy`: no se puede deducir y no hay nada que contradiga el de hoy. */
export type OrigenPuesto = 'cubrio' | 'puntos' | 'varios' | 'hoy' | 'ninguno'

export interface LineaCongelada {
  entrada:    EntradaCerrada
  /** Puntos por hora con que se cerró. */
  pts_rol:    number
  /** Puesto con que entra al reparto (con `varios`, el primero de los posibles: todos dan la misma plata). */
  rol:        UserRole
  origen:     OrigenPuesto
  /** Los posibles, si no se sabe cuál fue. */
  posibles:   UserRole[]
  /** false = no hubo barra ese turno y no se sabe si esta persona estaba en barra. */
  barraClara: boolean
}
export type Bloqueo = 'anterior' | 'sin_dato' | 'no_reproduce' | 'pozo'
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
  no_reproduce: 'Con los puntos guardados de este turno no da lo que se pagó. Corregirlo desde acá le cambiaría la propina a todos, así que queda solo para consultar. Si hay que corregirlo, avisá al dueño.',
  pozo:         'El pozo guardado de este turno no es la suma de su efectivo, sus propinas y su barra, y la base no aceptaría el cambio. Queda solo para consultar. Si hay que corregirlo, avisá al dueño.',
}

const num = (v: unknown) => Number(v) || 0
const hay = (v: unknown) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))
const esBarra = (r: string | null | undefined) => BAR_ROLES.includes(r as UserRole)
const barraDe = (t: Pick<TurnoCerrado, 'pool_barra_crc' | 'pool_barra_electronico_crc'>) => num(t.pool_barra_crc) + num(t.pool_barra_electronico_crc)
/** `points` se guarda con 4 decimales: más allá es ruido de la división. */
const redondeo4 = (n: number) => Math.round(n * 10000) / 10000

/** `mismoValor`: en ese turno otra persona con el puesto que esta tiene hoy entró con los puntos de hoy: ese puesto no cambió de valor. */
function deducirPuesto(e: EntradaCerrada, pts: number, enBarra: boolean | null, hoy: UserRole | undefined, mismoValor: boolean, puntosHoy: PuntosRol): Omit<LineaCongelada, 'entrada' | 'pts_rol'> {
  if (e.covered_role) return { rol: e.covered_role as UserRole, origen: 'cubrio', posibles: [], barraClara: true }
  const cabe = (r: UserRole) => enBarra === null || esBarra(r) === enBarra
  const valen = (r: UserRole) => puntosHoy.some(p => p.role === r && Number(p.points) === pts)
  // Los puntos no son los de su puesto de hoy: o le cambiaron el puesto a la persona, o los puntos al puesto. Lo segundo se
  // descarta solo si ese turno lo desmiente; si no, el de hoy sigue siendo uno de los posibles.
  const posibles = ROL_ORDER.filter(r => cabe(r) && (valen(r) || (r === hoy && !mismoValor)))
  if (hoy && valen(hoy) && cabe(hoy)) return { rol: hoy, origen: 'puntos', posibles: [], barraClara: true }
  if (posibles.length === 1) return { rol: posibles[0], origen: valen(posibles[0]) ? 'puntos' : 'hoy', posibles: [], barraClara: true }
  if (posibles.length > 1) {
    return { rol: posibles[0], origen: 'varios', posibles, barraClara: enBarra !== null || new Set(posibles.map(esBarra)).size === 1 }
  }
  if (enBarra) return { rol: 'barman', origen: 'varios', posibles: [...BAR_ROLES], barraClara: true }
  return { rol: 'salonero', origen: 'ninguno', // cualquiera de salón: la plata es la misma
    posibles: [], barraClara: enBarra !== null }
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
  const tasa = totalPuntos > 0 ? (pozo - barra) / totalPuntos : 0
  const porHora = entradas.map(e => redondeo4(Number(e.points) / Number(e.hours_worked)))
  const mismoValor = new Set(entradas.flatMap((e, i) => {
    const r = (e.covered_role || rolHoy.get(e.employee_id)) as UserRole | undefined
    return r && puntosHoy.some(p => p.role === r && Number(p.points) === porHora[i]) ? [r] : []
  }))
  const lineas = entradas.map((entrada, i): LineaCongelada => {
    const pts_rol = porHora[i], hoy = rolHoy.get(entrada.employee_id)
    // Con pozo de barra, lo dice lo pagado. Sin él, solo se sabe que quien tenía propina propia no estaba en barra.
    const enBarra = barra > 0 ? Number(entrada.payout_crc) - Number(entrada.points) * tasa > 0.5 + 1e-6
      : num(entrada.tip_amount_crc) > 0 || num(entrada.tip_amount_usd) > 0 ? false : null
    return { entrada, pts_rol, ...deducirPuesto(entrada, pts_rol, enBarra, hoy, !!hoy && mismoValor.has(hoy), puntosHoy) }
  })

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
  if (l.origen === 'varios') return l.posibles.map(r => ROL_LABELS[r]).join(', ').replace(/, ([^,]*)$/, ' o $1')
  return l.origen === 'ninguno' ? 'Puesto sin guardar' : ROL_LABELS[l.rol]
}

/** Puntos por hora de un puesto en ese turno. Si nadie lo tenía (o no se sabe), los de hoy. */
export function puntosDelPuesto(c: RepartoCongelado, rol: UserRole): { pts: number; deHoy: boolean } {
  for (const origen of ['cubrio', 'puntos', 'hoy'] as const) {
    const l = c.lineas.find(x => x.origen === origen && x.rol === rol)
    if (l) return { pts: l.pts_rol, deHoy: false }
  }
  return { pts: Number(c.puntosHoy.find(p => p.role === rol)?.points ?? 0), deHoy: true }
}

// ── Edición ──

export interface FilaEdicion {
  employeeId:   string
  employeeName: string
  /** Puesto propio: el de ese turno si trabajó en él; si no, el de hoy. */
  role:         UserRole
  coveredRole:  UserRole | ''
  active:       boolean
  hours:        number | ''
  propina_crc:  number | ''
  propina_usd:  number | ''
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
  /** Qué hay que resolver antes de guardar. */
  falta:        string | null
}

const mismaFila = (f: FilaEdicion, e: EntradaCerrada) => f.active && Number(f.hours) === Number(e.hours_worked)
  && (f.coveredRole || null) === (e.covered_role || null)
  && num(f.propina_crc) === num(e.tip_amount_crc) && num(f.propina_usd) === num(e.tip_amount_usd)

/** El reparto de lo que hay en el formulario, con los puntos y puestos del turno. */
export function repartirEdicion(c: RepartoCongelado, filas: readonly FilaEdicion[], pozos: PozosEdicion, tc: number, rolHoy: ReadonlyMap<string, UserRole>): RepartoEdicion {
  const deTurno = new Map(c.lineas.map(l => [l.entrada.employee_id, l]))
  const orden = new Map(c.lineas.map((l, i) => [l.entrada.employee_id, i]))
  // Mismo orden que la comprobación: la misma cuenta, con los mismos decimales.
  const ordenadas = [...filas].sort((a, b) => (orden.get(a.employeeId) ?? Infinity) - (orden.get(b.employeeId) ?? Infinity) || 0)
  const barra = num(pozos.barraCRC) + num(pozos.barraElecCRC)
  const avisos: string[] = [], sinPuesto: string[] = []
  const draft = ordenadas.map((f): DraftLine => {
    const l = deTurno.get(f.employeeId)
    const sigue = !!l && (l.entrada.covered_role || '') === f.coveredRole
    const rol = sigue ? l.rol : (f.coveredRole || f.role)
    let pts_rol = l?.pts_rol ?? 0
    if (!sigue) {
      const p = puntosDelPuesto(c, rol)
      pts_rol = p.pts
      if (f.active && p.deHoy) avisos.push(`${f.employeeName}: no quedó guardado que alguien estuviera como ${ROL_LABELS[rol]} en ese turno: entra con los puntos de hoy (${p.pts} por hora).`)
    }
    if (f.active && sigue && !l.barraClara && barra > 0) sinPuesto.push(f.employeeName)
    return { employeeId: f.employeeId, employeeName: f.employeeName, role: rol, active: f.active, hours: f.hours,
      propina_crc: f.propina_crc, propina_usd: f.propina_usd, pts_rol, pts_val: 0, take_home: 0 }
  })
  const { totals, updatedLines } = calcTurno(draft, num(pozos.efectivoCRC), num(pozos.efectivoUSD), barra, tc)

  const despues = new Map(updatedLines.filter(l => l.active).map(l => [l.employeeId, Math.round(l.take_home)]))
  const cambios = ordenadas.filter(f => f.active || deTurno.has(f.employeeId)).map((f): CambioPersona => {
    const e = deTurno.get(f.employeeId)?.entrada
    return { employeeId: f.employeeId, nombre: f.employeeName, antes: e ? Number(e.payout_crc) : null, despues: despues.get(f.employeeId) ?? null,
      tocada: !e || !mismaFila(f, e) }
  })
  const falta = sinPuesto.length
    ? `Ese turno no tenía propina de barra y no quedó guardado si ${sinPuesto.join(' y ')} estaba en barra. Elegí su puesto en «Cubrió como».`
    : rechazoDeLaBase(filas, draft, pozos, tc, rolHoy, totals.totalPool)
  return { draft, totals, updatedLines, cambios, avisos, falta }
}

/**
 * La base (mig 318) vuelve a sumar el pozo con el puesto DE HOY: si alguien pasó de salón a barra (o al revés) y ese día
 * tenía propina propia, rechaza el cambio. No guarda mal, pero su mensaje no explica por qué. Acá se dice antes.
 */
function rechazoDeLaBase(filas: readonly FilaEdicion[], draft: readonly DraftLine[], pozos: PozosEdicion, tc: number, rolHoy: ReadonlyMap<string, UserRole>, total: number): string | null {
  const rolReparto = new Map(draft.map(d => [d.employeeId, d.role]))
  const propina = (f: FilaEdicion) => num(f.propina_crc) + num(f.propina_usd) * tc
  const paraLaBase = (f: FilaEdicion) => f.coveredRole || rolHoy.get(f.employeeId) || f.role
  const activas = filas.filter(f => f.active)
  const suma = num(pozos.efectivoCRC) + num(pozos.efectivoUSD) * tc + num(pozos.barraCRC) + num(pozos.barraElecCRC)
    + activas.reduce((s, f) => s + (esBarra(paraLaBase(f)) ? 0 : propina(f)), 0)
  if (!(Math.abs(suma - total) > 1)) return null
  const quien = activas.filter(f => propina(f) > 0 && esBarra(paraLaBase(f)) !== esBarra(rolReparto.get(f.employeeId)))
    .map(f => `${f.employeeName} (hoy ${ROL_LABELS[paraLaBase(f)]}, ese día en ${esBarra(rolReparto.get(f.employeeId)) ? 'barra' : 'salón'})`)
  return `Por ahora este turno no se puede guardar: ${quien.join(' y ')} cambió de puesto y ese día tenía propina propia. La base todavía suma el pozo con el puesto de hoy y no aceptaría el cambio. Lo pagado sigue como está. Avisá al dueño.`
}
