// ─────────────────────────────────────────────────────────────────────────────────────────
//  Propinas por empleado de la quincena, para el contador (pedido del dueño, 16-dic-2026) — PURO.
//
//  Montos = LO QUE LA APP REPARTIÓ: el `payout_crc` guardado en cada `tip_entries` al cerrar o editar el
//  turno, redondeado a colones enteros, igual que Propinas → Quincenal / Historial (src/modules/tips/
//  repartoPagado.ts, decisión del dueño 20-nov). No se recalcula nada: ni `tipCalculations` (sagrado) ni
//  `calcHistory`. Una entrada sin payout guardado suma 0 y se cuenta en `sinDato` (como «sin dato guardado»
//  de la pantalla). El reparto es en colones: lo cobrado en dólares ya entra al pozo convertido al tipo de
//  cambio del turno, así que no hay columna USD.
//
//  Turnos: solo los CERRADOS del local con `session_date` dentro de la quincena (fecha del turno, hora CR,
//  como la pantalla). Empleados dados de baja: salen con lo que cobraron y la marca «baja».
// ─────────────────────────────────────────────────────────────────────────────────────────

export interface SesionP {
  id: string
  session_date: string
  pool_total_crc: number | string | null
}
export interface EntradaP {
  session_id: string
  employee_id: string
  payout_crc: number | string | null
  hours_worked: number | string | null
  covered_role: string | null
}
export interface EmpleadoP {
  id: string
  full_name: string
  role: string
  is_active: boolean | null
}

/** Copia de ROLE_LABELS (src/shared/constants.ts); la paridad la cuida propinas.test.ts. */
export const ETIQUETA_ROL: Record<string, string> = {
  owner: 'Propietario', contador: 'Contador', manager: 'Encargado', cajero: 'Cajero', salonero: 'Salonero',
  barman: 'Barman', barback: 'Barback', runner: 'Runner', cocina: 'Cocina', proveedor: 'Bandeja proveedores',
}
export const etiquetaRol = (r: string) => ETIQUETA_ROL[r] ?? r
export const SIN_FICHA = '(sin ficha en la app)'
/** Mensaje de la lectura cuando el local no tiene una única fila en `locations` (proceso.ts lo rotula). */
export const ERROR_LOCAL = 'local sin coincidencia en locations'

export interface FilaPropina {
  nombre: string
  /** Hoy dado de baja (inactivo) en la app. */
  baja: boolean
  turnos: number
  dias: number
  horas: number
  /** Colones por rol efectivo del turno (covered_role ?? rol del empleado), en el orden de `Propinas.roles`. */
  porRol: Record<string, number>
  total: number
}

export interface Propinas {
  filas: FilaPropina[]
  /** Roles efectivos con propina, en orden de columna. */
  roles: string[]
  /** Turnos cerrados de la quincena. */
  turnos: number
  /** Σ de lo repartido (= Σ de la columna Total). */
  pagado: number
  /** Σ del pozo guardado de los turnos (`pool_total_crc`). */
  pozo: number
  /** Turnos sin pozo guardado (no suman a `pozo`). */
  pozoSinDato: number
  /** Entradas sin payout guardado (suman 0). */
  sinDato: number
}

const n = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
const ORDEN_ROLES = ['salonero', 'runner', 'barman', 'barback', 'cocina', 'cajero', 'manager']

export function armarPropinas(
  sesiones: readonly SesionP[], entradas: readonly EntradaP[], empleados: readonly EmpleadoP[],
  rango: { desde: string; hasta: string },
): Propinas {
  const enRango = sesiones.filter(s => s.session_date >= rango.desde && s.session_date <= rango.hasta)
  const fecha = new Map(enRango.map(s => [s.id, s.session_date]))
  const emp = new Map(empleados.map(e => [e.id, e]))
  const acc = new Map<string, FilaPropina & { _dias: Set<string>; _turnos: Set<string>; _id: string; _puesto: string }>()
  const roles = new Set<string>()
  let pagado = 0, sinDato = 0

  for (const e of entradas) {
    const f = fecha.get(e.session_id)
    if (f === undefined) continue
    const ficha = emp.get(e.employee_id)
    const rol = e.covered_role || ficha?.role || 'sin rol'
    const pago = n(e.payout_crc)
    const monto = pago === null ? 0 : Math.round(pago)
    if (pago === null) sinDato++
    let fila = acc.get(e.employee_id)
    if (!fila) {
      fila = { nombre: ficha?.full_name?.trim() || SIN_FICHA, baja: ficha ? ficha.is_active === false : false,
        turnos: 0, dias: 0, horas: 0, porRol: {}, total: 0, _dias: new Set(), _turnos: new Set(),
        _id: e.employee_id, _puesto: ficha?.role ?? '' }
      acc.set(e.employee_id, fila)
    }
    fila._turnos.add(e.session_id)
    fila._dias.add(f)
    fila.horas += n(e.hours_worked) ?? 0
    fila.porRol[rol] = (fila.porRol[rol] ?? 0) + monto
    fila.total += monto
    roles.add(rol)
    pagado += monto
  }

  distinguirHomonimos([...acc.values()])
  const filas: FilaPropina[] = [...acc.values()].map(f => ({ nombre: f.nombre, baja: f.baja, turnos: f._turnos.size,
    dias: f._dias.size, horas: Math.round(f.horas * 100) / 100, porRol: f.porRol, total: f.total }))
    .sort((a, b) => b.total - a.total || a.nombre.localeCompare(b.nombre, 'es'))
  const rolesOrden = [...roles].sort((a, b) => {
    const ia = ORDEN_ROLES.indexOf(a), ib = ORDEN_ROLES.indexOf(b)
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b)
  })
  let pozo = 0, pozoSinDato = 0
  for (const s of enRango) { const p = n(s.pool_total_crc); if (p === null) pozoSinDato++; else pozo += Math.round(p) }
  return { filas, roles: rolesOrden, turnos: enRango.length, pagado, pozo, pozoSinDato, sinDato }
}

/**
 * Dos personas con el mismo nombre no salen iguales: solo cuando chocan se agrega el puesto («Ana (Salonero)») y,
 * si aún chocan, el final del id («Ana (Salonero · a1b2)»). Nada sensible (ni cédula ni contacto).
 */
export function distinguirHomonimos(filas: Array<{ nombre: string; _id: string; _puesto: string }>): void {
  const chocan = (xs: typeof filas) => {
    const c = new Map<string, number>()
    for (const f of xs) c.set(f.nombre, (c.get(f.nombre) ?? 0) + 1)
    return xs.filter(f => (c.get(f.nombre) ?? 0) > 1)
  }
  const base = new Map(filas.map(f => [f, f.nombre]))
  const puesto = (f: { _puesto: string }) => (f._puesto ? etiquetaRol(f._puesto) : '')
  const primera = chocan(filas)
  for (const f of primera) f.nombre = puesto(f) ? `${base.get(f)} (${puesto(f)})` : `${base.get(f)} (${f._id.slice(-4)})`
  for (const f of chocan(primera)) f.nombre = `${base.get(f)} (${puesto(f) ? `${puesto(f)} · ` : ''}${f._id.slice(-4)})`
}

/** «santa-teresa» ↔ «Satori Santa Teresa»: el slug del nombre es el local o termina en «-<local>». */
export function localDeNombre(locales: ReadonlyArray<{ id: string; name: string }>, local: string): string | null {
  const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const hits = locales.filter(l => { const s = slug(l.name); return s === local || s.endsWith(`-${local}`) })
  return hits.length === 1 ? hits[0].id : null
}
