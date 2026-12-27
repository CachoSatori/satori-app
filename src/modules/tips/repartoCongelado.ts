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
// Límite (hasta que el puesto quede guardado en la fila): si dos puestos valen lo mismo no se sabe cuál fue, aunque uno sea
// el de hoy. Con lo guardado el reparto da igual, pero una corrección puede hacer que importe: cargar barra en un turno que
// no tenía le paga solo a quien estaba en barra. Por eso cada corrección se prueba con los otros puestos posibles, y si a
// alguien le cambia la plata se pide confirmar el puesto antes de guardar.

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
  /** Puesto con que entra al reparto. Si hay más de uno posible es una sugerencia, no un dato: el de hoy si vale esos puntos; si no, uno que sí los vale. */
  rol:        UserRole
  origen:     OrigenPuesto
  /** Los posibles, si no se sabe cuál fue. */
  posibles:   UserRole[]
  /** Todos los puestos que calzan con lo guardado, el de hoy incluido. Más de uno = no se sabe cuál fue. */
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
const esBarra = (r: string | null | undefined) => BAR_ROLES.includes(r as UserRole)
const barraDe = (t: Pick<TurnoCerrado, 'pool_barra_crc' | 'pool_barra_electronico_crc'>) => num(t.pool_barra_crc) + num(t.pool_barra_electronico_crc)
/** `points` se guarda con 4 decimales: más allá es ruido de la división. */
const redondeo4 = (n: number) => Math.round(n * 10000) / 10000

/** `mismoValor`: en ese turno otra persona con el puesto que esta tiene hoy entró con los puntos de hoy: ese puesto no cambió de valor. */
function deducirPuesto(e: EntradaCerrada, pts: number, enBarra: boolean | null, hoy: UserRole | undefined, mismoValor: boolean, puntosHoy: PuntosRol): Omit<LineaCongelada, 'entrada' | 'pts_rol'> {
  if (e.covered_role) return { rol: e.covered_role as UserRole, origen: 'cubrio', posibles: [], alternativas: [e.covered_role as UserRole] }
  const cabe = (r: UserRole) => enBarra === null || esBarra(r) === enBarra
  const valen = (r: UserRole) => puntosHoy.some(p => p.role === r && Number(p.points) === pts)
  // Los puntos no son los de su puesto de hoy: o le cambiaron el puesto a la persona, o los puntos al puesto. Lo segundo se
  // descarta solo si ese turno lo desmiente; si no, el de hoy sigue siendo uno de los posibles.
  const posibles = ROL_ORDER.filter(r => cabe(r) && (valen(r) || (r === hoy && !mismoValor)))
  if (hoy && valen(hoy) && cabe(hoy)) return { rol: hoy, origen: 'puntos', posibles: [], alternativas: posibles }
  if (posibles.length === 1) return { rol: posibles[0], origen: valen(posibles[0]) ? 'puntos' : 'hoy', posibles: [], alternativas: posibles }
  if (posibles.length > 1) return { rol: posibles.find(valen) ?? posibles[0], origen: 'varios', posibles, alternativas: posibles }
  if (enBarra) return { rol: 'barman', origen: 'varios', posibles: [...BAR_ROLES], alternativas: [...BAR_ROLES] }
  return { rol: 'salonero', origen: 'ninguno', posibles: [], alternativas: ROL_ORDER.filter(cabe) }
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

/** Puntos por hora de un puesto en ese turno; primero, de quien se sabe que lo tuvo. Si nadie lo tenía, los de hoy. */
export function puntosDelPuesto(c: RepartoCongelado, rol: UserRole, roles?: ReadonlyMap<string, UserRole>): { pts: number; deHoy: boolean } {
  const con = c.lineas.filter(l => (roles?.get(l.entrada.employee_id) ?? l.rol) === rol)
  const l = con.find(x => x.origen === 'cubrio') ?? con.find(x => x.alternativas.length === 1) ?? con[0]
  const deHoy = Number(c.puntosHoy.find(p => p.role === rol)?.points ?? 0)
  // De una persona en duda sale el mismo número que hoy: se avisa igual, porque no consta que alguien tuviera ese puesto.
  return l ? { pts: l.pts_rol, deHoy: l.origen === 'varios' && l.pts_rol === deHoy } : { pts: deHoy, deHoy: true }
}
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
  /** Puesto que confirmó quien corrige, cuando había más de uno posible. */
  confirmado?:  UserRole | null
}
export interface PozosEdicion { efectivoCRC: number | ''; efectivoUSD: number | ''; barraCRC: number | ''; barraElecCRC: number | '' }
/** Lo pagado antes y después. `null` = no estaba, o ya no está. */
export interface CambioPersona { employeeId: string; nombre: string; antes: number | null; despues: number | null; tocada: boolean }
/** Alguien cuyo puesto de ese turno no se sabe y, con esta corrección, cambia la plata. */
export interface PuestoPorConfirmar { employeeId: string; nombre: string; /** Primero, el sugerido. */ opciones: UserRole[]; hoy: UserRole | null; elegido: UserRole | null }
export interface RepartoEdicion {
  draft:        DraftLine[]
  totals:       PoolTotals
  updatedLines: DraftLine[]
  cambios:      CambioPersona[]
  /** Con qué puntos entró quien no los tenía en ese turno. */
  avisos:       string[]
  porConfirmar: PuestoPorConfirmar[]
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
  const filaDe = new Map(filas.map(f => [f.employeeId, f]))
  const nombre = (id: string) => filaDe.get(id)?.employeeName ?? '—'

  const calcular = (roles: ReadonlyMap<string, UserRole>) => {
    const avisos: string[] = []
    const draft = ordenadas.map((f): DraftLine => {
      const l = deTurno.get(f.employeeId)
      const sigue = !!l && (l.entrada.covered_role || '') === f.coveredRole
      const rol = sigue ? roles.get(f.employeeId)! : (f.coveredRole || f.role)
      let pts_rol = l?.pts_rol ?? 0
      if (!sigue) {
        const p = puntosDelPuesto(c, rol, roles)
        pts_rol = p.pts
        if (f.active && p.deHoy) avisos.push(`${f.employeeName}: no quedó guardado que alguien estuviera como ${ROL_LABELS[rol]} en ese turno: entra con los puntos de hoy (${p.pts} por hora).`)
      }
      return { employeeId: f.employeeId, employeeName: f.employeeName, role: rol, active: f.active, hours: f.hours,
        propina_crc: f.propina_crc, propina_usd: f.propina_usd, pts_rol, pts_val: 0, take_home: 0 }
    })
    return { avisos, draft, ...calcTurno(draft, num(pozos.efectivoCRC), num(pozos.efectivoUSD), barra, tc) }
  }
  const plata = (r: ReturnType<typeof calcular>) => JSON.stringify([Math.round(r.totals.totalPool), r.updatedLines.map(l => l.active ? Math.round(l.take_home) : null)])

  // Con el puesto confirmado o, si falta, el sugerido.
  const roles = new Map(c.lineas.map(l => {
    const dicho = filaDe.get(l.entrada.employee_id)?.confirmado
    return [l.entrada.employee_id, dicho && l.alternativas.includes(dicho) ? dicho : l.rol] as const
  }))
  const base = calcular(roles)
  const { draft, totals, updatedLines, avisos } = base
  const porConfirmar = importaElPuesto(c, roles, r => plata(calcular(r)) !== plata(base)).map((l): PuestoPorConfirmar => {
    const id = l.entrada.employee_id, hoy = rolHoy.get(id) ?? null, dicho = filaDe.get(id)?.confirmado
    return { employeeId: id, nombre: nombre(id), opciones: [...l.alternativas].sort((a, b) => Number(b === l.rol) - Number(a === l.rol)),
      hoy, elegido: dicho && l.alternativas.includes(dicho) ? dicho : null }
  })

  const despues = new Map(updatedLines.filter(l => l.active).map(l => [l.employeeId, Math.round(l.take_home)]))
  const cambios = ordenadas.filter(f => f.active || deTurno.has(f.employeeId)).map((f): CambioPersona => {
    const e = deTurno.get(f.employeeId)?.entrada
    return { employeeId: f.employeeId, nombre: f.employeeName, antes: e ? Number(e.payout_crc) : null, despues: despues.get(f.employeeId) ?? null,
      tocada: !e || !mismaFila(f, e) }
  })
  const sinConfirmar = porConfirmar.filter(p => !p.elegido).map(p => p.nombre)
  const falta = sinConfirmar.length
    ? `Falta confirmar el puesto de ${sinConfirmar.join(', ').replace(/, ([^,]*)$/, ' y $1')}: no quedó guardado, y con este cambio decide cuánto le toca a cada persona.`
    : rechazoDeLaBase(filas, draft, pozos, tc, rolHoy, totals.totalPool)
  return { draft, totals, updatedLines, cambios, avisos, porConfirmar, falta }
}

/**
 * De quiénes importa el puesto que no se sabe: se prueba cada uno con sus otros puestos posibles y se mira si a alguien le
 * cambia la plata. Después, los que quedan, en grupo: si dos personas pueden haber dado los puntos de un puesto, mover a una sola no lo muestra.
 */
function importaElPuesto(c: RepartoCongelado, roles: ReadonlyMap<string, UserRole>, cambia: (r: ReadonlyMap<string, UserRole>) => boolean): LineaCongelada[] {
  const dudosas = c.lineas.filter(l => l.alternativas.length > 1)
  const id = (l: LineaCongelada) => l.entrada.employee_id
  const importan = new Set(dudosas.filter(l => l.alternativas.some(r => r !== roles.get(id(l)) && cambia(new Map(roles).set(id(l), r)))))
  const resto = dudosas.filter(l => !importan.has(l))
  for (const rol of new Set(resto.flatMap(l => l.alternativas))) {
    const pueden = resto.filter(l => l.alternativas.includes(rol))
    const con = new Map(roles), sin = new Map(roles)
    for (const l of pueden) {
      con.set(id(l), rol)
      if (roles.get(id(l)) === rol) sin.set(id(l), l.alternativas.find(r => r !== rol)!)
    }
    if (cambia(con) || cambia(sin)) pueden.forEach(l => importan.add(l))
  }
  return dudosas.filter(l => importan.has(l))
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
