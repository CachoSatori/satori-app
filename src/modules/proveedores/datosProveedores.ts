// ── Módulo /proveedores (Proveedores PR 5): quién ve qué y qué datos recibe cada rol ─────────────────────────────────
//
// Fuente única de permisos de la pantalla (SPEC-modulo-proveedores §3; D-3: el contador hace todo, datos de pago incluidos).
// La base sigue mandando: RLS 091 en pagos, 053 en el saldo a favor (registran y aplican owner y manager), 235 owner/contador
// en la cuenta corriente, 207 owner/contador/manager en el cruce, 215/245 en la edición (datos de pago, `is_active`,
// cédula y razón social: owner y contador). Lo que solo controla esta pantalla está anotado en el PR como pendiente de esquema.
//
//   · owner: todo, en todos los locales.
//   · contador: todo, en todos los locales; el saldo a favor de Caja solo lo lee (053: registran y aplican owner y manager).
//   · manager: la lista de TODOS los proveedores (sin saldos); en la ficha, lo de plata (por pagar, pagos, cruce, facturas)
//     solo de sus locales. Edita los datos básicos; cédula, razón social y datos de pago los lee. Registra y aplica el saldo
//     a favor. Sin cuenta corriente (235), sin desactivar ni bitácora.
//   · cajero: lista con nombre, categoría y por pagar. Ficha: datos básicos (edita), cédula y razón social y datos de pago
//     de solo lectura (en gris, como hoy con la 215), por pagar, comprobantes, «➕ Agregar foto» y reenvío; lee el saldo a
//     favor. No ve facturas, cuenta corriente, cruce, si emite FE ni el destino de las facturas.
//   · el resto: nada.
//
// «Destino» en este módulo es SIEMPRE el destino de las facturas del proveedor (inventario / gasto / Personal / no es
// proveedor), nunca la cuenta ni el correo (eso son «datos de pago»). El destino por proveedor todavía no existe en la base
// (pendiente de esquema): la pantalla no lo dibuja.

import type { CashMovement, CreditApplication, Supplier, SupplierCredit } from '../../shared/types/database'
import { fd, fi } from '../../shared/utils'
import { saldoResidual } from '../cash/supplierCredits'
import { computeSupplierStatus, type SupplierStatus } from '../cash/proveedoresStatus'

export interface PermisosProveedores {
  entra: boolean
  /** Lo de plata (pagos, por pagar, cruce, facturas) en todos los locales (owner y contador). El resto, sus locales. */
  todosLosLocales: boolean
  /** Total «por pagar» en cada fila de la lista. */
  listaPorPagar: boolean
  /** Cédula y «emite FE» en la fila de la lista, y los filtros «No emite FE» y «Sin cédula». */
  listaIdentidad: boolean
  editar: boolean
  editarIdentidad: boolean
  editarPago: boolean
  desactivar: boolean
  alta: boolean
  porPagar: boolean
  saldoAFavor: boolean
  /** Registrar y aplicar saldo a favor (053: owner y manager). */
  saldoAFavorEscribe: boolean
  cuentaCorriente: boolean
  facturas: boolean
  cruce: boolean
  /** Si emite factura electrónica (y su motivo). */
  emiteFe: boolean
  historialPagos: boolean
  bitacora: boolean
}

const NADA: PermisosProveedores = {
  entra: false, todosLosLocales: false, listaPorPagar: false, listaIdentidad: false, editar: false, editarIdentidad: false,
  editarPago: false, desactivar: false, alta: false, porPagar: false, saldoAFavor: false, saldoAFavorEscribe: false,
  cuentaCorriente: false, facturas: false, cruce: false, emiteFe: false, historialPagos: false, bitacora: false,
}

const TODO: PermisosProveedores = Object.fromEntries(Object.keys(NADA).map(k => [k, true])) as unknown as PermisosProveedores

export function permisosProveedores(rol: string | null | undefined): PermisosProveedores {
  switch (rol) {
    case 'owner':
      return { ...TODO }
    case 'contador':
      return { ...TODO, saldoAFavorEscribe: false }
    case 'manager':
      return { ...NADA, entra: true, listaIdentidad: true, editar: true, alta: true, porPagar: true, saldoAFavor: true,
        saldoAFavorEscribe: true, facturas: true, cruce: true, emiteFe: true, historialPagos: true }
    case 'cajero':
      return { ...NADA, entra: true, listaPorPagar: true, editar: true, alta: true, porPagar: true, saldoAFavor: true,
        historialPagos: true }
    default:
      return { ...NADA }
  }
}

/** Lo que el módulo tiene en memoria. */
export interface DatosModulo {
  rol: string
  /** Locales de lo de plata. '*' = todos (owner y contador). */
  locales: string[] | '*'
  proveedores: Supplier[]
  /** Pagos a proveedores (pendientes y aprobados) de mis locales. */
  pagos: CashMovement[]
  aplicaciones: CreditApplication[]
  creditos: SupplierCredit[]
}

export interface FuenteDatos {
  proveedores: () => Promise<Supplier[]>
  pagos: () => Promise<CashMovement[]>
  creditos: () => Promise<SupplierCredit[]>
  aplicaciones: () => Promise<CreditApplication[]>
  misLocales: () => Promise<string[] | null>
}

const VACIO = (rol: string): DatosModulo => ({ rol, locales: [], proveedores: [], pagos: [], aplicaciones: [], creditos: [] })

/** Recorte final por rol: los pagos de otros locales no quedan en memoria (aunque la consulta los hubiera traído).
 *  Créditos y aplicaciones no tienen local (053): van enteros, como en Caja, para que el saldo a favor dé igual. */
export function recortarParaRol(d: DatosModulo): DatosModulo {
  const p = permisosProveedores(d.rol)
  if (!p.entra) return VACIO(d.rol)
  const enMisLocales = (m: CashMovement) => d.locales === '*' || (!!m.location_id && d.locales.includes(m.location_id))
  return {
    rol: d.rol,
    locales: d.locales,
    proveedores: d.proveedores,
    pagos: p.porPagar || p.historialPagos ? d.pagos.filter(enMisLocales) : [],
    // Las aplicaciones van también con «por pagar»: sin ellas el residual de cada factura no se puede calcular.
    aplicaciones: p.porPagar || p.saldoAFavor || p.historialPagos ? d.aplicaciones : [],
    creditos: p.saldoAFavor ? d.creditos : [],
  }
}

/** Carga lo del módulo según el rol. */
export async function cargarDatosModulo(rol: string, f: FuenteDatos): Promise<DatosModulo> {
  const p = permisosProveedores(rol)
  if (!p.entra) return VACIO(rol)
  const [locales, proveedores, pagos, aplicaciones, creditos] = await Promise.all([
    p.todosLosLocales ? Promise.resolve('*' as const) : f.misLocales().then(l => l ?? []),
    f.proveedores(),
    f.pagos(),
    f.aplicaciones(),
    p.saldoAFavor ? f.creditos() : Promise.resolve([] as SupplierCredit[]),
  ])
  return recortarParaRol({ rol, locales, proveedores, pagos, aplicaciones, creditos })
}

export interface FiltrosLista { texto: string; soloActivos: boolean; noEmiteFe: boolean; sinCedula: boolean }

const norm = (s: string | null | undefined) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const digitos = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '')

/** La lista: TODOS los proveedores (también para manager y cajero); búsqueda por nombre, razón social, alias o cédula
 *  (con o sin guiones). */
export function proveedoresVisibles(d: DatosModulo, f: FiltrosLista): Supplier[] {
  const q = norm(f.texto.trim())
  const qd = digitos(f.texto)
  return d.proveedores
    .filter(s => !f.soloActivos || s.is_active)
    .filter(s => !f.noEmiteFe || s.emite_fe === 'no')
    .filter(s => !f.sinCedula || !s.cedula)
    .filter(s => !q || norm(s.name).includes(q) || norm(s.razon_social).includes(q)
      || (s.aliases ?? []).some(a => norm(a).includes(q)) || (qd.length >= 3 && digitos(s.cedula).includes(qd)))
    .sort((a, b) => Number(b.is_active) - Number(a.is_active) || a.name.localeCompare(b.name))
}

/** Lo pendiente de pagar de un proveedor (lo que Caja → Pendientes muestra para él). */
export function porPagarDe(d: DatosModulo, supplierId: string): CashMovement[] {
  if (!permisosProveedores(d.rol).porPagar) return []
  return d.pagos.filter(m => m.supplier_id === supplierId && m.status === 'pendiente')
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
}

/** Lo que falta pagar de UNA factura: la misma función con que Caja → «Pendientes» arma cada fila (`saldoResidual`:
 *  monto menos el saldo a favor ya aplicado y no reversado, 053). */
export const porPagarFactura = (d: DatosModulo, m: CashMovement): number => saldoResidual(m, d.aplicaciones)

/** Total por pagar de un proveedor en mis locales (la fila de la lista y la ficha). Suma RESIDUALES, igual que el total
 *  del grupo en Caja → «Pendientes» (`g.totalCRC += saldoResidual(...)`), nunca `amount_crc` crudo. */
export const totalPorPagar = (d: DatosModulo, supplierId: string): number =>
  porPagarDe(d, supplierId).reduce((a, m) => a + porPagarFactura(d, m), 0)

/** Agenda del proveedor (último pago, próximo pago según su ciclo, total pagado): la MISMA cuenta de la lista vieja de
 *  Caja → Proveedores (`computeSupplierStatus`), con los pagos de mis locales. */
export function agendaDe(d: DatosModulo, s: Supplier, today: string): SupplierStatus | null {
  if (!permisosProveedores(d.rol).historialPagos) return null
  return computeSupplierStatus(s, d.pagos, today, d.aplicaciones)
}

/** Pagos aprobados de un proveedor, del más nuevo al más viejo. */
export function pagosDe(d: DatosModulo, supplierId: string): CashMovement[] {
  return d.pagos.filter(m => m.supplier_id === supplierId && m.status === 'aprobado')
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
}

/** Local con que se lee la ficha: el pedido si es mío; si no, el primero de los míos (owner/contador: el pedido). */
export function localDeLectura(d: DatosModulo, pedido: string | null): string | null {
  if (d.locales === '*') return pedido
  if (pedido && d.locales.includes(pedido)) return pedido
  return d.locales[0] ?? null
}

export const textoEmiteFe = (s: Pick<Supplier, 'emite_fe' | 'sin_fe_confirmado_en'>): string =>
  s.emite_fe === 'si' ? 'Emite factura electrónica'
    : s.emite_fe === 'no' ? (s.sin_fe_confirmado_en ? 'No emite factura electrónica' : 'No emite factura electrónica (por confirmar)')
    : 'Sin definir'

/** (Hallazgo 435, ficha) Texto del monto de UNA fila de pago o pendiente en la ficha del proveedor. Solo presentación:
 *  no entra en ninguna suma ni recalcula con tipo de cambio. Si el movimiento guardó dólares (`amount_usd` > 0) se ven
 *  esos dólares y, si además trae colones, esos colones entre paréntesis; si no, los colones como siempre. Se mira el
 *  monto y no `currency`: hay filas con `currency` = 'CRC' y solo dólares (igual que Caja → «Pendientes», que dibuja las
 *  dos columnas sin mirar `currency`). `crc` es el que la fila ya mostraba (en «Por pagar», el residual). */
export function textoMontoPago(usd: number | null | undefined, crc: number | null | undefined): string {
  const u = Number(usd) || 0
  const c = Number(crc) || 0
  if (u > 0) return c > 0 ? `${fd(u)} (${fi(c)})` : fd(u)
  return fi(c)
}

/** (Hallazgo 435, ronda del verificador) Monto de una fila de «Por pagar»: lo que REALMENTE falta. Sin saldo a favor
 *  aplicado, `textoMontoPago` (dólares y, entre paréntesis, los colones que faltan). Con saldo a favor aplicado (053: se
 *  aplica en colones), los dólares de la factura ya no dicen lo que falta y no se pueden prorratear sin tipo de cambio:
 *  la fila muestra solo el residual en colones (el mismo que suma «Pendiente de pago» y Caja → «Pendientes»), y la
 *  factura entera, con sus dólares, queda en la nota gris «factura …, saldo a favor aplicado …». Si el saldo a favor la
 *  cubre toda: «Cubierta (₡0)», nunca un monto que parezca deuda. */
export function textoPorPagarFila(usd: number | null | undefined, crc: number | null | undefined, falta: number): string {
  const aplicado = (Number(crc) || 0) - falta
  if (aplicado > 0) return falta > 0 ? fi(falta) : `Cubierta (${fi(0)})`
  return textoMontoPago(usd, falta)
}

// ── Totales en ₡ y $ por separado (decisión del dueño, 19-dic) ─────────────────────────────────────────────────────────
// Los totales de Proveedores sumaban solo colones: un proveedor que solo cobra en dólares salía «Nada por pagar» o ₡0.
// Ahora van dos totales aparte, como Caja → «Pendientes» (`totalCRC` y `totalUSD`, cada uno con lo suyo), sin convertir
// con tipo de cambio. Regla: el total suma lo mismo que se ve en las filas.

export interface TotalMonedas { crc: number; usd: number }

const r2 = (n: number) => Math.round(n * 100) / 100

/** Dólares que cuenta UNA fila de «Por pagar» en el total: los mismos que muestra `textoPorPagarFila`. Sin saldo a favor
 *  aplicado, `amount_usd` (como Caja → «Pendientes»). Con saldo a favor aplicado (en colones, 053) la fila muestra solo el
 *  residual en ₡, así que sus dólares no se suman (Caja los sumaría: ver PR, decisión propia). */
export function usdPorPagarFila(usd: number | null | undefined, crc: number | null | undefined, falta: number): number {
  const aplicado = (Number(crc) || 0) - falta
  return aplicado > 0 ? 0 : Math.max(0, Number(usd) || 0)
}

/** «Por pagar» de un proveedor en ₡ y $: `crc` es exactamente `totalPorPagar` (residuales, = Caja → «Pendientes»). */
export function totalPorPagarMonedas(d: DatosModulo, supplierId: string): TotalMonedas {
  let crc = 0, usd = 0
  for (const m of porPagarDe(d, supplierId)) {
    const falta = porPagarFactura(d, m)
    crc += falta
    usd += usdPorPagarFila(m.amount_usd, m.amount_crc, falta)
  }
  return { crc, usd: r2(usd) }
}

/** Dólares que quedan AFUERA del total en $ de «Por pagar»: los de facturas con saldo a favor aplicado (la fila muestra
 *  solo el residual en ₡). Para avisarlo debajo del total; 0 si no hay. */
export function usdFueraDelTotal(d: DatosModulo, supplierId: string): number {
  let usd = 0
  for (const m of porPagarDe(d, supplierId)) {
    const u = Math.max(0, Number(m.amount_usd) || 0)
    usd += u - usdPorPagarFila(m.amount_usd, m.amount_crc, porPagarFactura(d, m))
  }
  return r2(usd)
}

/** Nota corta para debajo del total cuando hay dólares afuera; null si no hay. */
export const notaUsdFuera = (usd: number): string | null =>
  usd > 0 ? `No incluye ${fd(usd)} de facturas con saldo a favor aplicado (ver cada fila)` : null

/** «Total pagado» en ₡ y $: los mismos pagos que cuenta `computeSupplierStatus` (aprobados de mercadería de mis locales),
 *  así `crc` queda igual a `agendaDe(...).totalPaid`. Vacío si el rol no ve el historial. */
export function totalPagadoMonedas(d: DatosModulo, supplierId: string): TotalMonedas {
  if (!permisosProveedores(d.rol).historialPagos) return { crc: 0, usd: 0 }
  let crc = 0, usd = 0
  for (const m of d.pagos) {
    if (m.supplier_id !== supplierId || m.status !== 'aprobado' || m.movement_type !== 'egreso_mercaderia') continue
    crc += m.amount_crc
    usd += Number(m.amount_usd) || 0
  }
  return { crc, usd: r2(usd) }
}

/** «₡20.800 · $ 75,00»; la moneda en 0 no se muestra; si las dos son 0, `vacio`. */
export function textoTotalMonedas(t: TotalMonedas, vacio: string): string {
  const partes = [t.crc > 0 ? fi(t.crc) : '', t.usd > 0 ? fd(t.usd) : ''].filter(Boolean)
  return partes.length ? partes.join(' · ') : vacio
}

export const hayMonto = (t: TotalMonedas): boolean => t.crc > 0 || t.usd > 0
